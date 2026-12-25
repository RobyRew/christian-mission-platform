/**
 * The guardian's fixture (docs/slices/P1-12.md, part 2, acceptance tests 29 and 30, ruling 36): a guardian's
 * request made on the home database, which `app` reads, as a sending makes it, and its token handed to the
 * test as the guardian's email carries it. The seed holds no request and no key of the sensitive kinds
 * (decision 31), so both are made here.
 *
 * `app` is started with the master key below (playwright.config.ts); `ensureGuardianKeys` makes a data key
 * of each sensitive kind under it, as the key command of a deployment does, so that the details and the
 * evidence can be sealed. The key is invented: 32 random bytes written once into this file, for these tests
 * only.
 *
 * A request is made through packages/apply's own functions:
 * - a person and a minor's draft to the seeded season are put in through the superuser;
 * - the guardian's step is saved by `saveStep` in the person's own context as the role `app_rw`, which
 *   seals the guardian's details under the active key of their kind, as the applicant's step does;
 * - the draft is moved to `submitted` through the superuser (the other steps are not what this page
 *   reads);
 * - `requestGuardianConsent` runs under the context `guardian-consent`, as `submitApplication` calls it
 *   after a sending: it opens the details, issues the request in the guardian's language with a token of
 *   `newGuardianToken` and queues the guardian's email to the outbox.
 *
 * The token is read from the link of that queued email, the one place it is written, and checked against
 * the request's stored digest with `guardianTokenHash`. No worker runs in the browser tests, so the
 * message stays queued. Every name and address is invented.
 */
import { randomBytes } from 'node:crypto';

import { createKeys, loadMasterKey } from '@platform/db/c3/core';
import { createPool, withClient } from '@platform/db/client';
import { withContext } from '@platform/db/context';
import { SEED_FORM_DEFINITIONS } from '@platform/db/seed/data';

import { saveStep } from '../../../packages/apply/src/application.ts';
import { requestGuardianConsent } from '../../../packages/apply/src/guardian.ts';
import { KeyRingHolder } from '../../../packages/apply/src/keys.ts';
import type { SubmitSettings } from '../../../packages/apply/src/submit.ts';
import { guardianTokenHash } from '../../../packages/apply/src/token.ts';
import { HOME_SEASON, homeDatabaseUrls, setFeaturedState, withHomeAdmin } from './home-fixture.ts';
import { APP_ORIGIN, ORGANISATION, WEB_HOME_ORIGIN } from './servers.ts';

/** The master key `app` is started with in the browser tests: invented, 32 bytes as base64. */
export const GUARDIAN_MASTER_KEY = {
  C3_MASTER_KEY: 'SQZb7J0AKypBmVjGl+18I4HdRr1nFYXBJuSm3+66ycc=',
  C3_MASTER_KEY_ID: 'e2e-guardian-1',
} as const;

/** The languages a request may be made in. */
export type GuardianLocale = 'en' | 'ro' | 'es';

/** The published application form of the seeded season, which every fixture's application answers. */
const FORM = SEED_FORM_DEFINITIONS.find(
  (form) => form.seasonId === HOME_SEASON.id && form.kind === 'application',
);
if (FORM === undefined) throw new Error('The seed holds no application form for its season');
const FORM_ID: string = FORM.id;

/**
 * The settings of the sender as `app` reads them, with a `MAIL_ADDRESS_SECRET` of this process: the outbox
 * keeps the guardian's address under a key made with it (decision 21). The links of the email point to
 * `app` of the browser tests.
 */
const SEND_SETTINGS: SubmitSettings = {
  orgName: ORGANISATION,
  allowedOrigins: [APP_ORIGIN, WEB_HOME_ORIGIN],
  appOrigin: APP_ORIGIN,
  addressSecret: randomBytes(32),
};

/** The secret of the save's counter (decision 15): of this process, as `APP_FORM_SECRET` is of `app`. */
const COUNTER_SECRET = randomBytes(32);

