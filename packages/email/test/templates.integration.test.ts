/**
 * The templates against a database (docs/slices/P1-14.md, acceptance tests 15 to 19, 25 and 40): a
 * message prepared and queued in the sender's transaction, under an actor's context or a system's, the
 * levels of the overrides, the store's refusals and the table's checks, the rights on `email_template`, and
 * the order and the suppression of the lane with a message from `sendTemplate`. The database is this file's
 * own; people and seasons are written through the superuser.
 */
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { withClient } from '@platform/db/client';
import { type Context, type Queryable, withContext } from '@platform/db/context';
import { type Locale } from '@platform/i18n';

import { EmailError } from '../src/errors.ts';
import { createSmtpMailer, type Mailer } from '../src/mailer.ts';
import { type QueuedMessage } from '../src/message.ts';
import { claimDue, enqueue, isSuppressed, markFinal, markSent } from '../src/outbox.ts';
import { type Catcher, type CaughtMessage, startCatcher } from '../src/testing/catcher.ts';
import { TEMPLATES, type TemplateKey } from '../src/templates/catalogue.ts';
import {
  prepareMessage,
  renderDefault,
  sendTemplate,
  type TemplateCall,
  type TemplateSettings,
} from '../src/templates/render.ts';
import { resetOverride, saveOverride } from '../src/templates/store.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const UNIQUE_VIOLATION = '23505';
const CHECK_VIOLATION = '23514';

const STAFF = '5eed0014-0000-4000-8000-000000000001';
const SEASON = '5eed0014-0000-4000-8000-000000000101';
const OTHER_SEASON = '5eed0014-0000-4000-8000-000000000102';

const APP_ORIGIN = 'https://app.example.org';
const WEB_ORIGIN = 'https://www.example.org';
const REPLY_TO = 'replies@example.org';

const SETTINGS: TemplateSettings = {
  orgName: 'Example Mission',
  allowedOrigins: [APP_ORIGIN, WEB_ORIGIN],
  replyTo: REPLY_TO,
  appOrigin: APP_ORIGIN,
};

const FROM = { name: 'Example Mission', address: 'missions@example.org' };

let database: MigratedDatabase | undefined;
let appPool: pg.Pool | undefined;
let workerPool: pg.Pool | undefined;
let webPool: pg.Pool | undefined;

function db(): MigratedDatabase {
  if (database === undefined) throw new Error('The migrated database is missing.');
  return database;
}

function app(): pg.Pool {
  if (appPool === undefined) throw new Error('The application pool is missing.');
  return appPool;
}

function worker(): pg.Pool {
  if (workerPool === undefined) throw new Error('The worker pool is missing.');
  return workerPool;
}

function web(): pg.Pool {
  if (webPool === undefined) throw new Error('The public site pool is missing.');
  return webPool;
}

async function admin(text: string, values: unknown[] = []): Promise<pg.QueryResult> {
  return withClient(db().urls.admin, (client) => client.query(text, values));
}

