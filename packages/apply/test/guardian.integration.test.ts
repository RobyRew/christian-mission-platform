/**
 * Acceptance tests 20 and 21 of docs/slices/P1-12.md (decisions 22 and 23): the guardian's definer
 * functions of 0021_application.sql and the module that calls them, and staff's record of a consent given by
 * phone or on paper.
 *
 * Every application here is a minor's, sent, with the guardian's details sealed and written past the
 * services through the superuser (support.ts): what is read is what the functions and the database do with
 * them. The definer functions are called with raw statements under `app_rw`; the module's functions are
 * called on the connection `withContext` gives, as the specification's pieces say. After the build of part 3,
 * ruling 62: a guardian whose consent stands is not asked again. After the hardening review H7
 * (docs/hardening.md): a no is asked about again under the details it was given to and no others, and no link goes
 * to the applicant's own mailbox.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { Client } from '../../db/src/client.ts';
import type { Context } from '../../db/src/context.ts';
import {
  GuardianRequestError,
  openGuardianForRequest,
  sealGuardianEvidence,
} from '../../db/src/c3/guardian.ts';
import { openSealed } from '../../db/src/c3/sealing.ts';
import { GUARDIAN_REQUESTS, messageRef, readOwnApplication } from '../src/application.ts';
import { GUARDIAN_CONSENTS, type GuardianConsent } from '../src/consents.ts';
import {
  confirmGuardianConsent,
  recordGuardianConsent,
  requestGuardianConsent,
  viewGuardianRequest,
  viewGuardianVillage,
} from '../src/guardian.ts';
import { type GuardianWait, readDashboard } from '../src/portal/dashboard.ts';
import { newGuardianToken } from '../src/token.ts';
import {
  INSUFFICIENT_PRIVILEGE,
  LONG_TIMEOUT,
  SEALED_TABLES,
  type World,
  adminCount,
  adminRow,
  adminRows,
  applyErrorOf,
  asAdmin,
  asApp,
  asAppWithoutContext,
  databaseRefusalOf,
  guardianInput,
  insertApplication,
  insertSealed,
  madeFor,
  makeWorld,
  markSubmitted,
  newAddress,
  openSeason,
  own,
  plainValuesInDatabase,
  rejectionOf,
  saveOwnStep,
  seedPerson,
  sendSettings,
  yearsBefore,
} from './support.ts';

const GUARDIAN_CONSENT: Context = { system: 'guardian-consent' };
/** Another job's context: the definer functions open nothing under it. */
const DIGEST: Context = { system: 'digest' };

/** The form decision 18 gives a reference to a text of the message files. */
const MESSAGE_TEXT_REF = /^text:[A-Za-z0-9_.]{1,120}@[0-9a-f]{16}$/;

/** The kinds of a guardian's consent, in the order the tests read them. */
const GUARDIAN_KINDS = ['guardian_chat', 'guardian_photo', 'guardian_processing', 'guardian_rules'];

let world: World;
let season: { id: string; startsOn: string; definition: string };
let otherSeason: { id: string; startsOn: string; definition: string };

beforeAll(async () => {
  world = await makeWorld();
  season = await openSeason(world);
  otherSeason = await openSeason(world);
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

interface MinorApplication {
  person: string;
  application: string;
  /** The id of the sealed `details` row. */
  details: string;
  givenName: string;
  guardianEmail: string;
}

let minors = 0;

/**
 * A person of 16 on the season's first day, their application sent, and the guardian's details sealed under
 * the guardian's key, as the applicant's step writes them. `own` is the applicant's proven address, `address` the
 * guardian's; each is a new one when none is given.
 */
async function minorApplication(
  guardian: { email: boolean; own?: string; address?: string } = { email: true },
): Promise<MinorApplication> {
  minors += 1;
  // A name of its own for each application, so that a page's words can be told apart.
  const givenName = `Ilinca${'abcdefghijklmnopqrstuvwxyz'.charAt(minors % 26).toUpperCase()}`;
  const person = await seedPerson(world, {
    givenName,
    email: guardian.own ?? newAddress('applicant'),
    locale: 'ro',
  });
  const birthDate = await yearsBefore(world, season.startsOn, 16);
  const application = await insertApplication(world, {
    season: season.id,
    person,
    definition: season.definition,
    core: { givenName, familyName: 'Example', birthDate },
  });
  await markSubmitted(world, application);
  const minor = await adminRow<{ minor: boolean; status: string }>(
    world,
    `select minor, status from application where id = $1`,
    [application],
  );
  expect(minor).toEqual({ minor: true, status: 'submitted' });
  const guardianEmail = guardian.address ?? newAddress('guardian');
  // The guardian's language differs from the applicant's, so that the message's language tells whose it is.
  const value = guardian.email
    ? { name: 'Example Guardian', relationship: 'parent', email: guardianEmail, locale: 'es' }
    : {
        name: 'Example Guardian',
        relationship: 'parent',
        phone: { country: 'RO', national: '712345678' },
        locale: 'es',
      };
  const details = await insertSealed(world, SEALED_TABLES.guardian, application, value, {
    part: 'details',
    complete: true,
  });
  return { person, application, details, givenName, guardianEmail };
}

/** Runs `work` on an `app_rw` connection under `context`, or with no context at all for `null`. */
function under<T>(context: Context | null, work: (client: Client) => Promise<T>): Promise<T> {
  return context === null ? asAppWithoutContext(world, work) : asApp(world, context, work);
}

/** `guardian_request_details` called under `context`. */
async function detailsUnder(
  context: Context | null,
  application: string,
  person: string,
): Promise<{ id: string; key_id: string; sealed: Buffer }[]> {
  return under(context, async (client) => {
    const result = await client.query<{ id: string; key_id: string; sealed: Buffer }>(
      `select id::text as id, key_id::text as key_id, sealed
         from guardian_request_details($1::uuid, $2::uuid)`,
      [application, person],
    );
    return result.rows;
  });
}

/** `guardian_request_issue` called under `context` with a digest of the test's own, in `locale`. */
async function issueUnder(
  context: Context | null,
  application: string,
  person: string,
  hash: Uint8Array,
  locale = 'ro',
): Promise<string> {
  return under(context, async (client) => {
    const result = await client.query<{ answer: string }>(
      `select guardian_request_issue($1::uuid, $2::uuid, $3::bytea, $4) as answer`,
      [application, person, Buffer.from(hash), locale],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no answer');
    return row.answer;
  });
}

/**
 * A request issued under `guardian-consent` for a token of the test's own, in `locale`; returns the token's
 * digest.
 */
async function issued(minor: MinorApplication, locale = 'ro'): Promise<Uint8Array> {
  const { hash } = newGuardianToken();
  expect(await issueUnder(GUARDIAN_CONSENT, minor.application, minor.person, hash, locale)).toBe(
    'issued',
  );
  return hash;
}

/** The answers `guardian_request_confirm` takes, under each kind: given or not, and a text in English. */
function confirmAnswers(
  given: Readonly<Partial<Record<GuardianConsent, boolean>>>,
): Record<string, { given: boolean; text_ref: string }> {
  const answers: Record<string, { given: boolean; text_ref: string }> = {};
  for (const kind of GUARDIAN_CONSENTS) {
    const value = given[kind];
    if (value !== undefined) answers[kind] = { given: value, text_ref: messageRef(kind, 'en') };
  }
  return answers;
}

/** The four answers of a consent given with photographs and chat. */
const ALL_GIVEN = {
  guardian_processing: true,
  guardian_rules: true,
  guardian_photo: true,
  guardian_chat: true,
};

/**
 * `guardian_request_confirm` called under `context` (null for none) as the module calls it: the evidence
 * sealed under the guardian's key for an id made first.
 */
async function confirmUnder(
  context: Context | null,
  hash: Uint8Array,
  outcome: string,
  answers: Record<string, unknown>,
): Promise<string> {
  return under(context, (client) => confirmOn(client, hash, outcome, answers));
}

/** `guardian_request_confirm` called on `client`, inside whatever transaction it is in. */
async function confirmOn(
  client: Client,
  hash: Uint8Array,
  outcome: string,
  answers: Record<string, unknown>,
): Promise<string> {
  const evidenceId = randomUUID();
  const { keyId, sealed } = sealGuardianEvidence(world.ring, evidenceId, {
    method: 'link',
    at: new Date().toISOString(),
    outcome,
  });
  const result = await client.query<{ answer: string }>(
    `select guardian_request_confirm($1::bytea, $2, $3::jsonb, $4::uuid, $5::uuid, $6::bytea) as answer`,
    [Buffer.from(hash), outcome, JSON.stringify(answers), evidenceId, keyId, Buffer.from(sealed)],
  );
  const [row] = result.rows;
  if (row === undefined) throw new Error('no answer');
  return row.answer;
}

/** A promise the test resolves when it chooses, as `open()`. */
function gate(): { opened: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

/**
 * Resolves once another session of the test's database waits on a lock inside a call of `called`; fails after
 * 30 seconds.
 */
async function waitsOnLock(
  called: 'guardian_request_confirm' | 'guardian_request_issue',
): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const waiting = await adminCount(
      world,
      `select count(*) as n from pg_stat_activity
        where datname = current_database() and pid <> pg_backend_pid()
          and wait_event_type = 'Lock' and query like '%' || $1 || '(%'`,
      [called],
    );
    if (waiting > 0) return;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50);
    });
  }
  throw new Error(`no call of ${called} waited on a lock`);
}

