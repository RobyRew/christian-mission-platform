/**
 * A season and what hangs off it in the tables `season`, `season_cost`, `season_region_contact`,
 * `season_state_text` and `season_transition` (docs/slices/P1-01.md, decisions 3 to 6, 11, 16 to 18 and 20;
 * migration 0016_season.sql): reading, creating and editing a season, its costs, contacts, words and hero.
 *
 * Every function runs inside its caller's `withContext`, on the connection of that transaction, and sends
 * raw SQL with bound values only. A calendar day is read and written as the text `YYYY-MM-DD` and an hour as
 * `HH:MM` (the lead's ruling L2).
 *
 * A write names the version the caller read (`expected`): the season row is locked and compared first
 * (`not_found` when it is gone, `stale` when its version is another), and the write raises the version by
 * one and sets `updated_at` in the same statement. A write to a cost, a contact, the words or the hero
 * raises the season's version too. Each write records one change naming the fields it changed, never a
 * value. A refusal of a check of the database becomes `invalid` with the field its constraint names, and a
 * value the database cannot read (SQLSTATE class 22) `invalid` without a field; a refusal of `season_guard`
 * or of row security becomes `not_allowed`. The driver's message is never passed on.
 *
 * The database holds the rules a bug here must not break (`season_guard`, the checks of the tables, row
 * security of the contacts); this module checks the input before it writes, so that a refusal names fields.
 */
import { isId } from '@platform/core/access/scopes';
import { PUBLIC_STATES, type SeasonState } from '@platform/core/season/states';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';
import type { Translated } from '@platform/forms/definition';
import type { z } from 'zod';

import { SeasonError } from './errors.ts';
import {
  AGE_FIELDS,
  AgesInput,
  COLUMN_OF,
  costNoteSchema,
  fieldsOf,
  headlineSchema,
  heroAltSchema,
  isCurrency,
  REGION_KEY,
  regionInput,
  type RegionInput,
  SeasonInput,
  type SeasonValues,
  sentenceSchema,
} from './input.ts';

export { SeasonInput, type SeasonValues } from './input.ts';

/** The kinds the table holds; the input takes `mission` only (A-15). */
export type SeasonKind = 'mission' | 'event' | 'training';

export interface Season {
  id: string;
  slug: string;
  name: Translated;
  /** The town or region as visitors read it (docs/slices/P1-21.md); null when none was given. */
  place: Translated | null;
  kind: SeasonKind;
  timeZone: string;
  featured: boolean;
  state: SeasonState;
  autoAdvance: boolean;
  /** Raised by one by every write of the season or of what hangs off it (decision 17). */
  version: number;
  /** Calendar days, `YYYY-MM-DD`, in the season's zone. */
  registrationOpensOn: string | null;
  registrationClosesOn: string | null;
  trainingDay: string | null;
  startsOn: string | null;
  endsOn: string | null;
  evaluationDay: string | null;
  /** What the season promises (docs/slices/P1-22.md, P-297), each null when it promises nothing. */
  answersOn: string | null;
  contributionDueOn: string | null;
  travelDueOn: string | null;
  /** The age that is said. The lowest that is taken is read by `readLowestAge` alone. */
  statedAge: number | null;
  /** `HH:MM`; null is 10:00 in the season's zone (A-16). */
  startHour: string | null;
  trainingVenue: string | null;
  trainingAddress: string | null;
  /** `HH:MM`. */
  trainingHour: string | null;
  /** `season_start_instant` of the start day and hour (decision 15); null without a start day. */
  startsAt: Date | null;
  /** The hero picture; `alt` null is a decorative picture (decision 16). */
  hero: { asset: string; alt: Translated | null } | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SeasonCost {
  /** The region's key. */
  region: string;
  regionName: Translated;
  amountMinor: number | null;
  currency: string | null;
  note: Translated | null;
  updatedAt: Date;
}

export interface Region {
  id: string;
  key: string;
  name: Translated;
  position: number;
  countries: string[];
}

export interface SeasonContact {
  /** The region's key. */
  region: string;
  person: string;
  /** The given and family name. */
  name: string;
}

export interface ContactCandidate {
  person: string;
  name: string;
}

export interface SeasonWords {
  state: SeasonState;
  headline: Translated;
  sentence: Translated | null;
}

export interface SeasonTransition {
  from: SeasonState;
  to: SeasonState;
  automatic: boolean;
  at: Date;
}

type TranslatedInput = z.input<typeof headlineSchema>;

// ---------------------------------------------------------------------------------------------------------
// Rows and refusals
// ---------------------------------------------------------------------------------------------------------

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function rowCountOf(result: unknown): number {
  return (result as { rowCount: number | null }).rowCount ?? 0;
}

function dateOf(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/** An id in the one spelling the database gives, or `null` for a value that is no id. */
function idOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.toLowerCase();
  return isId(id) ? id : null;
}

function isVersion(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 2_147_483_647
  );
}

