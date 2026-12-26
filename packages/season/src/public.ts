/**
 * What the public site reads of the seasons (docs/slices/P1-01.md, decisions 13 to 15; migration
 * 0016_season.sql): the seasons from `announced` to `thanks` with the words of their current state and their
 * costs, and the regions, through the views `season_public`, `season_cost_public` and `region_public`, with
 * the day the teams open from `season_team_day` (0095_team_reveal.sql). It
 * reads nothing else: no table, no draft, no archived season, no contact, no history, neither `auto_advance`
 * nor `version`. `web` calls it on a connection of the role `web_ro`, which may read those views and
 * nothing of the tables.
 *
 * Raw SQL with bound values only. A calendar day is read as the text `YYYY-MM-DD` and an hour as `HH:MM`
 * (the lead's ruling L2); `starts_at` is the view's `season_start_instant` (decision 15).
 */
import type { SeasonState } from '@platform/core/season/states';
import type { SeasonFacts } from '@platform/core/season/variables';
import type { Queryable } from '@platform/db/context';
import type { Translated } from '@platform/forms/definition';

import type { SeasonKind } from './store.ts';

/** The cost of a public season in one region (decision 5): an amount in minor units, a note, or both. */
export interface PublicSeasonCost {
  /** The region's key. */
  region: string;
  regionName: Translated;
  amountMinor: number | null;
  currency: string | null;
  note: Translated | null;
}

/** A season as the public site sees it: a state from `announced` to `thanks`. */
export interface PublicSeason {
  id: string;
  slug: string;
  name: Translated;
  /** The town or region as visitors read it (docs/slices/P1-21.md); null when none was given. */
  place: Translated | null;
  kind: SeasonKind;
  state: SeasonState;
  featured: boolean;
  timeZone: string;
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
  /** The age that is said. The lowest that is taken is in no view, and never read here. */
  statedAge: number | null;
  /** `HH:MM`; null is 10:00 in the season's zone (A-16). */
  startHour: string | null;
  /** `season_start_instant` of the start day and hour (decision 15); null without a start day. */
  startsAt: Date | null;
  trainingVenue: string | null;
  trainingAddress: string | null;
  /** `HH:MM`. */
  trainingHour: string | null;
  /** The hero picture; `alt` null is a decorative picture (decision 16). */
  hero: { asset: string; alt: Translated | null } | null;
  /** The words of the state the season is in, or null when that state has none (decision 11). */
  words: { headline: Translated; sentence: Translated | null } | null;
  /** The costs by region, in the regions' order. */
  costs: PublicSeasonCost[];
  /**
   * Whether who goes in which team is a secret until it is opened, and the day it opens, `YYYY-MM-DD`, where the office
   * shows the hour (docs/slices/P1-24.md).
   */
  teams?: { secret: boolean; opensOn: string | null };
}

/** A region with the countries that belong to it, as the facts section offers it to a visitor (05 §5). */
export interface PublicRegion {
  key: string;
  name: Translated;
  /** ISO 3166-1 alpha-2 codes, in alphabetical order. */
  countries: string[];
}

interface SeasonRow {
  id: string;
  slug: string;
  name: Translated;
  place: Translated | null;
  kind: SeasonKind;
  state: SeasonState;
  featured: boolean;
  time_zone: string;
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
  starts_at: Date | string | null;
  training_venue: string | null;
  training_address: string | null;
  training_hour: string | null;
  hero_asset_id: string | null;
  hero_alt: Translated | null;
  headline: Translated | null;
  sentence: Translated | null;
  teams_secret: boolean | null;
  teams_open_on: string | null;
}

interface CostRow {
  season_id: string;
  region: string;
  region_name: Translated;
  amount_minor: string | null;
  currency: string | null;
  note: Translated | null;
}

interface RegionRow {
  key: string;
  name: Translated;
  countries: string[] | null;
}

/**
 * The columns of `season_public`, in the order `seasonOf` reads them; `s` is the view, and `d` is `season_team_day`
 * (`SEASONS_FROM`).
 */
const SEASON_COLUMNS = `s.id, s.slug, s.name, s.place, s.kind, s.state, s.featured, s.time_zone,
  s.registration_opens_on::text as registration_opens_on,
  s.registration_closes_on::text as registration_closes_on, s.training_day::text as training_day,
  s.starts_on::text as starts_on, s.ends_on::text as ends_on, s.evaluation_day::text as evaluation_day,
  s.answers_on::text as answers_on, s.contribution_due_on::text as contribution_due_on,
  s.travel_due_on::text as travel_due_on, s.stated_age,
  to_char(s.start_hour, 'HH24:MI') as start_hour, s.starts_at, s.training_venue, s.training_address,
  to_char(s.training_hour, 'HH24:MI') as training_hour, s.hero_asset_id, s.hero_alt, s.headline,
  s.sentence, d.secret as teams_secret, d.opens_on::text as teams_open_on`;