beforeAll(async () => {
  database = await migratedDatabase();
  appPool = new pg.Pool({ connectionString: database.urls.app, max: 4 });
  workerPool = new pg.Pool({ connectionString: database.urls.worker, max: 4 });
  webPool = new pg.Pool({ connectionString: database.urls.web, max: 2 });
  await admin(
    `insert into person (id, given_name, family_name, source) values ($1, 'Staff', 'Example', 'staff')`,
    [STAFF],
  );
  await admin(
    `insert into season (id, slug, name, time_zone) values
       ($1, 'example-season-one', '{"en": "Example Season One"}', 'Europe/Bucharest'),
       ($2, 'example-season-two', '{"en": "Example Season Two"}', 'Europe/Madrid')`,
    [SEASON, OTHER_SEASON],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await appPool?.end();
  await workerPool?.end();
  await webPool?.end();
  await database?.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await admin('delete from email_outbox');
  await admin('delete from email_suppression');
  await admin('delete from email_template');
});

function actorContext(person: string): Context {
  return { actor: { person, permissions: [], regions: [], seasons: [], teams: [] } };
}

function codeOf(error: unknown): string | undefined {
  return (error as { code?: string } | undefined)?.code;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise resolved without an error');
}

function expectEmailError(error: unknown, field?: string): void {
  expect(error).toBeInstanceOf(EmailError);
  expect((error as EmailError).code).toBe('invalid');
  if (field !== undefined) expect((error as EmailError).field).toBe(field);
}

/** An action for the keys that take one, and none for the keys that refuse one. */
function actionFor(key: TemplateKey): { action?: { href: string } } {
  return TEMPLATES[key].action === 'none' ? {} : { action: { href: `${APP_ORIGIN}/applications` } };
}

const ACCEPTED_VALUES = {
  givenName: 'Ana',
  season: 'Example Season One',
  organisation: 'Example Mission',
};

function acceptedCall(
  overrides: Partial<TemplateCall<'application.accepted'>> = {},
): TemplateCall<'application.accepted'> {
  return {
    key: 'application.accepted',
    recipient: 'applicant@example.org',
    locale: 'en',
    values: ACCEPTED_VALUES,
    seasonId: SEASON,
    ...actionFor('application.accepted'),
    ...overrides,
  };
}

interface OutboxRow {
  id: string;
  state: string;
  priority: number;
  kind: string;
  recipient: string;
  locale: string;
  reply_to: string | null;
  subject: string | null;
  body_text: string | null;
  body_html: string | null;
  queued_by_person: string | null;
  queued_by_system: string | null;
}

async function rowById(id: string): Promise<OutboxRow> {
  const result = await admin('select * from email_outbox where id = $1', [id]);
  const row = result.rows[0] as OutboxRow | undefined;
  if (row === undefined) throw new Error(`no outbox row ${id}`);
  return row;
}

async function outboxCount(): Promise<number> {
  const result = await admin('select count(*)::int as n from email_outbox');
  return (result.rows[0] as { n: number }).n;
}

async function templateCount(): Promise<number> {
  const result = await admin('select count(*)::int as n from email_template');
  return (result.rows[0] as { n: number }).n;
}

/** A message prepared as the staff person, in a transaction of its own. */
async function prepared<K extends TemplateKey>(call: TemplateCall<K>): Promise<QueuedMessage> {
  return withContext(app(), actorContext(STAFF), (client) =>
    prepareMessage(client, call, SETTINGS),
  );
}

interface OverrideTexts {
  subject: Record<string, string>;
  heading: Record<string, string>;
  paragraph: Record<string, string>;
}

/** An override of `application.accepted` written through the superuser, which the store does not check. */
async function writeOverride(seasonId: string | null, texts: OverrideTexts): Promise<void> {
  const entry = TEMPLATES['application.accepted'];
  await admin(
    `insert into email_template (key, season_id, subject, preheader, heading, paragraphs, action, updated_by)
     values ('application.accepted', $1, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7)`,
    [
      seasonId,
      JSON.stringify(texts.subject),
      JSON.stringify({ en: 'An override preheader' }),
      JSON.stringify(texts.heading),
      JSON.stringify([texts.paragraph]),
      entry.action === 'none' ? null : JSON.stringify({ en: 'Open' }),
      STAFF,
    ],
  );
}

describe('sendTemplate in the sender transaction (acceptance 15)', () => {
  test('as app_rw in an actor context it queues one row that names the actor, with the rendered message', async () => {
    const expected = await prepared(acceptedCall());
    const id = await withContext(app(), actorContext(STAFF), (client) =>
      sendTemplate(client, acceptedCall(), SETTINGS),
    );
    expect(await outboxCount()).toBe(1);
    const row = await rowById(id);
    expect(row.state).toBe('queued');
    expect(row.queued_by_person).toBe(STAFF);
    expect(row.queued_by_system).toBeNull();
    expect(row.kind).toBe('application.accepted');
    expect(row.priority).toBe(0);
    expect(row.recipient).toBe('applicant@example.org');
    expect(row.locale).toBe('en');
    expect(row.reply_to).toBe(REPLY_TO);
    expect(row.subject).toBe(expected.subject);
    expect(row.body_text).toBe(expected.text);
    expect(row.body_html).toBe(expected.html);
  });

  test('when the sender transaction rolls back, no row stays', async () => {
    const failure = new Error('the sender changed its mind');
    const error = await rejection(
      withContext(app(), actorContext(STAFF), async (client) => {
        await sendTemplate(client, acceptedCall(), SETTINGS);
        throw failure;
      }),
    );
    expect(error).toBe(failure);
    expect(await outboxCount()).toBe(0);
  });

  test('a refused value throws before the row and leaves the outbox empty', async () => {
    const error = await rejection(
      withContext(app(), actorContext(STAFF), (client) =>
        sendTemplate(
          client,
          acceptedCall({ values: { ...ACCEPTED_VALUES, givenName: 'A\u0007na' } }),
          SETTINGS,
        ),
      ),
    );
    expectEmailError(error, 'givenName');
    expect(await outboxCount()).toBe(0);
  });
});

describe('sendTemplate under a system context (acceptance 16)', () => {
  test('under digest the row names digest and no person', async () => {
    const id = await withContext(worker(), { system: 'digest' }, (client) =>
      sendTemplate(client, acceptedCall(), SETTINGS),
    );
    const row = await rowById(id);
    expect(row.queued_by_system).toBe('digest');
    expect(row.queued_by_person).toBeNull();
    expect(row.kind).toBe('application.accepted');
  });

  test('under mail-delivery the database refuses the row', async () => {
    const error = await rejection(
      withContext(worker(), { system: 'mail-delivery' }, (client) =>
        sendTemplate(client, acceptedCall(), SETTINGS),
      ),
    );
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await outboxCount()).toBe(0);
  });
});

