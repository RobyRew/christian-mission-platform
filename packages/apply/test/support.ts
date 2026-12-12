/**
 * What the integration tests 11 to 15 of docs/slices/P1-12.md share: a migrated database of the file's own,
 * a key ring with an active key for each kind, seasons put in through the superuser with a published
 * version of their questions, invented people, the person's own context, the inputs of the steps, rows of
 * the sealed tables written past the services (sealed with the ring, as the helpers seal them), and the
 * searches for a plain sensitive value in every table and in what the process writes out.
 *
 * Rows of the fixtures are written through the superuser, who passes row security: the tests read what the
 * services and the database do with them, never how they were made.
 */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { inspect } from 'node:util';

import { expect, vi } from 'vitest';

import { ownContext } from '../../core/src/access/authorize.ts';
import { KeyRing, type MasterKey, createKeys, loadMasterKey, seal } from '../../db/src/c3/core.ts';
import type { C3Kind, JsonValue } from '../../db/src/c3/core.ts';
import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import type { Question } from '../../forms/src/definition.ts';
import {
  definitionOf,
  longText,
  questionKey,
  shortText,
  singleChoice,
} from '../../forms/test/support/store.ts';
import { startApplication } from '../src/application.ts';
import { ApplyError } from '../src/errors.ts';
// Added for the integration tests 16 to 19 and 22 to 24.
import pg from 'pg';

import { createSmtpMailer, type Mailer } from '../../email/src/mailer.ts';
import { claimDue, markSent } from '../../email/src/outbox.ts';
import type { TemplateSettings } from '../../email/src/settings.ts';
import { type Catcher, startCatcher } from '../../email/src/testing/catcher.ts';
import { optionKey } from '../../forms/test/support/store.ts';
import { type OwnApplication, saveStep } from '../src/application.ts';
import type { StepKey } from '../src/steps.ts';
import { submitApplication } from '../src/submit.ts';

export const LONG_TIMEOUT = 120_000;

export const INSUFFICIENT_PRIVILEGE = '42501';
export const CHECK_VIOLATION = '23514';
export const UNIQUE_VIOLATION = '23505';

/** The four sealed tables of this slice, each with its kind. */
export const SEALED_TABLES = {
  medical: { kind: 'medical', table: 'application_medical' },
  pastor: { kind: 'pastor', table: 'application_pastor' },
  guardian: { kind: 'guardian', table: 'application_guardian' },
  sensitiveAnswer: { kind: 'sensitive_answer', table: 'application_sensitive_answer' },
} as const satisfies Record<string, { kind: C3Kind; table: string }>;

/** The time zone of the seasons whose zone the test does not care about. */
export const ZONE = 'Europe/Bucharest';

// ---------------------------------------------------------------------------------------------------------
// The database and the keys
// ---------------------------------------------------------------------------------------------------------

export interface World {
  database: MigratedDatabase;
  master: MasterKey;
  /** Loaded after the keys were made: it holds the active key of every kind. */
  ring: KeyRing;
  /** The counter secret `saveStep` takes: 32 random bytes of the test's own (`saveCounter` reads by it). */
  secret: Uint8Array;
  /** A staff member who authors the versions of the questions. */
  staff: string;
}

/** A database of the file's own, migrated, with a key of each kind under a master key of the test's own. */
export async function makeWorld(): Promise<World> {
  const database = await migratedDatabase();
  const master = loadMasterKey({
    C3_MASTER_KEY: randomBytes(32).toString('base64'),
    C3_MASTER_KEY_ID: 'apply-test-1',
  });
  await withClient(database.urls.migrator, (client) => createKeys(client, master));
  const ring = await withClient(database.urls.app, (client) => KeyRing.load(client, master));
  const world: World = { database, master, ring, secret: randomBytes(32), staff: '' };
  world.staff = await seedPerson(world, { givenName: 'Staff', source: 'staff' });
  return world;
}

/** Runs `work` on a connection of the superuser. */
export function asAdmin<T>(world: World, work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(world.database.urls.admin, work);
}

/** The rows of a statement run by the superuser. */
export async function adminRows<R extends Record<string, unknown>>(
  world: World,
  text: string,
  values: unknown[] = [],
): Promise<R[]> {
  return asAdmin(world, async (client) => (await client.query<R>(text, values)).rows);
}

