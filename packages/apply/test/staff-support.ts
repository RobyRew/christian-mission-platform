/**
 * What the staff integration tests of docs/slices/P1-13.md share, over `support.ts`: staff with the roles
 * the tests name, held in rows of `role_assignment`; their contexts, made from the actor the database gives
 * (`loadActor`, `contextsFor`) as a route makes them; regions with their countries; sent applications in any
 * status, with their sealed groups; files; and readers of what a call wrote.
 *
 * Rows of the fixtures are written through the superuser with no context, who passes row security and whom
 * the guards let set a scene: the tests read what the functions and the database do with them.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import { expect } from 'vitest';

import { contextsFor } from '../../core/src/access/authorize.ts';
import type { Actor } from '../../core/src/access/authorize.ts';
import type { PermissionKey, RoleKey } from '../../core/src/access/catalogue.ts';
import { loadActor } from '../../db/src/actor.ts';
import { type JsonValue, seal } from '../../db/src/c3/core.ts';
import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { StaffError } from '../src/staff/errors.ts';
import {
  PLAIN,
  Q_CHOICE,
  Q_SENSITIVE,
  Q_SHORT,
  SEALED_TABLES,
  type World,
  ZONE,
  adminRow,
  adminRows,
  asAdmin,
  asApp,
  dayIn,
  insertApplication,
  insertDefinition,
  insertSealed,
  markSubmitted,
  newAddress,
  rejectionOf,
  seedPerson,
  standardQuestions,
  yearsBefore,
} from './support.ts';

// ---------------------------------------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------------------------------------

export interface Places {
  regionA: string;
  regionB: string;
}

/** The countries of the two regions, and one that lies in none. */
export const COUNTRY = { regionA: 'RO', regionB: 'ES', none: 'DE' } as const;

/** Two regions, each with one country. */
export async function seedRegions(world: World): Promise<Places> {
  const made = async (name: string, country: string): Promise<string> => {
    const { id } = await adminRow<{ id: string }>(
      world,
      `insert into region (key, name) values ($1, jsonb_build_object('en', $2::text)) returning id::text as id`,
      [`example-${name.toLowerCase()}`, `Example Region ${name}`],
    );
    await adminRows(world, `insert into country_region (country, region_id) values ($1, $2)`, [
      country,
      id,
    ]);
    return id;
  };
  return {
    regionA: await made('A', COUNTRY.regionA),
    regionB: await made('B', COUNTRY.regionB),
  };
}

export interface StaffSeason {
  id: string;
  startsOn: string;
  definition: string;
}