describe('the levels of the overrides (acceptance 17)', () => {
  const ORG: OverrideTexts = {
    subject: {
      en: 'Organisation words about {season}',
      ro: 'Cuvintele organizației despre {season}',
    },
    heading: { en: 'Organisation heading', ro: 'Titlul organizației' },
    paragraph: { en: 'Organisation paragraph for {givenName}.', ro: 'Paragraful organizației.' },
  };
  const SEASONAL: OverrideTexts = {
    subject: { en: 'Season words about {season}' },
    heading: { en: 'Season heading' },
    paragraph: { en: 'Season paragraph for {givenName}.' },
  };

  test('with neither override the message is the default', async () => {
    const call = acceptedCall();
    const message = await prepared(call);
    // The default is rendered with the call's own action, so the button's address matches too.
    const fallback = renderDefault(
      'application.accepted',
      'en',
      ACCEPTED_VALUES,
      SETTINGS,
      call.action,
    );
    expect(message.subject).toBe(fallback.subject);
    expect(message.text).toBe(fallback.text);
    expect(message.kind).toBe('application.accepted');
  });

  /** The shared subject of the status emails, which an override does not change (the review's ruling 3). */
  function sharedSubject(locale: Locale): string {
    return renderDefault('application.accepted', locale, ACCEPTED_VALUES, SETTINGS).subject;
  }

  test('with an organisation override the message uses its words and the shared subject', async () => {
    await writeOverride(null, ORG);
    const message = await prepared(acceptedCall());
    // The row holds a subject and a preheader; an application key takes the shared ones.
    expect(message.subject).toBe(sharedSubject('en'));
    expect(message.text).not.toContain('An override preheader');
    expect(message.html).not.toContain('An override preheader');
    expect(message.text).toContain('Organisation heading');
    expect(message.text).toContain('Organisation paragraph for Ana.');
    expect(message.html).toContain('Organisation paragraph for Ana.');
  });

  test('with a season override too the message uses the season override', async () => {
    await writeOverride(null, ORG);
    await writeOverride(SEASON, SEASONAL);
    const message = await prepared(acceptedCall());
    expect(message.text).toContain('Season heading');
    expect(message.text).toContain('Season paragraph for Ana.');
    expect(message.text).not.toContain('Organisation paragraph');
  });

  test('the season override of another season is not used', async () => {
    await writeOverride(null, ORG);
    await writeOverride(OTHER_SEASON, SEASONAL);
    const message = await prepared(acceptedCall());
    expect(message.text).toContain('Organisation paragraph for Ana.');
    expect(message.text).not.toContain('Season paragraph');
  });

  test('with an override lacking Romanian a Romanian recipient gets that override in English', async () => {
    await writeOverride(null, {
      subject: { en: 'English only words about {season}' },
      heading: { en: 'English only heading' },
      paragraph: { en: 'English only paragraph for {givenName}.' },
    });
    const message = await prepared(acceptedCall({ locale: 'ro' }));
    const romanianDefault = renderDefault('application.accepted', 'ro', ACCEPTED_VALUES, SETTINGS);
    expect(message.text).toContain('English only heading');
    expect(message.text).toContain('English only paragraph for Ana.');
    expect(message.text).not.toBe(romanianDefault.text);
    expect(message.subject).toBe(sharedSubject('ro'));
    expect(message.locale).toBe('ro');
  });

  test('a Romanian recipient gets the Romanian text of an override that has one', async () => {
    await writeOverride(null, ORG);
    const message = await prepared(acceptedCall({ locale: 'ro' }));
    expect(message.text).toContain('Titlul organizației');
    expect(message.text).toContain('Paragraful organizației.');
  });
});