/** The seasons with what may be said of the day their teams open (0095_team_reveal.sql). */
const SEASONS_FROM = 'season_public s left join season_team_day d on d.season_id = s.id';

/** The featured season first, then by start day; the id settles a tie, so that two readings agree. */
const SEASON_ORDER = 's.featured desc, s.starts_on asc nulls last, s.id';

function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

function dateOf(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function seasonOf(row: SeasonRow, costs: PublicSeasonCost[]): PublicSeason {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    place: row.place ?? null,
    kind: row.kind,
    state: row.state,
    featured: row.featured,
    timeZone: row.time_zone,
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
    startsAt: row.starts_at === null ? null : dateOf(row.starts_at),
    trainingVenue: row.training_venue,
    trainingAddress: row.training_address,
    trainingHour: row.training_hour,
    hero:
      row.hero_asset_id === null ? null : { asset: row.hero_asset_id, alt: row.hero_alt ?? null },
    words:
      row.headline === null ? null : { headline: row.headline, sentence: row.sentence ?? null },
    costs,
    teams: { secret: row.teams_secret ?? true, opensOn: row.teams_open_on ?? null },
  };
}

/**
 * The costs of the seasons `ids`, by season id, each season's in the order of the regions' positions (read
 * from `region_public`, since `season_cost_public` gives no position), then by key.
 */
async function costsOf(
  client: Queryable,
  ids: readonly string[],
): Promise<Map<string, PublicSeasonCost[]>> {
  const bySeason = new Map<string, PublicSeasonCost[]>();
  if (ids.length === 0) return bySeason;
  const result = await client.query(
    `select c.season_id, c.region, c.region_name, c.amount_minor::text as amount_minor, c.currency, c.note
       from season_cost_public c
       left join region_public r on r.key = c.region
      where c.season_id = any($1::uuid[])
      order by r.position nulls last, c.region`,
    [ids],
  );
  for (const row of rowsOf<CostRow>(result)) {
    const costs = bySeason.get(row.season_id) ?? [];
    costs.push({
      region: row.region,
      regionName: row.region_name,
      amountMinor: row.amount_minor === null ? null : Number(row.amount_minor),
      currency: row.currency,
      note: row.note ?? null,
    });
    bySeason.set(row.season_id, costs);
  }
  return bySeason;
}

/** The seasons of `season_public` that pass `where` (a fixed clause, no value), with their costs. */
async function readSeasons(client: Queryable, where: string): Promise<PublicSeason[]> {
  const result = await client.query(
    `select ${SEASON_COLUMNS} from ${SEASONS_FROM} ${where} order by ${SEASON_ORDER}`,
  );
  const rows = rowsOf<SeasonRow>(result);
  const costs = await costsOf(
    client,
    rows.map((row) => row.id),
  );
  return rows.map((row) => seasonOf(row, costs.get(row.id) ?? []));
}

/**
 * The seasons from `announced` to `thanks`: the featured one first, then by start day. A draft and an
 * archived season are in no view, so in no reading.
 */
export function readPublicSeasons(client: Queryable): Promise<PublicSeason[]> {
  return readSeasons(client, '');
}

/**
 * The featured season, or `null` when none is featured. A featured season is always a public one: the table
 * refuses a featured draft and a featured archived season (decision 10).
 */
export async function readFeaturedSeason(client: Queryable): Promise<PublicSeason | null> {
  const [season] = await readSeasons(client, 'where s.featured');
  return season ?? null;
}

/** The regions with their names and countries, in the order of their positions. */
export async function readRegions(client: Queryable): Promise<PublicRegion[]> {
  const result = await client.query(
    'select key, name, countries from region_public order by position, key',
  );
  return rowsOf<RegionRow>(result).map((row) => ({
    key: row.key,
    name: row.name,
    countries: row.countries ?? [],
  }));
}

/** A translated text as the variables take it: its spellings by locale. */
function textsOf(value: Translated): Record<string, string> {
  return { ...value };
}

/**
 * The facts the variables of a text are resolved from (decision 13), for `seasonValues` of
 * `@platform/core/season/variables`. Without contacts: `web` never reads one, so the contact names resolve to
 * nothing there.
 */
export function factsOf(season: PublicSeason): SeasonFacts {
  return {
    name: textsOf(season.name),
    registrationOpensOn: season.registrationOpensOn,
    registrationClosesOn: season.registrationClosesOn,
    trainingDay: season.trainingDay,
    startsOn: season.startsOn,
    endsOn: season.endsOn,
    evaluationDay: season.evaluationDay,
    answersOn: season.answersOn,
    contributionDueOn: season.contributionDueOn,
    travelDueOn: season.travelDueOn,
    statedAge: season.statedAge,
    startHour: season.startHour,
    trainingHour: season.trainingHour,
    trainingVenue: season.trainingVenue,
    trainingAddress: season.trainingAddress,
    costs: season.costs.map((cost) => ({
      region: cost.region,
      amountMinor: cost.amountMinor,
      currency: cost.currency,
      note: cost.note === null ? null : textsOf(cost.note),
    })),
  };
}
