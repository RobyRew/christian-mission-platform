/**
 * The daily digest of new applications, run through the queue (docs/slices/P1-14.md, acceptance tests 32 to
 * 35, decisions 17 and 18, the contract of parts 2a and 2b, 12 and 13, and ruling 17: the slot of a digest is
 * its job's, the window holds its start and not its end, the season with the most new applications comes first).
 *
 * Every row is invented and written through the superuser: three seasons, the staff who may and may not
 * receive the digest, and the applications, whose times of sending are counted from the slot that has come
 * last, 06:00 UTC. The loop is the worker's, on the worker's role; the schedule's row and the job's dedupe key
 * are written as the schedule writes them. What the database refuses in a test is refused by a trigger of the
 * test, so that the handler meets a refusal of the outbox whatever the reason.
 *
 * The words of a message are `digestMessage`'s (packages/email/test/notices.test.ts): here a message is
 * compared with the one that function gives for the recipient and the counts the fixtures hold.
 */
import { setTimeout as sleep } from 'node:timers/promises';

import { createLogger } from '@platform/core/log';
import { createPool } from '@platform/db/client';
import { withContext } from '@platform/db/context';
import { APPLICATION_DIGEST_JOB, enqueue, fireSchedule, type Schedule } from '@platform/db/queue';
import { digestMessage, type SeasonCount } from '@platform/email/notices/digest';
import { type Recipient } from '@platform/email/notices/recipients';
import { type TemplateSettings } from '@platform/email/settings';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../../packages/db/test/support/database.ts';
import { SCHEDULES } from '../queue/kinds.ts';
import { startQueue } from '../queue/loop.ts';
import { digestHandler } from './digest.ts';

const LONG_TIMEOUT = 90_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const KIND = 'notice.application_digest';
const SCHEDULE = 'application-digest';

const SETTINGS: TemplateSettings = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org', 'https://www.example.org'],
  appOrigin: 'https://app.example.org',
};

// --- the fixtures -------------------------------------------------------------------------------------

const LANTERN = '5eed0114-0002-4000-8000-000000000001';
const HARBOUR = '5eed0114-0002-4000-8000-000000000002';
const WINTER = '5eed0114-0002-4000-8000-000000000003';

const SEASON_NAMES: Readonly<Record<string, SeasonCount['name']>> = {
  [LANTERN]: {
    en: 'Lantern Camps 2027',
    ro: 'Taberele Felinarelor 2027',
    es: 'Campamentos del Farol 2027',
  },
  // No Spanish name: a Spanish reader is given the English one.
  [HARBOUR]: { en: 'Harbour Week 2027', ro: 'Săptămâna Portului 2027' },
  [WINTER]: { en: 'Winter Lights 2026' },
};

const person = (number: number): string =>
  `5eed0114-0001-4000-8000-${String(number).padStart(12, '0')}`;

const ADMIN: Recipient = {
  person: person(1),
  address: 'admin.reader@example.org',
  locale: 'en',
  givenName: 'Anna',
};
const DIRECTOR: Recipient = {
  person: person(2),
  address: 'director.reader@example.org',
  locale: 'ro',
  givenName: 'Dorin',
};
const COORDINATOR: Recipient = {
  person: person(3),
  address: 'coordinator.reader@example.org',
  locale: 'es',
  givenName: 'Clara',
};
/** The Coordinator of one season, the last of the recipients by id. */
const LANTERN_COORDINATOR: Recipient = {
  person: person(4),
  address: 'lantern.reader@example.org',
  locale: 'ro',
  givenName: 'Lia',
};
const RECIPIENTS = [ADMIN, DIRECTOR, COORDINATOR, LANTERN_COORDINATOR];

/** Staff who receive no digest, each for one reason. */
const LEFT_OUT: readonly (Recipient & {
  role: string;
  season?: string;
  off?: boolean;
  unverified?: boolean;
  inactive?: boolean;
})[] = [
  {
    person: person(11),
    address: 'switched.off@example.org',
    locale: 'en',
    givenName: 'Oana',
    role: 'director',
    off: true,
  },
  {
    person: person(12),
    address: 'not.verified@example.org',
    locale: 'en',
    givenName: 'Una',
    role: 'director',
    unverified: true,
  },
  {
    person: person(13),
    address: 'not.active@example.org',
    locale: 'en',
    givenName: 'Ines',
    role: 'director',
    inactive: true,
  },
  {
    person: person(14),
    address: 'treasurer.only@example.org',
    locale: 'en',
    givenName: 'Tudor',
    role: 'treasurer',
  },
  {
    person: person(15),
    address: 'winter.only@example.org',
    locale: 'en',
    givenName: 'Wanda',
    role: 'coordinator',
    season: WINTER,
  },
];