describe('the store and the table (acceptance 18)', () => {
  function overrideInput(key: TemplateKey, seasonId: string | null, expected?: Date) {
    return {
      key,
      seasonId,
      // The six application keys take the shared subject and preheader (the review's ruling 3).
      ...(TEMPLATES[key].sharedSubject
        ? {}
        : {
            subject: { en: `Stored words about {season}` },
            preheader: { en: 'Stored preheader' },
          }),
      heading: { en: 'Stored heading' },
      paragraphs: [{ en: 'Stored paragraph.' }],
      ...(TEMPLATES[key].action === 'none' ? {} : { action: { en: 'Open' } }),
      personId: STAFF,
      ...(expected === undefined ? {} : { expected }),
    };
  }

  async function save(key: TemplateKey, seasonId: string | null, expected?: Date) {
    return withContext(app(), actorContext(STAFF), (client) =>
      saveOverride(client, overrideInput(key, seasonId, expected)),
    );
  }

  test('saveOverride refuses a key that is not editable at the key', async () => {
    expect(TEMPLATES['role.waiting'].editable).toBe(false);
    const error = await rejection(save('role.waiting', null));
    expectEmailError(error, 'key');
    expect(await templateCount()).toBe(0);
  });

  test('saveOverride refuses a season override of a key that is not season-bound at seasonId, before the editable check', async () => {
    // No editable key is unbound to a season, so the key here is neither (the review's ruling 8).
    expect(TEMPLATES['role.waiting'].seasonBound).toBe(false);
    const error = await rejection(save('role.waiting', SEASON));
    expectEmailError(error, 'seasonId');
    expect(await templateCount()).toBe(0);
  });

  test('saveOverride stores no subject and no preheader for an application key', async () => {
    const saved = await save('application.accepted', null);
    expect(saved.subject).toBeUndefined();
    expect(saved.preheader).toBeUndefined();
    const rows = await admin('select subject, preheader from email_template');
    expect(rows.rows).toEqual([{ subject: null, preheader: null }]);
  });

  test.each(['subject', 'preheader'] as const)(
    'saveOverride refuses a %s given for an application key',
    async (part) => {
      const error = await rejection(
        withContext(app(), actorContext(STAFF), (client) =>
          saveOverride(client, {
            ...overrideInput('application.accepted', null),
            [part]: { en: 'Words about {season}' },
          }),
        ),
      );
      expectEmailError(error, part);
      expect(await templateCount()).toBe(0);
    },
  );

  test('saveOverride writes a season override of a season-bound editable key', async () => {
    expect(TEMPLATES['application.accepted'].seasonBound).toBe(true);
    const saved = await save('application.accepted', SEASON);
    expect(saved.seasonId).toBe(SEASON);
    expect(saved.updatedAt).toBeInstanceOf(Date);
    const rows = await admin('select key, season_id, updated_by from email_template');
    expect(rows.rows).toEqual([
      { key: 'application.accepted', season_id: SEASON, updated_by: STAFF },
    ]);
  });

  test('saveOverride refuses a stale expected and takes a current one', async () => {
    const first = await save('application.accepted', null);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = await save('application.accepted', null, first.updatedAt);
    expect(second.updatedAt.getTime()).toBeGreaterThanOrEqual(first.updatedAt.getTime());
    const stale = await rejection(save('application.accepted', null, first.updatedAt));
    expectEmailError(stale, 'stale');
    const old = await rejection(
      save('application.accepted', null, new Date('2026-01-01T00:00:00Z')),
    );
    expectEmailError(old, 'stale');
    expect(await templateCount()).toBe(1);
  });

  test('resetOverride returns the key to its default', async () => {
    const saved = await save('application.accepted', null);
    const overridden = await prepared(acceptedCall());
    expect(overridden.text).toContain('Stored paragraph.');
    await withContext(app(), actorContext(STAFF), (client) =>
      resetOverride(client, {
        key: 'application.accepted',
        seasonId: null,
        expected: saved.updatedAt,
      }),
    );
    expect(await templateCount()).toBe(0);
    const message = await prepared(acceptedCall());
    const fallback = renderDefault('application.accepted', 'en', ACCEPTED_VALUES, SETTINGS);
    expect(message.subject).toBe(fallback.subject);
    expect(message.text).not.toContain('Stored paragraph.');
  });

  const INSERT = `insert into email_template (key, season_id, subject, heading, paragraphs, updated_by)
                  values ($1, $2, '{"en": "S"}', '{"en": "H"}', $3::jsonb, $4)`;
  const ONE_PARAGRAPH = JSON.stringify([{ en: 'P' }]);

  test('the table refuses two rows for one key and no season', async () => {
    await admin(INSERT, ['application.accepted', null, ONE_PARAGRAPH, STAFF]);
    const error = await rejection(
      admin(INSERT, ['application.accepted', null, ONE_PARAGRAPH, STAFF]),
    );
    expect(codeOf(error)).toBe(UNIQUE_VIOLATION);
    await admin(INSERT, ['application.accepted', SEASON, ONE_PARAGRAPH, STAFF]);
    expect(await templateCount()).toBe(2);
  });

  test('the table refuses paragraphs of 9 entries and takes 8', async () => {
    const nine = JSON.stringify(Array.from({ length: 9 }, () => ({ en: 'P' })));
    const eight = JSON.stringify(Array.from({ length: 8 }, () => ({ en: 'P' })));
    const error = await rejection(admin(INSERT, ['application.accepted', null, nine, STAFF]));
    expect(codeOf(error)).toBe(CHECK_VIOLATION);
    await admin(INSERT, ['application.accepted', null, eight, STAFF]);
    expect(await templateCount()).toBe(1);
  });

  test.each([
    'Application.Accepted',
    'application',
    'application..accepted',
    'application.accepted ',
  ])('the table refuses the key %j', async (key) => {
    const error = await rejection(admin(INSERT, [key, null, ONE_PARAGRAPH, STAFF]));
    expect(codeOf(error)).toBe(CHECK_VIOLATION);
    expect(await templateCount()).toBe(0);
  });
});