/** The records of an opening of the guardian's details row of this id. */
function openingCount(details: string): Promise<number> {
  return adminCount(
    world,
    `select count(*) as n from data_access_event
      where subject = 'application_guardian' and filter ->> 'id' = $1`,
    [details],
  );
}

function requestCount(application: string): Promise<number> {
  return adminCount(
    world,
    `select count(*) as n from guardian_consent_request where application_id = $1`,
    [application],
  );
}

function liveRequestCount(application: string): Promise<number> {
  return adminCount(
    world,
    `select count(*) as n from guardian_consent_request
      where application_id = $1 and used_at is null and superseded_at is null`,
    [application],
  );
}

/** The version of an application, as a page that records a consent was drawn with. */
async function versionOf(application: string): Promise<number> {
  const row = await adminRow<{ version: number }>(
    world,
    `select version from application where id = $1`,
    [application],
  );
  return row.version;
}

function eventCount(application: string, kind: string): Promise<number> {
  return adminCount(
    world,
    `select count(*) as n from application_event where application_id = $1 and kind = $2`,
    [application, kind],
  );
}

function consentRows(application: string): Promise<
  {
    kind: string;
    given: boolean;
    given_by: string;
    recorded_by: string | null;
    person_id: string;
    text_ref: string;
    locale: string;
  }[]
> {
  return adminRows(
    world,
    `select kind, given, given_by, recorded_by::text as recorded_by, person_id::text as person_id,
            text_ref, locale
       from consent where application_id = $1 order by kind`,
    [application],
  );
}

function evidenceRows(
  application: string,
): Promise<{ id: string; key_id: string; sealed: Buffer; complete: boolean }[]> {
  return adminRows(
    world,
    `select id::text as id, key_id::text as key_id, sealed, complete
       from application_guardian where application_id = $1 and part = 'evidence'`,
    [application],
  );
}

/** The evidence row's value, opened with the ring past the helper: the test reads what was sealed. */
function opened(row: { id: string; key_id: string; sealed: Buffer }): unknown {
  return openSealed(
    world.ring,
    SEALED_TABLES.guardian,
    row.id,
    row.key_id,
    new Uint8Array(row.sealed),
  );
}

async function consentStands(application: string): Promise<boolean> {
  const row = await adminRow<{ stands: boolean }>(
    world,
    `select application_guardian_consent($1::uuid) as stands`,
    [application],
  );
  return row.stands;
}