/** The field each constraint of the tables names, as a refusal gives it. */
const CONSTRAINT_FIELDS: Readonly<Record<string, readonly string[]>> = {
  season_slug_key: ['slug'],
  season_slug_check: ['slug'],
  season_name_check: ['name'],
  season_place: ['place'],
  season_kind_check: ['kind'],
  season_time_zone_check: ['time_zone'],
  season_training_venue_check: ['training_venue'],
  season_training_address_check: ['training_address'],
  season_registration_order: ['registration_closes_on'],
  season_closes_before_start: ['registration_closes_on'],
  season_dates_order: ['ends_on'],
  season_answers_order: ['answers_on'],
  season_answers_before_start: ['answers_on'],
  season_contribution_due: ['contribution_due_on'],
  season_travel_due: ['travel_due_on'],
  season_stated_age: ['stated_age'],
  season_lowest_age_range: ['lowest_age'],
  season_public_dates: ['registration_opens_on', 'starts_on', 'ends_on'],
  season_registration_dates: ['registration_closes_on'],
  season_featured_public: ['featured'],
  season_one_featured: ['featured'],
  season_hero_alt: ['hero_alt'],
  season_hero_alt_asset: ['hero_alt'],
  season_hero_asset_id_fkey: ['hero_asset_id'],
  season_cost_amount_minor_check: ['amount_minor'],
  season_cost_currency_check: ['currency'],
  season_cost_note_check: ['note'],
  season_cost_amount: ['amount_minor', 'currency'],
  season_cost_something: ['amount_minor', 'note'],
  season_cost_region_id_fkey: ['region'],
  season_region_contact_region_id_fkey: ['region'],
  season_region_contact_person_id_fkey: ['person'],
  season_state_text_state_check: ['state'],
  season_state_text_headline_check: ['headline'],
  season_state_text_sentence_check: ['sentence'],
};

/** Codes of the checks whose refusal is `invalid`: a check, a unique key, a foreign key. */
const CHECK_CODES: ReadonlySet<string> = new Set(['23514', '23505', '23503']);
/** A second row under a unique key. */
const UNIQUE_VIOLATION = '23505';
/** A refusal of row security, or of a right. */
const INSUFFICIENT_PRIVILEGE = '42501';
/** The class of SQLSTATE of a value the database cannot read (a data exception), such as `22008`. */
const DATA_EXCEPTION_CLASS = '22';

/**
 * The error of this package for a refusal of the database, or `null` for any other error: a check names
 * its fields (`invalid`); a data exception (class 22) is `invalid` without a field, since the driver names
 * the value and not its column; `season_guard`, `season_transition_guard` and row security give
 * `not_allowed`. Neither the driver's message nor its detail is carried.
 */
export function seasonRefusal(error: unknown): SeasonError | null {
  if (typeof error !== 'object' || error === null || error instanceof SeasonError) return null;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  if (code === INSUFFICIENT_PRIVILEGE) return new SeasonError('not_allowed');
  if (typeof code === 'string' && code.length === 5 && code.startsWith(DATA_EXCEPTION_CLASS)) {
    return new SeasonError('invalid');
  }
  if (typeof code !== 'string' || !CHECK_CODES.has(code)) return null;
  if (constraint === 'season_guard' || constraint === 'season_transition_guard') {
    return new SeasonError('not_allowed');
  }
  const fields = typeof constraint === 'string' ? CONSTRAINT_FIELDS[constraint] : undefined;
  return fields === undefined
    ? new SeasonError('invalid')
    : new SeasonError('invalid', { fields: [...fields] });
}

/** Runs `work` and turns a refusal of the database into this package's error. */
async function refused<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const refusal = seasonRefusal(error);
    if (refusal !== null) throw refusal;
    throw error;
  }
}

/** A translated text in one spelling, its keys in order, so that two readings of one value compare equal. */
function translatedText(value: Translated | null): string {
  if (value === null) return '';
  return JSON.stringify([value.en, value.ro ?? null, value.es ?? null]);
}

function sameTranslated(a: Translated | null, b: Translated | null): boolean {
  return translatedText(a) === translatedText(b);
}

// ---------------------------------------------------------------------------------------------------------
// The season
// ---------------------------------------------------------------------------------------------------------

/** The columns of a season, in the order `seasonOf` reads them; `s` is `season`. */
const SEASON_COLUMNS = `s.id, s.slug, s.name, s.place, s.kind, s.time_zone, s.featured, s.state, s.auto_advance,
  s.version, s.registration_opens_on::text as registration_opens_on,
  s.registration_closes_on::text as registration_closes_on, s.training_day::text as training_day,
  s.starts_on::text as starts_on, s.ends_on::text as ends_on, s.evaluation_day::text as evaluation_day,
  s.answers_on::text as answers_on, s.contribution_due_on::text as contribution_due_on,
  s.travel_due_on::text as travel_due_on, s.stated_age,
  to_char(s.start_hour, 'HH24:MI') as start_hour, s.training_venue, s.training_address,
  to_char(s.training_hour, 'HH24:MI') as training_hour,
  case when s.starts_on is not null
    then season_start_instant(s.starts_on, s.start_hour, s.time_zone)
  end as starts_at,
  s.hero_asset_id, s.hero_alt, s.created_at, s.updated_at`;

interface SeasonRow {
  id: string;
  slug: string;
  name: Translated;
  place: Translated | null;
  kind: SeasonKind;
  time_zone: string;
  featured: boolean;
  state: SeasonState;
  auto_advance: boolean;
  version: number;
  registration_opens_on: string | null;
  registration_closes_on: string | null;
  training_day: string | null;
  starts_on: string | null;
  ends_on: string | null;
  evaluation_day: string | null;
  answers_on: string | null;
  contribution_due_on: string | null;
  travel_due_on: string | null;
  stated_age: number | null;
  start_hour: string | null;
  training_venue: string | null;
  training_address: string | null;
  training_hour: string | null;
  starts_at: Date | string | null;
  hero_asset_id: string | null;
  hero_alt: Translated | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function seasonOf(row: SeasonRow): Season {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    place: row.place ?? null,
    kind: row.kind,
    timeZone: row.time_zone,
    featured: row.featured,
    state: row.state,
    autoAdvance: row.auto_advance,
    version: row.version,
    registrationOpensOn: row.registration_opens_on,
    registrationClosesOn: row.registration_closes_on,
    trainingDay: row.training_day,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    evaluationDay: row.evaluation_day,
    answersOn: row.answers_on ?? null,
    contributionDueOn: row.contribution_due_on ?? null,
    travelDueOn: row.travel_due_on ?? null,
    statedAge: row.stated_age ?? null,
    startHour: row.start_hour,
    trainingVenue: row.training_venue,
    trainingAddress: row.training_address,
    trainingHour: row.training_hour,
    startsAt: row.starts_at === null ? null : dateOf(row.starts_at),
    hero:
      row.hero_asset_id === null ? null : { asset: row.hero_asset_id, alt: row.hero_alt ?? null },
    createdAt: dateOf(row.created_at),
    updatedAt: dateOf(row.updated_at),
  };
}

