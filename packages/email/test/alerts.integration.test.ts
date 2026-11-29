/**
 * The contact alerts against fixtures, before P1-09 writes `contact_message` (docs/slices/P1-14.md,
 * decisions 19 to 22, acceptance tests 27 to 31). The messages are a list of times held by the test; the
 * people, their assignments, their addresses and their choices are rows written through the superuser.
 * `queueAlert` and the recipients run against a database of this file's own.
 */
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { createLogger } from '@platform/core/log';
import { withClient } from '@platform/db/client';
import { type Context, withContext } from '@platform/db/context';

import { LAYOUT_COLOURS } from '../src/layout.ts';
import { type QueuedMessage, parseQueuedMessage } from '../src/message.ts';
import { type AlertState, alertMessage, planAlerts, queueAlert } from '../src/notices/alerts.ts';
import { type Recipient, inboxReaders } from '../src/notices/recipients.ts';
import { type TemplateSettings } from '../src/templates/render.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';

const LONG_TIMEOUT = 60_000;
const HTML_BUDGET = 30_000;
const ALERT_KIND = 'notice.contact_alert';

// The people of the fixtures, each in one role (or none that reads the inbox).
const DIRECTOR = '5eed0014-0000-4000-8000-000000000001';
const TREASURER = '5eed0014-0000-4000-8000-000000000002';
const EDITOR = '5eed0014-0000-4000-8000-000000000003';
const COORDINATOR = '5eed0014-0000-4000-8000-000000000004';
const COORDINATOR_OFF = '5eed0014-0000-4000-8000-000000000005';
const COORDINATOR_UNVERIFIED = '5eed0014-0000-4000-8000-000000000006';
const COORDINATOR_INACTIVE = '5eed0014-0000-4000-8000-000000000007';

const ADDRESSES: Readonly<Record<string, string>> = {
  [DIRECTOR]: 'director.reader@example.org',
  [TREASURER]: 'treasurer.reader@example.org',
  [EDITOR]: 'editor.reader@example.org',
  [COORDINATOR]: 'coordinator.reader@example.org',
  [COORDINATOR_OFF]: 'coordinator.off@example.org',
  [COORDINATOR_UNVERIFIED]: 'coordinator.unverified@example.org',
  [COORDINATOR_INACTIVE]: 'coordinator.inactive@example.org',
};

const SETTINGS: TemplateSettings = {
  orgName: 'Organisation of the fixtures',
  allowedOrigins: ['https://app.example.org', 'https://www.example.org'],
  appOrigin: 'https://app.example.org',
};

// The fixture clock: every time below is counted from here.
const T0 = new Date('2026-12-01T09:00:00Z');

function at(minutes: number): Date {
  return new Date(T0.getTime() + minutes * 60_000);
}

let database: MigratedDatabase | undefined;
let workerPool: pg.Pool | undefined;
let appPool: pg.Pool | undefined;

function db(): MigratedDatabase {
  if (database === undefined) throw new Error('The migrated database is missing.');
  return database;
}

function worker(): pg.Pool {
  if (workerPool === undefined) throw new Error('The worker pool is missing.');
  return workerPool;
}

function app(): pg.Pool {
  if (appPool === undefined) throw new Error('The application pool is missing.');
  return appPool;
}

async function admin(text: string, values: unknown[] = []): Promise<pg.QueryResult> {
  return withClient(db().urls.admin, (client) => client.query(text, values));
}

// What the standard output and error receive while this file runs: where a logger writes its lines.
const written: string[] = [];
// The addresses, subjects and bodies these tests queue, for acceptance 30.
const secrets = new Set<string>();

function remember(message: {
  recipient: string;
  subject: string;
  text: string;
  html: string;
}): void {
  secrets.add(message.recipient);
  secrets.add(message.subject);
  // A body is checked line by line: a log line that held a part of it is as much a leak as the whole.
  for (const line of message.text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length >= 12) secrets.add(trimmed);
  }
  for (const piece of message.html.split(/<[^>]*>/)) {
    const trimmed = piece.trim();
    if (trimmed.length >= 12) secrets.add(trimmed);
  }
}