describe('the rights on email_template (acceptance 19)', () => {
  async function tablePrivilege(role: string, privilege: string): Promise<boolean> {
    const result = await admin(`select has_table_privilege($1, 'email_template', $2) as held`, [
      role,
      privilege,
    ]);
    return (result.rows[0] as { held: boolean }).held;
  }

  async function columnPrivilege(
    role: string,
    column: string,
    privilege: string,
  ): Promise<boolean> {
    const result = await admin(
      `select has_column_privilege($1, 'email_template', $2, $3) as held`,
      [role, column, privilege],
    );
    return (result.rows[0] as { held: boolean }).held;
  }

  const COLUMNS = [
    'id',
    'key',
    'season_id',
    'subject',
    'preheader',
    'heading',
    'paragraphs',
    'action',
    'updated_by',
    'updated_at',
  ];
  const INSERTABLE = [
    'key',
    'season_id',
    'subject',
    'preheader',
    'heading',
    'paragraphs',
    'action',
    'updated_by',
  ];
  const UPDATABLE = [
    'subject',
    'preheader',
    'heading',
    'paragraphs',
    'action',
    'updated_by',
    'updated_at',
  ];

  test('app_rw holds select and delete on the table, and nothing else on the whole table', async () => {
    expect(await tablePrivilege('app_rw', 'SELECT')).toBe(true);
    expect(await tablePrivilege('app_rw', 'DELETE')).toBe(true);
    for (const privilege of ['INSERT', 'UPDATE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
      expect({ privilege, held: await tablePrivilege('app_rw', privilege) }).toEqual({
        privilege,
        held: false,
      });
    }
  });

  test('app_rw inserts and updates the listed columns and no other', async () => {
    for (const column of COLUMNS) {
      expect({ column, held: await columnPrivilege('app_rw', column, 'INSERT') }).toEqual({
        column,
        held: INSERTABLE.includes(column),
      });
      expect({ column, held: await columnPrivilege('app_rw', column, 'UPDATE') }).toEqual({
        column,
        held: UPDATABLE.includes(column),
      });
    }
  });

  test('app_rw is refused an insert that names the id and an update of the key', async () => {
    const insertId = await rejection(
      withContext(app(), actorContext(STAFF), (client) =>
        client.query(
          `insert into email_template (id, key, subject, heading, paragraphs, updated_by)
           values (gen_random_uuid(), 'application.accepted', '{"en": "S"}', '{"en": "H"}', '[{"en": "P"}]', $1)`,
          [STAFF],
        ),
      ),
    );
    expect(codeOf(insertId)).toBe(INSUFFICIENT_PRIVILEGE);
    await admin(
      `insert into email_template (key, subject, heading, paragraphs, updated_by)
       values ('application.accepted', '{"en": "S"}', '{"en": "H"}', '[{"en": "P"}]', $1)`,
      [STAFF],
    );
    const updateKey = await rejection(
      withContext(app(), actorContext(STAFF), (client) =>
        client.query(`update email_template set key = 'application.declined'`),
      ),
    );
    expect(codeOf(updateKey)).toBe(INSUFFICIENT_PRIVILEGE);
    const rows = await admin('select key from email_template');
    expect(rows.rows).toEqual([{ key: 'application.accepted' }]);
  });

  test('app_rw reads, writes by column and deletes a row', async () => {
    await withContext(app(), actorContext(STAFF), async (client) => {
      await client.query(
        `insert into email_template (key, subject, heading, paragraphs, updated_by)
         values ('application.accepted', '{"en": "S"}', '{"en": "H"}', '[{"en": "P"}]', $1)`,
        [STAFF],
      );
      await client.query(`update email_template set heading = '{"en": "Other"}'`);
    });
    const read = await withContext(app(), actorContext(STAFF), (client) =>
      client.query<{ heading: unknown }>('select heading from email_template'),
    );
    expect(read.rows).toEqual([{ heading: { en: 'Other' } }]);
    await withContext(app(), actorContext(STAFF), (client) =>
      client.query('delete from email_template'),
    );
    expect(await templateCount()).toBe(0);
  });

  test('worker_rw reads the table and writes nothing', async () => {
    await admin(
      `insert into email_template (key, subject, heading, paragraphs, updated_by)
       values ('application.accepted', '{"en": "S"}', '{"en": "H"}', '[{"en": "P"}]', $1)`,
      [STAFF],
    );
    const read = await worker().query<{ key: string }>('select key from email_template');
    expect(read.rows).toEqual([{ key: 'application.accepted' }]);
    const write = await rejection(worker().query('delete from email_template'));
    expect(codeOf(write)).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await templateCount()).toBe(1);
  });

  test('web_ro cannot read the table', async () => {
    const error = await rejection(web().query('select key from email_template'));
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
    for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
      expect({ privilege, held: await tablePrivilege('web_ro', privilege) }).toEqual({
        privilege,
        held: false,
      });
    }
  });
});