/** The seasons, drafts first, then the newest start first; a season without a start before the others. */
export async function listSeasons(client: Queryable): Promise<Season[]> {
  const result = await client.query(
    `select ${SEASON_COLUMNS} from season s
      order by (s.state = 'draft') desc, s.starts_on desc nulls first, s.created_at desc, s.id`,
  );
  return rowsOf<SeasonRow>(result).map(seasonOf);
}

/**
 * The season with this id, or `null`. With `lock`, the row is locked for the rest of the transaction
 * (`for update`), as a write and a change of state take it (decision 17).
 */
export async function getSeason(
  client: Queryable,
  id: string,
  options: { lock?: boolean } = {},
): Promise<Season | null> {
  const seasonId = idOf(id);
  if (seasonId === null) return null;
  const result = await client.query(
    `select ${SEASON_COLUMNS} from season s where s.id = $1${options.lock === true ? ' for update of s' : ''}`,
    [seasonId],
  );
  const [row] = rowsOf<SeasonRow>(result);
  return row === undefined ? null : seasonOf(row);
}

/**
 * The season, locked for the transaction, when its version is `expected`: `not_found` when there is no
 * such season, `stale` when its version is another.
 */
async function lockedSeason(client: Queryable, id: unknown, expected: unknown): Promise<Season> {
  const seasonId = idOf(id);
  if (seasonId === null) throw new SeasonError('not_found');
  const season = await getSeason(client, seasonId, { lock: true });
  if (season === null) throw new SeasonError('not_found');
  if (!isVersion(expected) || season.version !== expected) throw new SeasonError('stale');
  return season;
}

/** The season read again after a write of this transaction. */
async function reread(client: Queryable, id: string): Promise<Season> {
  const season = await getSeason(client, id);
  if (season === null) throw new SeasonError('not_found');
  return season;
}

/**
 * Raises the season's version by one and sets its `updated_at`, for a write of what hangs off it. The
 * update names the version the caller read, which the lock taken before still holds.
 */
async function raiseVersion(client: Queryable, season: Season): Promise<Season> {
  const result = await refused(() =>
    client.query(
      `update season set version = version + 1, updated_at = now()
        where id = $1 and version = $2`,
      [season.id, season.version],
    ),
  );
  if (rowCountOf(result) !== 1) throw new SeasonError('stale');
  return reread(client, season.id);
}

/** The input checked by `SeasonInput`, or `invalid` with the columns of the fields that failed. */
function seasonValues(input: unknown): SeasonValues {
  const parsed = SeasonInput.safeParse(input);
  if (!parsed.success) {
    throw new SeasonError('invalid', { fields: fieldsOf(parsed.error, COLUMN_OF) });
  }
  return parsed.data;
}

/** `invalid` with `time_zone` when PostgreSQL names no such zone (the lead's ruling L7). */
async function refuseUnknownZone(client: Queryable, zone: string): Promise<void> {
  const [row] = rowsOf<{ known: boolean }>(
    await client.query(
      `select exists (select from pg_catalog.pg_timezone_names where name = $1) as known`,
      [zone],
    ),
  );
  if (row?.known !== true) throw new SeasonError('invalid', { fields: ['time_zone'] });
}

/** The values of `SeasonInput` as the parameters of its columns, in `COLUMN_OF`'s order. */
function seasonParameters(values: SeasonValues): unknown[] {
  return [
    values.slug,
    JSON.stringify(values.name),
    values.place === null ? null : JSON.stringify(values.place),
    values.kind,
    values.timeZone,
    values.registrationOpensOn,
    values.registrationClosesOn,
    values.trainingDay,
    values.startsOn,
    values.endsOn,
    values.evaluationDay,
    values.answersOn,
    values.contributionDueOn,
    values.travelDueOn,
    values.startHour,
    values.trainingVenue,
    values.trainingAddress,
    values.trainingHour,
  ];
}

/** The columns of `SeasonInput` that hold a value other than the season's, by column name. */
function changedColumns(season: Season | null, values: SeasonValues): string[] {
  const before: Record<keyof SeasonValues, unknown> = {
    slug: season?.slug ?? null,
    name: null,
    place: null,
    kind: season?.kind ?? null,
    timeZone: season?.timeZone ?? null,
    registrationOpensOn: season?.registrationOpensOn ?? null,
    registrationClosesOn: season?.registrationClosesOn ?? null,
    trainingDay: season?.trainingDay ?? null,
    startsOn: season?.startsOn ?? null,
    endsOn: season?.endsOn ?? null,
    evaluationDay: season?.evaluationDay ?? null,
    answersOn: season?.answersOn ?? null,
    contributionDueOn: season?.contributionDueOn ?? null,
    travelDueOn: season?.travelDueOn ?? null,
    startHour: season?.startHour ?? null,
    trainingVenue: season?.trainingVenue ?? null,
    trainingAddress: season?.trainingAddress ?? null,
    trainingHour: season?.trainingHour ?? null,
  };
  const fields: string[] = [];
  for (const key of Object.keys(COLUMN_OF) as (keyof SeasonValues)[]) {
    const changed =
      key === 'name' || key === 'place'
        ? !sameTranslated(season?.[key] ?? null, values[key])
        : before[key] !== values[key];
    if (changed) fields.push(COLUMN_OF[key]);
  }
  return fields;
}