/** The one row of a statement run by the superuser; fails when there is not exactly one. */
export async function adminRow<R extends Record<string, unknown>>(
  world: World,
  text: string,
  values: unknown[] = [],
): Promise<R> {
  const rows = await adminRows<R>(world, text, values);
  expect(rows).toHaveLength(1);
  const [row] = rows;
  if (row === undefined) throw new Error('no row');
  return row;
}

/** A count read by the superuser. */
export async function adminCount(
  world: World,
  text: string,
  values: unknown[] = [],
): Promise<number> {
  const row = await adminRow<{ n: string | number }>(world, text, values);
  return Number(row.n);
}

// ---------------------------------------------------------------------------------------------------------
// Contexts
// ---------------------------------------------------------------------------------------------------------

/** The context in which a person reads and changes what is their own: made for no permission. */
export function own(person: string): Context {
  return { actor: ownContext({ person }) };
}

/** A context made for one permission, held in the seasons given. */
export function madeFor(person: string, permission: string, seasons: readonly string[]): Context {
  return {
    actor: { person, purpose: permission, permissions: [], regions: [], seasons, teams: [] },
  };
}

/** Runs `work` on an `app_rw` connection, inside `context`, in a transaction that commits. */
export function asApp<T>(
  world: World,
  context: Context,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  return withClient(world.database.urls.app, (client) => withContext(client, context, work));
}

/** Runs `work` on an `app_rw` connection with no context at all. */
export function asAppWithoutContext<T>(
  world: World,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  return withClient(world.database.urls.app, work);
}

/** Runs `work` in the person's own context on an `app_rw` connection. */
export function asOwner<T>(
  world: World,
  person: string,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  return asApp(world, own(person), work);
}

// ---------------------------------------------------------------------------------------------------------
// Refusals
// ---------------------------------------------------------------------------------------------------------

/** What a promise rejects with; fails the test when it resolves. */
export async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the work was not refused');
}

/** The refusal of `promise` as an `ApplyError`; fails the test when it is another error. */
export async function applyErrorOf(promise: Promise<unknown>): Promise<ApplyError> {
  const error = await rejectionOf(promise);
  expect(error).toBeInstanceOf(ApplyError);
  if (!(error instanceof ApplyError)) throw new Error('the refusal is not an ApplyError');
  return error;
}

export interface DatabaseRefusal {
  code: string;
  constraint: string;
  /** The message, the detail and the hint of the error, joined. */
  text: string;
}

/** The PostgreSQL refusal of `promise`; fails the test when it resolves. */
export async function databaseRefusalOf(promise: Promise<unknown>): Promise<DatabaseRefusal> {
  const error = await rejectionOf(promise);
  const fields = (typeof error === 'object' && error !== null ? error : {}) as Record<
    string,
    unknown
  >;
  const asText = (value: unknown): string => (typeof value === 'string' ? value : '');
  return {
    code: asText(fields['code']),
    constraint: asText(fields['constraint']),
    text: [fields['message'], fields['detail'], fields['hint']].map(asText).join('\n'),
  };
}

/** Everything an error carries, written out as a log would print it. */
export function everythingIn(error: unknown): string {
  return inspect(error, { depth: 10, showHidden: true });
}

// ---------------------------------------------------------------------------------------------------------
// Days, seasons, versions of the questions, people
// ---------------------------------------------------------------------------------------------------------

/** The day `offset` days from today in `zone`, as the database counts it. */
export async function dayIn(world: World, zone: string, offset = 0): Promise<string> {
  const row = await adminRow<{ day: string }>(
    world,
    `select ((now() at time zone $1)::date + $2::int)::text as day`,
    [zone, offset],
  );
  return row.day;
}

/** The day `years` full years before `day`, the same calendar day. */
export async function yearsBefore(world: World, day: string, years: number): Promise<string> {
  const row = await adminRow<{ day: string }>(
    world,
    `select ($1::date - make_interval(years => $2::int))::date::text as day`,
    [day, years],
  );
  return row.day;
}

export interface SeasonOptions {
  state?: 'announced' | 'registration_open';
  zone?: string;
  opensOn?: string;
  closesOn?: string;
  startsOn?: string;
}