// What this checks is the outbox's lane statements (claim, suppression, outcome) with a message from
// `sendTemplate`, run in the order the worker's lane runs them; the worker's lane itself is P0-08's test
// (apps/worker/src/mail/lane.integration.test.ts).
describe("the outbox's lane statements with a message from sendTemplate (acceptance 25)", () => {
  let catcher: Catcher | undefined;
  let mailer: Mailer | undefined;

  beforeAll(async () => {
    catcher = await startCatcher();
    mailer = createSmtpMailer({ host: '127.0.0.1', port: catcher.port, secure: false });
  });

  afterAll(async () => {
    await mailer?.close();
    await catcher?.close();
  });

  function caught(): Catcher {
    if (catcher === undefined) throw new Error('The catcher is missing.');
    return catcher;
  }

  function sender(): Mailer {
    if (mailer === undefined) throw new Error('The mailer is missing.');
    return mailer;
  }

  /**
   * One step with room for one message, made of the outbox's own lane statements in the order the worker's
   * lane runs them (apps/worker/src/mail/lane.ts): claim under `mail-delivery`, check the suppression list,
   * send to the catcher, write the outcome. It is not the worker's lane, which lives in an app this package
   * does not import.
   */
  async function outboxStepWithRoomForOne(now: Date): Promise<string | undefined> {
    const claimed = await withContext(worker(), { system: 'mail-delivery' }, (client) =>
      claimDue(client, 1, now),
    );
    expect(claimed.length).toBeLessThanOrEqual(1);
    const [row] = claimed;
    if (row === undefined) return undefined;
    const suppressed = await withContext(worker(), { system: 'mail-delivery' }, async (client) => {
      if (!(await isSuppressed(client, row.recipient))) return false;
      await markFinal(client, row.id, 'suppressed');
      return true;
    });
    if (suppressed) return row.id;
    const result = await sender().send({
      id: row.id,
      from: FROM,
      to: row.recipient,
      ...(row.replyTo === undefined ? {} : { replyTo: row.replyTo }),
      subject: row.subject,
      text: row.text,
      html: row.html,
    });
    if (result.outcome !== 'sent') throw new Error(`the catcher did not take the message`);
    await withContext(worker(), { system: 'mail-delivery' }, (client) =>
      markSent(client, row.id, result.providerId, now),
    );
    return row.id;
  }

  function autoSubmitted(message: CaughtMessage): string | undefined {
    return message.headers.find((header) => header.key === 'auto-submitted')?.value;
  }

  test("the outbox's statements in a lane step with room for one send a transactional message queued after a digest first, and both carry Auto-Submitted", async () => {
    const before = caught().messages().length;
    const digestId = await withContext(worker(), { system: 'digest' }, (client) =>
      enqueue(client, {
        priority: 'digest',
        kind: 'notice.application_digest',
        recipient: 'staff@example.org',
        locale: 'en',
        subject: 'A digest subject',
        text: 'A digest text.',
        html: '<p>A digest text.</p>',
      }),
    );
    const templateId = await withContext(app(), actorContext(STAFF), (client) =>
      sendTemplate(client, acceptedCall(), SETTINGS),
    );
    const now = new Date(Date.now() + 60_000);

    expect(await outboxStepWithRoomForOne(now)).toBe(templateId);
    expect((await rowById(templateId)).state).toBe('sent');
    expect((await rowById(digestId)).state).toBe('queued');
    const [first] = (await caught().waitFor(before + 1)).slice(before);
    expect(first?.envelope.to).toEqual(['applicant@example.org']);

    expect(await outboxStepWithRoomForOne(now)).toBe(digestId);
    expect((await rowById(digestId)).state).toBe('sent');
    const [, second] = (await caught().waitFor(before + 2)).slice(before);
    expect(second?.envelope.to).toEqual(['staff@example.org']);

    if (first === undefined || second === undefined) throw new Error('two messages were expected');
    expect(autoSubmitted(first)).toBe('auto-generated');
    expect(autoSubmitted(second)).toBe('auto-generated');
    expect(first.subject).toBe((await prepared(acceptedCall())).subject);
  });

  test("the outbox's statements in a lane step leave a message to a suppressed address queued by sendTemplate suppressed and unsent", async () => {
    await admin(
      `insert into email_suppression (address, reason, source) values ('gone@example.org', 'hard_bounce', 'smtp')`,
    );
    const before = caught().messages().length;
    const id = await withContext(app(), actorContext(STAFF), (client) =>
      sendTemplate(client, acceptedCall({ recipient: 'gone@example.org' }), SETTINGS),
    );
    expect(await outboxStepWithRoomForOne(new Date(Date.now() + 60_000))).toBe(id);
    const row = await rowById(id);
    expect(row.state).toBe('suppressed');
    expect(row.subject).toBeNull();
    expect(row.body_text).toBeNull();
    expect(caught().messages().length).toBe(before);
  });
});