/**
 * A new season from `input`: a draft, not featured, with auto-advance on (the table's defaults). `invalid`
 * with the fields when the input fails its schema, PostgreSQL names no such time zone, or the slug is
 * taken.
 */
export async function createSeason(client: Queryable, input: SeasonInput): Promise<Season> {
  const values = seasonValues(input);
  await refuseUnknownZone(client, values.timeZone);
  const result = await refused(() =>
    client.query(
      `insert into season (slug, name, place, kind, time_zone, registration_opens_on,
                           registration_closes_on, training_day, starts_on, ends_on, evaluation_day,
                           answers_on, contribution_due_on, travel_due_on,
                           start_hour, training_venue, training_address, training_hour)
       values ($1, $2::jsonb, $3::jsonb, $4, $5, $6::date, $7::date, $8::date, $9::date, $10::date,
               $11::date, $12::date, $13::date, $14::date, $15::time, $16, $17, $18::time)
       returning id`,
      seasonParameters(values),
    ),
  );
  const [row] = rowsOf<{ id: string }>(result);
  if (row === undefined) throw new SeasonError('not_found');
  await recordChange(client, {
    action: 'season.create',
    entity: 'season',
    entityId: row.id,
    fields: changedColumns(null, values),
  });
  return reread(client, row.id);
}

/**
 * Writes `input` over the season's identity, dates and training, against the version the caller read.
 * The slug does not change once the season has left draft (decision 3).
 */
export async function updateSeason(
  client: Queryable,
  options: { id: string; input: SeasonInput; expected: number },
): Promise<Season> {
  const values = seasonValues(options.input);
  const season = await lockedSeason(client, options.id, options.expected);
  await refuseUnknownZone(client, values.timeZone);
  if (season.state !== 'draft' && values.slug !== season.slug) {
    throw new SeasonError('invalid', { fields: ['slug'] });
  }
  const fields = changedColumns(season, values);
  const result = await refused(() =>
    client.query(
      `update season
          set slug = $3, name = $4::jsonb, place = $5::jsonb, kind = $6, time_zone = $7,
              registration_opens_on = $8::date, registration_closes_on = $9::date,
              training_day = $10::date, starts_on = $11::date, ends_on = $12::date,
              evaluation_day = $13::date, answers_on = $14::date, contribution_due_on = $15::date,
              travel_due_on = $16::date, start_hour = $17::time, training_venue = $18,
              training_address = $19, training_hour = $20::time,
              version = version + 1, updated_at = now()
        where id = $1 and version = $2`,
      [season.id, season.version, ...seasonParameters(values)],
    ),
  );
  if (rowCountOf(result) !== 1) throw new SeasonError('stale');
  await recordChange(client, {
    action: 'season.update',
    entity: 'season',
    entityId: season.id,
    fields,
  });
  return reread(client, season.id);
}

/** Switches the season's auto-advance on or off (SEA-02), against the version the caller read. */
export async function setAutoAdvance(
  client: Queryable,
  options: { id: string; on: boolean; expected: number },
): Promise<Season> {
  const on: unknown = options.on;
  if (typeof on !== 'boolean') throw new SeasonError('invalid', { fields: ['auto_advance'] });
  const season = await lockedSeason(client, options.id, options.expected);
  const result = await refused(() =>
    client.query(
      `update season set auto_advance = $3, version = version + 1, updated_at = now()
        where id = $1 and version = $2`,
      [season.id, season.version, on],
    ),
  );
  if (rowCountOf(result) !== 1) throw new SeasonError('stale');
  await recordChange(client, {
    action: 'season.set_auto_advance',
    entity: 'season',
    entityId: season.id,
    fields: season.autoAdvance === on ? [] : ['auto_advance'],
  });
  return reread(client, season.id);
}

/**
 * The lowest age the season takes an application at, or null when none is set. A staff value (P-297): the row
 * opens under `seasons.manage` for the season alone, and in any other context the answer is null as well.
 */
export async function readLowestAge(client: Queryable, id: string): Promise<number | null> {
  const seasonId = idOf(id);
  if (seasonId === null) return null;
  const result = await client.query(`select age from season_lowest_age where season_id = $1`, [
    seasonId,
  ]);
  return rowsOf<{ age: number }>(result)[0]?.age ?? null;
}

/**
 * Sets the season's two ages (docs/slices/P1-22.md, P-297) against the version the caller read: the one that is
 * said and the lowest that is taken, each empty to say or to refuse nothing. `invalid` names `stated_age` or
 * `lowest_age`. The record of the change names the fields and neither age.
 */
export async function setAges(
  client: Queryable,
  options: { id: string; input: AgesInput; expected: number },
): Promise<Season> {
  const parsed = AgesInput.safeParse(options.input);
  if (!parsed.success) {
    throw new SeasonError('invalid', { fields: fieldsOf(parsed.error, AGE_FIELDS) });
  }
  const { statedAge, lowestAge } = parsed.data;
  const season = await lockedSeason(client, options.id, options.expected);
  const before = await readLowestAge(client, season.id);
  const result = await refused(() =>
    client.query(
      `update season set stated_age = $3, version = version + 1, updated_at = now()
        where id = $1 and version = $2`,
      [season.id, season.version, statedAge],
    ),
  );
  if (rowCountOf(result) !== 1) throw new SeasonError('stale');
  await refused(() =>
    lowestAge === null
      ? client.query(`delete from season_lowest_age where season_id = $1`, [season.id])
      : client.query(
          `insert into season_lowest_age (season_id, age) values ($1, $2)
           on conflict (season_id) do update set age = excluded.age, updated_at = now()`,
          [season.id, lowestAge],
        ),
  );
  await recordChange(client, {
    action: 'season.set_ages',
    entity: 'season',
    entityId: season.id,
    fields: [
      ...(season.statedAge === statedAge ? [] : [AGE_FIELDS.statedAge]),
      ...(before === lowestAge ? [] : [AGE_FIELDS.lowestAge]),
    ],
  });
  return reread(client, season.id);
}