describe('20: the guardian definer functions', () => {
  test(
    '20: guardian_request_details gives the sealed details under guardian-consent for the applicant, and nothing under their own context, another job, no context, or for another person',
    async () => {
      const minor = await minorApplication();
      const stranger = await seedPerson(world, { givenName: 'Stranger' });

      const rows = await detailsUnder(GUARDIAN_CONSENT, minor.application, minor.person);
      expect(rows).toHaveLength(1);
      const [row] = rows;
      expect(row?.id).toBe(minor.details);
      expect(row?.key_id).toBe(world.ring.active('guardian').id);
      expect(row?.sealed.length).toBeGreaterThan(0);
      expect(row?.sealed.toString('latin1')).not.toContain(minor.guardianEmail);

      expect(await detailsUnder(own(minor.person), minor.application, minor.person)).toEqual([]);
      expect(await detailsUnder(DIGEST, minor.application, minor.person)).toEqual([]);
      expect(await detailsUnder(null, minor.application, minor.person)).toEqual([]);
      expect(await detailsUnder(GUARDIAN_CONSENT, minor.application, stranger)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    '20: guardian_request_details gives the details of an application sent, in review or on the waiting list, and nothing for a draft, a declined or a withdrawn one',
    async () => {
      const moveTo = (application: string, status: string): Promise<{ id: string }[]> =>
        adminRows(
          world,
          `update application set status = $2, version = version + 1 where id = $1 returning id`,
          [application, status],
        );
      const detailsOf = async (minor: { application: string; person: string }): Promise<number> =>
        (await detailsUnder(GUARDIAN_CONSENT, minor.application, minor.person)).length;

      // Sent, then in review, then on the waiting list: each gives the one details row; declined, none.
      const decided = await minorApplication();
      expect(await detailsOf(decided)).toBe(1);
      await moveTo(decided.application, 'in_review');
      expect(await detailsOf(decided)).toBe(1);
      await moveTo(decided.application, 'waitlisted');
      expect(await detailsOf(decided)).toBe(1);
      await moveTo(decided.application, 'declined');
      expect(await detailsOf(decided)).toBe(0);

      const withdrawn = await minorApplication();
      await adminRows(
        world,
        `update application set status = 'withdrawn', withdrawn_at = now(), version = version + 1
          where id = $1 returning id`,
        [withdrawn.application],
      );
      expect(await detailsOf(withdrawn)).toBe(0);

      // A minor's draft with the details written: none until it is sent.
      const person = await seedPerson(world, { givenName: 'Draft', email: newAddress('draft') });
      const birthDate = await yearsBefore(world, season.startsOn, 15);
      const application = await insertApplication(world, {
        season: season.id,
        person,
        definition: season.definition,
        core: { givenName: 'Draft', familyName: 'Example', birthDate },
      });
      await insertSealed(
        world,
        SEALED_TABLES.guardian,
        application,
        {
          name: 'Example Guardian',
          relationship: 'parent',
          email: newAddress('guardian'),
          locale: 'es',
        },
        { part: 'details', complete: true },
      );
      expect(
        await adminRow<{ minor: boolean; status: string }>(
          world,
          `select minor, status from application where id = $1`,
          [application],
        ),
      ).toEqual({ minor: true, status: 'draft' });
      expect(await detailsOf({ application, person })).toBe(0);
      await markSubmitted(world, application);
      expect(await detailsOf({ application, person })).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'openGuardianForRequest is refused outside guardian-consent with GuardianRequestError, opening and recording nothing; under guardian-consent it opens the details',
    async () => {
      const minor = await minorApplication();
      for (const context of [own(minor.person), DIGEST, null]) {
        const error = await rejectionOf(
          under(context, (client) =>
            openGuardianForRequest(client, world.ring, minor.application, minor.person),
          ),
        );
        expect(error).toBeInstanceOf(GuardianRequestError);
        expect(String(error)).not.toContain(minor.guardianEmail);
      }
      expect(await openingCount(minor.details)).toBe(0);

      // The positive control: the same call under guardian-consent opens the details and records it.
      const details = await under(GUARDIAN_CONSENT, (client) =>
        openGuardianForRequest(client, world.ring, minor.application, minor.person),
      );
      expect(details).toEqual(expect.objectContaining({ email: minor.guardianEmail }));
      expect(await openingCount(minor.details)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    '20: guardian_request_issue is refused outside guardian-consent and gives gone for another person, writing nothing; under guardian-consent for the applicant it writes the request and its event',
    async () => {
      const minor = await minorApplication();
      const stranger = await seedPerson(world, { givenName: 'Stranger' });

      for (const context of [own(minor.person), DIGEST, null]) {
        const refusal = await databaseRefusalOf(
          issueUnder(context, minor.application, minor.person, newGuardianToken().hash),
        );
        expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
      }
      expect(
        await issueUnder(GUARDIAN_CONSENT, minor.application, stranger, newGuardianToken().hash),
      ).toBe('gone');
      expect(await requestCount(minor.application)).toBe(0);
      expect(await eventCount(minor.application, 'guardian_requested')).toBe(0);

      // The positive control: the same call for the applicant writes one request and one event.
      const hash = await issued(minor);
      const request = await adminRow<{
        created_by: string;
        locale: string;
        token_hash: Buffer;
        lasts: boolean;
        used_at: Date | null;
        superseded_at: Date | null;
        outcome: string | null;
      }>(
        world,
        `select created_by::text as created_by, locale, token_hash,
                expires_at = created_at + interval '14 days' as lasts, used_at, superseded_at, outcome
           from guardian_consent_request where application_id = $1`,
        [minor.application],
      );
      expect(request).toEqual({
        created_by: minor.person,
        locale: 'ro',
        token_hash: Buffer.from(hash),
        lasts: true,
        used_at: null,
        superseded_at: null,
        outcome: null,
      });
      const event = await adminRow<{ actor_system: string | null; actor_person: string | null }>(
        world,
        `select actor_system, actor_person::text as actor_person
           from application_event where application_id = $1 and kind = 'guardian_requested'`,
        [minor.application],
      );
      expect(event).toEqual({ actor_system: 'guardian-consent', actor_person: null });
    },
    LONG_TIMEOUT,
  );

  test(
    '20: three requests in 24 hours are issued, each superseding the live one; the fourth answers limit and writes nothing',
    async () => {
      const minor = await minorApplication();
      const hashes: Uint8Array[] = [];
      for (let made = 1; made <= 3; made += 1) {
        hashes.push(await issued(minor));
        expect(await requestCount(minor.application)).toBe(made);
        expect(await liveRequestCount(minor.application)).toBe(1);
      }
      const states = await adminRows<{ token_hash: Buffer; superseded: boolean }>(
        world,
        `select token_hash, superseded_at is not null as superseded
           from guardian_consent_request where application_id = $1 order by created_at, id`,
        [minor.application],
      );
      const superseded = (hash: Uint8Array): boolean | undefined =>
        states.find((state) => state.token_hash.equals(Buffer.from(hash)))?.superseded;
      expect(hashes.map(superseded)).toEqual([true, true, false]);

      expect(
        await issueUnder(
          GUARDIAN_CONSENT,
          minor.application,
          minor.person,
          newGuardianToken().hash,
        ),
      ).toBe('limit');
      expect(await requestCount(minor.application)).toBe(3);
      expect(await liveRequestCount(minor.application)).toBe(1);
      expect(await eventCount(minor.application, 'guardian_requested')).toBe(3);
    },
    LONG_TIMEOUT,
  );

  test(
    '20: with eight older requests the ninth and tenth are issued and the eleventh in all answers limit',
    async () => {
      const minor = await minorApplication();
      // Eight requests of three days ago, each superseded, written past the function.
      await adminRows(
        world,
        `insert into guardian_consent_request
                (application_id, token_hash, locale, created_by, created_at, expires_at, superseded_at)
         select $1::uuid, sha256(convert_to($1::text || n::text, 'UTF8')), 'ro', $2::uuid,
                now() - interval '3 days', now() + interval '11 days', now() - interval '3 days' + interval '1 hour'
           from generate_series(1, 8) as n
         returning id`,
        [minor.application, minor.person],
      );
      expect(await requestCount(minor.application)).toBe(8);

      await issued(minor);
      await issued(minor);
      expect(await requestCount(minor.application)).toBe(10);
      expect(
        await issueUnder(
          GUARDIAN_CONSENT,
          minor.application,
          minor.person,
          newGuardianToken().hash,
        ),
      ).toBe('limit');
      expect(await requestCount(minor.application)).toBe(10);
      expect(await liveRequestCount(minor.application)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    "20: requestGuardianConsent under guardian-consent issues a request and queues the guardian's email as a C3 recipient; the fourth in 24 hours is refused with limit",
    async () => {
      const minor = await minorApplication();
      const settings = sendSettings();
      const request = (): Promise<'issued' | 'no-email' | 'not-sent'> =>
        asApp(world, GUARDIAN_CONSENT, (client) =>
          requestGuardianConsent(client, world.ring, {
            person: minor.person,
            application: minor.application,
            settings,
          }),
        );

      for (let made = 1; made <= 3; made += 1) {
        expect(await request()).toBe('issued');
      }
      expect(await requestCount(minor.application)).toBe(3);
      expect(await liveRequestCount(minor.application)).toBe(1);
      const queued = await adminRows<{
        recipient: string | null;
        recipient_class: string;
        recipient_key: Buffer | null;
        queued_by_system: string | null;
        queued_by_person: string | null;
        locale: string;
      }>(
        world,
        `select recipient, recipient_class, recipient_key, queued_by_system,
                queued_by_person::text as queued_by_person, locale
           from email_outbox where kind = 'guardian.consent_request' and recipient = $1`,
        [minor.guardianEmail],
      );
      expect(queued).toHaveLength(3);
      for (const message of queued) {
        expect(message.recipient).toBe(minor.guardianEmail);
        expect(message.recipient_class).toBe('C3');
        expect(message.recipient_key?.length).toBe(32);
        expect(message.queued_by_system).toBe('guardian-consent');
        expect(message.queued_by_person).toBeNull();
        // The guardian's language, not the applicant's.
        expect(message.locale).toBe('es');
      }
      // One address gives one key: the limit of messages is counted by it.
      const keys = new Set(queued.map((message) => message.recipient_key?.toString('hex')));
      expect(keys.size).toBe(1);
      expect(await eventCount(minor.application, 'guardian_requested')).toBe(3);

      const refusal = await applyErrorOf(request());
      expect(refusal.code).toBe('limit');
      expect(await requestCount(minor.application)).toBe(3);
      expect(
        await adminCount(
          world,
          `select count(*) as n from email_outbox where kind = 'guardian.consent_request' and recipient = $1`,
          [minor.guardianEmail],
        ),
      ).toBe(3);
    },
    LONG_TIMEOUT,
  );

  test(
    '20: requestGuardianConsent for details with no email answers no-email and writes no request, no event and no message',
    async () => {
      const minor = await minorApplication({ email: false });
      const messages = (): Promise<number> =>
        adminCount(
          world,
          `select count(*) as n from email_outbox where kind = 'guardian.consent_request'`,
        );
      const before = await messages();
      const answer = await asApp(world, GUARDIAN_CONSENT, (client) =>
        requestGuardianConsent(client, world.ring, {
          person: minor.person,
          application: minor.application,
          settings: sendSettings(),
        }),
      );
      expect(answer).toBe('no-email');
      expect(await requestCount(minor.application)).toBe(0);
      expect(await eventCount(minor.application, 'guardian_requested')).toBe(0);
      expect(await messages()).toBe(before);
      // The application is one a request is made for: the definer function issues for it.
      await issued(minor);
      expect(await requestCount(minor.application)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 20: once the limit is reached a further requestGuardianConsent opens nothing, even in a transaction that commits after its refusal',
    async () => {
      const minor = await minorApplication();
      const settings = sendSettings();
      const request = (client: Client): Promise<'issued' | 'no-email' | 'not-sent'> =>
        requestGuardianConsent(client, world.ring, {
          person: minor.person,
          application: minor.application,
          settings,
        });

      for (let made = 1; made <= 3; made += 1) {
        expect(await asApp(world, GUARDIAN_CONSENT, request)).toBe('issued');
      }
      // The positive control: each issued request opened the details once.
      expect(await openingCount(minor.details)).toBe(3);

      // The refusal is caught inside the transaction, so that whatever the call wrote is committed.
      const refusal = await asApp(world, GUARDIAN_CONSENT, (client) =>
        applyErrorOf(request(client)),
      );
      expect(refusal.code).toBe('limit');
      expect(await openingCount(minor.details)).toBe(3);
      expect(await requestCount(minor.application)).toBe(3);
      expect(await eventCount(minor.application, 'guardian_requested')).toBe(3);
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 20: requestGuardianConsent for an application withdrawn opens nothing',
    async () => {
      const minor = await minorApplication();
      await adminRows(
        world,
        `update application set status = 'withdrawn', withdrawn_at = now(), version = version + 1
          where id = $1 returning id`,
        [minor.application],
      );
      const refusal = await asApp(world, GUARDIAN_CONSENT, (client) =>
        applyErrorOf(
          requestGuardianConsent(client, world.ring, {
            person: minor.person,
            application: minor.application,
            settings: sendSettings(),
          }),
        ),
      );
      expect(refusal.code).toBe('not-found');
      expect(await openingCount(minor.details)).toBe(0);
      expect(await requestCount(minor.application)).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 20: a queueing the database refuses after the opening answers not-sent and keeps one record of the opening, the issued request and its audit entry, and no message',
    async () => {
      const minor = await minorApplication();
      // The outbox refuses every guardian's request for the length of this test: a refusal by the database,
      // which ends the statement as a refused queueing would.
      await adminRows(
        world,
        `alter table email_outbox add constraint test_refuse_guardian_request
           check (kind <> 'guardian.consent_request') not valid`,
      );
      let answer: string;
      try {
        answer = await asApp(world, GUARDIAN_CONSENT, (client) =>
          requestGuardianConsent(client, world.ring, {
            person: minor.person,
            application: minor.application,
            settings: sendSettings(),
          }),
        );
      } finally {
        await adminRows(
          world,
          `alter table email_outbox drop constraint test_refuse_guardian_request`,
        );
      }
      expect(answer).toBe('not-sent');
      expect(await openingCount(minor.details)).toBe(1);
      expect(await requestCount(minor.application)).toBe(1);
      expect(await liveRequestCount(minor.application)).toBe(1);
      expect(await eventCount(minor.application, 'guardian_requested')).toBe(1);
      expect(
        await adminCount(
          world,
          `select count(*) as n from audit_event
            where action = 'application.guardian_request' and entity_id = $1`,
          [minor.application],
        ),
      ).toBe(1);
      expect(
        await adminCount(
          world,
          `select count(*) as n from email_outbox where kind = 'guardian.consent_request' and recipient = $1`,
          [minor.guardianEmail],
        ),
      ).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 20: a queueing refused before the database (a secret of the wrong length) answers not-sent and keeps the record and the request',
    async () => {
      const minor = await minorApplication();
      const answer = await asApp(world, GUARDIAN_CONSENT, (client) =>
        requestGuardianConsent(client, world.ring, {
          person: minor.person,
          application: minor.application,
          settings: { ...sendSettings(), addressSecret: new Uint8Array(randomBytes(16)) },
        }),
      );
      expect(answer).toBe('not-sent');
      expect(await openingCount(minor.details)).toBe(1);
      expect(await requestCount(minor.application)).toBe(1);
      expect(
        await adminCount(
          world,
          `select count(*) as n from email_outbox where kind = 'guardian.consent_request' and recipient = $1`,
          [minor.guardianEmail],
        ),
      ).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    '20: viewGuardianRequest gives the given name and the season under guardian-consent, never the guardian, and nothing under any other context',
    async () => {
      const minor = await minorApplication();
      const hash = await issued(minor);

      const view = await asApp(world, GUARDIAN_CONSENT, (client) =>
        viewGuardianRequest(client, hash),
      );
      expect(view).not.toBeNull();
      const written = JSON.stringify(view);
      expect(written).toContain(minor.givenName);
      expect(written).toContain('Example Season');
      expect(written).not.toContain(minor.guardianEmail);
      expect(written).not.toContain('Example Guardian');

      const coordinator = await seedPerson(world, { givenName: 'Coordinator', source: 'staff' });
      for (const context of [
        own(minor.person),
        DIGEST,
        madeFor(coordinator, 'applications.record_consent', [season.id]),
      ]) {
        expect(
          await asApp(world, context, (client) => viewGuardianRequest(client, hash)),
        ).toBeNull();
      }

      // The definer function itself gives no row outside its context.
      const rows = await asApp(world, own(minor.person), async (client) => {
        const result = await client.query<{ request: string }>(
          `select request::text as request from guardian_request_view($1::bytea)`,
          [Buffer.from(hash)],
        );
        return result.rows;
      });
      expect(rows).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    '20: confirmGuardianConsent writes four consent rows given by the guardian, one sealed evidence row, used_at, an event and an audit entry under the system context; a second confirmation, a superseded and an unknown token give gone',
    async () => {
      const minor = await minorApplication();
      const superseded = await issued(minor);
      const hash = await issued(minor);
      const requestId = (
        await adminRow<{ id: string }>(
          world,
          `select id::text as id from guardian_consent_request where token_hash = $1`,
          [Buffer.from(hash)],
        )
      ).id;
      expect(await consentStands(minor.application)).toBe(false);

      const confirm = (tokenHash: Uint8Array): Promise<'recorded' | 'gone'> =>
        asApp(world, GUARDIAN_CONSENT, (client) =>
          confirmGuardianConsent(client, world.ring, {
            tokenHash,
            outcome: 'given',
            answers: { photo: true, chat: false },
            locale: 'ro',
          }),
        );

      expect(await confirm(hash)).toBe('recorded');

      const consents = await consentRows(minor.application);
      expect(consents.map((row) => row.kind)).toEqual(GUARDIAN_KINDS);
      expect(Object.fromEntries(consents.map((row) => [row.kind, row.given]))).toEqual({
        guardian_chat: false,
        guardian_photo: true,
        guardian_processing: true,
        guardian_rules: true,
      });
      for (const row of consents) {
        expect(row.given_by).toBe('guardian');
        expect(row.recorded_by).toBeNull();
        expect(row.person_id).toBe(minor.person);
        expect(row.locale).toBe('ro');
        expect(row.text_ref).toMatch(MESSAGE_TEXT_REF);
      }
      expect(await consentStands(minor.application)).toBe(true);

      const evidence = await evidenceRows(minor.application);
      expect(evidence).toHaveLength(1);
      const [proof] = evidence;
      if (proof === undefined) throw new Error('no evidence');
      expect(proof.key_id).toBe(world.ring.active('guardian').id);
      expect(proof.complete).toBe(true);
      expect(proof.sealed.toString('latin1')).not.toContain('link');
      expect(opened(proof)).toEqual(
        expect.objectContaining({ method: 'link', request: requestId, outcome: 'given' }),
      );

      const request = await adminRow<{ used: boolean; outcome: string | null }>(
        world,
        `select used_at is not null as used, outcome from guardian_consent_request where id = $1`,
        [requestId],
      );
      expect(request).toEqual({ used: true, outcome: 'given' });

      const events = await adminRows<{ actor_system: string | null; actor_person: string | null }>(
        world,
        `select actor_system, actor_person::text as actor_person
           from application_event where application_id = $1 and kind = 'guardian_consented'`,
        [minor.application],
      );
      expect(events).toEqual([{ actor_system: 'guardian-consent', actor_person: null }]);

      const audits = await adminRows<{ actor_system: string | null; actor_person: string | null }>(
        world,
        `select actor_system, actor_person::text as actor_person
           from audit_event
          where action = 'application.guardian_consent' and entity_id in ($1, $2)`,
        [minor.application, requestId],
      );
      expect(audits).toEqual([{ actor_system: 'guardian-consent', actor_person: null }]);

      // A used, a superseded and an unknown token: nothing more is written.
      expect(await confirm(hash)).toBe('gone');
      expect(await confirm(superseded)).toBe('gone');
      expect(await confirm(createHash('sha256').update(randomBytes(32)).digest())).toBe('gone');
      expect(await consentRows(minor.application)).toHaveLength(4);
      expect(await evidenceRows(minor.application)).toHaveLength(1);
      expect(await eventCount(minor.application, 'guardian_consented')).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    '20: an expired token gives gone and writes nothing, and its view says the link cannot be used',
    async () => {
      const minor = await minorApplication();
      const { hash } = newGuardianToken();
      await adminRows(
        world,
        `insert into guardian_consent_request
                (application_id, token_hash, locale, created_by, created_at, expires_at)
         values ($1, $2, 'ro', $3, now() - interval '15 days', now() - interval '1 day')
         returning id`,
        [minor.application, Buffer.from(hash), minor.person],
      );

      // The view of the request: found, not used, not superseded, and not live for its time alone.
      const view = await asApp(world, GUARDIAN_CONSENT, (client) =>
        viewGuardianRequest(client, hash),
      );
      expect(view?.givenName).toBe(minor.givenName);
      expect(view?.live).toBe(false);
      // The positive control: a request issued now for another application is live.
      const control = await minorApplication();
      const live = await issued(control);
      expect(
        (await asApp(world, GUARDIAN_CONSENT, (client) => viewGuardianRequest(client, live)))?.live,
      ).toBe(true);

      const answer = await asApp(world, GUARDIAN_CONSENT, (client) =>
        confirmGuardianConsent(client, world.ring, {
          tokenHash: hash,
          outcome: 'given',
          answers: { photo: true, chat: true },
          locale: 'ro',
        }),
      );
      expect(answer).toBe('gone');
      expect(await consentRows(minor.application)).toEqual([]);
      expect(await evidenceRows(minor.application)).toEqual([]);
      expect(await liveRequestCount(minor.application)).toBe(1);
      expect(await eventCount(minor.application, 'guardian_consented')).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    "ruling 19: a request in en confirmed with a caller's locale ro stores the texts of en and the locale en",
    async () => {
      const minor = await minorApplication();
      const hash = await issued(minor, 'en');
      // The two languages give two references, so that the stored one tells which was taken.
      expect(messageRef('guardian_processing', 'en')).not.toBe(
        messageRef('guardian_processing', 'ro'),
      );

      const answer = await asApp(world, GUARDIAN_CONSENT, (client) =>
        confirmGuardianConsent(client, world.ring, {
          tokenHash: hash,
          outcome: 'given',
          answers: { photo: true, chat: true },
          locale: 'ro',
        }),
      );
      expect(answer).toBe('recorded');
      const consents = await consentRows(minor.application);
      expect(consents.map((row) => [row.kind, row.locale, row.text_ref])).toEqual([
        ['guardian_chat', 'en', messageRef('guardian_chat', 'en')],
        ['guardian_photo', 'en', messageRef('guardian_photo', 'en')],
        ['guardian_processing', 'en', messageRef('guardian_processing', 'en')],
        ['guardian_rules', 'en', messageRef('guardian_rules', 'en')],
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 27: guardian_request_confirm called directly answers gone for a used, a superseded, an expired and an unknown token, and writes nothing more',
    async () => {
      const minor = await minorApplication();
      const superseded = await issued(minor);
      const hash = await issued(minor);
      // An application has one live request at a time, so the expired one, live but for its time, is
      // another's.
      const lapsed = await minorApplication();
      const expired = newGuardianToken().hash;
      await adminRows(
        world,
        `insert into guardian_consent_request
                (application_id, token_hash, locale, created_by, created_at, expires_at)
         values ($1, $2, 'ro', $3, now() - interval '15 days', now() - interval '1 day')
         returning id`,
        [lapsed.application, Buffer.from(expired), lapsed.person],
      );
      const unknown = createHash('sha256').update(randomBytes(32)).digest();

      // Before the live one is used: the superseded, the expired and the unknown token are gone.
      for (const gone of [superseded, expired, unknown]) {
        expect(await confirmUnder(GUARDIAN_CONSENT, gone, 'given', confirmAnswers(ALL_GIVEN))).toBe(
          'gone',
        );
      }
      expect(await consentRows(minor.application)).toEqual([]);
      expect(await evidenceRows(minor.application)).toEqual([]);

      // The positive control: the live token is recorded by the same call.
      expect(await confirmUnder(GUARDIAN_CONSENT, hash, 'given', confirmAnswers(ALL_GIVEN))).toBe(
        'recorded',
      );
      expect(await consentRows(minor.application)).toHaveLength(4);

      // Used: the same token again is gone, and so are the others still.
      for (const gone of [hash, superseded, expired, unknown]) {
        expect(
          await confirmUnder(GUARDIAN_CONSENT, gone, 'declined', confirmAnswers(ALL_GIVEN)),
        ).toBe('gone');
      }
      expect(await consentRows(minor.application)).toHaveLength(4);
      expect(await evidenceRows(minor.application)).toHaveLength(1);
      expect(await eventCount(minor.application, 'guardian_consented')).toBe(1);
      expect(await eventCount(minor.application, 'guardian_declined')).toBe(0);
      expect(await consentRows(lapsed.application)).toEqual([]);
      expect(await evidenceRows(lapsed.application)).toEqual([]);
      expect(await liveRequestCount(lapsed.application)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 27: guardian_request_confirm called directly refuses a missing required answer, a consent without both required answers, and any context but guardian-consent, writing nothing',
    async () => {
      const minor = await minorApplication();
      const hash = await issued(minor);

      const refused: [string, Record<string, unknown>][] = [
        // A consent given without the answer of the rules.
        [
          'given',
          confirmAnswers({ guardian_processing: true, guardian_photo: true, guardian_chat: true }),
        ],
        // A decline without the answer of the processing.
        ['declined', confirmAnswers({ guardian_rules: false })],
        ['given', confirmAnswers({ ...ALL_GIVEN, guardian_rules: false })],
        // An answer without its text.
        [
          'given',
          {
            ...confirmAnswers(ALL_GIVEN),
            guardian_processing: { given: true },
          },
        ],
      ];
      for (const [outcome, answers] of refused) {
        const refusal = await databaseRefusalOf(
          confirmUnder(GUARDIAN_CONSENT, hash, outcome, answers),
        );
        expect(refusal.code).toBe('22023');
      }
      for (const context of [null, own(minor.person), DIGEST]) {
        const refusal = await databaseRefusalOf(
          confirmUnder(context, hash, 'given', confirmAnswers(ALL_GIVEN)),
        );
        expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
      }
      expect(await consentRows(minor.application)).toEqual([]);
      expect(await evidenceRows(minor.application)).toEqual([]);
      expect(await liveRequestCount(minor.application)).toBe(1);
      expect(
        await adminCount(
          world,
          `select count(*) as n from guardian_consent_request where application_id = $1 and used_at is not null`,
          [minor.application],
        ),
      ).toBe(0);

      // The positive control: the same token with the four answers is recorded.
      expect(await confirmUnder(GUARDIAN_CONSENT, hash, 'given', confirmAnswers(ALL_GIVEN))).toBe(
        'recorded',
      );
    },
    LONG_TIMEOUT,
  );

  test(
    '20: a decline writes the two required kinds as not given, the evidence and the event, and consent does not stand',
    async () => {
      const minor = await minorApplication();
      const hash = await issued(minor);

      const answer = await asApp(world, GUARDIAN_CONSENT, (client) =>
        confirmGuardianConsent(client, world.ring, {
          tokenHash: hash,
          outcome: 'declined',
          answers: { photo: true, chat: true },
          locale: 'ro',
        }),
      );
      expect(answer).toBe('recorded');

      const consents = await consentRows(minor.application);
      expect(consents.map((row) => [row.kind, row.given, row.given_by])).toEqual([
        ['guardian_processing', false, 'guardian'],
        ['guardian_rules', false, 'guardian'],
      ]);
      expect(await consentStands(minor.application)).toBe(false);

      const request = await adminRow<{ used: boolean; outcome: string | null }>(
        world,
        `select used_at is not null as used, outcome from guardian_consent_request where token_hash = $1`,
        [Buffer.from(hash)],
      );
      expect(request).toEqual({ used: true, outcome: 'declined' });
      expect(await eventCount(minor.application, 'guardian_declined')).toBe(1);
      expect(await eventCount(minor.application, 'guardian_consented')).toBe(0);

      const evidence = await evidenceRows(minor.application);
      expect(evidence).toHaveLength(1);
      const [proof] = evidence;
      if (proof === undefined) throw new Error('no evidence');
      expect(opened(proof)).toEqual(
        expect.objectContaining({ method: 'link', outcome: 'declined' }),
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 28: a confirmation of a token another transaction has confirmed and not yet committed waits for it, then answers gone and writes nothing',
    async () => {
      const minor = await minorApplication();
      const hash = await issued(minor);

      // The first confirmation runs in a transaction the test holds open after the call.
      const confirmed = gate();
      const door = gate();
      const first = asApp(world, GUARDIAN_CONSENT, async (client) => {
        const answer = await confirmOn(client, hash, 'given', confirmAnswers(ALL_GIVEN));
        confirmed.open();
        await door.opened;
        return answer;
      });
      await confirmed.opened;

      // The second starts while the first is not committed, so its reading of the request comes first.
      const second = confirmUnder(GUARDIAN_CONSENT, hash, 'declined', confirmAnswers(ALL_GIVEN));
      try {
        await waitsOnLock('guardian_request_confirm');
      } finally {
        door.open();
      }
      expect(await first).toBe('recorded');
      expect(await second).toBe('gone');

      expect(await consentRows(minor.application)).toHaveLength(4);
      expect(await evidenceRows(minor.application)).toHaveLength(1);
      expect(await eventCount(minor.application, 'guardian_consented')).toBe(1);
      expect(await eventCount(minor.application, 'guardian_declined')).toBe(0);
      const request = await adminRow<{ outcome: string | null }>(
        world,
        `select outcome from guardian_consent_request where token_hash = $1`,
        [Buffer.from(hash)],
      );
      expect(request.outcome).toBe('given');
    },
    LONG_TIMEOUT,
  );

  test(
    '20: a consent given by a link after an earlier decline stands, and a decline by a link after an earlier consent does not: application_guardian_consent reads the latest answers',
    async () => {
      // The earlier answers of the two required kinds, written past the function an hour before, so that
      // which answer is the latest does not hang on the clock between two transactions.
      const earlier = (minor: MinorApplication, given: boolean): Promise<{ id: string }[]> =>
        adminRows(
          world,
          `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by, created_at)
           select $1::uuid, $2::uuid, kind, $3 || kind || $4, 'en', $5, 'guardian', now() - interval '1 hour'
             from unnest(array['guardian_processing', 'guardian_rules']) as kind
           returning id::text as id`,
          [minor.person, minor.application, 'text:consent.', '@0123456789abcdef', given],
        );

      // The request comes before the earlier no: details written after one are not asked about (H7).
      const turned = await minorApplication();
      const given = await issued(turned);
      await earlier(turned, false);
      expect(await consentStands(turned.application)).toBe(false);
      expect(await confirmUnder(GUARDIAN_CONSENT, given, 'given', confirmAnswers(ALL_GIVEN))).toBe(
        'recorded',
      );
      // Two answers of each required kind: the earlier refused, the later given.
      expect(
        (await consentRows(turned.application)).filter((row) => row.kind === 'guardian_processing'),
      ).toHaveLength(2);
      expect(await consentStands(turned.application)).toBe(true);

      // The request comes before the earlier consent: once that stands no other is issued (ruling 62).
      const retracted = await minorApplication();
      const declined = await issued(retracted);
      await earlier(retracted, true);
      expect(await consentStands(retracted.application)).toBe(true);
      expect(
        await confirmUnder(GUARDIAN_CONSENT, declined, 'declined', confirmAnswers(ALL_GIVEN)),
      ).toBe('recorded');
      expect(await consentStands(retracted.application)).toBe(false);
    },
    LONG_TIMEOUT,
  );

  test.each(['by the link', 'recorded by staff'] as const)(
    'ruling 62: once the consent stands, given %s, a request is refused and opens, writes and queues nothing; after a decline it is issued',
    async (way) => {
      const minor = await minorApplication();
      if (way === 'by the link') {
        const hash = await issued(minor);
        expect(await confirmUnder(GUARDIAN_CONSENT, hash, 'given', confirmAnswers(ALL_GIVEN))).toBe(
          'recorded',
        );
      } else {
        const coordinator = await seedPerson(world, { givenName: 'Coordinator', source: 'staff' });
        await asApp(
          world,
          madeFor(coordinator, 'applications.record_consent', [season.id]),
          async (client) =>
            recordGuardianConsent(client, world.ring, {
              application: minor.application,
              expected: await versionOf(minor.application),
              answers: { processing: true, rules: true, photo: false, chat: false },
              method: 'phone',
              note: 'An example note',
            }),
        );
      }
      expect(await consentStands(minor.application)).toBe(true);
      const before = {
        requests: await requestCount(minor.application),
        asked: await eventCount(minor.application, 'guardian_requested'),
        openings: await openingCount(minor.details),
      };

      const { hash: later } = newGuardianToken();
      expect(await issueUnder(GUARDIAN_CONSENT, minor.application, minor.person, later)).toBe(
        'gone',
      );
      const error = await applyErrorOf(
        asApp(world, GUARDIAN_CONSENT, (client) =>
          requestGuardianConsent(client, world.ring, {
            person: minor.person,
            application: minor.application,
            settings: sendSettings(),
          }),
        ),
      );
      expect(error.code).toBe('not-found');

      expect({
        requests: await requestCount(minor.application),
        asked: await eventCount(minor.application, 'guardian_requested'),
        openings: await openingCount(minor.details),
      }).toEqual(before);
      expect(
        await adminCount(
          world,
          `select count(*) as n from email_outbox
            where kind = 'guardian.consent_request' and recipient = $1`,
          [minor.guardianEmail],
        ),
      ).toBe(0);
      expect(await consentStands(minor.application)).toBe(true);

      // The control: a guardian who declined is asked again.
      const refused = await minorApplication();
      const first = await issued(refused);
      expect(
        await confirmUnder(GUARDIAN_CONSENT, first, 'declined', confirmAnswers(ALL_GIVEN)),
      ).toBe('recorded');
      await issued(refused);
      expect(await requestCount(refused.application)).toBe(2);
    },
    LONG_TIMEOUT,
  );
});

describe('ruling 62: a request made while the answer is being recorded', () => {
  test.each([
    { outcome: 'given', answer: 'gone', requests: 1 },
    // The control: the same wait for a refusal, after which the guardian is asked again.
    { outcome: 'declined', answer: 'issued', requests: 2 },
  ])(
    'an issue that waits for a confirmation not yet committed ($outcome) answers $answer once it is',
    async ({ outcome, answer, requests }) => {
      const minor = await minorApplication();
      const hash = await issued(minor);

      const confirmed = gate();
      const door = gate();
      const first = asApp(world, GUARDIAN_CONSENT, async (client) => {
        const recorded = await confirmOn(client, hash, outcome, confirmAnswers(ALL_GIVEN));
        confirmed.open();
        await door.opened;
        return recorded;
      });
      await confirmed.opened;

      // The issue reads the consent before the confirmation commits, and then waits for its row.
      const { hash: later } = newGuardianToken();
      const second = issueUnder(GUARDIAN_CONSENT, minor.application, minor.person, later);
      try {
        await waitsOnLock('guardian_request_issue');
      } finally {
        door.open();
      }
      expect(await first).toBe('recorded');
      expect(await second).toBe(answer);

      expect(await requestCount(minor.application)).toBe(requests);
      expect(await liveRequestCount(minor.application)).toBe(requests - 1);
      expect(await consentStands(minor.application)).toBe(outcome === 'given');
    },
    LONG_TIMEOUT,
  );
});

describe('H7: after a no the same guardian is asked again, and nobody else', () => {
  /** `requestGuardianConsent` as `app` calls it. */
  const ask = (minor: MinorApplication): Promise<'issued' | 'no-email' | 'not-sent'> =>
    asApp(world, GUARDIAN_CONSENT, (client) =>
      requestGuardianConsent(client, world.ring, {
        person: minor.person,
        application: minor.application,
        settings: sendSettings(),
      }),
    );

  /** The applicant writes other details of a guardian, as an edit of the sent application does; gives the address. */
  async function otherDetails(minor: MinorApplication): Promise<string> {
    const email = newAddress('other-guardian');
    await saveOwnStep(
      world,
      minor.person,
      { id: minor.application, version: await versionOf(minor.application) },
      'guardian',
      guardianInput({ name: 'Other Guardian', relationship: 'parent', email, locale: 'es' }),
    );
    return email;
  }

  const declined = async (minor: MinorApplication, hash: Uint8Array): Promise<void> => {
    expect(await confirmUnder(GUARDIAN_CONSENT, hash, 'declined', confirmAnswers(ALL_GIVEN))).toBe(
      'recorded',
    );
    expect(await consentStands(minor.application)).toBe(false);
  };

  const asking = async (
    minor: MinorApplication,
  ): Promise<{ canAsk: boolean; limit: string | null }> => {
    const { guardian } = await asApp(world, own(minor.person), (client) =>
      readOwnApplication(client, world.ring, {
        person: minor.person,
        application: minor.application,
      }),
    );
    return { canAsk: guardian.canAsk, limit: guardian.limit };
  };

  const mailsTo = (address: string): Promise<number> =>
    adminCount(world, `select count(*) as n from email_outbox where recipient = $1`, [address]);

  test.each(['after the no', 'between the request and the no'] as const)(
    'details changed %s: no request, no email and nothing opened; unchanged, the guardian is asked again',
    async (when) => {
      const minor = await minorApplication();
      const hash = await issued(minor);
      let other = when === 'after the no' ? '' : await otherDetails(minor);
      await declined(minor, hash);
      if (when === 'after the no') other = await otherDetails(minor);

      const openings = (): Promise<number> =>
        adminCount(
          world,
          `select count(*) as n from data_access_event e
             join application_guardian g on g.id::text = e.filter ->> 'id'
            where e.subject = 'application_guardian' and g.application_id = $1`,
          [minor.application],
        );
      expect((await applyErrorOf(ask(minor))).code).toBe('declined');
      expect(
        await issueUnder(
          GUARDIAN_CONSENT,
          minor.application,
          minor.person,
          newGuardianToken().hash,
        ),
      ).toBe('declined');
      expect(await requestCount(minor.application)).toBe(1);
      expect(await mailsTo(other)).toBe(0);
      expect(await openings()).toBe(0);
      expect(await asking(minor)).toEqual({ canAsk: false, limit: 'refused' });

      // The control: the same no, with the details it was given to.
      const same = await minorApplication();
      await declined(same, await issued(same));
      expect(await asking(same)).toEqual({ canAsk: true, limit: null });
      expect(await ask(same)).toBe('issued');
      expect(await mailsTo(same.guardianEmail)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'details changed before the request that was declined are the ones it was given to',
    async () => {
      const minor = await minorApplication();
      await issued(minor);
      const other = await otherDetails(minor);
      await declined(minor, await issued(minor));
      expect(await asking(minor)).toEqual({ canAsk: true, limit: null });
      expect(await ask(minor)).toBe('issued');
      expect(await mailsTo(other)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'details changed while the same guardian is asked again: their link stays, and no page offers to ask',
    async () => {
      const minor = await minorApplication();
      await declined(minor, await issued(minor));
      await issued(minor);
      await otherDetails(minor);
      expect(await liveRequestCount(minor.application)).toBe(1);
      expect(await asking(minor)).toEqual({ canAsk: false, limit: 'refused' });
      expect((await applyErrorOf(ask(minor))).code).toBe('declined');
      expect(await liveRequestCount(minor.application)).toBe(1);
      const { seasons } = await asApp(world, own(minor.person), (client) =>
        readDashboard(client, minor.person, new Date()),
      );
      expect(seasons.map((each) => each.guardian)).toEqual(['asked']);
    },
    LONG_TIMEOUT,
  );

  test(
    'a no staff record after the change opens no link to the new details; a yes they record ends it',
    async () => {
      const minor = await minorApplication();
      await declined(minor, await issued(minor));
      const other = await otherDetails(minor);
      expect((await asking(minor)).limit).toBe('refused');

      // What the team hears by phone, all four answers alike.
      const coordinator = await seedPerson(world, { givenName: 'Coordinator', source: 'staff' });
      const heard = (yes: boolean): Promise<void> =>
        asApp(
          world,
          madeFor(coordinator, 'applications.record_consent', [season.id]),
          async (client) =>
            recordGuardianConsent(client, world.ring, {
              application: minor.application,
              expected: await versionOf(minor.application),
              answers: { processing: yes, rules: yes, photo: yes, chat: yes },
              method: 'phone',
              note: 'An example note',
            }),
        );
      await heard(false);
      expect(await asking(minor)).toEqual({ canAsk: false, limit: 'refused' });
      expect((await applyErrorOf(ask(minor))).code).toBe('declined');
      expect(await mailsTo(other)).toBe(0);

      // A yes, and a no after it: the parent took back what they gave under the details that stand.
      await heard(true);
      expect(await asking(minor)).toEqual({ canAsk: false, limit: null });
      await heard(false);
      expect(await asking(minor)).toEqual({ canAsk: true, limit: null });
      await otherDetails(minor);
      expect(await asking(minor)).toEqual({ canAsk: false, limit: 'refused' });
      expect((await applyErrorOf(ask(minor))).code).toBe('declined');
    },
    LONG_TIMEOUT,
  );

  test(
    'a no staff heard with the details that stand leaves the same guardian to be asked by the link',
    async () => {
      const minor = await minorApplication();
      const coordinator = await seedPerson(world, { givenName: 'Coordinator', source: 'staff' });
      await asApp(
        world,
        madeFor(coordinator, 'applications.record_consent', [season.id]),
        async (client) =>
          recordGuardianConsent(client, world.ring, {
            application: minor.application,
            expected: await versionOf(minor.application),
            answers: { processing: false, rules: false, photo: false, chat: false },
            method: 'phone',
            note: 'An example note',
          }),
      );
      expect(await asking(minor)).toEqual({ canAsk: true, limit: null });
      expect(await ask(minor)).toBe('issued');
      expect(await mailsTo(minor.guardianEmail)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'whether the details were changed is told to the person of the application and to the request, and to nobody else',
    async () => {
      const minor = await minorApplication();
      await declined(minor, await issued(minor));
      await otherDetails(minor);
      const neighbour = await seedPerson(world);
      const told = (context: Context): Promise<boolean | undefined> =>
        asApp(world, context, async (client) => {
          const { rows } = await client.query<{ told: boolean }>(
            `select guardian_once_refused($1) as told`,
            [minor.application],
          );
          return rows[0]?.told;
        });
      expect(await told(own(minor.person))).toBe(true);
      expect(await told(GUARDIAN_CONSENT)).toBe(true);
      expect(await told(own(neighbour))).toBe(false);
      expect(await told(DIGEST)).toBe(false);
      expect(await told(madeFor(neighbour, 'applications.read', [season.id]))).toBe(false);
    },
    LONG_TIMEOUT,
  );
});

describe("H7: no link goes to the applicant's own mailbox", () => {
  test.each([
    { own: 'mara@example.org', address: 'mara+1@example.org', answer: 'no-email', requests: 0 },
    { own: 'mara.b@gmail.com', address: 'marab@googlemail.com', answer: 'no-email', requests: 0 },
    // The control: another mailbox, whose name only begins the same.
    { own: 'mara.c@example.org', address: 'marac@example.org', answer: 'issued', requests: 1 },
  ])(
    'a guardian at $address and an applicant at $own: $answer',
    async ({ own: applicant, address, answer, requests }) => {
      const minor = await minorApplication({ email: true, own: applicant, address });
      const became = await asApp(world, GUARDIAN_CONSENT, (client) =>
        requestGuardianConsent(client, world.ring, {
          person: minor.person,
          application: minor.application,
          settings: sendSettings(),
        }),
      );
      expect(became).toBe(answer);
      expect(await requestCount(minor.application)).toBe(requests);
      expect(
        await adminCount(world, `select count(*) as n from email_outbox where recipient = $1`, [
          address,
        ]),
      ).toBe(requests);
    },
    LONG_TIMEOUT,
  );

  test(
    "the applicant's address is given to the request alone, for their own application",
    async () => {
      const minor = await minorApplication({ email: true, own: 'mara.d@example.org' });
      const neighbour = await seedPerson(world);
      const given = (context: Context, person = minor.person): Promise<string | null | undefined> =>
        asApp(world, context, async (client) => {
          const { rows } = await client.query<{ email: string | null }>(
            `select guardian_request_applicant($1, $2) as email`,
            [minor.application, person],
          );
          return rows[0]?.email;
        });
      expect(await given(GUARDIAN_CONSENT)).toBe('mara.d@example.org');
      expect(await given(GUARDIAN_CONSENT, neighbour)).toBeNull();
      expect(await given(DIGEST)).toBeNull();
      expect(await given(own(minor.person))).toBeNull();
      expect(await given(madeFor(neighbour, 'applications.read', [season.id]))).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

describe("21: staff's record of a guardian's consent", () => {
  test(
    "21: recordGuardianConsent is refused under a Treasurer's context, an applicant's own context and a Coordinator's context of another season, writing nothing; under a Coordinator's context for the season it writes the rows with recorded_by and sealed evidence",
    async () => {
      const minor = await minorApplication();
      const coordinator = await seedPerson(world, { givenName: 'Coordinator', source: 'staff' });
      const treasurer = await seedPerson(world, { givenName: 'Treasurer', source: 'staff' });
      const note = `Example note ${randomBytes(4).toString('hex')}: consent given by phone`;
      // The four answers as staff heard them; the specification leaves the shape of `answers` open.
      const answers = { processing: true, rules: true, photo: false, chat: true };
      const expected = await versionOf(minor.application);
      const record = (context: Context): Promise<void> =>
        asApp(world, context, (client) =>
          recordGuardianConsent(client, world.ring, {
            application: minor.application,
            expected,
            answers,
            method: 'phone',
            note,
          }),
        );

      for (const context of [
        madeFor(treasurer, 'applications.read_contribution', [season.id]),
        own(minor.person),
        madeFor(coordinator, 'applications.record_consent', [otherSeason.id]),
      ]) {
        await rejectionOf(record(context));
        expect(await consentRows(minor.application)).toEqual([]);
        expect(await evidenceRows(minor.application)).toEqual([]);
        expect(await eventCount(minor.application, 'guardian_recorded')).toBe(0);
      }

      await record(madeFor(coordinator, 'applications.record_consent', [season.id]));

      const consents = await consentRows(minor.application);
      expect(consents.map((row) => row.kind)).toEqual(GUARDIAN_KINDS);
      expect(Object.fromEntries(consents.map((row) => [row.kind, row.given]))).toEqual({
        guardian_chat: true,
        guardian_photo: false,
        guardian_processing: true,
        guardian_rules: true,
      });
      for (const row of consents) {
        expect(row.given_by).toBe('guardian');
        expect(row.recorded_by).toBe(coordinator);
        expect(row.person_id).toBe(minor.person);
      }
      expect(await consentStands(minor.application)).toBe(true);

      const evidence = await evidenceRows(minor.application);
      expect(evidence).toHaveLength(1);
      const [proof] = evidence;
      if (proof === undefined) throw new Error('no evidence');
      expect(proof.key_id).toBe(world.ring.active('guardian').id);
      expect(opened(proof)).toEqual(expect.objectContaining({ method: 'phone', note }));
      // Sealed: the note is in no table in plain.
      expect(await plainValuesInDatabase(world, [note])).toEqual([]);

      const events = await adminRows<{ actor_person: string | null; actor_system: string | null }>(
        world,
        `select actor_person::text as actor_person, actor_system
           from application_event where application_id = $1 and kind = 'guardian_recorded'`,
        [minor.application],
      );
      expect(events).toEqual([{ actor_person: coordinator, actor_system: null }]);
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 27: recordGuardianConsent under a context made for applications.read that sees the application is refused by the policy of consent, not as a missing row',
    async () => {
      // Only `application_record_consent` lets a staff context read another person's application, so the
      // context that sees the row without that permission is one of the applicant's own person, made for
      // `applications.read` (a permission the grant table gives Coordinators and Directors): the row is
      // theirs by `application_own`, and the insert of a consent meets `consent_record`.
      const minor = await minorApplication();
      const context = madeFor(minor.person, 'applications.read', [season.id]);
      const seen = await asApp(world, context, async (client) => {
        const result = await client.query<{ id: string }>(
          `select id::text as id from application where id = $1`,
          [minor.application],
        );
        return result.rows;
      });
      expect(seen).toEqual([{ id: minor.application }]);

      const expected = await versionOf(minor.application);
      const refusal = await databaseRefusalOf(
        asApp(world, context, (client) =>
          recordGuardianConsent(client, world.ring, {
            application: minor.application,
            expected,
            answers: { processing: true, rules: true, photo: true, chat: true },
            method: 'paper',
            note: 'An example note',
          }),
        ),
      );
      expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
      expect(refusal.text).toContain('row-level security');
      expect(await consentRows(minor.application)).toEqual([]);
      expect(await evidenceRows(minor.application)).toEqual([]);
      expect(await eventCount(minor.application, 'guardian_recorded')).toBe(0);
    },
    LONG_TIMEOUT,
  );
});

describe('what a link says after the consent was given with it (docs/slices/P1-24.md, section 3)', () => {
  const seen = (hash: Uint8Array, context: Context = GUARDIAN_CONSENT) =>
    asApp(world, context, (client) => viewGuardianVillage(client, hash));

  test('the child and the season, with no village while no team is open; nothing for any other link', async () => {
    const minor = await minorApplication();
    const hash = await issued(minor);
    expect(await seen(hash)).toBeNull();
    expect(await confirmUnder(GUARDIAN_CONSENT, hash, 'given', confirmAnswers(ALL_GIVEN))).toBe(
      'recorded',
    );
    const [person] = await adminRows<{ given_name: string }>(
      world,
      'select given_name from person where id = $1',
      [minor.person],
    );
    expect(await seen(hash)).toMatchObject({
      givenName: person?.given_name,
      locale: 'ro',
      village: undefined,
      opened: false,
    });
    expect((await seen(hash))?.seasonName['en']).toBeTruthy();
    expect(await seen(newGuardianToken().hash)).toBeNull();
    expect(await seen(hash, own(minor.person))).toBeNull();

    const refused = await minorApplication();
    const declined = await issued(refused);
    await confirmUnder(GUARDIAN_CONSENT, declined, 'declined', confirmAnswers(ALL_GIVEN));
    expect(await seen(declined)).toBeNull();
  });
});

describe('the dashboard says that the consent of a guardian is missing (docs/slices/P2-15.md)', () => {
  /**
   * What the dashboard of the person says of the application's guardian, held against the state the application's own
   * page reads: the dashboard says something while the consent is neither given nor refused.
   */
  async function saidTo(minor: MinorApplication): Promise<GuardianWait | null> {
    const { person, application } = minor;
    const [season] = (
      await asApp(world, own(person), (client) => readDashboard(client, person, new Date()))
    ).seasons;
    if (season === undefined) throw new Error('The dashboard has no season');
    const { guardian } = await asApp(world, own(person), (client) =>
      readOwnApplication(client, world.ring, { person, application }),
    );
    expect(season.guardian === null).toBe(guardian.consentGiven || guardian.refused);
    // "Ask again" is said while the application's page draws its button, and not past a limit of decision 22.
    if (season.guardian !== null) {
      expect(season.guardian === 'again').toBe(guardian.canAsk && guardian.request !== null);
    }
    return season.guardian;
  }

  test('from the day the application is sent, asked or not, until the guardian answers', async () => {
    const minor = await minorApplication();
    expect(await saidTo(minor)).toBe('unasked');
    const first = await issued(minor);
    expect(await saidTo(minor)).toBe('again');
    // A refusal is an answer: nothing is waited for until the person asks once more.
    expect(await confirmUnder(GUARDIAN_CONSENT, first, 'declined', confirmAnswers(ALL_GIVEN))).toBe(
      'recorded',
    );
    expect(await saidTo(minor)).toBeNull();
    const second = await issued(minor);
    expect(await saidTo(minor)).toBe('again');
    expect(await confirmUnder(GUARDIAN_CONSENT, second, 'given', confirmAnswers(ALL_GIVEN))).toBe(
      'recorded',
    );
    expect(await saidTo(minor)).toBeNull();
  });

  test('without the way to ask again while a limit of the requests is reached', async () => {
    const minor = await minorApplication();
    for (let made = 1; made < GUARDIAN_REQUESTS.day; made += 1) {
      await issued(minor);
      expect(await saidTo(minor), `after ${String(made)}`).toBe('again');
    }
    await issued(minor);
    expect(await saidTo(minor)).toBe('asked');
    // A day later they are asked again, until all of them were used.
    const dayLater = async (): Promise<void> => {
      await asAdmin(world, async (client) => {
        await client.query('begin');
        await client.query('alter table guardian_consent_request disable trigger user');
        await client.query(
          `update guardian_consent_request set created_at = created_at - interval '25 hours'
            where application_id = $1`,
          [minor.application],
        );
        await client.query('alter table guardian_consent_request enable trigger user');
        await client.query('commit');
      });
    };
    await dayLater();
    expect(await saidTo(minor)).toBe('again');
    for (let made: number = GUARDIAN_REQUESTS.day; made < GUARDIAN_REQUESTS.all; made += 1) {
      await issued(minor);
      await dayLater();
    }
    expect(await saidTo(minor)).toBe('asked');
  });

  test('to nobody of age, and to nobody whose application is a draft', async () => {
    for (const [years, sent] of [
      [30, true],
      [15, false],
    ] as const) {
      const person = await seedPerson(world);
      const application = await insertApplication(world, {
        season: season.id,
        person,
        definition: season.definition,
        core: {
          givenName: 'Ana',
          familyName: 'Example',
          birthDate: await yearsBefore(world, season.startsOn, years),
        },
      });
      if (sent) await markSubmitted(world, application);
      const { seasons } = await asApp(world, own(person), (client) =>
        readDashboard(client, person, new Date()),
      );
      expect(seasons.map((each) => each.guardian)).toEqual([null]);
    }
  });
});