/**
 * Sends what the process writes to `written`. The config's `restoreMocks` takes the spies off after each
 * test, so they are put back before each one as well as before the setup.
 */
function captureOutput(): void {
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  });
}

beforeAll(async () => {
  captureOutput();
  for (const address of Object.values(ADDRESSES)) secrets.add(address);

  database = await migratedDatabase();
  workerPool = new pg.Pool({ connectionString: database.urls.worker, max: 4 });
  appPool = new pg.Pool({ connectionString: database.urls.app, max: 4 });

  const people: [string, string, string][] = [
    [DIRECTOR, 'Directing', 'en'],
    [TREASURER, 'Counting', 'es'],
    [EDITOR, 'Editing', 'en'],
    [COORDINATOR, 'Coordonare', 'ro'],
    [COORDINATOR_OFF, 'Switched', 'en'],
    [COORDINATOR_UNVERIFIED, 'Unproven', 'en'],
    [COORDINATOR_INACTIVE, 'Waiting', 'en'],
  ];
  for (const [id, given, locale] of people) {
    await admin(
      `insert into person (id, given_name, family_name, locale, source) values ($1, $2, 'Example', $3, 'staff')`,
      [id, given, locale],
    );
    await admin(`insert into person_contact (person_id, email, verified_at) values ($1, $2, $3)`, [
      id,
      ADDRESSES[id],
      id === COORDINATOR_UNVERIFIED ? null : new Date('2026-11-01T00:00:00Z'),
    ]);
  }
  const assignments: [string, string, boolean][] = [
    [DIRECTOR, 'director', true],
    [TREASURER, 'treasurer', true],
    [EDITOR, 'editor', true],
    [COORDINATOR, 'coordinator', true],
    [COORDINATOR_OFF, 'coordinator', true],
    [COORDINATOR_UNVERIFIED, 'coordinator', true],
    [COORDINATOR_INACTIVE, 'coordinator', false],
  ];
  for (const [person, role, active] of assignments) {
    await admin(
      `insert into role_assignment (person_id, role, scope_type, starts_at, active)
       values ($1, $2, 'org', now() - interval '30 days', $3)`,
      [person, role, active],
    );
  }
  await admin(
    `insert into notification_pref (person_id, kind, enabled) values ($1, 'contact_alert', false)`,
    [COORDINATOR_OFF],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  vi.restoreAllMocks();
  await workerPool?.end();
  await appPool?.end();
  await database?.drop();
}, LONG_TIMEOUT);

interface OutboxRow {
  id: string;
  priority: number;
  kind: string;
  state: string;
  recipient: string;
  locale: string;
  subject: string | null;
  body_text: string | null;
  body_html: string | null;
  queued_by_person: string | null;
  queued_by_system: string | null;
}

async function outboxRows(): Promise<OutboxRow[]> {
  const result = await admin('select * from email_outbox order by next_attempt_at, id');
  const rows = result.rows as OutboxRow[];
  for (const row of rows) {
    remember({
      recipient: row.recipient,
      subject: row.subject ?? '',
      text: row.body_text ?? '',
      html: row.body_html ?? '',
    });
  }
  return rows;
}

interface StateRow {
  person_id: string;
  kind: string;
  alerted_until: Date | null;
  last_sent_at: Date | null;
  day: string | null;
  sent_on_day: number;
}

async function stateRows(): Promise<StateRow[]> {
  const result = await admin(
    `select person_id, kind, alerted_until, last_sent_at, to_char(day, 'YYYY-MM-DD') as day, sent_on_day
       from notification_state order by person_id`,
  );
  return result.rows as StateRow[];
}

beforeEach(async () => {
  captureOutput();
  // Kept for acceptance 30 before the rows go.
  await outboxRows();
  await admin('delete from email_outbox');
  await admin('delete from notification_state');
});

const ALERT_CONTEXT: Context = { system: 'contact-alert' };

function actorContext(person: string): Context {
  return { actor: { person, permissions: [], regions: [], seasons: [], teams: [] } };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise resolved without an error');
}

function recipient(person: string, locale: 'en' | 'ro' | 'es' = 'en'): Recipient {
  const address = ADDRESSES[person];
  if (address === undefined) throw new Error(`no address for ${person}`);
  return { person, address, locale, givenName: 'Reader' };
}

const EMPTY_STATE: AlertState = { alertedUntil: null, lastSentAt: null, day: null, sentOnDay: 0 };

function byPerson(recipients: readonly Recipient[]): Recipient[] {
  return [...recipients].sort((a, b) => a.person.localeCompare(b.person));
}

describe('queueAlert (acceptance 27)', () => {
  test('under contact-alert it queues one alert to the address with the count and writes the state', async () => {
    const until = at(-2);
    const id = await withContext(worker(), ALERT_CONTEXT, (client) =>
      queueAlert(client, recipient(DIRECTOR), 37, SETTINGS, until, T0),
    );
    const rows = await outboxRows();
    expect(rows).toHaveLength(1);
    const row = rows[0];
    if (row === undefined) throw new Error('no outbox row');
    expect(row.id).toBe(id);
    expect(row.kind).toBe(ALERT_KIND);
    expect(row.state).toBe('queued');
    expect(row.priority).toBe(0);
    expect(row.recipient).toBe(ADDRESSES[DIRECTOR]);
    expect(row.locale).toBe('en');
    expect(row.queued_by_system).toBe('contact-alert');
    expect(row.queued_by_person).toBeNull();
    expect(row.body_text).toContain('37');
    expect(row.body_html).toContain('37');

    const states = await stateRows();
    expect(states).toHaveLength(1);
    const state = states[0];
    if (state === undefined) throw new Error('no state row');
    expect(state.person_id).toBe(DIRECTOR);
    expect(state.kind).toBe('contact_alert');
    expect(state.alerted_until?.getTime()).toBe(until.getTime());
    expect(state.last_sent_at?.getTime()).toBe(T0.getTime());
    expect(state.day).toBe('2026-12-01');
    expect(state.sent_on_day).toBe(1);
  });

  test('a second alert on the same UTC day counts two, and the first of the next day one', async () => {
    await withContext(worker(), ALERT_CONTEXT, (client) =>
      queueAlert(client, recipient(DIRECTOR), 1, SETTINGS, at(-1), T0),
    );
    await withContext(worker(), ALERT_CONTEXT, (client) =>
      queueAlert(client, recipient(DIRECTOR), 2, SETTINGS, at(20), at(30)),
    );
    let state = (await stateRows())[0];
    expect(state?.sent_on_day).toBe(2);
    expect(state?.day).toBe('2026-12-01');
    expect(state?.alerted_until?.getTime()).toBe(at(20).getTime());
    expect(state?.last_sent_at?.getTime()).toBe(at(30).getTime());

    const nextDay = new Date('2026-12-02T00:05:00Z');
    await withContext(worker(), ALERT_CONTEXT, (client) =>
      queueAlert(client, recipient(DIRECTOR), 1, SETTINGS, at(900), nextDay),
    );
    state = (await stateRows())[0];
    expect(state?.day).toBe('2026-12-02');
    expect(state?.sent_on_day).toBe(1);
    expect(await outboxRows()).toHaveLength(3);
  });

  test.each(['digest', 'mail-delivery', 'reminders'])(
    'under the %s context it is refused and leaves no row',
    async (system) => {
      const error = await rejection(
        withContext(worker(), { system }, (client) =>
          queueAlert(client, recipient(DIRECTOR), 3, SETTINGS, at(-1), T0),
        ),
      );
      expect(error).toBeInstanceOf(Error);
      expect(await outboxRows()).toHaveLength(0);
      expect(await stateRows()).toHaveLength(0);
    },
  );

  test("under an actor's context it is refused and leaves no row", async () => {
    const error = await rejection(
      withContext(app(), actorContext(DIRECTOR), (client) =>
        queueAlert(client, recipient(DIRECTOR), 3, SETTINGS, at(-1), T0),
      ),
    );
    expect(error).toBeInstanceOf(Error);
    expect(await outboxRows()).toHaveLength(0);
    expect(await stateRows()).toHaveLength(0);
  });

  test('outside any context it is refused and leaves no row', async () => {
    const error = await rejection(
      queueAlert(worker(), recipient(DIRECTOR), 3, SETTINGS, at(-1), T0),
    );
    expect(error).toBeInstanceOf(Error);
    expect(await outboxRows()).toHaveLength(0);
    expect(await stateRows()).toHaveLength(0);
  });
});

// The messages of the fixtures: whom each is addressed to and when it came.
type Addressee = { person: string } | { role: string };

interface FixtureMessage {
  to: Addressee;
  createdAt: Date;
}

describe('recipients and counts of three addressees (acceptance 28)', () => {
  const messages: FixtureMessage[] = [
    // To a person who holds inbox.manage plainly: three in the last 24 hours, one before them.
    { to: { person: DIRECTOR }, createdAt: at(-25 * 60) },
    { to: { person: DIRECTOR }, createdAt: at(-23 * 60) },
    { to: { person: DIRECTOR }, createdAt: at(-90) },
    { to: { person: DIRECTOR }, createdAt: at(-5) },
    // To a person who holds it under addressed_to_actor.
    { to: { person: TREASURER }, createdAt: at(-30) },
    // To a role.
    { to: { role: 'coordinator' }, createdAt: at(-40) },
    { to: { role: 'coordinator' }, createdAt: at(-3) },
    // To a person without inbox.manage.
    { to: { person: EDITOR }, createdAt: at(-10) },
  ];

  test('inboxReaders gives the persons of decision 19 with their address and locale', async () => {
    const result = await withContext(worker(), ALERT_CONTEXT, async (client) => ({
      director: await inboxReaders(client, { person: DIRECTOR }),
      treasurer: await inboxReaders(client, { person: TREASURER }),
      editor: await inboxReaders(client, { person: EDITOR }),
      coordinators: await inboxReaders(client, { role: 'coordinator' }),
    }));
    expect(result.director.map((r) => [r.person, r.address, r.locale])).toEqual([
      [DIRECTOR, ADDRESSES[DIRECTOR], 'en'],
    ]);
    expect(result.treasurer.map((r) => [r.person, r.address, r.locale])).toEqual([
      [TREASURER, ADDRESSES[TREASURER], 'es'],
    ]);
    expect(result.editor).toEqual([]);
    // The one with alerts off, the one with no verified address and the inactive one are left out.
    expect(byPerson(result.coordinators).map((r) => [r.person, r.address, r.locale])).toEqual([
      [COORDINATOR, ADDRESSES[COORDINATOR], 'ro'],
    ]);
  });

  test('planAlerts over each recipient gives the counts of decision 20', async () => {
    const addressees: Addressee[] = [
      { person: DIRECTOR },
      { person: TREASURER },
      { person: EDITOR },
      { role: 'coordinator' },
    ];
    const inbox = new Map<string, Date[]>();
    await withContext(worker(), ALERT_CONTEXT, async (client) => {
      for (const addressee of addressees) {
        const readers = await inboxReaders(client, addressee);
        const times = messages
          .filter((message) => JSON.stringify(message.to) === JSON.stringify(addressee))
          .map((message) => message.createdAt);
        for (const reader of readers) {
          inbox.set(reader.person, [...(inbox.get(reader.person) ?? []), ...times]);
        }
      }
    });
    const plans = new Map<string, ReturnType<typeof planAlerts>>();
    for (const [person, times] of inbox) {
      plans.set(
        person,
        planAlerts({
          now: T0,
          messages: times.map((createdAt) => ({ createdAt })),
          state: EMPTY_STATE,
        }),
      );
    }
    expect([...plans.keys()].sort()).toEqual([DIRECTOR, TREASURER, COORDINATOR].sort());
    // A first alert counts the last 24 hours: the message of 25 hours ago is not among them.
    expect(plans.get(DIRECTOR)).toEqual({ send: true, count: 3, alertedUntil: at(-5) });
    expect(plans.get(TREASURER)).toEqual({ send: true, count: 1, alertedUntil: at(-30) });
    expect(plans.get(COORDINATOR)).toEqual({ send: true, count: 2, alertedUntil: at(-3) });
    expect(plans.has(EDITOR)).toBe(false);
  });
});

// One run of the job for one recipient, as part 2b will run it: read the state, plan, queue if told to.
async function runFor(
  person: string,
  now: Date,
  messages: readonly { createdAt: Date }[],
): Promise<boolean> {
  return withContext(worker(), ALERT_CONTEXT, async (client) => {
    const result = await client.query<{
      alerted_until: Date | null;
      last_sent_at: Date | null;
      day: string | null;
      sent_on_day: number;
    }>(
      `select alerted_until, last_sent_at, to_char(day, 'YYYY-MM-DD') as day, sent_on_day
         from notification_state where person_id = $1 and kind = 'contact_alert'`,
      [person],
    );
    const row = result.rows[0];
    const state: AlertState =
      row === undefined
        ? EMPTY_STATE
        : {
            alertedUntil: row.alerted_until,
            lastSentAt: row.last_sent_at,
            day: row.day,
            sentOnDay: row.sent_on_day,
          };
    const plan = planAlerts({ now, messages, state });
    if (!plan.send) return false;
    await queueAlert(client, recipient(person), plan.count, SETTINGS, plan.alertedUntil, now);
    return true;
  });
}

describe('two runs a minute apart, and one after 15 minutes (acceptance 29)', () => {
  test('queues one alert, then a second once 15 minutes have passed and a new message came', async () => {
    const messages: { createdAt: Date }[] = [{ createdAt: at(-0.5) }];
    expect(await runFor(DIRECTOR, T0, messages)).toBe(true);

    // A new message, a minute later: the last alert is one minute old.
    messages.push({ createdAt: at(0.5) });
    expect(await runFor(DIRECTOR, at(1), messages)).toBe(false);
    expect(await outboxRows()).toHaveLength(1);

    // Fourteen minutes after the alert, still too soon.
    expect(await runFor(DIRECTOR, at(14), messages)).toBe(false);
    expect(await outboxRows()).toHaveLength(1);

    messages.push({ createdAt: at(10) });
    expect(await runFor(DIRECTOR, at(16), messages)).toBe(true);
    const rows = await outboxRows();
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.kind === ALERT_KIND)).toBe(true);
    expect(rows.every((row) => row.recipient === ADDRESSES[DIRECTOR])).toBe(true);

    const state = (await stateRows())[0];
    // The second alert counted the two messages after the one the first covered.
    expect(state?.alerted_until?.getTime()).toBe(at(10).getTime());
    expect(state?.last_sent_at?.getTime()).toBe(at(16).getTime());
    expect(state?.sent_on_day).toBe(2);

    // With nothing new, a run long after sends nothing.
    expect(await runFor(DIRECTOR, at(60), messages)).toBe(false);
    expect(await outboxRows()).toHaveLength(2);
  });

  test('the second alert carries the count of the messages it covers', async () => {
    const messages: { createdAt: Date }[] = [{ createdAt: at(-0.5) }];
    await runFor(COORDINATOR, T0, messages);
    messages.push({ createdAt: at(0.5) }, { createdAt: at(10) });
    await runFor(COORDINATOR, at(16), messages);
    const plan = planAlerts({
      now: at(16),
      messages,
      state: { alertedUntil: at(-0.5), lastSentAt: T0, day: '2026-12-01', sentOnDay: 1 },
    });
    expect(plan).toEqual({ send: true, count: 2, alertedUntil: at(10) });
    expect(await outboxRows()).toHaveLength(2);
  });
});