export interface SeededSeason {
  id: string;
  startsOn: string;
}

/**
 * A season put in through the superuser. Left out: registration open in `ZONE`, from 10 days ago to 10
 * days ahead, the season starting in 60 days.
 */
export async function seedSeason(world: World, options: SeasonOptions = {}): Promise<SeededSeason> {
  const zone = options.zone ?? ZONE;
  const opensOn = options.opensOn ?? (await dayIn(world, zone, -10));
  const closesOn = options.closesOn ?? (await dayIn(world, zone, 10));
  const startsOn = options.startsOn ?? (await dayIn(world, zone, 60));
  const row = await adminRow<{ id: string }>(
    world,
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ($1, $2::jsonb, 'mission', $3, $4, $5::date, $6::date, $7::date, $7::date + 10)
     returning id`,
    [
      `example-${randomBytes(6).toString('hex')}`,
      JSON.stringify({ en: 'Example Season' }),
      zone,
      options.state ?? 'registration_open',
      opensOn,
      closesOn,
      startsOn,
    ],
  );
  return { id: row.id, startsOn };
}

/** The question keys of the standard version. */
export const Q_SHORT = questionKey(1);
export const Q_CHOICE = questionKey(2);
export const Q_SENSITIVE = questionKey(3);

/** The standard version: a short text, a single choice and a long text marked sensitive (class C3). */
export function standardQuestions(): Question[] {
  return [shortText(1), singleChoice(2), longText(3, { class: 'C3' })];
}

/** A version of a season's application questions put in through the superuser; returns its id. */
export async function insertDefinition(
  world: World,
  season: string,
  version: number,
  questions: Question[],
  status: 'published' | 'draft' = 'published',
): Promise<string> {
  const published = status === 'published';
  const row = await adminRow<{ id: string }>(
    world,
    `insert into form_definition (season_id, kind, version, status, schema, created_by, published_at, published_by)
     values ($1, 'application', $2, $3, $4::jsonb, $5, case when $6 then now() end, case when $6 then $5::uuid end)
     returning id`,
    [season, version, status, JSON.stringify(definitionOf(...questions)), world.staff, published],
  );
  return row.id;
}

/** A season taking applications, with version 1 of the standard questions published. */
export async function openSeason(
  world: World,
  options: SeasonOptions = {},
): Promise<SeededSeason & { definition: string }> {
  const season = await seedSeason(world, options);
  const definition = await insertDefinition(world, season.id, 1, standardQuestions());
  return { ...season, definition };
}

export interface PersonOptions {
  givenName?: string;
  source?: 'self' | 'imported' | 'staff';
  accountSub?: string;
  email?: string;
  verified?: boolean;
  locale?: 'en' | 'ro' | 'es';
}

let people = 0;

/** An invented address that ends in example.org, new at each call. */
export function newAddress(name = 'person'): string {
  people += 1;
  return `${name}.${String(people)}.${randomBytes(3).toString('hex')}@example.org`;
}

/** A person put in through the superuser, with a contact row when an address is given; returns the id. */
export async function seedPerson(world: World, options: PersonOptions = {}): Promise<string> {
  return asAdmin(world, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source, account_sub, locale)
       values ($1, 'Example', $2, $3, $4) returning id`,
      [
        options.givenName ?? 'Ana',
        options.source ?? 'self',
        options.accountSub ?? null,
        options.locale ?? 'en',
      ],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no person');
    if (options.email !== undefined) {
      await client.query(
        `insert into person_contact (person_id, email, verified_at)
         values ($1, $2, case when $3 then now() end)`,
        [row.id, options.email, options.verified ?? true],
      );
    }
    return row.id;
  });
}

// ---------------------------------------------------------------------------------------------------------
// The inputs of the steps (decision 8): the groups of a third person and the medical answers are objects
// under their group's name, the season's questions are answers under their keys. Only fields whose form
// the specification fixes are typed, so that a draft save holds nothing a reading could take two ways.
// ---------------------------------------------------------------------------------------------------------

export function aboutInput(birthDate: string, givenName = 'Ana'): Record<string, unknown> {
  return { givenName, familyName: 'Example', birthDate };
}

export interface PastorGroup {
  name: string;
  email: string;
}