/** The people who apply, named so that their names are found when they leak. */
const APPLICANTS = Array.from({ length: 9 }, (_, index) => ({
  id: person(101 + index),
  givenName: `Applicantname${String(index + 1)}`,
}));

let database: MigratedDatabase;
let admin: pg.Pool;
let worker: pg.Pool;
let written: string[];
let slot: Date;

/** The instant `hours` after the slot, or before it when negative. */
function fromSlot(hours: number): Date {
  return new Date(slot.getTime() + hours * HOUR);
}

/** The slot that came last: 06:00 UTC today, or yesterday when that hour has not come (decision 17). */
function lastSlot(now: Date): Date {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 6);
  return new Date(today <= now.getTime() ? today : today - DAY);
}

beforeAll(async () => {
  database = await migratedDatabase();
  admin = createPool(database.urls.admin, 2);
  worker = createPool(database.urls.worker, 4);

  for (const [id, name] of Object.entries(SEASON_NAMES)) {
    await admin.query(
      `insert into season (id, slug, name, time_zone) values ($1, $2, $3::jsonb, 'Europe/Bucharest')`,
      [id, `season-${id.slice(-1)}`, JSON.stringify(name)],
    );
  }
  const addPerson = async (reader: Recipient, verified: boolean): Promise<void> => {
    await admin.query(
      `insert into person (id, given_name, family_name, locale, source)
       values ($1, $2, 'Example', $3, 'staff')`,
      [reader.person, reader.givenName, reader.locale],
    );
    await admin.query(
      `insert into person_contact (person_id, email, verified_at) values ($1, $2, $3)`,
      [reader.person, reader.address, verified ? new Date('2026-11-01T09:00:00Z') : null],
    );
  };
  const assign = (who: string, role: string, season?: string, active = true): Promise<unknown> =>
    admin.query(
      `insert into role_assignment (person_id, role, scope_type, season_id, starts_at, active)
       values ($1, $2, case when $3::uuid is null then 'org' else 'season' end, $3,
               now() - interval '30 days', $4)`,
      [who, role, season ?? null, active],
    );
  for (const reader of RECIPIENTS) await addPerson(reader, true);
  await assign(ADMIN.person, 'system_admin');
  await assign(DIRECTOR.person, 'director');
  await assign(COORDINATOR.person, 'coordinator');
  await assign(LANTERN_COORDINATOR.person, 'coordinator', LANTERN);
  for (const reader of LEFT_OUT) {
    await addPerson(reader, reader.unverified !== true);
    await assign(reader.person, reader.role, reader.season, reader.inactive !== true);
    if (reader.off === true) {
      await admin.query(
        `insert into notification_pref (person_id, kind, enabled)
         values ($1, 'application_digest', false)`,
        [reader.person],
      );
    }
  }
  for (const applicant of APPLICANTS) {
    await admin.query(
      `insert into person (id, given_name, family_name, source) values ($1, $2, 'Example', 'self')`,
      [applicant.id, applicant.givenName],
    );
  }
  for (const season of Object.keys(SEASON_NAMES)) {
    await admin.query(
      `insert into form_definition
         (season_id, kind, version, status, schema, created_by, published_at, published_by)
       values ($1, 'application', 1, 'published', '{"questions": []}', $2, now(), $2)`,
      [season, ADMIN.person],
    );
  }
}, LONG_TIMEOUT);

afterAll(async () => {
  await worker.end();
  await admin.end();
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  // The slot must not change under a test: one that would begin within a minute of the next waits for it.
  const next = lastSlot(new Date()).getTime() + DAY - Date.now();
  if (next < 60_000) await sleep(next + 1_000);
  slot = lastSlot(new Date());
  written = [];
  // The guard of the applications refuses a removal for every role: it is put aside for the reset alone.
  await admin.query(`
    begin;
    alter table application disable trigger application_guard;
    delete from application;
    alter table application enable always trigger application_guard;
    delete from email_outbox;
    delete from digest_run;
    delete from job;
    delete from job_schedule;
    commit;
  `);
}, LONG_TIMEOUT);