// ---------------------------------------------------------------------------------------------------------
// Regions and costs
// ---------------------------------------------------------------------------------------------------------

/** The regions in their order, each with its countries. */
export async function listRegions(client: Queryable): Promise<Region[]> {
  const result = await client.query(
    `select r.id, r.key, r.name, r.position,
            coalesce(array_agg(cr.country order by cr.country) filter (where cr.country is not null),
                     '{}') as countries
       from region r
       left join country_region cr on cr.region_id = r.id
      group by r.id, r.key, r.name, r.position
      order by r.position, r.key`,
  );
  return rowsOf<Region>(result).map((row) => ({
    id: row.id,
    key: row.key,
    name: row.name,
    position: row.position,
    countries: row.countries,
  }));
}

/**
 * The id of the region a caller names, by its key (decision 20) or by its id: `invalid` for a name in
 * neither form, `not_found` for no such region.
 */
async function regionId(client: Queryable, region: unknown): Promise<string> {
  refuseRegionKey(region);
  const id = idOf(region);
  const [row] = rowsOf<{ id: string }>(
    id === null
      ? await client.query(`select id from region where key = $1`, [region])
      : await client.query(`select id from region where id = $1`, [id]),
  );
  if (row === undefined) throw new SeasonError('not_found');
  return row.id;
}

/** Refuses a region named neither by a key in form nor by an id, as `invalid`, before anything is read. */
function refuseRegionKey(region: unknown): asserts region is string {
  if (typeof region !== 'string' || (!REGION_KEY.test(region) && idOf(region) === null)) {
    throw new SeasonError('invalid', { fields: ['region'] });
  }
}

/**
 * Writes a region by its key (docs/slices/P1-15.md, decision 7): inserts it, or sets the name and position
 * of the region that has the key, then moves each named country to it; a country it does not name stays in
 * its region. The input is checked before anything is written (`invalid` names `key`, `name`, `position` or
 * `countries`, an unknown or repeated country code among them). The region row is always written, even
 * when nothing changes, so that `region_guard` of migration 0025 refuses a context that does not hold
 * seasons.manage for the organisation (`not_allowed`). Records one change naming the fields that changed,
 * `countries` when a named country was in no region or another. Returns the region as `listRegions` gives
 * it.
 */
export async function saveRegion(client: Queryable, input: RegionInput): Promise<Region> {
  const parsed = regionInput.safeParse(input);
  if (!parsed.success) throw new SeasonError('invalid', { fields: fieldsOf(parsed.error, {}) });
  const { key, name, position, countries } = parsed.data;

  // `for update` keeps the region as read until the write below, so that the fields recorded are the
  // ones this write changes.
  const [before] = rowsOf<{ name: Translated; position: number }>(
    await client.query(`select name, position from region where key = $1 for update`, [key]),
  );
  const [row] = rowsOf<{ id: string }>(
    await refused(() =>
      client.query(
        `insert into region (key, name, position) values ($1, $2::jsonb, $3)
         on conflict (key) do update set name = excluded.name, position = excluded.position
         returning id`,
        [key, JSON.stringify(name), position],
      ),
    ),
  );
  if (row === undefined) throw new SeasonError('not_found');

  const fields: string[] = [];
  if (before === undefined) fields.push('key');
  if (!sameTranslated(before?.name ?? null, name)) fields.push('name');
  if (before?.position !== position) fields.push('position');
  return placeCountries(client, row.id, countries, fields);
}

/**
 * Adds a region (part 2, rulings 40 and 41): inserts it and moves each named country to it, and never
 * updates a region. The input is checked before anything is written, as `saveRegion` checks it. A key
 * another region has is `taken` on `key`: when that region is there as this call reads, and when another
 * transaction adds it between this read and the insert, which the unique index of `region.key` then
 * refuses once that transaction commits, so that a race ends in the same refusal. `region_guard` refuses a
 * context that does not hold seasons.manage for the organisation (`not_allowed`). Records one change as
 * `saveRegion` records an insert. Returns the region as `listRegions` gives it.
 */
export async function addRegion(client: Queryable, input: RegionInput): Promise<Region> {
  const parsed = regionInput.safeParse(input);
  if (!parsed.success) throw new SeasonError('invalid', { fields: fieldsOf(parsed.error, {}) });
  const { key, name, position, countries } = parsed.data;

  const [taken] = rowsOf<{ id: string }>(
    await client.query(`select id from region where key = $1`, [key]),
  );
  if (taken !== undefined) throw new SeasonError('taken', { fields: ['key'] });
  const [row] = rowsOf<{ id: string }>(
    await refused(async () => {
      try {
        return await client.query(
          `insert into region (key, name, position) values ($1, $2::jsonb, $3) returning id`,
          [key, JSON.stringify(name), position],
        );
      } catch (error) {
        if (isTakenKey(error)) throw new SeasonError('taken', { fields: ['key'] });
        throw error;
      }
    }),
  );
  if (row === undefined) throw new SeasonError('not_found');
  return placeCountries(client, row.id, countries, ['key', 'name', 'position']);
}

