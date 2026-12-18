/**
 * The hardening review H1 (docs/hardening.md, "Hardening review H1"), findings P4-02.1 to P4-02.6 and the
 * invitations to a role of 0061, each as a test of 0063_person_erasure.sql: whose rows a person's export and
 * erasure reach (by address, through a merge, offline writes, invitations), the experience level, the
 * reads of the lifecycle's staff contexts and the daily run's removal of ended invitations. Every row is
 * written as the superuser; staff questions are asked as `app_rw` in a context made by hand, the job's as
 * `worker_rw` in the system context `retention`. Names and addresses are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;
let app: pg.Pool;
let worker: pg.Pool;

async function asAdmin<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, work);
}

async function adminRows<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return asAdmin(async (client) => (await client.query(text, values)).rows as T[]);
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  const [row] = await adminRows<{ value: T }>(text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

/** A context of `person` made for `permission`, held for the organisation. */
function staff(person: string, permission: string): Context {
  return {
    actor: {
      person,
      purpose: permission,
      permissions: [permission],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

const RETENTION: Context = { system: 'retention' };

async function asApp<T>(context: Context, text: string, values: unknown[] = []): Promise<T[]> {
  return withContext(
    app,
    context,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

/** What the database answered to a statement run as `app_rw` in `context`. */
async function answerOf(
  context: Context,
  text: string,
  values: unknown[],
): Promise<{ changed: number } | { code: string | undefined }> {
  try {
    const result = await withContext(app, context, (client) => client.query(text, values));
    return { changed: result.rowCount ?? 0 };
  } catch (error) {
    return { code: (error as { code?: string }).code };
  }
}

async function addPerson(
  givenName: string,
  source: 'self' | 'imported' | 'staff',
  extra: { account?: string; experience?: number; birthDate?: string } = {},
): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source, account_sub, experience_level, birth_date)
     values ($1, 'Example', $2, $3, $4, $5::date)
     returning id::text as value`,
    [givenName, source, extra.account ?? null, extra.experience ?? null, extra.birthDate ?? null],
  );
}

async function addContact(person: string, email: string, verified: boolean): Promise<void> {
  await adminRows(
    `insert into person_contact (person_id, email, verified_at)
     values ($1, $2, case when $3 then now() end)`,
    [person, email, verified],
  );
}

async function addMessage(name: string, email: string): Promise<string> {
  return adminValue<string>(
    `insert into contact_message (submission_id, kind, route, addressed_role, locale, name, email, body)
     values (gen_random_uuid(), 'message', 'general', 'coordinator', 'en', $1, $2,
             'An invented message for the test.')
     returning id::text as value`,
    [name, email],
  );
}

async function addSubscription(email: string): Promise<string> {
  return adminValue<string>(
    `insert into newsletter_subscription (email, source) values ($1, 'box') returning id::text as value`,
    [email],
  );
}

async function addSentMail(recipient: string): Promise<string> {
  return adminValue<string>(
    `insert into email_outbox (id, priority, kind, state, recipient, locale, subject, body_text, sent_at,
                               provider_id)
     values (gen_random_uuid(), 0, 'contact.reply', 'sent', $1, 'en', 'An invented subject',
             'An invented body.', now(), 'provider-1')
     returning id::text as value`,
    [recipient],
  );
}

/** An invitation to Coordinator of the organisation, with its times as intervals from now. */
async function addInvitation(row: {
  invitedBy: string;
  createdAgo: string;
  expiresAgo: string;
  acceptedBy?: string;
  revokedAgo?: string;
  revokedBy?: string;
}): Promise<string> {
  return adminValue<string>(
    `insert into role_invitation (token_hash, address_hash, masked, role, scope_type, invited_by, created_at,
                                  expires_at, accepted_at, accepted_by, assignment_id, revoked_at, revoked_by)
     values (sha256(gen_random_uuid()::text::bytea), sha256(gen_random_uuid()::text::bytea), 'i***@example.org',
             'coordinator', 'org', $1, now() - $2::interval, now() - $3::interval,
             case when $4::uuid is null then null else now() - $2::interval + interval '1 hour' end, $4::uuid,
             case when $4::uuid is null then null else gen_random_uuid() end,
             case when $5::text is null then null else now() - $5::interval end, $6::uuid)
     returning id::text as value`,
    [
      row.invitedBy,
      row.createdAgo,
      row.expiresAgo,
      row.acceptedBy ?? null,
      row.revokedAgo ?? null,
      row.revokedBy ?? null,
    ],
  );
}

async function exportOf(
  actor: string,
  person: string,
): Promise<{ entity: string; item: Record<string, unknown> }[]> {
  return asApp(staff(actor, 'exports.people'), 'select entity, item from lifecycle_export($1)', [
    person,
  ]);
}

function entitiesOf(rows: readonly { entity: string }[]): string[] {
  return [...new Set(rows.map((row) => row.entity))].sort();
}

async function carryOut(): Promise<{ erasure: string; person: string }[]> {
  return withContext(
    worker,
    RETENTION,
    async (client) =>
      (
        await client.query<{ erasure: string; person: string }>(
          'select erasure::text as erasure, person::text as person from erasure_carry_out()',
        )
      ).rows,
  );
}

let actor: string;
let season: string;
// Ana: imported, her address typed but never verified, the same address Bea holds verified.
let ana: string;
// A record of Ana's folded into her by a merge.
let anaRecord: string;
let bea: string;
// Cora: her own verified address, held by nobody else: the control of the rows reached by address.
let cora: string;
// Dan: an account and nothing else; the directory does not hold him.
let dan: string;

let beaMessage: string;
let beaSubscription: string;
let beaMail: string;
let coraMessage: string;
let anaMade: string;
let anaAccepted: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  app = createPool(database.urls.app, 2);
  worker = createPool(database.urls.worker, 2);

  actor = await addPerson('Ilie', 'staff');
  season = await adminValue<string>(
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ('example-h1-erasure', jsonb_build_object('en', 'Example Season'), 'mission', 'Europe/Bucharest',
             'preparation', current_date - 10, current_date + 10, current_date + 60, current_date + 70)
     returning id::text as value`,
  );

  ana = await addPerson('Ana', 'imported', { experience: 3, birthDate: '1990-01-01' });
  await addContact(ana, 'family@example.org', false);
  bea = await addPerson('Bea', 'self', { account: 'sub-bea' });
  await addContact(bea, 'family@example.org', true);
  beaMessage = await addMessage('Bea Other', 'family@example.org');
  beaSubscription = await addSubscription('family@example.org');
  beaMail = await addSentMail('family@example.org');

  anaRecord = await addPerson('Anuta', 'imported', { birthDate: '1990-01-01' });
  await addContact(anaRecord, 'ana.old@example.org', false);
  await adminRows(`update person set merged_into = $1, merged_at = now() where id = $2`, [
    ana,
    anaRecord,
  ]);
  await adminRows(
    `insert into participation (person_id, season_id, church) values ($1, $2, 'Example Church')`,
    [anaRecord, season],
  );

  await adminRows(
    `insert into sync_write (person_id, key, kind, label, made_at, outcome)
     values ($1, gen_random_uuid(), 'task', 'An invented offline line', now(), 'done')`,
    [ana],
  );
  anaMade = await addInvitation({ invitedBy: ana, createdAgo: '1 day', expiresAgo: '-5 days' });
  anaAccepted = await addInvitation({
    invitedBy: actor,
    createdAgo: '2 days',
    expiresAgo: '-5 days',
    acceptedBy: ana,
  });

  cora = await addPerson('Cora', 'staff');
  await addContact(cora, 'cora@example.org', true);
  coraMessage = await addMessage('Cora Example', 'cora@example.org');

  dan = await addPerson('Dan', 'self', { account: 'sub-dan' });
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await worker.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('the staff contexts of the lifecycle answer only for a person lifecycle_person_shown opens (P4-02.6)', () => {
  test('lifecycle_holdings and lifecycle_export give nothing for a person with only an account', async () => {
    const holdings = (person: string, permission: string) =>
      asApp(staff(actor, permission), 'select entity from lifecycle_holdings($1)', [person]);

    expect(await holdings(dan, 'exports.people')).toEqual([]);
    expect(await holdings(dan, 'seasons.delete_data')).toEqual([]);
    expect(await exportOf(actor, dan)).toEqual([]);
    // The controls: a person of the directory.
    expect((await holdings(ana, 'exports.people')).length).toBeGreaterThan(0);
    expect((await exportOf(actor, ana)).length).toBeGreaterThan(0);
  });

  test('an erasure is not decided and an export not made of such a person', async () => {
    const decide = (person: string) =>
      answerOf(staff(actor, 'seasons.delete_data'), 'insert into erasure (person_id) values ($1)', [
        person,
      ]);
    const make = (person: string) =>
      answerOf(
        staff(actor, 'exports.people'),
        `insert into data_export (person_id, file, entries) values ($1, decode(repeat('00', 22), 'hex'), 1)`,
        [person],
      );

    expect(await decide(dan)).toEqual({ code: '42501' });
    expect(await make(dan)).toEqual({ code: '42501' });
    // The control: the same insert of an export of a person of the directory is taken. It commits; Cora's
    // export goes with her erasure below.
    expect(await make(cora)).toEqual({ changed: 1 });
  });
});

describe("a person's export holds their own rows and only theirs", () => {
  test("P4-02.2: an address the person never verified, held verified by another, reaches none of the other's rows", async () => {
    const rows = await exportOf(actor, ana);
    const entities = entitiesOf(rows);
    expect(entities).not.toContain('contact_message');
    expect(entities).not.toContain('newsletter_subscription');
    expect(entities).not.toContain('email_outbox');
    // The control: a person's own verified address reaches their message.
    const cora_ = await exportOf(actor, cora);
    expect(
      cora_.filter((row) => row.entity === 'contact_message').map((row) => row.item['id']),
    ).toEqual([coraMessage]);
  });

  test('P4-02.3: the offline writes are exported and counted in the group portal', async () => {
    const rows = await exportOf(actor, ana);
    expect(
      rows.filter((row) => row.entity === 'sync_write').map((row) => row.item['label']),
    ).toEqual(['An invented offline line']);
    const holdings = await asApp<{ entity: string; holding: string; rows: number; kept: boolean }>(
      staff(actor, 'seasons.delete_data'),
      'select entity, holding, rows, kept from lifecycle_holdings($1)',
      [ana],
    );
    expect(holdings.find((row) => row.entity === 'sync_write')).toEqual({
      entity: 'sync_write',
      holding: 'portal',
      rows: 1,
      kept: false,
    });
  });

  test('P4-02.4: the records merged into the person are exported as theirs', async () => {
    const rows = await exportOf(actor, ana);
    expect(
      rows
        .filter((row) => row.entity === 'person')
        .map((row) => row.item['id'])
        .sort(),
    ).toEqual([ana, anaRecord].sort());
    expect(
      rows
        .filter((row) => row.entity === 'person_contact')
        .map((row) => row.item['email'])
        .sort(),
    ).toEqual(['ana.old@example.org', 'family@example.org']);
    expect(
      rows.filter((row) => row.entity === 'participation').map((row) => row.item['person_id']),
    ).toEqual([anaRecord]);
  });

  test('0061: the invitations the person made or accepted are exported, without their digests', async () => {
    const rows = (await exportOf(actor, ana)).filter((row) => row.entity === 'role_invitation');
    expect(rows.map((row) => row.item['id']).sort()).toEqual([anaMade, anaAccepted].sort());
    for (const row of rows) {
      expect(row.item).not.toHaveProperty('token_hash');
      expect(row.item).not.toHaveProperty('address_hash');
    }
  });
});

describe('the erasure removes the rows of the named person and of no one else', () => {
  let erased: { erasure: string; person: string }[];

  beforeAll(async () => {
    await adminRows(`insert into erasure (person_id, decided_by) values ($1, $3), ($2, $3)`, [
      ana,
      cora,
      actor,
    ]);
    erased = await carryOut();
  }, LONG_TIMEOUT);

  test('carries out both erasures', () => {
    expect(erased.map((row) => row.person).sort()).toEqual([ana, cora].sort());
  });

  test("P4-02.1: the rows of another person's verified address stay; those of the person's own go", async () => {
    const [left] = await adminRows<{
      message: number;
      subscription: number;
      mail: number;
      cora: number;
    }>(
      `select (select count(*)::integer from contact_message where id = $1) as message,
              (select count(*)::integer from newsletter_subscription where id = $2) as subscription,
              (select count(*)::integer from email_outbox where id = $3) as mail,
              (select count(*)::integer from contact_message where id = $4) as cora`,
      [beaMessage, beaSubscription, beaMail, coraMessage],
    );
    expect(left).toEqual({ message: 1, subscription: 1, mail: 1, cora: 0 });
    expect(
      await adminValue<string>('select email as value from person_contact where person_id = $1', [
        bea,
      ]),
    ).toBe('family@example.org');
  });

  test('P4-02.3: the offline writes go', async () => {
    expect(
      await adminValue<number>(
        'select count(*)::integer as value from sync_write where person_id = $1',
        [ana],
      ),
    ).toBe(0);
  });

  test('P4-02.4: the merged record is left a pseudonym, without its address or its participations', async () => {
    const [record] = await adminRows<Record<string, unknown>>(
      `select given_name, family_name, birth_date, merged_into::text as merged_into,
              (select count(*)::integer from person_contact where person_id = p.id) as contacts,
              (select count(*)::integer from participation where person_id = p.id) as participations
         from person p where id = $1`,
      [anaRecord],
    );
    expect(record).toEqual({
      given_name: 'Erased',
      family_name: 'person',
      birth_date: null,
      merged_into: ana,
      contacts: 0,
      participations: 0,
    });
  });

  test('P4-02.5: every personal column of the person is empty', async () => {
    const [row] = await adminRows<Record<string, unknown>>(
      `select given_name, family_name, birth_date, country, city, region_id, tshirt_size, tshirt_fit,
              experience_level, account_sub
         from person where id = $1`,
      [ana],
    );
    expect(row).toEqual({
      given_name: 'Erased',
      family_name: 'person',
      birth_date: null,
      country: null,
      city: null,
      region_id: null,
      tshirt_size: null,
      tshirt_fit: null,
      experience_level: null,
      account_sub: null,
    });
  });

  test('0061: the invitations the person made or accepted go', async () => {
    expect(
      await adminValue<number>(
        'select count(*)::integer as value from role_invitation where id = any ($1::uuid[])',
        [[anaMade, anaAccepted]],
      ),
    ).toBe(0);
  });

  test('no table but those an erasure keeps holds a row naming the person or their merged record', async () => {
    const columns = await adminRows<{ table: string; column: string }>(
      `select c.conrelid::regclass::text as table, a.attname as column
         from pg_constraint c
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
        where c.contype = 'f' and c.confrelid = 'person'::regclass and cardinality(c.conkey) = 1
          and c.conrelid::regclass::text not in ('person', 'role_assignment', 'data_request', 'erasure')
        order by 1, 2`,
    );
    expect(columns.length).toBeGreaterThan(20);
    const holding: string[] = [];
    await asAdmin(async (client) => {
      for (const { table, column } of columns) {
        const result = await client.query<{ value: number }>(
          `select count(*)::integer as value from ${client.escapeIdentifier(table)}
            where ${client.escapeIdentifier(column)} = any ($1::uuid[])`,
          [[ana, anaRecord]],
        );
        if ((result.rows[0]?.value ?? 0) > 0) holding.push(`${table}.${column}`);
      }
    });
    expect(holding).toEqual([]);
  });
});

describe('the daily run removes the invitations that ended more than 30 days before (0061)', () => {
  test('expired unaccepted and revoked ones past 30 days go; recent, open and accepted ones stay', async () => {
    const inviter = await addPerson('Iosif', 'staff');
    const oldExpired = await addInvitation({
      invitedBy: inviter,
      createdAgo: '50 days',
      expiresAgo: '40 days',
    });
    const oldRevoked = await addInvitation({
      invitedBy: inviter,
      createdAgo: '50 days',
      expiresAgo: '40 days',
      revokedAgo: '45 days',
      revokedBy: inviter,
    });
    const recentExpired = await addInvitation({
      invitedBy: inviter,
      createdAgo: '20 days',
      expiresAgo: '10 days',
    });
    const recentRevoked = await addInvitation({
      invitedBy: inviter,
      createdAgo: '20 days',
      expiresAgo: '10 days',
      revokedAgo: '15 days',
      revokedBy: inviter,
    });
    const open = await addInvitation({
      invitedBy: inviter,
      createdAgo: '1 day',
      expiresAgo: '-5 days',
    });
    const accepted = await addInvitation({
      invitedBy: inviter,
      createdAgo: '50 days',
      expiresAgo: '40 days',
      acceptedBy: actor,
    });

    await withContext(worker, RETENTION, (client) =>
      client.query('select * from retention_apply()'),
    );

    const left = await adminRows<{ id: string }>(
      'select id::text as id from role_invitation where invited_by = $1 order by id',
      [inviter],
    );
    expect(left.map((row) => row.id).sort()).toEqual(
      [recentExpired, recentRevoked, open, accepted].sort(),
    );
    expect(left.map((row) => row.id)).not.toContain(oldExpired);
    expect(left.map((row) => row.id)).not.toContain(oldRevoked);
  });
});