afterEach(() => {
  // No line of the worker's log says who was written to, who applied or what a season is called.
  const secrets = [
    ...[...RECIPIENTS, ...LEFT_OUT].map((reader) => reader.address),
    ...APPLICANTS.map((applicant) => applicant.givenName),
    ...Object.values(SEASON_NAMES).map((name) => name.en),
  ];
  for (const line of written) for (const secret of secrets) expect(line).not.toContain(secret);
});

type Status = 'draft' | 'submitted' | 'in_review';

/** Writes one application of a person of the fixtures, sent at the instant given unless it is a draft. */
async function apply(
  applicant: number,
  season: string,
  sentAt: Date | null,
  status: Status = 'submitted',
): Promise<void> {
  const who = APPLICANTS[applicant];
  if (who === undefined) throw new Error('no such applicant in the fixtures');
  await admin.query(
    `insert into application
       (season_id, person_id, form_definition_id, core, status, submitted_at, idempotency_key)
     select $1, $2, d.id, jsonb_build_object('givenName', $3::text), $4, $5::timestamptz,
            case when $5::timestamptz is null then null else gen_random_uuid() end
       from form_definition d where d.season_id = $1`,
    [season, who.id, who.givenName, status, sentAt],
  );
}

/** Two seasons with three applications sent in the day before the slot, and others that day does not hold. */
async function twoSeasons(): Promise<void> {
  await apply(0, LANTERN, fromSlot(-2));
  await apply(1, LANTERN, fromSlot(-23));
  // Sent in the window and taken into review since: submitted, and waiting no more.
  await apply(2, HARBOUR, fromSlot(-5), 'in_review');
  // Before the window: not new, still waiting.
  await apply(3, LANTERN, fromSlot(-25));
  await apply(4, WINTER, fromSlot(-26));
  // Sent after the slot, or never: of another day, or of none.
  await apply(5, LANTERN, new Date(), 'in_review');
  await apply(6, HARBOUR, null, 'draft');
}

const LANTERN_COUNT: SeasonCount = {
  seasonId: LANTERN,
  name: SEASON_NAMES[LANTERN] ?? { en: '' },
  submitted: 2,
  waiting: 3,
};
const HARBOUR_COUNT: SeasonCount = {
  seasonId: HARBOUR,
  name: SEASON_NAMES[HARBOUR] ?? { en: '' },
  submitted: 1,
  waiting: 0,
};

// --- running the job ----------------------------------------------------------------------------------

/**
 * The job of a slot, the last one by default, queued as its schedule queues it: under `digest`, with the slot
 * in its dedupe key.
 */
async function queueJob(suffix = '', at = slot): Promise<string> {
  await admin.query(
    `insert into job_schedule (name, last_slot) values ($1, $2)
     on conflict (name) do update set last_slot = excluded.last_slot`,
    [SCHEDULE, at],
  );
  const queued = await withContext(worker, { system: 'digest' }, (client) =>
    enqueue(
      client,
      APPLICATION_DIGEST_JOB,
      {},
      { dedupeKey: `${SCHEDULE}:${at.toISOString()}${suffix}` },
    ),
  );
  return queued.id;
}

/** Runs the worker's loop on a pool of its own until it has no job that is due. */
async function work(schedules: readonly Schedule<unknown>[] = []): Promise<void> {
  const pool = createPool(database.urls.worker, 2);
  const queue = startQueue({
    pool,
    handlers: [digestHandler(SETTINGS)],
    schedules,
    pollSeconds: 1,
    log: createLogger({
      service: 'worker',
      level: 'debug',
      write: (line) => written.push(line),
    }),
  });
  try {
    await queue.idle();
  } finally {
    await queue.stop();
    await pool.end();
  }
}

interface JobRow {
  state: string;
  attempts: number;
  last_error: string | null;
}

async function jobRow(id: string): Promise<JobRow | undefined> {
  const found = await admin.query<JobRow>(
    'select state, attempts, last_error from job where id = $1',
    [id],
  );
  return found.rows[0];
}

/** Queues the job of a slot, runs it, and expects it to have ended done at its first attempt. */
async function runDigest(at = slot): Promise<void> {
  const id = await queueJob('', at);
  await work();
  expect(await jobRow(id)).toEqual({ state: 'done', attempts: 1, last_error: null });
}

interface Message {
  recipient: string;
  kind: string;
  priority: number;
  locale: string;
  subject: string;
  body_text: string;
  body_html: string;
  queued_by_system: string | null;
}

