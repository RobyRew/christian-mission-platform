/**
 * The state of the email that carried a guardian's link (docs/slices/P1-12.md, part 3, ruling 47; the
 * migration 0030_applying.sql): `guardian_request_mailed` names the message of a live request,
 * once and under `guardian-consent` alone; `application_guardian_mail` answers the person of the application,
 * in a context of their own, with the state of the latest request's message and nothing else;
 * `guardian_consent_request_guard` lets a request change in three ways and no other; and the rights of
 * `app_rw` on the outbox are those it had. Then what `readOwnApplication` makes of it: `guardian.request.mail`
 * and `guardian.canAsk`, which is held against what `requestGuardianConsent` answers for the same
 * application, with the limit that closes it, and `guardian.refused`, a no whoever recorded it (ruling 75).
 *
 * The messages are queued by the module itself and moved by the statements of the worker's lane
 * (packages/email/src/outbox.ts) and of bounce handling (packages/email/src/events.ts), as `worker_rw` under
 * their own system contexts. A request of an earlier day is written through the superuser: no statement
 * changes when a request was made.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { Client } from '../../db/src/client.ts';
import { withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { applyMailEvent } from '../../email/src/events.ts';
import {
  claimDue,
  type FinalState,
  markFinal,
  markRetry,
  markSent,
  release,
} from '../../email/src/outbox.ts';
import { type OwnView, readOwnApplication } from '../src/application.ts';
import { ApplyError } from '../src/errors.ts';
import {
  confirmGuardianConsent,
  recordGuardianConsent,
  requestGuardianConsent,
} from '../src/guardian.ts';
import { newGuardianToken } from '../src/token.ts';
import {
  ADDRESS_SECRET,
  CHECK_VIOLATION,
  type Capture,
  INSUFFICIENT_PRIVILEGE,
  LONG_TIMEOUT,
  SEALED_TABLES,
  type World,
  adminCount,
  adminRow,
  adminRows,
  asAdmin,
  asApp,
  asAppWithoutContext,
  asOwner,
  captureOutput,
  databaseRefusalOf,
  everythingIn,
  insertApplication,
  insertSealed,
  madeFor,
  makeWorld,
  markSubmitted,
  newAddress,
  openSeason,
  own,
  seedPerson,
  sendSettings,
  yearsBefore,
} from './support.ts';

const GUARDIAN_CONSENT: Context = { system: 'guardian-consent' };
const GUARD = 'guardian_consent_request_guard';
const INVALID_PARAMETER = '22023';

let world: World;
let season: { id: string; startsOn: string; definition: string };

beforeAll(async () => {
  world = await makeWorld();
  season = await openSeason(world);
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// The applications, their requests and their messages
// ---------------------------------------------------------------------------------------------------------

interface Applicant {
  person: string;
  application: string;
  guardianEmail: string;
}

/** An application of a person of `age` on the season's first day, sent unless `sent` is false. */
async function applicant(
  options: { age?: number; sent?: boolean; guardian?: 'email' | 'phone' | 'none' } = {},
): Promise<Applicant> {
  const person = await seedPerson(world, { givenName: 'Ilinca', email: newAddress('applicant') });
  const birthDate = await yearsBefore(world, season.startsOn, options.age ?? 15);
  const application = await insertApplication(world, {
    season: season.id,
    person,
    definition: season.definition,
    core: { givenName: 'Ilinca', familyName: 'Example', birthDate },
  });
  const guardianEmail = newAddress('guardian');
  const guardian = options.guardian ?? 'email';
  if (guardian !== 'none') {
    await insertSealed(
      world,
      SEALED_TABLES.guardian,
      application,
      {
        name: 'Example Guardian',
        relationship: 'parent',
        locale: 'ro',
        ...(guardian === 'email' ? { email: guardianEmail } : { phone: '+40712345678' }),
      },
      { part: 'details', complete: true },
    );
  }
  if (options.sent !== false) await markSubmitted(world, application);
  return { person, application, guardianEmail };
}

/** Moves an application through the superuser, as staff's decision or the person's own would. */
async function moveTo(application: string, status: string): Promise<void> {
  const moved = await adminRows(
    world,
    `update application
        set status = $2, version = version + 1,
            withdrawn_at = case when $2 = 'withdrawn' then now() else withdrawn_at end
      where id = $1 returning id`,
    [application, status],
  );
  expect(moved).toHaveLength(1);
}