describe('no message to a C3 address (acceptance 40)', () => {
  const GUARDIAN_VALUES = {
    guardianName: 'Guardian Example',
    applicantName: 'Applicant Example',
    season: 'Example Season One',
    organisation: 'Example Mission',
  };

  function guardianCall(): TemplateCall<'guardian.consent_request'> {
    return {
      key: 'guardian.consent_request',
      recipient: 'guardian@example.org',
      locale: 'en',
      values: GUARDIAN_VALUES,
      seasonId: SEASON,
      ...actionFor('guardian.consent_request'),
    };
  }

  /** A client that counts the statements it is given and answers each with no row. */
  function countingClient(): { client: Queryable; statements: () => number } {
    let count = 0;
    return {
      client: {
        query: () => {
          count += 1;
          return Promise.resolve({ rows: [], rowCount: 0 });
        },
      },
      statements: () => count,
    };
  }

  test('the entry is marked as going to a C3 address', () => {
    expect(TEMPLATES['guardian.consent_request'].recipient).toBe('C3');
  });

  test('prepareMessage refuses it before any statement', async () => {
    const counting = countingClient();
    const error = await rejection(prepareMessage(counting.client, guardianCall(), SETTINGS));
    expectEmailError(error, 'recipient');
    expect(counting.statements()).toBe(0);
  });

  test('sendTemplate refuses it before any statement', async () => {
    const counting = countingClient();
    const error = await rejection(sendTemplate(counting.client, guardianCall(), SETTINGS));
    expectEmailError(error, 'recipient');
    expect(counting.statements()).toBe(0);
  });

  test('sendTemplate in a real transaction queues no row', async () => {
    const error = await rejection(
      withContext(app(), actorContext(STAFF), (client) =>
        sendTemplate(client, guardianCall(), SETTINGS),
      ),
    );
    expectEmailError(error, 'recipient');
    expect(await outboxCount()).toBe(0);
  });

  test.each(['en', 'ro', 'es'] as Locale[])('renderDefault renders it in %s', (locale) => {
    const message = renderDefault('guardian.consent_request', locale, GUARDIAN_VALUES, SETTINGS);
    expect(message.kind).toBe('guardian.consent_request');
    expect(message.locale).toBe(locale);
    expect(message.subject.length).toBeGreaterThan(0);
    expect(message.text).toContain('Applicant Example');
  });
});