async function messages(): Promise<Message[]> {
  const found = await admin.query<Message>(
    `select recipient, kind, priority, locale, subject, body_text, body_html, queued_by_system
       from email_outbox order by recipient`,
  );
  return found.rows;
}

async function messageTo(recipient: Recipient): Promise<Message> {
  const found = (await messages()).filter((message) => message.recipient === recipient.address);
  const [message] = found;
  if (message === undefined || found.length > 1) {
    throw new Error(`${String(found.length)} messages for one recipient`);
  }
  return message;
}

/** Expects a message to be the digest of these counts, in this order, for this recipient. */
function expectDigest(
  message: Message,
  recipient: Recipient,
  counts: readonly SeasonCount[],
): void {
  const digest = digestMessage(recipient, counts, SETTINGS);
  if (digest === undefined) throw new Error('the counts of the fixture give no digest');
  expect(message).toMatchObject({
    recipient: recipient.address,
    kind: KIND,
    priority: 1,
    locale: recipient.locale,
    subject: digest.subject,
    body_text: digest.text,
    body_html: digest.html,
    queued_by_system: 'digest',
  });
}

/** The runs kept, each as the instants of its slot and its window. */
async function runs(): Promise<{ slot: string; start: string; end: string }[]> {
  const found = await admin.query<{ slot: Date; window_start: Date; window_end: Date }>(
    'select slot, window_start, window_end from digest_run order by slot',
  );
  return found.rows.map((row) => ({
    slot: row.slot.toISOString(),
    start: row.window_start.toISOString(),
    end: row.window_end.toISOString(),
  }));
}

/** Writes an earlier run whose window ended `hours` before the slot. */
async function ranBefore(hours: number): Promise<void> {
  await admin.query('insert into digest_run (slot, window_start, window_end) values ($1, $2, $1)', [
    fromSlot(-hours),
    fromSlot(-hours - 24),
  ]);
}

/** Makes the outbox run `body` of a trigger before each insert while `during` runs. */
async function withOutboxTrigger(body: string, during: () => Promise<void>): Promise<void> {
  await admin.query(`
    create function fixture_outbox() returns trigger language plpgsql as $fixture$
    begin
      ${body}
      return new;
    end
    $fixture$;
    create trigger fixture_outbox before insert on email_outbox
      for each row execute function fixture_outbox();
  `);
  try {
    await during();
  } finally {
    await admin.query(
      'drop trigger fixture_outbox on email_outbox; drop function fixture_outbox();',
    );
  }
}

// --- the tests ----------------------------------------------------------------------------------------