// Romanian text of `length` code points, of the language's own letters. Each letter is one UTF-16 unit,
// so the string's length is its count of code points.
function romanian(length: number): string {
  const word = 'Învățătură întâmpinată ';
  return word
    .repeat(Math.ceil(length / word.length) + 1)
    .slice(0, length)
    .trimEnd()
    .padEnd(length, 'ț');
}

describe('the alert at its longest (acceptance 31)', () => {
  const settings: TemplateSettings = {
    ...SETTINGS,
    // ORG_NAME is at most 80 characters (apps/web/src/settings.ts); a person's given name at most 100.
    orgName: romanian(80),
  };
  const longest: Recipient = {
    person: COORDINATOR,
    address: ADDRESSES[COORDINATOR] ?? 'coordinator.reader@example.org',
    locale: 'ro',
    givenName: romanian(100),
  };
  // Built inside the tests, so that a refusal fails them and not the loading of the file.
  let built: QueuedMessage | undefined;
  function longestMessage(): QueuedMessage {
    if (built === undefined) {
      built = alertMessage(longest, 9_999_999, settings);
      remember(built);
    }
    return built;
  }

  test('the fixture values have the lengths they claim', () => {
    expect(Array.from(settings.orgName)).toHaveLength(80);
    expect(Array.from(longest.givenName)).toHaveLength(100);
  });

  test('is a queued message of the transactional lane, of its kind, in Romanian', () => {
    const message = longestMessage();
    const parsed = parseQueuedMessage(message);
    expect(parsed.kind).toBe(ALERT_KIND);
    expect(parsed.priority).toBe('transactional');
    expect(parsed.locale).toBe('ro');
    expect(parsed.recipient).toBe(longest.address);
  });

  test('the HTML and the text each stay within 30,000 bytes', () => {
    const message = longestMessage();
    expect(Buffer.byteLength(message.html, 'utf8')).toBeLessThanOrEqual(HTML_BUDGET);
    expect(Buffer.byteLength(message.text, 'utf8')).toBeLessThanOrEqual(HTML_BUDGET);
    expect(message.html.length).toBeGreaterThan(0);
    expect(message.text.length).toBeGreaterThan(0);
  });

  test('one column of 600 pixels, no style element, no image', () => {
    const message = longestMessage();
    expect(message.html).toMatch(/width\s*[=:]\s*"?600(px)?/);
    expect(message.html).not.toMatch(/width\s*[=:]\s*"?(6[1-9]\d|[7-9]\d\d|\d{4,})(px)?\b/);
    expect(message.html).not.toMatch(/<style[\s>]/i);
    expect(message.html).not.toMatch(/<img[\s>]/i);
  });

  test('every colour is one of the layout colours', () => {
    const message = longestMessage();
    const allowed = new Set(Object.values(LAYOUT_COLOURS).map((value) => value.toLowerCase()));
    const colours = (message.html.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).map((value) =>
      value.toLowerCase(),
    );
    expect(colours.length).toBeGreaterThan(0);
    for (const colour of colours) expect(allowed.has(colour)).toBe(true);
  });
});

describe('the log of these tests (acceptance 30)', () => {
  test('a line a logger writes reaches the capture', () => {
    const before = written.length;
    createLogger({ service: 'worker' }).info('alerts test capture', { count: 1 });
    expect(written.length).toBe(before + 1);
    expect(written.at(-1)).toContain('alerts test capture');
  });

  test('no line holds an address, a subject or a body', async () => {
    await outboxRows();
    // The addresses, at least one subject and lines of the bodies were gathered.
    expect(secrets.size).toBeGreaterThan(Object.keys(ADDRESSES).length + 1);
    for (const line of written) {
      for (const secret of secrets) expect(line.includes(secret), secret).toBe(false);
    }
  });
});