/** `requestGuardianConsent` as `app` calls it: in a transaction of its own under `guardian-consent`. */
function ask(
  of: Applicant,
  settings: ReturnType<typeof sendSettings> = sendSettings(),
): Promise<'issued' | 'no-email' | 'not-sent'> {
  return asApp(world, GUARDIAN_CONSENT, (client) =>
    requestGuardianConsent(client, world.ring, {
      person: of.person,
      application: of.application,
      settings,
    }),
  );
}

interface RequestRow extends Record<string, unknown> {
  id: string;
  outbox_id: string | null;
  used_at: Date | null;
  superseded_at: Date | null;
}

/** The requests of an application, the latest first. */
function requestsOf(application: string): Promise<RequestRow[]> {
  return adminRows<RequestRow>(
    world,
    `select id::text as id, outbox_id::text as outbox_id, used_at, superseded_at
       from guardian_consent_request where application_id = $1 order by created_at desc, id desc`,
    [application],
  );
}

/** The id of the message the application's latest request names; fails when it names none. */
async function messageOf(application: string): Promise<string> {
  const [latest] = await requestsOf(application);
  const id = latest?.outbox_id;
  if (id === undefined || id === null) throw new Error('the latest request names no message');
  return id;
}

/**
 * A request issued for a token of the test's own, with no message named: what the module leaves between its
 * two statements. Returns the token's digest.
 */
async function issued(of: Applicant): Promise<Buffer> {
  const hash = Buffer.from(newGuardianToken().hash);
  const answer = await asApp(world, GUARDIAN_CONSENT, async (client) => {
    const { rows } = await client.query<{ answer: string }>(
      `select guardian_request_issue($1, $2, $3, 'ro') as answer`,
      [of.application, of.person, hash],
    );
    return rows[0]?.answer;
  });
  expect(answer).toBe('issued');
  return hash;
}

/** `guardian_request_mailed` on `client`. */
async function mailed(client: Client, hash: Buffer, message: string | null): Promise<boolean> {
  const { rows } = await client.query<{ named: boolean }>(
    `select guardian_request_mailed($1, $2) as named`,
    [hash, message],
  );
  const [row] = rows;
  if (row === undefined) throw new Error('no answer');
  return row.named;
}

/** What `application_guardian_mail` answers on `client`: null when it finds nothing to tell. */
async function mailState(client: Client, application: string): Promise<string | null> {
  const { rows } = await client.query<{ mail: string | null }>(
    `select application_guardian_mail($1) as mail`,
    [application],
  );
  const [row] = rows;
  if (row === undefined) throw new Error('no answer');
  return row.mail;
}

/** The state of the latest request's email, as the applicant's own context reads it. */
function ownMail(of: Applicant): Promise<string | null> {
  return asOwner(world, of.person, (client) => mailState(client, of.application));
}

/** Runs `work` as the worker does, on `worker_rw`, under one of its system contexts. */
function asWorker<T>(system: string, work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(world.database.urls.worker, (client) => withContext(client, { system }, work));
}

/** Claims the message `id` as a step of the lane does; any other claimed row is given back. */
async function claimed(id: string): Promise<void> {
  await asWorker('mail-delivery', async (client) => {
    const others: string[] = [];
    let found = false;
    for (;;) {
      const rows = await claimDue(client, 20, new Date(Date.now() + 1_000));
      if (rows.length === 0) break;
      for (const row of rows) {
        if (row.id === id) found = true;
        else others.push(row.id);
      }
    }
    await release(client, others);
    expect(found).toBe(true);
  });
}

/** The message `id` taken by a mail server, under a provider's id of its own, which it returns. */
async function delivered(id: string): Promise<string> {
  const providerId = `provider-${randomUUID()}`;
  await claimed(id);
  expect(
    await asWorker('mail-delivery', (client) => markSent(client, id, providerId, new Date())),
  ).toBe(true);
  return providerId;
}

async function ended(id: string, state: FinalState): Promise<void> {
  await claimed(id);
  expect(
    await asWorker('mail-delivery', (client) => markFinal(client, id, state, 'smtp-550')),
  ).toBe(true);
}

/** A provider's report of the message it knows as `providerId`. */
async function reported(providerId: string, address: string, kind: 'bounce' | 'complaint') {
  const pool = new pg.Pool({ connectionString: world.database.urls.worker, max: 1 });
  try {
    await applyMailEvent(
      pool,
      {
        ...(kind === 'bounce' ? { kind, bounce: 'hard' as const } : { kind }),
        address,
        providerId,
        source: 'webhook',
      },
      { addressSecret: ADDRESS_SECRET },
    );
  } finally {
    await pool.end();
  }
}

async function stateOfMessage(id: string): Promise<string> {
  return (
    await adminRow<{ state: string }>(world, `select state from email_outbox where id = $1`, [id])
  ).state;
}