/** The unique index of `region.key` (0016_season.sql) refusing a second region of one key. */
function isTakenKey(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === UNIQUE_VIOLATION && constraint === 'region_key_key';
}

/**
 * Moves each of `countries` to the region `id`, leaving a country it does not name in its region, and
 * records one change `region.save` naming `fields` and `countries` when a named country was in no region
 * or another. Returns the region as `listRegions` gives it.
 */
async function placeCountries(
  client: Queryable,
  id: string,
  countries: readonly string[],
  fields: readonly string[],
): Promise<Region> {
  const [moving] = rowsOf<{ count: number }>(
    await client.query(
      `select count(*)::int as count
         from unnest($1::text[]) as named (country)
         left join country_region cr on cr.country = named.country
        where cr.region_id is distinct from $2::uuid`,
      [countries, id],
    ),
  );
  if (countries.length > 0) {
    await refused(() =>
      client.query(
        `insert into country_region (country, region_id)
         select country, $2::uuid from unnest($1::text[]) as named (country)
         on conflict (country) do update set region_id = excluded.region_id
           where country_region.region_id is distinct from excluded.region_id`,
        [countries, id],
      ),
    );
  }

  await recordChange(client, {
    action: 'region.save',
    entity: 'region',
    entityId: id,
    fields: (moving?.count ?? 0) > 0 ? [...fields, 'countries'] : [...fields],
  });

  const region = (await listRegions(client)).find((candidate) => candidate.id === id);
  if (region === undefined) throw new SeasonError('not_found');
  return region;
}

/** The costs of a season by region, in the regions' order. */
export async function listCosts(client: Queryable, season: string): Promise<SeasonCost[]> {
  const seasonId = idOf(season);
  if (seasonId === null) return [];
  const result = await client.query(
    `select r.key as region, r.name as region_name, c.amount_minor::text as amount_minor, c.currency,
            c.note, c.updated_at
       from season_cost c
       join region r on r.id = c.region_id
      where c.season_id = $1
      order by r.position, r.key`,
    [seasonId],
  );
  return rowsOf<{
    region: string;
    region_name: Translated;
    amount_minor: string | null;
    currency: string | null;
    note: Translated | null;
    updated_at: Date | string;
  }>(result).map((row) => ({
    region: row.region,
    regionName: row.region_name,
    amountMinor: row.amount_minor === null ? null : Number(row.amount_minor),
    currency: row.currency,
    note: row.note,
    updatedAt: dateOf(row.updated_at),
  }));
}

/**
 * Sets the season's cost in a region (decision 5): an amount in minor units with its currency, a note, or
 * both. `invalid` names `amount_minor` and `currency` when one is given without the other, `amount_minor`
 * and `note` when neither an amount nor a note is given.
 */
export async function setCost(
  client: Queryable,
  options: {
    season: string;
    region: string;
    amountMinor: number | null;
    currency: string | null;
    note?: TranslatedInput | null | undefined;
    expected: number;
  },
): Promise<Season> {
  refuseRegionKey(options.region);
  const givenAmount: unknown = options.amountMinor ?? null;
  const givenCurrency: unknown = options.currency ?? null;
  const amount =
    typeof givenAmount === 'number' && Number.isSafeInteger(givenAmount) && givenAmount >= 0
      ? givenAmount
      : null;
  const currency = isCurrency(givenCurrency) ? givenCurrency : null;
  const fields: string[] = [];
  if (givenAmount !== null && amount === null) fields.push('amount_minor');
  if (givenCurrency !== null && currency === null) fields.push('currency');
  const parsedNote = costNoteSchema.safeParse(options.note ?? null);
  if (!parsedNote.success) fields.push('note');
  if (fields.length > 0 || !parsedNote.success) throw new SeasonError('invalid', { fields });
  if ((amount === null) !== (currency === null)) {
    throw new SeasonError('invalid', { fields: ['amount_minor', 'currency'] });
  }
  const note = parsedNote.data;
  if (amount === null && note === null) {
    throw new SeasonError('invalid', { fields: ['amount_minor', 'note'] });
  }

  const season = await lockedSeason(client, options.season, options.expected);
  const region = await regionId(client, options.region);
  const [before] = rowsOf<{
    amount_minor: string | null;
    currency: string | null;
    note: Translated | null;
  }>(
    await client.query(
      `select amount_minor::text as amount_minor, currency, note from season_cost
        where season_id = $1 and region_id = $2`,
      [season.id, region],
    ),
  );
  const changed: string[] = [];
  const amountText = amount === null ? null : String(amount);
  if ((before?.amount_minor ?? null) !== amountText) changed.push('amount_minor');
  if ((before?.currency ?? null) !== currency) changed.push('currency');
  if (!sameTranslated(before?.note ?? null, note)) changed.push('note');

  await refused(() =>
    client.query(
      `insert into season_cost (season_id, region_id, amount_minor, currency, note)
       values ($1, $2, $3::bigint, $4, $5::jsonb)
       on conflict (season_id, region_id) do update
         set amount_minor = excluded.amount_minor, currency = excluded.currency,
             note = excluded.note, updated_at = now()`,
      [season.id, region, amountText, currency, note === null ? null : JSON.stringify(note)],
    ),
  );
  const after = await raiseVersion(client, season);
  await recordChange(client, {
    action: 'season_cost.set',
    entity: 'season_cost',
    entityId: season.id,
    fields: changed,
  });
  return after;
}

/**
 * Removes the season's cost in a region. The change names the columns the removed row held a value in, as
 * `setCost` names those it changed (the lead's ruling 13): a note-only cost names `note` alone. A region
 * without a cost is still a write: the version is raised and the change recorded with no field, so that a
 * caller the season's guard refuses is told.
 */