/** The guardian's link in the text of the email: the button's label, then the address on its own line. */
const LINK = new RegExp(`${APP_ORIGIN.replaceAll('.', '\\.')}/guardian/([A-Za-z0-9_-]{43})$`, 'm');

/**
 * Makes the data keys of the sensitive kinds under the tests' master key, as the database's owner, and puts
 * the seeded season back in `registration_open`, the state a sent application needs. A kind that already
 * has an active key keeps it, so a second call adds nothing.
 */
export async function ensureGuardianKeys(): Promise<void> {
  const master = loadMasterKey(GUARDIAN_MASTER_KEY);
  await withClient(homeDatabaseUrls().migrator, (client) => createKeys(client, master));
  await setFeaturedState(HOME_SEASON.state);
}

export interface GuardianRequest {
  /** The token of the link, as the email writes it. */
  token: string;
  /** The application the request was made for. */
  application: string;
  /** The applicant's given name, which the page shows. */
  givenName: string;
  /** The guardian's address, which no page shows. */
  address: string;
}

let made = 0;

/** A minor's draft to the seeded season, put in through the superuser with the person who applies. */
async function minorDraft(
  name: string,
  locale: GuardianLocale,
): Promise<{ person: string; application: string; version: number }> {
  return withHomeAdmin(async (client) => {
    const person = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source, locale)
       values ($1, 'Example', 'self', $2) returning id`,
      [name, locale],
    );
    const personId = person.rows[0]?.id;
    if (personId === undefined) throw new Error('No person was put in');
    // Fifteen years old on the season's first day: a minor.
    const inserted = await client.query<{ id: string; minor: boolean; version: number }>(
      `insert into application (season_id, person_id, form_definition_id, core)
       select s.id, $2, $3, jsonb_build_object(
                'givenName', $4::text, 'familyName', 'Example',
                'birthDate', (s.starts_on - make_interval(years => 15))::date::text)
         from season s where s.id = $1
       returning id, minor, version`,
      [HOME_SEASON.id, personId, FORM_ID, name],
    );
    const row = inserted.rows[0];
    if (row?.minor !== true) throw new Error('The application was not put in as a minor');
    return { person: personId, application: row.id, version: row.version };
  });
}

/** Moves the draft to `submitted` through the superuser, as a sending's step 5 writes it. */
async function markSubmitted(application: string): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query(
      `update application
          set status = 'submitted', submitted_at = now(), idempotency_key = gen_random_uuid(),
              version = version + 1
        where id = $1 and status = 'draft'`,
      [application],
    );
  });
}

/**
 * The token of the request just issued for `application`: read from the link of the guardian's email
 * queued to `address`, and refused unless its digest is the one the live request holds.
 */
export async function tokenOfEmail(application: string, address: string): Promise<string> {
  return withHomeAdmin(async (client) => {
    const message = await client.query<{ body_text: string }>(
      `select body_text from email_outbox
        where kind = 'guardian.consent_request' and recipient = $1
        order by created_at desc limit 1`,
      [address],
    );
    const token = LINK.exec(message.rows[0]?.body_text ?? '')?.[1];
    if (token === undefined) throw new Error("The guardian's email holds no link");
    const live = await client.query<{ token_hash: Buffer }>(
      `select token_hash from guardian_consent_request
        where application_id = $1 and used_at is null and superseded_at is null`,
      [application],
    );
    const stored = live.rows[0]?.token_hash;
    const hash = guardianTokenHash(token);
    if (stored === undefined || hash === undefined || !stored.equals(Buffer.from(hash))) {
      throw new Error("The link of the guardian's email is not the live request's");
    }
    return token;
  });
}

/**
 * A minor's application sent to the seeded season with the guardian's details sealed, and a guardian's
 * request for it made in `locale` (the guardian's language of the details, as a sending makes it).
 * `givenName` is the applicant's given name (a new invented one when left out).
 */
export async function issueGuardianRequest(
  locale: GuardianLocale,
  givenName?: string,
): Promise<GuardianRequest> {
  made += 1;
  const name = givenName ?? `Ilinca${String(made)}`;
  const address = `guardian-${String(made)}-${randomBytes(4).toString('hex')}@example.org`;
  const draft = await minorDraft(name, locale);

  const pool = createPool(homeDatabaseUrls().app, 2);
  // A connection the server closes while it waits in the pool would otherwise end the test's process.
  pool.on('error', () => undefined);
  try {
    const keys = new KeyRingHolder(pool, loadMasterKey(GUARDIAN_MASTER_KEY));
    const saved = await saveStep(pool, keys, {
      person: draft.person,
      application: draft.application,
      version: draft.version,
      step: 'guardian',
      input: {
        guardian: { name: 'Maria Example', relationship: 'parent', email: address, locale },
      },
      secret: COUNTER_SECRET,
      settings: SEND_SETTINGS,
    });
    if (saved.application.parts.guardian?.complete !== true) {
      throw new Error("The guardian's details were not saved complete");
    }
    await markSubmitted(draft.application);

    const ring = await keys.ring();
    const answer = await withContext(pool, { system: 'guardian-consent' }, (client) =>
      requestGuardianConsent(client, ring, {
        person: draft.person,
        application: draft.application,
        settings: SEND_SETTINGS,
      }),
    );
    if (answer !== 'issued') throw new Error('The guardian request was not issued');
  } finally {
    await pool.end();
  }

  const token = await tokenOfEmail(draft.application, address);
  return { token, application: draft.application, givenName: name, address };
}

/**
 * Puts the requests of `application` two days back, as though the guardian had been asked then: a link that left today
 * counts as the reminder of the day (0086_reminder.sql).
 */
export async function askedTwoDaysAgo(application: string): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query('begin');
    await client.query('alter table guardian_consent_request disable trigger user');
    await client.query(
      `update guardian_consent_request set created_at = created_at - interval '2 days'
        where application_id = $1`,
      [application],
    );
    await client.query('alter table guardian_consent_request enable trigger user');
    await client.query('commit');
  });
}

export interface GuardianRecord {
  /** The request's outcome, `null` while it is live. */
  outcome: string | null;
  used: boolean;
  /** The latest consent row of each guardian's kind: whether it was given, by whom, in which language. */
  consents: Record<string, { given: boolean; givenBy: string; locale: string }>;
}

/** What the database holds of the application's request and its guardian's answers, read by the superuser. */
export async function guardianRecord(application: string): Promise<GuardianRecord> {
  return withHomeAdmin(async (client) => {
    const request = await client.query<{ outcome: string | null; used: boolean }>(
      `select outcome, used_at is not null as used from guardian_consent_request
        where application_id = $1 order by created_at desc limit 1`,
      [application],
    );
    const consents = await client.query<{
      kind: string;
      given: boolean;
      given_by: string;
      locale: string;
    }>(
      `select distinct on (kind) kind, given, given_by, locale from consent
        where application_id = $1 and kind like 'guardian\\_%'
        order by kind, created_at desc`,
      [application],
    );
    const [row] = request.rows;
    if (row === undefined) throw new Error('The application has no guardian request');
    return {
      outcome: row.outcome,
      used: row.used,
      consents: Object.fromEntries(
        consents.rows.map((consent) => [
          consent.kind,
          { given: consent.given, givenBy: consent.given_by, locale: consent.locale },
        ]),
      ),
    };
  });
}

/** The seeded season's name in `locale`, as the database holds it now (a spec may have changed it). */
export async function seasonNameIn(locale: GuardianLocale): Promise<string> {
  return withHomeAdmin(async (client) => {
    const result = await client.query<{ name: string | null }>(
      `select coalesce(name ->> $2, name ->> 'en') as name from season where id = $1`,
      [HOME_SEASON.id, locale],
    );
    const name = result.rows[0]?.name;
    if (name === undefined || name === null) throw new Error('The seeded season has no name');
    return name;
  });
}