/** A season in any state, with a published version of the standard questions. */
export async function seasonIn(
  world: World,
  state: 'registration_open' | 'preparation' | 'thanks' | 'archived',
  name = 'Example Season',
): Promise<StaffSeason> {
  const startsOn = await dayIn(world, ZONE, 60);
  const { id } = await adminRow<{ id: string }>(
    world,
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ($1, jsonb_build_object('en', $2::text), 'mission', $3, $4, current_date - 10, current_date + 10,
             $5::date, $5::date + 10)
     returning id::text as id`,
    [`example-${randomBytes(6).toString('hex')}`, name, ZONE, state, startsOn],
  );
  return { id, startsOn, definition: await insertDefinition(world, id, 1, standardQuestions()) };
}

/** Moves a season's first day, in the context the season's guard asks for. */
export async function moveFirstDay(
  world: World,
  season: string,
  day: string,
  by: string,
): Promise<void> {
  await asAdminUnder(world, handMade(by, 'seasons.manage', { org: true }), async (client) => {
    const { rowCount } = await client.query(
      `update season set starts_on = $2::date, version = version + 1 where id = $1`,
      [season, day],
    );
    expect(rowCount).toBe(1);
  });
}

// ---------------------------------------------------------------------------------------------------------
// Staff and their contexts
// ---------------------------------------------------------------------------------------------------------

export type Held =
  { role: RoleKey } | { role: RoleKey; season: string } | { role: RoleKey; region: string };

/** An assignment that stands, put in through the superuser; returns its id. */
export async function grantRole(world: World, person: string, held: Held): Promise<string> {
  const season = 'season' in held ? held.season : null;
  const region = 'region' in held ? held.region : null;
  const scope = season !== null ? 'season' : region !== null ? 'region' : 'org';
  const { id } = await adminRow<{ id: string }>(
    world,
    `insert into role_assignment (person_id, role, scope_type, season_id, region_id, active)
     values ($1, $2, $3, $4, $5, true) returning id::text as id`,
    [person, held.role, scope, season, region],
  );
  return id;
}

export interface StaffOptions {
  givenName?: string;
  locale?: 'en' | 'ro' | 'es';
  /** An address, verified unless said otherwise; left out, one of the helper's own. */
  email?: string;
  verified?: boolean;
}

/** A staff member with a verified address and the assignments given. */
export async function seedStaff(
  world: World,
  held: readonly Held[],
  options: StaffOptions = {},
): Promise<string> {
  const person = await seedPerson(world, {
    givenName: options.givenName ?? 'Staff',
    source: 'staff',
    email: options.email ?? newAddress('staff'),
    verified: options.verified ?? true,
    locale: options.locale ?? 'en',
  });
  for (const one of held) await grantRole(world, person, one);
  return person;
}

/** The actor the database gives for a person, in a session with a second factor. */
export async function actorNow(world: World, person: string): Promise<Actor> {
  const actor = await withClient(world.database.urls.app, (client) =>
    loadActor(client, person, { secondFactor: true }),
  );
  if (actor === undefined) throw new Error('no actor');
  return actor;
}

/** What the routes of this slice find true of a way: the two conditions of the medical details. */
export const ROUTE_HOLDS: readonly string[] = ['application_submitted', 'season_not_archived'];

/**
 * The context a route makes of an actor for one permission: the first of `contextsFor` whose conditions the
 * route holds, with the reason when one is given; with none, a context that names the person and the
 * permission and opens nothing.
 */
export function contextOf(
  actor: Actor,
  permission: PermissionKey,
  options: { reason?: string | undefined } = {},
): Context {
  const found = contextsFor(actor, permission, options).find((context) =>
    context.conditions.every((condition) => ROUTE_HOLDS.includes(condition)),
  );
  return { actor: found ?? empty(actor.person, permission) };
}

function empty(person: string, purpose: string) {
  return { person, purpose, permissions: [], regions: [], seasons: [], teams: [] };
}

/** A context built by hand, as a page that forgot to ask who its person is would build it. */
export function handMade(
  person: string,
  permission: string,
  where: {
    org?: boolean;
    seasons?: readonly string[];
    regions?: readonly string[];
    conditions?: readonly string[];
    reason?: string;
  },
): Context {
  return {
    actor: {
      ...empty(person, permission),
      permissions: where.org === true ? [permission] : [],
      seasons: where.seasons ?? [],
      regions: where.regions ?? [],
      conditions: where.conditions ?? [],
      ...(where.reason === undefined ? {} : { reason: where.reason }),
    },
  };
}

/** Runs `work` as `app_rw` in the context of a staff member for one permission, made from their actor. */
export async function asStaff<T>(
  world: World,
  person: string,
  permission: PermissionKey,
  work: (client: Client) => Promise<T>,
  options: { reason?: string | undefined } = {},
): Promise<T> {
  return asApp(world, contextOf(await actorNow(world, person), permission, options), work);
}

/**
 * Runs `work` on a connection of the superuser inside a context: row security is passed and the triggers
 * read who acts, so that what answers is the trigger.
 */
export function asAdminUnder<T>(
  world: World,
  context: Context,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  return asAdmin(world, (client) => withContext(client, context, work));
}

// ---------------------------------------------------------------------------------------------------------
// Applications
// ---------------------------------------------------------------------------------------------------------

export type Status =
  'draft' | 'submitted' | 'in_review' | 'accepted' | 'waitlisted' | 'declined' | 'withdrawn';

export interface SeedOptions {
  season: StaffSeason;
  /** The person; left out, one of the helper's own with a verified address. */
  person?: string;
  status?: Status;
  /** Full years on the season's first day. */
  years?: number;
  birthDate?: string;
  country?: string;
  givenName?: string;
  familyName?: string;
  city?: string;
  church?: string;
  locale?: 'en' | 'ro' | 'es';
}

export interface Seeded {
  id: string;
  person: string;
  season: string;
}

/** A whole set of core answers, as the steps store them. */
export function coreAnswers(
  birthDate: string,
  options: Pick<SeedOptions, 'country' | 'givenName' | 'familyName' | 'city' | 'church'> = {},
): Record<string, unknown> {
  return {
    givenName: options.givenName ?? 'Ana',
    familyName: options.familyName ?? 'Example',
    birthDate,
    languages: ['ro', 'en'],
    tshirtSize: 'm',
    tshirtFit: 'fitted',
    phone: '+40722123456',
    phoneCountry: 'RO',
    country: options.country ?? COUNTRY.regionA,
    city: options.city ?? 'Satul Exemplu',
    church: options.church ?? 'Biserica Exemplu',
    service: 'Invented service for three years.',
    experienceChildren: 'Invented games and stories.',
    earlierTrips: 'None so far.',
    helpDuring: ['games'],
    helpBefore: ['prayer'],
    emergency: {
      name: 'Maria Example',
      relationship: 'mother',
      phone: '+40733555012',
      phoneCountry: 'RO',
    },
    hasDependents: false,
    consents: { privacy: true, conduct: true, photo: false, newsletter: false },
  };
}

/** Moves an application through the superuser, with no context. */
export async function forceStatus(
  world: World,
  application: string,
  status: Status,
): Promise<void> {
  await asAdmin(world, async (client) => {
    const { rowCount } = await client.query(
      `update application
          set status = $2, version = version + 1, withdrawn_at = case when $2 = 'withdrawn' then now() end
        where id = $1`,
      [application, status],
    );
    expect(rowCount).toBe(1);
  });
}

/** An application in a status, of an adult of 30 unless said otherwise, put in through the superuser. */
export async function seedApplication(world: World, options: SeedOptions): Promise<Seeded> {
  const person =
    options.person ??
    (await seedPerson(world, {
      givenName: options.givenName ?? 'Ana',
      email: newAddress('applicant'),
      locale: options.locale ?? 'en',
    }));
  const birthDate =
    options.birthDate ?? (await yearsBefore(world, options.season.startsOn, options.years ?? 30));
  const id = await insertApplication(world, {
    season: options.season.id,
    person,
    definition: options.season.definition,
    core: coreAnswers(birthDate, options),
  });
  await adminRows(
    world,
    `update application set extra = $2::jsonb, version = version + 1 where id = $1`,
    [id, JSON.stringify({ [Q_SHORT]: 'An invented short answer', [Q_CHOICE]: 'o0000000001' })],
  );
  const status = options.status ?? 'submitted';
  if (status !== 'draft') await markSubmitted(world, id);
  if (status !== 'draft' && status !== 'submitted') await forceStatus(world, id, status);
  return { id, person, season: options.season.id };
}

/** What each sealed group of an application holds in plain, with a mark of its own for each. */
export interface Marks {
  medical: string;
  sensitive: string;
  guardian: string;
  evidence: string;
  pastor: string;
  note: string;
}

/** Marks a search finds: no two applications share one. */
export function newMarks(): Marks {
  const tail = randomBytes(4).toString('hex');
  return {
    medical: `${PLAIN.allergies} ${tail}`,
    sensitive: `${PLAIN.sensitiveAnswer} ${tail}`,
    guardian: `Example Guardian ${tail}`,
    evidence: `Invented evidence spoken on the phone ${tail}`,
    pastor: `${PLAIN.pastorName} ${tail}`,
    note: `Invented note of the team ${tail}`,
  };
}

/** A row of `application_note` put in through the superuser, sealed for its own id; returns the id. */
export async function insertNote(
  world: World,
  application: string,
  author: string,
  text: string,
): Promise<string> {
  const id = randomUUID();
  // The shape of a sealed note is the helper's own: one is written by `writeNote` where the text is read.
  const value: JsonValue = { text };
  const { keyId, sealed } = seal(
    world.ring,
    { kind: 'note', table: 'application_note' },
    id,
    value,
  );
  await adminRows(
    world,
    `insert into application_note (id, application_id, author, key_id, sealed) values ($1, $2, $3, $4, $5)`,
    [id, application, author, keyId, Buffer.from(sealed)],
  );
  return id;
}

/** The sealed groups the applicant writes, and the evidence of a consent, each with its mark. */
export async function sealGroups(world: World, application: string, marks: Marks): Promise<void> {
  await insertSealed(
    world,
    SEALED_TABLES.medical,
    application,
    { hasNeeds: true, allergies: marks.medical },
    { complete: true },
  );
  await insertSealed(world, SEALED_TABLES.sensitiveAnswer, application, marks.sensitive, {
    question_key: Q_SENSITIVE,
  });
  await insertSealed(
    world,
    SEALED_TABLES.pastor,
    application,
    { name: marks.pastor, email: 'pastor.example@example.org' },
    { complete: true },
  );
  await insertSealed(
    world,
    SEALED_TABLES.guardian,
    application,
    { name: marks.guardian, relationship: 'parent', email: 'guardian@example.org', locale: 'ro' },
    { part: 'details', complete: true },
  );
  await insertSealed(
    world,
    SEALED_TABLES.guardian,
    application,
    { method: 'phone', note: marks.evidence, at: '2026-12-01T10:00:00.000Z' },
    { part: 'evidence', complete: true },
  );
}

/** A guardian's answers to the two required questions, put in through the superuser. */
export async function putGuardianConsent(
  world: World,
  application: Seeded,
  given: boolean,
): Promise<void> {
  await adminRows(
    world,
    `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by)
     select $1::uuid, $2::uuid, kind, 'text:consent.' || kind || '@0123456789abcdef', 'en', $3, 'guardian'
       from unnest(array['guardian_processing', 'guardian_rules']) as kind`,
    [application.person, application.id, given],
  );
}

// ---------------------------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------------------------

/** A PDF the store would have accepted: its row alone, with no name (docs/slices/P1-03.md, decision 9). */
export async function seedAsset(world: World, uploadedBy: string): Promise<string> {
  const { id } = await adminRow<{ id: string }>(
    world,
    `insert into media_asset (kind, content_type, hash, byte_size, state, uploaded_by)
     values ('pdf', 'application/pdf', $1, 100, 'ready', $2) returning id::text as id`,
    [randomBytes(32).toString('hex'), uploadedBy],
  );
  return id;
}

/** A row of `document` put in through the superuser: staff's with a name, or an answer's with its question. */
export async function seedDocument(
  world: World,
  application: string,
  uploadedBy: string,
  of: { name: string } | { question: string; name?: string },
): Promise<{ id: string; asset: string }> {
  const asset = await seedAsset(world, uploadedBy);
  const { id } = await adminRow<{ id: string }>(
    world,
    `insert into document (application_id, question_key, asset_id, uploaded_by, name)
     values ($1, $2, $3, $4, $5) returning id::text as id`,
    [application, 'question' in of ? of.question : null, asset, uploadedBy, of.name ?? null],
  );
  return { id, asset };
}

// ---------------------------------------------------------------------------------------------------------
// Refusals and records
// ---------------------------------------------------------------------------------------------------------

/** The refusal of `promise` as a `StaffError`; fails the test when it is another error. */
export async function staffErrorOf(promise: Promise<unknown>): Promise<StaffError> {
  const error = await rejectionOf(promise);
  expect(error).toBeInstanceOf(StaffError);
  if (!(error instanceof StaffError)) throw new Error('the refusal is not a StaffError');
  return error;
}

export interface AccessRow extends Record<string, unknown> {
  kind: string;
  subject: string;
  filter: Record<string, unknown>;
  row_count: number;
  actor: string | null;
}

/** What was written to `data_access_event` while `work` ran, by anyone, in order. */
export async function accessDuring(world: World, work: () => Promise<unknown>) {
  const before = await highest(world, 'data_access_event');
  await work();
  return adminRows<AccessRow>(
    world,
    `select kind, subject, filter, row_count, actor_person::text as actor
       from data_access_event where id > $1 order by id`,
    [before],
  );
}

export interface AuditRow extends Record<string, unknown> {
  action: string;
  entity: string;
  entity_id: string | null;
  fields: string[];
  actor: string | null;
}

/** What was written to `audit_event` while `work` ran, by anyone, in order. */
export async function auditDuring(world: World, work: () => Promise<unknown>) {
  const before = await highest(world, 'audit_event');
  await work();
  return adminRows<AuditRow>(
    world,
    `select action, entity, entity_id, fields, actor_person::text as actor
       from audit_event where id > $1 order by id`,
    [before],
  );
}

async function highest(world: World, table: 'audit_event' | 'data_access_event'): Promise<string> {
  const row = await adminRow<{ id: string }>(
    world,
    `select coalesce(max(id), 0)::text as id from ${table}`,
  );
  return row.id;
}

/** The status and the version of an application as the superuser reads them. */
export async function stateOf(
  world: World,
  application: string,
): Promise<{ status: string; version: number }> {
  return adminRow(world, 'select status, version from application where id = $1', [application]);
}

/** Everything a value holds, as text: what a page could draw of it, whatever its shape. */
export function textOf(value: unknown): string {
  return value === undefined ? '' : JSON.stringify(value);
}