export async function removeCost(
  client: Queryable,
  options: { season: string; region: string; expected: number },
): Promise<Season> {
  refuseRegionKey(options.region);
  const season = await lockedSeason(client, options.season, options.expected);
  const region = await regionId(client, options.region);
  const removed = rowsOf<{
    amount_minor: string | null;
    currency: string | null;
    note: Translated | null;
  }>(
    await refused(() =>
      client.query(
        `delete from season_cost where season_id = $1 and region_id = $2
         returning amount_minor::text as amount_minor, currency, note`,
        [season.id, region],
      ),
    ),
  );
  const fields: string[] = [];
  for (const row of removed) {
    if (row.amount_minor !== null) fields.push('amount_minor');
    if (row.currency !== null) fields.push('currency');
    if (row.note !== null) fields.push('note');
  }
  const after = await raiseVersion(client, season);
  await recordChange(client, {
    action: 'season_cost.remove',
    entity: 'season_cost',
    entityId: season.id,
    fields,
  });
  return after;
}

// ---------------------------------------------------------------------------------------------------------
// Contacts (decision 6): personal data, read under row security, each reading of names recorded.
// ---------------------------------------------------------------------------------------------------------

/**
 * The contact of each region of a season, with the person's name, in the regions' order. Row security
 * gives nothing without a context made for `seasons.manage` that reaches the season. Records the read.
 */
export async function listContacts(client: Queryable, season: string): Promise<SeasonContact[]> {
  const seasonId = idOf(season);
  if (seasonId === null) return [];
  const result = await client.query(
    `select r.key as region, p.id as person, p.given_name, p.family_name
       from season_region_contact c
       join region r on r.id = c.region_id
       join person p on p.id = c.person_id
      where c.season_id = $1
      order by r.position, r.key`,
    [seasonId],
  );
  const contacts = rowsOf<{
    region: string;
    person: string;
    given_name: string;
    family_name: string;
  }>(result).map((row) => ({
    region: row.region,
    person: row.person,
    name: `${row.given_name} ${row.family_name}`,
  }));
  await recordAccess(client, {
    kind: 'read',
    subject: 'season_region_contact',
    filter: { season: seasonId },
    rowCount: contacts.length,
  });
  return contacts;
}

/**
 * The people who may be a region's contact for the season (`season_contact_candidates`): a standing staff
 * assignment in the organisation, the season or the region; nothing without a context made for
 * `seasons.manage` that reaches the season. Records the read.
 */
export async function contactCandidates(
  client: Queryable,
  options: { season: string; region: string },
): Promise<ContactCandidate[]> {
  refuseRegionKey(options.region);
  const seasonId = idOf(options.season);
  if (seasonId === null) throw new SeasonError('not_found');
  const region = await regionId(client, options.region);
  const result = await client.query(
    `select person, given_name, family_name from season_contact_candidates($1::uuid, $2::uuid)`,
    [seasonId, region],
  );
  const candidates = rowsOf<{ person: string; given_name: string; family_name: string }>(
    result,
  ).map((row) => ({ person: row.person, name: `${row.given_name} ${row.family_name}` }));
  await recordAccess(client, {
    kind: 'read',
    subject: 'season_contact_candidates',
    filter: { season: seasonId, region },
    rowCount: candidates.length,
  });
  return candidates;
}

/**
 * Makes `person` the season's contact for a region. `not_candidate` when `season_contact_candidates` does
 * not give that person.
 */
export async function setContact(
  client: Queryable,
  options: { season: string; region: string; person: string; expected: number },
): Promise<Season> {
  refuseRegionKey(options.region);
  const person = idOf(options.person);
  if (person === null) throw new SeasonError('invalid', { fields: ['person'] });
  const season = await lockedSeason(client, options.season, options.expected);
  const region = await regionId(client, options.region);
  const [candidate] = rowsOf<{ found: boolean }>(
    await client.query(
      `select exists (
         select from season_contact_candidates($1::uuid, $2::uuid) where person = $3::uuid
       ) as found`,
      [season.id, region, person],
    ),
  );
  if (candidate?.found !== true) throw new SeasonError('not_candidate');
  const [before] = rowsOf<{ person_id: string }>(
    await client.query(
      `select person_id from season_region_contact where season_id = $1 and region_id = $2`,
      [season.id, region],
    ),
  );
  await refused(() =>
    client.query(
      `insert into season_region_contact (season_id, region_id, person_id)
       values ($1, $2, $3)
       on conflict (season_id, region_id) do update
         set person_id = excluded.person_id, updated_at = now()`,
      [season.id, region, person],
    ),
  );
  const after = await raiseVersion(client, season);
  await recordChange(client, {
    action: 'season_region_contact.set',
    entity: 'season_region_contact',
    entityId: season.id,
    fields: before?.person_id === person ? [] : ['person_id'],
  });
  return after;
}

/**
 * Removes the season's contact for a region. Row security hides the row from a context that does not open
 * the season, so a removal that finds nothing still raises the version, which `season_guard` refuses to
 * such a context (`not_allowed`); under the right context it is recorded with no field.
 */
export async function removeContact(
  client: Queryable,
  options: { season: string; region: string; expected: number },
): Promise<Season> {
  refuseRegionKey(options.region);
  const season = await lockedSeason(client, options.season, options.expected);
  const region = await regionId(client, options.region);
  const result = await refused(() =>
    client.query(`delete from season_region_contact where season_id = $1 and region_id = $2`, [
      season.id,
      region,
    ]),
  );
  const after = await raiseVersion(client, season);
  await recordChange(client, {
    action: 'season_region_contact.remove',
    entity: 'season_region_contact',
    entityId: season.id,
    fields: rowCountOf(result) === 0 ? [] : ['person_id'],
  });
  return after;
}