export function churchInput(pastor: PastorGroup | null): Record<string, unknown> {
  return {
    church: 'Example Church',
    pastor: pastor ?? { name: '', email: '' },
  };
}

export interface MedicalGroup {
  hasNeeds?: boolean;
  needs: string;
  allergies: string;
  diet: string;
}

export function healthInput(medical: MedicalGroup): Record<string, unknown> {
  return { medical };
}

export interface GuardianGroup {
  name: string;
  relationship: string;
  email: string;
  locale: 'en' | 'ro' | 'es';
}

export function guardianInput(guardian: GuardianGroup): Record<string, unknown> {
  return { guardian };
}

export function seasonInput(answers: Record<string, string>): Record<string, unknown> {
  return { ...answers };
}

// ---------------------------------------------------------------------------------------------------------
// Drafts through the services
// ---------------------------------------------------------------------------------------------------------

/** A draft made by `startApplication` in the person's own context. */
export function startDraft(
  world: World,
  person: string,
  season: string,
  about: unknown,
): ReturnType<typeof startApplication> {
  return asOwner(world, person, (client) =>
    startApplication(client, world.ring, { person, season, about }),
  );
}

// ---------------------------------------------------------------------------------------------------------
// Rows written past the services
// ---------------------------------------------------------------------------------------------------------

export interface RawApplication {
  season: string;
  person: string;
  definition: string;
  core?: Record<string, unknown>;
}

/** An application put in through the superuser (no context: the guard leaves who acts aside). */
export async function insertApplication(world: World, row: RawApplication): Promise<string> {
  const inserted = await adminRow<{ id: string }>(
    world,
    `insert into application (season_id, person_id, form_definition_id, core)
     values ($1, $2, $3, $4::jsonb) returning id`,
    [row.season, row.person, row.definition, JSON.stringify(row.core ?? {})],
  );
  return inserted.id;
}

/** Sends an application through the superuser: the move the guard allows with no context. */
export async function markSubmitted(world: World, application: string): Promise<void> {
  await asAdmin(world, async (client) => {
    const result = await client.query(
      `update application
          set status = 'submitted', submitted_at = now(), idempotency_key = gen_random_uuid(),
              version = version + 1
        where id = $1`,
      [application],
    );
    expect(result.rowCount).toBe(1);
  });
}

type SealedTable = (typeof SEALED_TABLES)[keyof typeof SEALED_TABLES];

/**
 * A row of a sealed table put in through the superuser, sealed with the ring for its own id; `extra` holds
 * the table's other columns (`complete`, `part`, `question_key`). Returns the row's id.
 */
export async function insertSealed(
  world: World,
  of: SealedTable,
  application: string,
  value: JsonValue,
  extra: Record<string, string | boolean>,
): Promise<string> {
  const id = randomUUID();
  const sealed = seal(world.ring, of, id, value);
  const names = Object.keys(extra);
  const columns = ['id', 'application_id', 'key_id', 'sealed', ...names];
  const values: unknown[] = [
    id,
    application,
    sealed.keyId,
    Buffer.from(sealed.sealed),
    ...Object.values(extra),
  ];
  const placeholders = values.map((_, index) => `$${String(index + 1)}`);
  await asAdmin(world, (client) =>
    client.query(
      `insert into ${client.escapeIdentifier(of.table)} (${columns.map((name) => client.escapeIdentifier(name)).join(', ')})
       values (${placeholders.join(', ')})`,
      values,
    ),
  );
  return id;
}

// ---------------------------------------------------------------------------------------------------------
// Searches for a plain value
// ---------------------------------------------------------------------------------------------------------

/**
 * Every place of the database where one of `needles` is found in plain: each table of the schema `public`
 * read whole as text by the superuser, each needle looked for as it is and as the hex of its bytes (the
 * form a `bytea` column is written in). Returns `table: needle` lines.
 */