describe('32: the digest of a slot', () => {
  test(
    'one message for each recipient, in their language, with the counts of the window of the seasons they read',
    async () => {
      await twoSeasons();
      await runDigest();

      expect((await messages()).map((message) => message.recipient)).toEqual(
        RECIPIENTS.map((reader) => reader.address).sort(),
      );
      for (const reader of [ADMIN, DIRECTOR, COORDINATOR]) {
        expectDigest(await messageTo(reader), reader, [LANTERN_COUNT, HARBOUR_COUNT]);
      }
      // The Coordinator of one season is told of that season alone.
      expectDigest(await messageTo(LANTERN_COORDINATOR), LANTERN_COORDINATOR, [LANTERN_COUNT]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a season without a new application is not named, and neither is anyone who applied',
    async () => {
      await twoSeasons();
      await runDigest();

      const sent = await messages();
      expect(sent).toHaveLength(RECIPIENTS.length);
      for (const message of sent) {
        const whole = `${message.subject}\n${message.body_text}\n${message.body_html}`;
        expect(whole).not.toContain('Winter Lights');
        expect(whole).not.toContain('Applicantname');
      }
      // Spanish has no name for the second season: the English one stands there.
      expect((await messageTo(COORDINATOR)).body_text).toContain('Harbour Week 2027');
      expect((await messageTo(COORDINATOR)).body_text).toContain('Campamentos del Farol 2027');
    },
    LONG_TIMEOUT,
  );

  test(
    'the season with the most new applications comes first, whatever the ids and the ones waiting (ruling 17)',
    async () => {
      // The ids run the other way: the first season has the fewest new ones, and the most that wait.
      await apply(0, LANTERN, fromSlot(-1));
      for (const applicant of [1, 2, 3]) await apply(applicant, LANTERN, fromSlot(-30));
      for (const applicant of [4, 5]) await apply(applicant, HARBOUR, fromSlot(-2), 'in_review');
      for (const applicant of [6, 7, 8]) await apply(applicant, WINTER, fromSlot(-3));
      await runDigest();

      const winter = SEASON_NAMES[WINTER] ?? { en: '' };
      expectDigest(await messageTo(ADMIN), ADMIN, [
        { seasonId: WINTER, name: winter, submitted: 3, waiting: 3 },
        { ...HARBOUR_COUNT, submitted: 2, waiting: 0 },
        { ...LANTERN_COUNT, submitted: 1, waiting: 4 },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'the first run keeps one row, whose window is the 24 hours that end at the slot',
    async () => {
      await twoSeasons();
      await runDigest();

      expect(await runs()).toEqual([
        {
          slot: slot.toISOString(),
          start: fromSlot(-24).toISOString(),
          end: slot.toISOString(),
        },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a second run of the slot queues nothing, though another application came into its window',
    async () => {
      await twoSeasons();
      await runDigest();
      const [first, kept] = [await messages(), await runs()];
      await apply(7, HARBOUR, fromSlot(-1));
      await runDigest();

      expect(await messages()).toEqual(first);
      expect(await runs()).toEqual(kept);
    },
    LONG_TIMEOUT,
  );

  test(
    'two runs of the slot side by side queue its messages once, and both end done',
    async () => {
      await twoSeasons();
      const ids = [await queueJob(), await queueJob(':second')];
      // Each message takes a moment to queue, so that the two runs overlap.
      await withOutboxTrigger('perform pg_sleep(0.3);', async () => {
        await Promise.all([work(), work()]);
      });

      for (const id of ids) {
        expect(await jobRow(id)).toEqual({ state: 'done', attempts: 1, last_error: null });
      }
      expect(await messages()).toHaveLength(RECIPIENTS.length);
      expect(await runs()).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );
});

describe('33: days without an application, and slots that were missed', () => {
  test(
    'a day without a new application queues nothing and keeps its row',
    async () => {
      await apply(3, LANTERN, fromSlot(-25));
      await apply(5, LANTERN, new Date(), 'in_review');
      await apply(6, HARBOUR, null, 'draft');
      await runDigest();

      expect(await messages()).toEqual([]);
      expect(await runs()).toEqual([
        { slot: slot.toISOString(), start: fromSlot(-24).toISOString(), end: slot.toISOString() },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    "after missed slots the window begins at the last run's end",
    async () => {
      // Written latest first, so that the last run is not the last row written.
      await ranBefore(72);
      await ranBefore(96);
      // Of a day nobody counted, and of the day the last run counted.
      await apply(0, LANTERN, fromSlot(-60));
      await apply(1, LANTERN, fromSlot(-80));
      await runDigest();

      expect((await runs()).at(-1)).toEqual({
        slot: slot.toISOString(),
        start: fromSlot(-72).toISOString(),
        end: slot.toISOString(),
      });
      expectDigest(await messageTo(ADMIN), ADMIN, [{ ...LANTERN_COUNT, submitted: 1, waiting: 2 }]);
    },
    LONG_TIMEOUT,
  );

  test(
    'an application sent at the instant the window begins is counted (ruling 17)',
    async () => {
      await ranBefore(24);
      await apply(0, LANTERN, fromSlot(-24));
      await runDigest();

      expectDigest(await messageTo(ADMIN), ADMIN, [{ ...LANTERN_COUNT, submitted: 1, waiting: 1 }]);
    },
    LONG_TIMEOUT,
  );

  test(
    'an application sent at the instant of the slot is not counted in it (ruling 17)',
    async () => {
      await ranBefore(24);
      await apply(0, LANTERN, fromSlot(0));
      await runDigest();

      expect(await messages()).toEqual([]);
      expect(await runs()).toHaveLength(2);
    },
    LONG_TIMEOUT,
  );
});

describe('ruling 17: the slot of a digest is the one its job was queued for', () => {
  test(
    'a job that runs two days late counts up to its own slot, and the next one goes on from there',
    async () => {
      await apply(0, LANTERN, fromSlot(-50));
      await apply(1, LANTERN, fromSlot(-47));
      await apply(2, LANTERN, fromSlot(-2));
      await runDigest(fromSlot(-48));

      const late = {
        slot: fromSlot(-48).toISOString(),
        start: fromSlot(-72).toISOString(),
        end: fromSlot(-48).toISOString(),
      };
      expect(await runs()).toEqual([late]);
      expectDigest(await messageTo(ADMIN), ADMIN, [{ ...LANTERN_COUNT, submitted: 1, waiting: 3 }]);

      await admin.query('delete from email_outbox');
      await runDigest();
      expect(await runs()).toEqual([
        late,
        {
          slot: slot.toISOString(),
          start: fromSlot(-48).toISOString(),
          end: slot.toISOString(),
        },
      ]);
      expectDigest(await messageTo(ADMIN), ADMIN, [{ ...LANTERN_COUNT, submitted: 2, waiting: 3 }]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a job of a slot before the last run sends nothing, keeps no row and ends done',
    async () => {
      await ranBefore(24);
      const kept = await runs();
      await apply(0, LANTERN, fromSlot(-50));
      await apply(1, LANTERN, fromSlot(-2));
      await runDigest(fromSlot(-48));

      expect(await messages()).toEqual([]);
      expect(await runs()).toEqual(kept);
    },
    LONG_TIMEOUT,
  );
});

describe('34: a message that is refused', () => {
  test(
    'leaves no message and no row, and the job is tried again',
    async () => {
      await twoSeasons();
      const id = await queueJob();
      await withOutboxTrigger(
        `if new.recipient = '${LANTERN_COORDINATOR.address}' then
           raise exception 'The outbox refuses %', new.recipient using errcode = '23514';
         end if;`,
        () => work(),
      );

      expect(await messages()).toEqual([]);
      expect(await runs()).toEqual([]);
      const failed = await jobRow(id);
      expect(failed).toMatchObject({ state: 'pending', attempts: 1 });
      // The queue keeps the error's name and code: never its message, which named the address.
      expect(failed?.last_error).toContain('23514');

      // The refusal is gone and the wait before the next attempt over: the retry sends once.
      await admin.query('update job set run_at = now() where id = $1', [id]);
      await work();
      expect(await jobRow(id)).toMatchObject({ state: 'done', attempts: 2 });
      expect((await messages()).map((message) => message.recipient)).toEqual(
        RECIPIENTS.map((reader) => reader.address).sort(),
      );
      expect(await runs()).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );
});

describe('35: the schedule', () => {
  function digestSchedule(): Schedule<unknown> {
    const found = SCHEDULES.filter((schedule) => schedule.name === SCHEDULE);
    const [schedule] = found;
    if (schedule === undefined || found.length > 1) {
      throw new Error(`${String(found.length)} schedules are named ${SCHEDULE}`);
    }
    return schedule;
  }

  async function jobs(): Promise<{ kind: string; dedupe_key: string; actor_system: string }[]> {
    const found = await admin.query<{ kind: string; dedupe_key: string; actor_system: string }>(
      'select kind, dedupe_key, actor_system from job order by id',
    );
    return found.rows;
  }

  test('is of the kind application-digest, every day at 06:00 UTC', () => {
    expect(digestSchedule().kind).toBe(APPLICATION_DIGEST_JOB);
    expect(digestSchedule().everySeconds).toBe(86_400);
    expect(digestSchedule().atUtc).toBe('06:00');
  });

  test(
    'queues one job for each slot, however many workers look and however often',
    async () => {
      const schedule = digestSchedule();
      const fire = (moment: string): Promise<boolean> =>
        fireSchedule(worker, schedule, new Date(moment));

      // The moment before the hour still belongs to the slot of the day before.
      expect(await fire('2027-03-02T05:59:59Z')).toBe(true);
      const atTheHour = await Promise.all([
        fire('2027-03-02T06:00:00Z'),
        fire('2027-03-02T06:00:00Z'),
      ]);
      expect(atTheHour.sort()).toEqual([false, true]);
      expect(await fire('2027-03-02T18:00:00Z')).toBe(false);
      expect(await fire('2027-03-03T06:00:05Z')).toBe(true);

      expect(await jobs()).toEqual(
        ['2027-03-01', '2027-03-02', '2027-03-03'].map((day) => ({
          kind: 'application-digest',
          dedupe_key: `application-digest:${day}T06:00:00.000Z`,
          actor_system: 'digest',
        })),
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'a worker that starts again in the day of a slot does not send its digest again',
    async () => {
      await twoSeasons();
      await work([digestSchedule()]);
      await work([digestSchedule()]);

      expect(await jobs()).toHaveLength(1);
      expect(await runs()).toHaveLength(1);
      expect(await messages()).toHaveLength(RECIPIENTS.length);
    },
    LONG_TIMEOUT,
  );
});