// ---------------------------------------------------------------------------------------------------------
// Words, hero and history
// ---------------------------------------------------------------------------------------------------------

/** The words of the season's public states, in the order of the states (decision 11). */
export async function listWords(client: Queryable, season: string): Promise<SeasonWords[]> {
  const seasonId = idOf(season);
  if (seasonId === null) return [];
  const result = await client.query(
    `select state, headline, sentence from season_state_text
      where season_id = $1
      order by season_state_order(state)`,
    [seasonId],
  );
  return rowsOf<{ state: SeasonState; headline: Translated; sentence: Translated | null }>(
    result,
  ).map((row) => ({ state: row.state, headline: row.headline, sentence: row.sentence }));
}

/** Sets the headline and sentence of one public state of the season. */
export async function setWords(
  client: Queryable,
  options: {
    season: string;
    state: SeasonState;
    headline: TranslatedInput;
    sentence?: TranslatedInput | null | undefined;
    expected: number;
  },
): Promise<Season> {
  const state: unknown = options.state;
  const fields: string[] = [];
  if (typeof state !== 'string' || !(PUBLIC_STATES as readonly string[]).includes(state)) {
    fields.push('state');
  }
  const headline = headlineSchema.safeParse(options.headline);
  if (!headline.success) fields.push('headline');
  const sentence = sentenceSchema.safeParse(options.sentence ?? null);
  if (!sentence.success) fields.push('sentence');
  if (fields.length > 0 || !headline.success || !sentence.success) {
    throw new SeasonError('invalid', { fields });
  }

  const season = await lockedSeason(client, options.season, options.expected);
  const [before] = rowsOf<{ headline: Translated; sentence: Translated | null }>(
    await client.query(
      `select headline, sentence from season_state_text where season_id = $1 and state = $2`,
      [season.id, state],
    ),
  );
  const changed: string[] = [];
  if (!sameTranslated(before?.headline ?? null, headline.data)) changed.push('headline');
  if (!sameTranslated(before?.sentence ?? null, sentence.data)) changed.push('sentence');

  await refused(() =>
    client.query(
      `insert into season_state_text (season_id, state, headline, sentence)
       values ($1, $2, $3::jsonb, $4::jsonb)
       on conflict (season_id, state) do update
         set headline = excluded.headline, sentence = excluded.sentence, updated_at = now()`,
      [
        season.id,
        state,
        JSON.stringify(headline.data),
        sentence.data === null ? null : JSON.stringify(sentence.data),
      ],
    ),
  );
  const after = await raiseVersion(client, season);
  await recordChange(client, {
    action: 'season_state_text.set',
    entity: 'season_state_text',
    entityId: season.id,
    fields: changed,
  });
  return after;
}

/**
 * Sets the season's hero picture and its alternative text (decision 16), or clears both with `asset`
 * null; `alt` null is a decorative picture. The asset is a `media_asset` image, ready or not: the
 * readiness check names one that is not (`hero_not_ready`). Writes the reference only: making it public on
 * a public season is part 2's (the lead's ruling L5).
 */
export async function setHeroAsset(
  client: Queryable,
  options: {
    season: string;
    asset: string | null;
    alt?: TranslatedInput | null | undefined;
    expected: number;
  },
): Promise<Season> {
  const given: unknown = options.asset;
  const asset = given === null ? null : idOf(given);
  if (given !== null && asset === null) {
    throw new SeasonError('invalid', { fields: ['hero_asset_id'] });
  }
  const parsedAlt = heroAltSchema.safeParse(options.alt ?? null);
  if (!parsedAlt.success || (asset === null && parsedAlt.data !== null)) {
    throw new SeasonError('invalid', { fields: ['hero_alt'] });
  }
  const alt = parsedAlt.data;

  const season = await lockedSeason(client, options.season, options.expected);
  if (asset !== null) {
    const [row] = rowsOf<{ kind: string }>(
      await client.query(`select kind from media_asset where id = $1`, [asset]),
    );
    if (row?.kind !== 'image') throw new SeasonError('invalid', { fields: ['hero_asset_id'] });
  }
  const changed: string[] = [];
  if ((season.hero?.asset ?? null) !== asset) changed.push('hero_asset_id');
  if (!sameTranslated(season.hero?.alt ?? null, alt)) changed.push('hero_alt');

  const result = await refused(() =>
    client.query(
      `update season
          set hero_asset_id = $3, hero_alt = $4::jsonb, version = version + 1, updated_at = now()
        where id = $1 and version = $2`,
      [season.id, season.version, asset, alt === null ? null : JSON.stringify(alt)],
    ),
  );
  if (rowCountOf(result) !== 1) throw new SeasonError('stale');
  await recordChange(client, {
    action: 'season.set_hero',
    entity: 'season',
    entityId: season.id,
    fields: changed,
  });
  return reread(client, season.id);
}

/**
 * The changes of the season's state, newest first: from, to, whether the worker made it, and when. Who
 * made it is not given: a name is a `person` row, and the screen shows "by a person" or "automatic".
 */
export async function history(client: Queryable, season: string): Promise<SeasonTransition[]> {
  const seasonId = idOf(season);
  if (seasonId === null) return [];
  const result = await client.query(
    `select from_state, to_state, automatic, occurred_at from season_transition
      where season_id = $1
      order by occurred_at desc, id desc`,
    [seasonId],
  );
  return rowsOf<{
    from_state: SeasonState;
    to_state: SeasonState;
    automatic: boolean;
    occurred_at: Date | string;
  }>(result).map((row) => ({
    from: row.from_state,
    to: row.to_state,
    automatic: row.automatic,
    at: dateOf(row.occurred_at),
  }));
}