export async function plainValuesInDatabase(
  world: World,
  needles: readonly string[],
): Promise<string[]> {
  return asAdmin(world, async (client) => {
    const tables = await client.query<{ name: string }>(
      `select tablename as name from pg_catalog.pg_tables where schemaname = 'public' order by tablename`,
    );
    const found: string[] = [];
    for (const { name } of tables.rows) {
      const result = await client.query<{ row: string }>(
        `select t::text as row from public.${client.escapeIdentifier(name)} t`,
      );
      const text = result.rows.map((row) => row.row).join('\n');
      for (const needle of needles) {
        const hex = Buffer.from(needle, 'utf8').toString('hex');
        if (text.includes(needle) || text.toLowerCase().includes(hex))
          found.push(`${name}: ${needle}`);
      }
    }
    return found;
  });
}

/** Whether the table holds the needle anywhere, as text or as hex: the positive control of the search. */
export async function tableHolds(world: World, table: string, needle: string): Promise<boolean> {
  return asAdmin(world, async (client) => {
    const result = await client.query<{ row: string }>(
      `select t::text as row from public.${client.escapeIdentifier(table)} t`,
    );
    const text = result.rows.map((row) => row.row).join('\n');
    return (
      text.includes(needle) ||
      text.toLowerCase().includes(Buffer.from(needle, 'utf8').toString('hex'))
    );
  });
}

export interface Capture {
  /** Stops listening and gives everything written while it listened. */
  stop(): string;
}