function view(of: Applicant): Promise<OwnView> {
  return asOwner(world, of.person, (client) =>
    readOwnApplication(client, world.ring, { person: of.person, application: of.application }),
  );
}

// ---------------------------------------------------------------------------------------------------------
// guardian_request_mailed
// ---------------------------------------------------------------------------------------------------------

describe('0030: guardian_request_mailed', () => {
  test(
    'a request names the message queued with it: requestGuardianConsent leaves the id of its own row of the outbox',
    async () => {
      const minor = await applicant();
      expect(await ask(minor)).toBe('issued');

      const id = await messageOf(minor.application);
      const message = await adminRow<{ kind: string; recipient: string; queued_by_system: string }>(
        world,
        `select kind, recipient, queued_by_system from email_outbox where id = $1`,
        [id],
      );
      expect(message).toEqual({
        kind: 'guardian.consent_request',
        recipient: minor.guardianEmail,
        queued_by_system: 'guardian-consent',
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'under guardian-consent it names the message of a live request once: the second answer is false and the first message stays',
    async () => {
      const minor = await applicant();
      const hash = await issued(minor);
      const first = randomUUID();

      expect(await asApp(world, GUARDIAN_CONSENT, (client) => mailed(client, hash, first))).toBe(
        true,
      );
      expect(
        await asApp(world, GUARDIAN_CONSENT, (client) => mailed(client, hash, randomUUID())),
      ).toBe(false);
      expect(await messageOf(minor.application)).toBe(first);
    },
    LONG_TIMEOUT,
  );

  test(
    'it answers false and changes nothing for an unknown token, a request superseded and one used',
    async () => {
      const name = (hash: Buffer): Promise<boolean> =>
        asApp(world, GUARDIAN_CONSENT, (client) => mailed(client, hash, randomUUID()));
      expect(await name(randomBytes(32))).toBe(false);

      const asked = await applicant();
      const old = await issued(asked);
      const live = await issued(asked);
      expect(await name(old)).toBe(false);
      expect(await name(live)).toBe(true);
      const [latest, superseded] = await requestsOf(asked.application);
      expect(latest?.outbox_id).not.toBeNull();
      expect(superseded?.superseded_at).not.toBeNull();
      expect(superseded?.outbox_id).toBeNull();

      const answered = await applicant();
      const used = await issued(answered);
      expect(
        await asApp(world, GUARDIAN_CONSENT, (client) =>
          confirmGuardianConsent(client, world.ring, {
            tokenHash: new Uint8Array(used),
            outcome: 'declined',
            answers: { photo: false, chat: false },
            locale: 'en',
          }),
        ),
      ).toBe('recorded');
      expect(await name(used)).toBe(false);
      expect((await requestsOf(answered.application))[0]?.outbox_id).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    "it is refused in the applicant's own context, in a permission's, under another job's and with no context",
    async () => {
      const minor = await applicant();
      const hash = await issued(minor);
      const refused = async (work: Promise<unknown>): Promise<void> => {
        expect((await databaseRefusalOf(work)).code).toBe(INSUFFICIENT_PRIVILEGE);
      };
      const name = (client: Client): Promise<boolean> => mailed(client, hash, randomUUID());

      await refused(asOwner(world, minor.person, name));
      await refused(
        asApp(world, madeFor(world.staff, 'applications.record_consent', [season.id]), name),
      );
      await refused(asApp(world, { system: 'digest' }, name));
      await refused(asAppWithoutContext(world, name));
      expect((await requestsOf(minor.application))[0]?.outbox_id).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'a missing message is refused as an argument, and app_rw sets the column by no statement of its own',
    async () => {
      const minor = await applicant();
      const hash = await issued(minor);

      expect(
        (
          await databaseRefusalOf(
            asApp(world, GUARDIAN_CONSENT, (client) => mailed(client, hash, null)),
          )
        ).code,
      ).toBe(INVALID_PARAMETER);
      for (const context of [GUARDIAN_CONSENT, own(minor.person)]) {
        const refusal = await databaseRefusalOf(
          asApp(world, context, (client) =>
            client.query(
              `update guardian_consent_request set outbox_id = $2 where application_id = $1`,
              [minor.application, randomUUID()],
            ),
          ),
        );
        expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
      }
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// application_guardian_mail
// ---------------------------------------------------------------------------------------------------------

describe('0030: application_guardian_mail', () => {
  test(
    'waiting while the lane has the message queued, claimed or put back after a fault; sent once a server took it; still sent after a complaint',
    async () => {
      const minor = await applicant();
      await ask(minor);
      const id = await messageOf(minor.application);
      expect(await stateOfMessage(id)).toBe('queued');
      expect(await ownMail(minor)).toBe('waiting');

      await claimed(id);
      expect(await stateOfMessage(id)).toBe('sending');
      expect(await ownMail(minor)).toBe('waiting');
      await asWorker('mail-delivery', (client) =>
        markRetry(client, id, 'smtp-451', new Date(Date.now() - 1_000)),
      );
      expect(await stateOfMessage(id)).toBe('queued');
      expect(await ownMail(minor)).toBe('waiting');

      const providerId = await delivered(id);
      expect(await ownMail(minor)).toBe('sent');

      await reported(providerId, minor.guardianEmail, 'complaint');
      expect(await stateOfMessage(id)).toBe('complained');
      expect(await ownMail(minor)).toBe('sent');
    },
    LONG_TIMEOUT,
  );

  test.each(['failed', 'suppressed', 'limited', 'bounced'] as const)(
    'undelivered when the lane ends the message as %s',
    async (state) => {
      const minor = await applicant();
      await ask(minor);
      const id = await messageOf(minor.application);

      await ended(id, state);

      expect(await stateOfMessage(id)).toBe(state);
      expect(await ownMail(minor)).toBe('undelivered');
    },
    LONG_TIMEOUT,
  );

  test(
    'undelivered when a message a server took comes back later',
    async () => {
      const minor = await applicant();
      await ask(minor);
      const providerId = await delivered(await messageOf(minor.application));
      expect(await ownMail(minor)).toBe('sent');

      await reported(providerId, minor.guardianEmail, 'bounce');

      expect(await ownMail(minor)).toBe('undelivered');
    },
    LONG_TIMEOUT,
  );

  test(
    'lost when the request names no message, when the row of the outbox is gone, and when the message is of another kind',
    async () => {
      const unnamed = await applicant();
      await issued(unnamed);
      expect(await ownMail(unnamed)).toBe('lost');

      const removed = await applicant();
      await ask(removed);
      const id = await messageOf(removed.application);
      expect(await ownMail(removed)).toBe('waiting');
      await adminRows(world, `delete from email_outbox where id = $1 returning id`, [id]);
      expect(await ownMail(removed)).toBe('lost');

      // A message of another kind, queued: the function says nothing of it, not even that it waits.
      const other = randomUUID();
      await asAdmin(world, (client) =>
        client.query(
          `insert into email_outbox (id, priority, kind, recipient, locale, subject, body_text, body_html)
           values ($1, 0, 'application.received', 'someone@example.org', 'en', 'Example', 'Example', '<p>Example</p>')`,
          [other],
        ),
      );
      const misnamed = await applicant();
      const hash = await issued(misnamed);
      expect(await asApp(world, GUARDIAN_CONSENT, (client) => mailed(client, hash, other))).toBe(
        true,
      );
      expect(await ownMail(misnamed)).toBe('lost');
    },
    LONG_TIMEOUT,
  );

  test(
    'nothing without a request, and the latest request alone speaks: a new one waits though the one before it bounced',
    async () => {
      const minor = await applicant();
      expect(await ownMail(minor)).toBeNull();

      await ask(minor);
      await ended(await messageOf(minor.application), 'bounced');
      expect(await ownMail(minor)).toBe('undelivered');

      await ask(minor);
      expect(await requestsOf(minor.application)).toHaveLength(2);
      expect(await ownMail(minor)).toBe('waiting');

      await delivered(await messageOf(minor.application));
      expect(await ownMail(minor)).toBe('sent');
    },
    LONG_TIMEOUT,
  );

  test(
    "nothing for another person, in a context made for a permission (the person's own included), under a job and with no context",
    async () => {
      const minor = await applicant();
      const neighbour = await applicant();
      await ask(minor);
      await ask(neighbour);
      await ended(await messageOf(neighbour.application), 'failed');
      const read = (client: Client): Promise<string | null> => mailState(client, minor.application);

      // The control: the same call in the person's own context finds the state.
      expect(await asOwner(world, minor.person, read)).toBe('waiting');

      expect(await asOwner(world, neighbour.person, read)).toBeNull();
      expect(
        await asApp(world, madeFor(minor.person, 'applications.read', [season.id]), read),
      ).toBeNull();
      expect(
        await asApp(world, madeFor(world.staff, 'applications.decide', [season.id]), read),
      ).toBeNull();
      for (const system of ['guardian-consent', 'mail-delivery', 'digest']) {
        expect(await asApp(world, { system }, read)).toBeNull();
      }
      expect(await asAppWithoutContext(world, read)).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The guard of a request
// ---------------------------------------------------------------------------------------------------------

describe('0030: what a request may change', () => {
  /** A statement on the request `id`, run by the superuser: the guard fires for every role. */
  function change(id: string, set: string, values: unknown[] = []): Promise<unknown> {
    return asAdmin(world, (client) =>
      client.query(`update guardian_consent_request set ${set} where id = $1`, [id, ...values]),
    );
  }

  async function refused(work: Promise<unknown>): Promise<void> {
    const refusal = await databaseRefusalOf(work);
    expect({ code: refusal.code, constraint: refusal.constraint }).toEqual({
      code: CHECK_VIOLATION,
      constraint: GUARD,
    });
  }

  async function liveRequest(): Promise<string> {
    const minor = await applicant();
    await issued(minor);
    const [latest] = await requestsOf(minor.application);
    if (latest === undefined) throw new Error('no request');
    return latest.id;
  }

  async function row(id: string): Promise<Record<string, unknown>> {
    return adminRow(
      world,
      `select to_jsonb(r) as row from guardian_consent_request r where id = $1`,
      [id],
    );
  }

  test(
    'the message is given once: another, the same again and none at all are refused, and the row stays',
    async () => {
      const id = await liveRequest();
      const message = randomUUID();
      await change(id, 'outbox_id = $2', [message]);
      const before = await row(id);

      await refused(change(id, 'outbox_id = $2', [randomUUID()]));
      await refused(change(id, 'outbox_id = $2', [message]));
      await refused(change(id, 'outbox_id = null'));
      expect(await row(id)).toEqual(before);
    },
    LONG_TIMEOUT,
  );

  test(
    'the message comes alone: with a later end, another language, a supersede or a use in the same statement it is refused',
    async () => {
      const id = await liveRequest();
      const before = await row(id);
      for (const also of [
        `expires_at = expires_at + interval '1 day'`,
        `locale = 'es'`,
        'superseded_at = now()',
        `used_at = now(), outcome = 'given'`,
      ]) {
        await refused(change(id, `outbox_id = gen_random_uuid(), ${also}`));
      }
      expect(await row(id)).toEqual(before);
    },
    LONG_TIMEOUT,
  );

  test(
    'a request superseded or used is given no message, and is not changed a second time',
    async () => {
      const superseded = await liveRequest();
      await change(superseded, 'superseded_at = now()');
      const used = await liveRequest();
      await change(used, `used_at = now(), outcome = 'given'`);

      for (const id of [superseded, used]) {
        await refused(change(id, 'outbox_id = gen_random_uuid()'));
        await refused(change(id, 'superseded_at = now()'));
      }
      await refused(change(used, `outcome = 'declined'`));
    },
    LONG_TIMEOUT,
  );

  test(
    'with its message named, a request is still superseded once or used once with its outcome, and nothing else of it changes',
    async () => {
      const [superseded, used] = [await liveRequest(), await liveRequest()];
      for (const id of [superseded, used]) await change(id, 'outbox_id = gen_random_uuid()');

      await refused(change(used, `expires_at = expires_at + interval '1 day'`));
      await refused(change(used, `token_hash = decode(repeat('00', 32), 'hex')`));
      await refused(change(used, `used_at = now(), outcome = 'given', superseded_at = now()`));

      await change(superseded, 'superseded_at = now()');
      await change(used, `used_at = now(), outcome = 'declined'`);
      expect(await row(superseded)).toMatchObject({
        row: { superseded_at: expect.any(String) as string, used_at: null },
      });
      expect(await row(used)).toMatchObject({
        row: { used_at: expect.any(String) as string, outcome: 'declined' },
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'a request is neither deleted nor truncated outside the retention job',
    async () => {
      const id = await liveRequest();
      await refused(
        asAdmin(world, (client) =>
          client.query(`delete from guardian_consent_request where id = $1`, [id]),
        ),
      );
      await refused(
        asAdmin(world, (client) => client.query(`truncate guardian_consent_request cascade`)),
      );
      expect((await row(id))['row']).toBeDefined();
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The rights
// ---------------------------------------------------------------------------------------------------------

describe('0030: the rights on the outbox and on the requests', () => {
  test('app_rw queues a message and nothing more: its column rights and its one policy on the outbox are those of 0010, 0022 and 0085', async () => {
    const rights = await adminRows<{ privilege_type: string; column_name: string }>(
      world,
      `select privilege_type, column_name from information_schema.column_privileges
        where table_schema = 'public' and table_name = 'email_outbox' and grantee = 'app_rw'
        order by privilege_type, column_name`,
    );
    expect(new Set(rights.map((right) => right.privilege_type))).toEqual(new Set(['INSERT']));
    expect(rights.map((right) => right.column_name)).toEqual(
      [
        'id',
        'priority',
        'kind',
        'recipient',
        'locale',
        'reply_to',
        'subject',
        'body_text',
        'body_html',
        'list_unsubscribe',
        'recipient_class',
        'recipient_key',
        'act',
      ].sort(),
    );
    const policies = await adminRows<{ name: string; roles: string; command: string }>(
      world,
      `select policyname as name, array_to_string(roles, ',') as roles, cmd as command
         from pg_policies where schemaname = 'public' and tablename = 'email_outbox'
        order by policyname`,
    );
    expect(policies.filter((policy) => policy.roles.includes('public'))).toEqual([]);
    expect(
      policies.filter((policy) => policy.roles.includes('app_rw')).map((policy) => policy.name),
    ).toEqual(['email_outbox_queue']);
    expect(policies.find((policy) => policy.name === 'email_outbox_guardian_state')).toEqual({
      name: 'email_outbox_guardian_state',
      roles: 'migrator',
      command: 'SELECT',
    });
  });

  test(
    'app_rw reads, changes and deletes no row of the outbox in any context, its own message included',
    async () => {
      const minor = await applicant();
      await ask(minor);
      const id = await messageOf(minor.application);
      for (const context of [own(minor.person), GUARDIAN_CONSENT, { system: 'mail-delivery' }]) {
        for (const statement of [
          `select state from email_outbox where id = $1`,
          `update email_outbox set state = 'failed' where id = $1`,
          `delete from email_outbox where id = $1`,
        ]) {
          const refusal = await databaseRefusalOf(
            asApp(world, context, (client) => client.query(statement, [id])),
          );
          expect(refusal.code, statement).toBe(INSUFFICIENT_PRIVILEGE);
        }
      }
      expect(await stateOfMessage(id)).toBe('queued');
    },
    LONG_TIMEOUT,
  );

  test(
    "the owner of the functions reads the guardian's messages of the outbox and those of an application (0031), and no other",
    async () => {
      const minor = await applicant();
      await ask(minor);
      const other = randomUUID();
      await asAdmin(world, (client) =>
        client.query(
          `insert into email_outbox (id, priority, kind, recipient, locale, subject, body_text, body_html)
           values ($1, 0, 'application.received', 'someone@example.org', 'en', 'Example', 'Example', '<p>Example</p>'),
                  (gen_random_uuid(), 0, 'contact.reply', 'someone@example.org', 'en', 'Example', 'Example', '<p>Example</p>')`,
          [other],
        ),
      );
      const kinds = await withClient(
        world.database.urls.migrator,
        async (client) =>
          (
            await client.query<{ kind: string }>(
              `select distinct kind from email_outbox order by kind`,
            )
          ).rows,
      );
      expect(kinds).toEqual([
        { kind: 'application.received' },
        { kind: 'guardian.consent_request' },
      ]);
    },
    LONG_TIMEOUT,
  );

  test('the two functions are called by app_rw and by no other service, and nobody through the public role', async () => {
    const rights = await adminRows<{ function: string; role: string; may: boolean }>(
      world,
      `select f.name as function, r.name as role, has_function_privilege(r.name, f.name, 'execute') as may
         from (values ('guardian_request_mailed(bytea, uuid)'), ('application_guardian_mail(uuid)')) f (name)
        cross join (values ('app_rw'), ('web_ro'), ('worker_rw'), ('backup_ro')) r (name)`,
    );
    expect(rights).toHaveLength(8);
    for (const right of rights) {
      expect({ ...right }, `${right.role} on ${right.function}`).toEqual({
        function: right.function,
        role: right.role,
        may: right.role === 'app_rw',
      });
    }
  });

  test("app_rw reads which message a request named and still not the digest of its token, the person's own rows alone", async () => {
    const minor = await applicant();
    const neighbour = await applicant();
    await ask(minor);
    await ask(neighbour);
    const rows = await asOwner(
      world,
      minor.person,
      async (client) =>
        (
          await client.query<{ outbox_id: string }>(
            `select outbox_id from guardian_consent_request`,
          )
        ).rows,
    );
    expect(rows).toEqual([{ outbox_id: await messageOf(minor.application) }]);
    const refusal = await databaseRefusalOf(
      asOwner(world, minor.person, (client) =>
        client.query(`select token_hash from guardian_consent_request`),
      ),
    );
    expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
  });
});

// ---------------------------------------------------------------------------------------------------------
// What the applicant's page reads
// ---------------------------------------------------------------------------------------------------------

describe('ruling 47: request.mail of readOwnApplication', () => {
  test(
    'it follows the message from its queueing to its end, and starts again with the next request',
    async () => {
      const minor = await applicant();
      expect((await view(minor)).guardian.request).toBeNull();

      await ask(minor);
      expect((await view(minor)).guardian.request).toMatchObject({
        mail: 'waiting',
        usedAt: null,
        supersededAt: null,
        outcome: null,
      });
      const providerId = await delivered(await messageOf(minor.application));
      expect((await view(minor)).guardian.request?.mail).toBe('sent');
      await reported(providerId, minor.guardianEmail, 'bounce');
      expect((await view(minor)).guardian.request?.mail).toBe('undelivered');

      await ask(minor);
      expect((await view(minor)).guardian.request?.mail).toBe('waiting');
    },
    LONG_TIMEOUT,
  );

  test(
    'an email whose queueing is refused leaves a request whose email is lost, and the request stands',
    async () => {
      const minor = await applicant();
      // The link of the message points at an origin the messages may not name: the rendering refuses it.
      const settings = { ...sendSettings(), allowedOrigins: ['https://elsewhere.example.org'] };
      expect(await ask(minor, settings)).toBe('not-sent');

      const { guardian } = await view(minor);
      expect(guardian.request?.mail).toBe('lost');
      expect(guardian.canAsk).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    "nothing the applicant reads of it holds the guardian's address, nor does a line the process writes",
    async () => {
      const minor = await applicant();
      const capture: Capture = captureOutput();
      let read: OwnView;
      try {
        await ask(minor);
        await ended(await messageOf(minor.application), 'bounced');
        read = await view(minor);
      } finally {
        expect(capture.stop()).not.toContain(minor.guardianEmail);
      }
      expect(read.guardian.request?.mail).toBe('undelivered');
      expect(everythingIn(read)).not.toContain(minor.guardianEmail);
      expect(JSON.stringify(read)).not.toContain('Example Guardian');
    },
    LONG_TIMEOUT,
  );
});

describe('ruling 47: canAsk of readOwnApplication', () => {
  /** Requests made `hours` hours ago, superseded: rows the superuser writes, since no update moves a moment. */
  async function earlier(of: Applicant, count: number, hours: number): Promise<void> {
    for (let made = 0; made < count; made += 1) {
      await asAdmin(world, (client) =>
        client.query(
          `insert into guardian_consent_request
             (application_id, token_hash, locale, created_by, created_at, superseded_at)
           values ($1, $2, 'ro', $3, now() - make_interval(hours => $4), now())`,
          [of.application, randomBytes(32), of.person, hours],
        ),
      );
    }
  }

  /** Whether the request itself is refused for its limit; nothing it would write is kept. */
  async function limited(of: Applicant): Promise<boolean> {
    const undo = new Error('undo');
    try {
      await asApp(world, GUARDIAN_CONSENT, async (client) => {
        expect(
          await requestGuardianConsent(client, world.ring, {
            person: of.person,
            application: of.application,
            settings: sendSettings(),
          }),
        ).toBe('issued');
        throw undo;
      });
    } catch (error) {
      if (error === undo) return false;
      if (error instanceof ApplyError && error.code === 'limit') return true;
      throw error;
    }
    throw new Error('the request was kept');
  }

  async function canAsk(of: Applicant): Promise<boolean> {
    return (await view(of)).guardian.canAsk;
  }

  test(
    'three requests in 24 hours close it, and the request answers the same before and after',
    async () => {
      const minor = await applicant();
      for (let made = 0; made < 3; made += 1) {
        expect(await canAsk(minor), `after ${String(made)} requests`).toBe(true);
        expect(await limited(minor)).toBe(false);
        await ask(minor);
      }
      expect(await canAsk(minor)).toBe(false);
      expect((await view(minor)).guardian.limit).toBe('day');
      expect(await limited(minor)).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    'requests older than 24 hours no longer count for the day, and ten in all close it for good',
    async () => {
      const minor = await applicant();
      await earlier(minor, 3, 25);
      expect(await canAsk(minor)).toBe(true);
      expect(await limited(minor)).toBe(false);

      await earlier(minor, 6, 48);
      expect(await canAsk(minor)).toBe(true);
      expect((await view(minor)).guardian.limit).toBeNull();
      expect(await limited(minor)).toBe(false);

      await earlier(minor, 1, 72);
      expect(await canAsk(minor)).toBe(false);
      expect((await view(minor)).guardian.limit).toBe('all');
      expect(await limited(minor)).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    "another application's requests do not count",
    async () => {
      const [minor, neighbour] = [await applicant(), await applicant()];
      await earlier(neighbour, 10, 1);
      expect(await canAsk(neighbour)).toBe(false);
      expect(await canAsk(minor)).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    'asked from sending until the decision: not for a draft, then submitted, in review and on the waiting list; not once declined or withdrawn',
    async () => {
      const minor = await applicant({ sent: false });
      expect(await canAsk(minor)).toBe(false);
      await markSubmitted(world, minor.application);
      expect(await canAsk(minor)).toBe(true);
      for (const [status, expected] of [
        ['in_review', true],
        ['waitlisted', true],
        ['declined', false],
      ] as const) {
        await moveTo(minor.application, status);
        expect(await canAsk(minor), status).toBe(expected);
      }

      const withdrawn = await applicant();
      await moveTo(withdrawn.application, 'withdrawn');
      expect(await canAsk(withdrawn)).toBe(false);
    },
    LONG_TIMEOUT,
  );

  test(
    "never for an adult's application",
    async () => {
      const adult = await applicant({ age: 30, guardian: 'none' });
      const read = await view(adult);
      expect(read.minor).toBe(false);
      expect(read.status).toBe('submitted');
      expect(read.guardian).toEqual({
        request: null,
        canAsk: false,
        limit: null,
        consentGiven: false,
        refused: false,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'not once the consent is given; again after a guardian declined',
    async () => {
      const answer = async (of: Applicant, outcome: 'given' | 'declined'): Promise<void> => {
        const hash = await issued(of);
        expect(
          await asApp(world, GUARDIAN_CONSENT, (client) =>
            confirmGuardianConsent(client, world.ring, {
              tokenHash: new Uint8Array(hash),
              outcome,
              answers: { photo: false, chat: false },
              locale: 'en',
            }),
          ),
        ).toBe('recorded');
      };
      const given = await applicant();
      await answer(given, 'given');
      expect((await view(given)).guardian).toMatchObject({
        canAsk: false,
        consentGiven: true,
        request: { outcome: 'given' },
      });

      const declined = await applicant();
      await answer(declined, 'declined');
      expect((await view(declined)).guardian).toMatchObject({
        canAsk: true,
        consentGiven: false,
        refused: true,
        request: { outcome: 'declined' },
      });
      expect((await view(given)).guardian.refused).toBe(false);
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 75: a no that staff record is a refusal, with a request out, with none, and after a yes by the link; one asked after it is waited for',
    async () => {
      const coordinator = await seedPerson(world, { givenName: 'Coordinator', source: 'staff' });
      const recorded = async (of: Applicant, yes: boolean): Promise<void> => {
        // The form staff record from carries the application's version and a note (docs/slices/P1-13.md).
        const { version } = await adminRow<{ version: number }>(
          world,
          `select version from application where id = $1`,
          [of.application],
        );
        await asApp(
          world,
          madeFor(coordinator, 'applications.record_consent', [season.id]),
          (client) =>
            recordGuardianConsent(client, world.ring, {
              application: of.application,
              expected: version,
              answers: { processing: yes, rules: yes, photo: false, chat: false },
              method: 'phone',
              note: 'Spoken to by phone, an example note',
            }),
        );
      };
      const refused = async (of: Applicant): Promise<boolean> => (await view(of)).guardian.refused;

      const asked = await applicant();
      await ask(asked);
      expect(await refused(asked)).toBe(false);
      await recorded(asked, false);
      expect((await view(asked)).guardian).toMatchObject({
        refused: true,
        consentGiven: false,
        request: { outcome: null },
      });
      await ask(asked);
      expect(await refused(asked)).toBe(false);

      const phoned = await applicant({ guardian: 'phone' });
      await recorded(phoned, false);
      expect((await view(phoned)).guardian).toMatchObject({ refused: true, request: null });
      await recorded(phoned, true);
      expect((await view(phoned)).guardian).toMatchObject({ refused: false, consentGiven: true });

      const turned = await applicant();
      const hash = await issued(turned);
      await asApp(world, GUARDIAN_CONSENT, (client) =>
        confirmGuardianConsent(client, world.ring, {
          tokenHash: new Uint8Array(hash),
          outcome: 'given',
          answers: { photo: false, chat: false },
          locale: 'en',
        }),
      );
      expect(await refused(turned)).toBe(false);
      await recorded(turned, false);
      expect(await refused(turned)).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    'a guardian without an email leaves no request and no email to tell of',
    async () => {
      const minor = await applicant({ guardian: 'phone' });
      expect(await ask(minor)).toBe('no-email');
      expect((await view(minor)).guardian.request).toBeNull();
      expect(
        await adminCount(
          world,
          `select count(*) as n from guardian_consent_request where application_id = $1`,
          [minor.application],
        ),
      ).toBe(0);
    },
    LONG_TIMEOUT,
  );
});