/** Listens to what the process writes out: standard output and error, and every method of `console`. */
export function captureOutput(): Capture {
  const chunks: string[] = [];
  const keep = (args: unknown[]): void => {
    chunks.push(
      args.map((arg) => (typeof arg === 'string' ? arg : inspect(arg, { depth: 10 }))).join(' '),
    );
  };
  const spies = [
    vi.spyOn(process.stdout, 'write'),
    vi.spyOn(process.stderr, 'write'),
    ...(['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((method) =>
      vi.spyOn(console, method),
    ),
  ];
  return {
    stop(): string {
      for (const spy of spies) {
        for (const call of spy.mock.calls) keep(call);
        spy.mockRestore();
      }
      return chunks.join('\n');
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Added for the integration tests 16 to 19 and 22 to 24: the published pages a consent names, a whole
// application filled through the services, sending, and the outbox's lane statements run against a mail
// catcher. The inputs read decision 8 as `core.test.ts` reads it: the groups of a third person and the
// medical answers as objects under their group's name, a phone as the two inputs of decision 9 (the
// selector's country under `phoneCountry`, the national number under `phone`), a yes or no as a boolean, the
// consents as booleans under `consents`, their key in `core`.
// ---------------------------------------------------------------------------------------------------------

/** `APP_ORIGIN` of the tests: the guardian's link and the buttons of the messages point here. */
export const APP_ORIGIN = 'https://app.example.org';

/** `MAIL_ADDRESS_SECRET` of the tests: 32 random bytes of the process's own. */
export const ADDRESS_SECRET: Uint8Array = randomBytes(32);

/** The settings a sender of the applicant's messages and of the guardian's takes. */
export function sendSettings(): TemplateSettings & { addressSecret: Uint8Array } {
  return {
    orgName: 'Example Mission',
    allowedOrigins: [APP_ORIGIN, 'https://www.example.org'],
    appOrigin: APP_ORIGIN,
    addressSecret: ADDRESS_SECRET,
  };
}

/**
 * A published revision of the page `key` (`privacy`, `rules`), put in through the superuser; the page is
 * made when it is not there. Returns the revision's id, which a consent's reference names.
 */
export async function publishPage(world: World, key: string): Promise<string> {
  return asAdmin(world, async (client) => {
    await client.query('insert into page (key) values ($1) on conflict (key) do nothing', [key]);
    const result = await client.query<{ id: string }>(
      `insert into page_revision (page_id, number, status, blocks, created_by, published_at, published_by)
       select p.id, coalesce((select max(r.number) from page_revision r where r.page_id = p.id), 0) + 1,
              'published', '[]'::jsonb, $2, now(), $2
         from page p where p.key = $1
       returning id`,
      [key, world.staff],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no revision');
    return row.id;
  });
}

/** The guardian's group as typed: a phone, an email or both. */
export interface GuardianDetailsInput {
  name: string;
  relationship: string;
  email?: string;
  phone?: { country: string; national: string };
  locale: 'en' | 'ro' | 'es';
}

export interface FullApplication {
  birthDate: string;
  givenName?: string;
  /** The guardian's group, for a minor; left out for an adult. */
  guardian?: GuardianDetailsInput;
  /** The plain values of the sealed groups, so that a test can look for them. */
  pastorName?: string;
  allergies?: string;
  sensitiveAnswer?: string;
}

/** The pastor's name, the allergy and the sensitive answer a whole application carries when not given. */
export const PLAIN = {
  pastorName: 'Andrei Exemplaru',
  allergies: 'Invented allergy to kiwi and sesame',
  sensitiveAnswer: 'An invented sensitive answer about a quiet past',
} as const;

/** The input of every step with fields after `about`, in the order of the steps (decision 14). */
export function fullSteps(full: FullApplication): [StepKey, Record<string, unknown>][] {
  const steps: [StepKey, Record<string, unknown>][] = [
    [
      'contact',
      {
        phoneCountry: 'RO',
        phone: '0722 123 456',
        country: 'RO',
        city: 'Satul Exemplu',
      },
    ],
    [
      'church',
      {
        church: 'Biserica Exemplu',
        pastor: {
          name: full.pastorName ?? PLAIN.pastorName,
          phoneCountry: 'RO',
          phone: '0744 555 013',
          email: 'pastor.example@example.org',
        },
        service: 'Invented service at the Sunday school for three years.',
      },
    ],
    [
      'help',
      {
        experienceChildren: 'Invented games and stories with the little ones.',
        earlierTrips: 'None so far.',
        helpDuring: ['games', 'songs'],
        helpBefore: ['prayer'],
      },
    ],
    [
      'health',
      {
        medical: {
          hasNeeds: true,
          needs: '',
          allergies: full.allergies ?? PLAIN.allergies,
          diet: '',
        },
        emergency: {
          name: 'Maria Example',
          relationship: 'mother',
          phoneCountry: 'RO',
          phone: '0733 555 012',
        },
      },
    ],
  ];
  if (full.guardian !== undefined)
    steps.push(['guardian', { guardian: guardianFields(full.guardian) }]);
  steps.push(
    ['dependents', { hasDependents: false }],
    [
      'season',
      {
        [Q_SHORT]: 'An invented short answer',
        [Q_CHOICE]: optionKey(1),
        [Q_SENSITIVE]: full.sensitiveAnswer ?? PLAIN.sensitiveAnswer,
      },
    ],
    ['consents', { consents: { privacy: true, conduct: true, photo: false } }],
  );
  return steps;
}

/** The guardian's group as the step posts it: a phone as its two inputs (decision 9). */
function guardianFields(details: GuardianDetailsInput): Record<string, unknown> {
  const { phone, ...rest } = details;
  return phone === undefined
    ? rest
    : { ...rest, phoneCountry: phone.country, phone: phone.national };
}

/** The input of the step `about` of a whole application. */
export function fullAbout(full: FullApplication): Record<string, unknown> {
  return {
    givenName: full.givenName ?? 'Ana',
    familyName: 'Example',
    birthDate: full.birthDate,
    languages: ['ro', 'en'],
    tshirtSize: 'm',
    tshirtFit: 'fitted',
  };
}

/**
 * `saveStep` with a pool of `app_rw` of its own, the tests' counter secret and settings, at the version the
 * caller gives: the counter, the save and a guardian's request each take a connection of that pool. `shown`
 * is the language the consents' texts were drawn in, when the caller says one.
 */
export function saveWith(
  world: World,
  person: string,
  application: { id: string; version: number },
  step: StepKey,
  input: unknown,
  shown?: 'en' | 'ro' | 'es',
): Promise<{ application: OwnApplication; moved: boolean }> {
  return withAppPool(world, (pool) =>
    saveStep(pool, world.ring, {
      person,
      application: application.id,
      version: application.version,
      step,
      input,
      shown,
      secret: world.secret,
      settings: sendSettings(),
    }),
  );
}

/** Saves one step in the person's own context; gives the application as the save left it. */
export async function saveOwnStep(
  world: World,
  person: string,
  application: { id: string; version: number },
  step: StepKey,
  input: unknown,
): Promise<OwnApplication> {
  return (await saveWith(world, person, application, step, input)).application;
}

/** A draft made by `startApplication` with every step after it saved: ready to be sent. */
export async function fillApplication(
  world: World,
  person: string,
  season: string,
  full: FullApplication,
): Promise<OwnApplication> {
  let application = await startDraft(world, person, season, fullAbout(full));
  for (const [step, input] of fullSteps(full)) {
    application = await saveOwnStep(world, person, application, step, input);
  }
  return application;
}

/** Runs `work` with a pool of `app_rw` of its own, ended afterwards. */
export async function withAppPool<T>(
  world: World,
  work: (pool: pg.Pool) => Promise<T>,
): Promise<T> {
  const pool = new pg.Pool({ connectionString: world.database.urls.app, max: 3 });
  try {
    return await work(pool);
  } finally {
    await pool.end();
  }
}

/** `submitApplication` with a pool of its own and the tests' settings. */
export function submitOwn(
  world: World,
  person: string,
  application: { id: string; version: number },
  submission: string,
): Promise<'submitted' | 'already'> {
  return withAppPool(world, (pool) =>
    submitApplication(pool, world.ring, {
      person,
      application: application.id,
      version: application.version,
      submission,
      settings: sendSettings(),
    }),
  );
}

/**
 * The hits of the person under the limit of saves (decision 15), summed over its windows, as the superuser
 * reads `rate_counter`: the row is found by the HMAC of the person's id under the tests' counter secret.
 */
export async function saveCounter(world: World, person: string): Promise<number> {
  return adminCount(
    world,
    `select coalesce(sum(hits), 0) as n from rate_counter where name = 'application.save' and subject = $1`,
    [createHmac('sha256', world.secret).update(person).digest()],
  );
}

/** Sets the person's hits of the present window of the limit of saves, whose row is there after one save. */
export async function setSaveCounter(world: World, person: string, hits: number): Promise<void> {
  const changed = await adminRows(
    world,
    `update rate_counter set hits = $2 where name = 'application.save' and subject = $1 returning hits`,
    [createHmac('sha256', world.secret).update(person).digest(), hits],
  );
  if (changed.length !== 1) throw new Error('The person has no one window of saves');
}

/** The application's version as the database holds it. */
export async function versionOf(world: World, application: string): Promise<number> {
  const row = await adminRow<{ version: number }>(
    world,
    'select version from application where id = $1',
    [application],
  );
  return row.version;
}

/** A sender of the tests to a catcher of their own. */
export const FROM = { name: 'Example Mission', address: 'missions@example.org' };

export interface Delivered {
  id: string;
  providerId: string;
}

/**
 * One pass of the outbox's own lane statements, in the order the worker's lane runs them
 * (apps/worker/src/mail/lane.ts, which this package does not import): every due row claimed under
 * `mail-delivery`, sent to the catcher, and marked sent. Gives the rows it sent with the provider's ids.
 */
export async function deliverQueued(world: World, mailer: Mailer): Promise<Delivered[]> {
  const pool = new pg.Pool({ connectionString: world.database.urls.worker, max: 2 });
  try {
    const now = new Date(Date.now() + 60_000);
    const claimed = await withContext(pool, { system: 'mail-delivery' }, (client) =>
      claimDue(client, 20, now),
    );
    const delivered: Delivered[] = [];
    for (const row of claimed) {
      const result = await mailer.send({
        id: row.id,
        from: FROM,
        to: row.recipient,
        ...(row.replyTo === undefined ? {} : { replyTo: row.replyTo }),
        subject: row.subject,
        text: row.text,
        html: row.html,
      });
      if (result.outcome !== 'sent') throw new Error('the catcher did not take the message');
      const providerId = result.providerId;
      await withContext(pool, { system: 'mail-delivery' }, (client) =>
        markSent(client, row.id, providerId, now),
      );
      delivered.push({ id: row.id, providerId });
    }
    return delivered;
  } finally {
    await pool.end();
  }
}

/** A catcher and a mailer that sends to it, for one file. */
export async function startMail(): Promise<{
  catcher: Catcher;
  mailer: Mailer;
  close(): Promise<void>;
}> {
  const catcher = await startCatcher();
  const mailer = createSmtpMailer({ host: '127.0.0.1', port: catcher.port, secure: false });
  return {
    catcher,
    mailer,
    async close() {
      await mailer.close();
      await catcher.close();
    },
  };
}
