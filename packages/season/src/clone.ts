/**
 * The clone of a season (SEA-06; docs/slices/P2-10.md, choices 5 to 7; migration
 * 0041_page_schedule_season_clone.sql): a new draft season from an existing one, with a copy of what belongs
 * to the season and nothing of its people, applications, money or messages.
 *
 * `cloneSeason` runs inside its caller's `withContext`, a context made for `seasons.manage` for the
 * organisation, which alone makes a season (`/admin/seasons/new`). It creates the season through
 * `createSeason` (its checks, its refusals, its audit entry), records the clone, copies the parts and writes
 * one audit entry `season.clone` naming the tables it copied into. Raw SQL with bound values only. A refusal
 * is a `SeasonError`: `not_found` for a source that is not there, `invalid` with its fields (`years`, and the
 * fields `createSeason` names: `slug`, `name`, a date a move makes impossible).
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import type { Translated } from '@platform/forms/definition';

import { SeasonError } from './errors.ts';
import { createSeason, getSeason, type Season, seasonRefusal } from './store.ts';

/** The most years a clone moves its dates (choice 5). */
export const CLONE_MOST_YEARS = 10;

/** What a person gives to clone a season. */
export interface CloneInput {
  /** The id of the season cloned. */
  source: string;
  /** The new season's address and name; checked as a new season's are. */
  slug: string;
  name: Translated;
  /** By how many whole years every date moves, 0 to `CLONE_MOST_YEARS`. */
  years: number;
}

/** How many rows of each part a clone copies; the same shape for what it will copy and what it did. */
export interface CloneParts {
  costs: number;
  words: number;
  contacts: number;
  forms: number;
  templates: number;
  resources: number;
  songs: number;
  teams: number;
  /** The expense categories the season hides (docs/slices/P2-15.md, choice 12). */
  categories: number;
}

/** The parts in the order a page lists them, with the table each is copied into. */
export const CLONE_PARTS: readonly { part: keyof CloneParts; table: string }[] = [
  { part: 'costs', table: 'season_cost' },
  { part: 'words', table: 'season_state_text' },
  { part: 'contacts', table: 'season_region_contact' },
  { part: 'forms', table: 'form_definition' },
  { part: 'templates', table: 'email_template' },
  { part: 'resources', table: 'resource_season' },
  { part: 'songs', table: 'season_setlist' },
  { part: 'teams', table: 'team' },
  { part: 'categories', table: 'expense_category_hidden' },
];

/** A season made from another: which, when, by how many years. */
export interface SeasonCloneRecord {
  seasonId: string;
  sourceId: string;
  years: number;
  clonedAt: Date;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function dateOf(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * A calendar day `YYYY-MM-DD` moved by `years` whole years; 29 February of a year that is not leap becomes the
 * 28th (choice 5). `null` stays `null`.
 */
export function moveDay(day: string | null, years: number): string | null {
  if (day === null) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (match === null) return day;
  const [, y = '', m = '', d = ''] = match;
  const year = Number(y) + years;
  const date = m === '02' && d === '29' && !isLeap(year) ? '28' : d;
  return `${String(year).padStart(4, '0')}-${m}-${date}`;
}

/** A year of four digits written in a name or an address, moved by `years`: the default of the new season. */
export function moveYears(text: string, years: number): string {
  return text.replace(/(?<![0-9])((?:19|20)[0-9]{2})(?![0-9])/g, (year) =>
    String(Number(year) + years),
  );
}

/** The number of rows of each part `source` holds: what a clone of it would copy. */
export async function cloneParts(client: Queryable, source: string): Promise<CloneParts> {
  const [row] = rowsOf<Record<keyof CloneParts, string | number>>(
    await client.query(
      `select
         (select count(*) from season_cost where season_id = $1) as costs,
         (select count(*) from season_state_text where season_id = $1) as words,
         (select count(*) from season_region_contact where season_id = $1) as contacts,
         (select count(distinct kind) from form_definition where season_id = $1) as forms,
         (select count(*) from email_template where season_id = $1) as templates,
         (select count(*) from resource_season where season_id = $1) as resources,
         (select count(*) from season_setlist where season_id = $1) as songs,
         (select count(*) from team where season_id = $1) as teams,
         (select count(*) from expense_category_hidden where season_id = $1) as categories`,
      [source],
    ),
  );
  const count = (part: keyof CloneParts): number => Number(row?.[part] ?? 0);
  return {
    costs: count('costs'),
    words: count('words'),
    contacts: count('contacts'),
    forms: count('forms'),
    templates: count('templates'),
    resources: count('resources'),
    songs: count('songs'),
    teams: count('teams'),
    categories: count('categories'),
  };
}

/** The seasons cloned from `source`, newest first. */
export async function clonesOf(client: Queryable, source: string): Promise<SeasonCloneRecord[]> {
  const rows = rowsOf<{
    season_id: string;
    source_id: string;
    years: number;
    cloned_at: Date | string;
  }>(
    await client.query(
      `select season_id, source_id, years, cloned_at from season_clone
        where source_id = $1 order by cloned_at desc, season_id`,
      [source],
    ),
  );
  return rows.map((row) => ({
    seasonId: row.season_id,
    sourceId: row.source_id,
    years: row.years,
    clonedAt: dateOf(row.cloned_at),
  }));
}

/** The season `season` was cloned from, or `null`. */
export async function cloneOrigin(
  client: Queryable,
  season: string,
): Promise<SeasonCloneRecord | null> {
  const [row] = rowsOf<{
    season_id: string;
    source_id: string;
    years: number;
    cloned_at: Date | string;
  }>(
    await client.query(
      `select season_id, source_id, years, cloned_at from season_clone where season_id = $1`,
      [season],
    ),
  );
  return row === undefined
    ? null
    : {
        seasonId: row.season_id,
        sourceId: row.source_id,
        years: row.years,
        clonedAt: dateOf(row.cloned_at),
      };
}

/**
 * The statements that copy each part from `$1` (the source) to `$2` (the new season); `$3`, where a statement
 * names it, is the person who clones.
 */
const COPY: Readonly<Record<keyof CloneParts, string>> = {
  costs: `insert into season_cost (season_id, region_id, amount_minor, currency, note)
          select $2, region_id, amount_minor, currency, note from season_cost where season_id = $1`,
  words: `insert into season_state_text (season_id, state, headline, sentence)
          select $2, state, headline, sentence from season_state_text where season_id = $1`,
  contacts: `insert into season_region_contact (season_id, region_id, person_id)
             select $2, region_id, person_id from season_region_contact where season_id = $1`,
  // The newest version of each kind, the published one first (choice 5), as the new season's draft 1.
  forms: `insert into form_definition (season_id, kind, version, schema, created_by)
          select $2, d.kind, 1, d.schema, $3
            from (select distinct on (kind) kind, schema from form_definition
                   where season_id = $1
                   order by kind, (status = 'published') desc, version desc) d`,
  templates: `insert into email_template (key, season_id, subject, preheader, heading, paragraphs, action,
                                          updated_by)
              select key, $2, subject, preheader, heading, paragraphs, action, $3
                from email_template where season_id = $1`,
  resources: `insert into resource_season (resource_id, season_id)
              select resource_id, $2 from resource_season where season_id = $1`,
  songs: `insert into season_setlist (season_id, resource_id, position)
          select $2, resource_id, position from season_setlist where season_id = $1`,
  // Empty shells on the same locations: no album, no member (SEA-06).
  teams: `insert into team (season_id, location_id, name, expected_children, age_groups)
          select $2, location_id, name, expected_children, age_groups from team where season_id = $1`,
  // The categories the source hides, an archived one included (docs/slices/P2-15.md, choice 12); the guard
  // of the table takes them from this context once the clone is recorded (0056).
  categories: `insert into expense_category_hidden (season_id, category_id)
               select $2, category_id from expense_category_hidden where season_id = $1`,
};

/** `invalid` with `years` unless `years` is a whole number from 0 to `CLONE_MOST_YEARS`. */
function checkedYears(years: unknown): number {
  if (
    typeof years !== 'number' ||
    !Number.isInteger(years) ||
    years < 0 ||
    years > CLONE_MOST_YEARS
  ) {
    throw new SeasonError('invalid', { fields: ['years'] });
  }
  return years;
}

/**
 * A new draft season from `input.source`, acting for `personId` (choices 5 to 7). Returns the new season and
 * how many rows of each part were copied.
 */
export async function cloneSeason(
  client: Queryable,
  options: { input: CloneInput; personId: string },
): Promise<{ season: Season; copied: CloneParts }> {
  const { input, personId } = options;
  const years = checkedYears(input.years);
  if (typeof input.source !== 'string' || !isId(input.source.toLowerCase())) {
    throw new SeasonError('not_found');
  }
  const source = await getSeason(client, input.source.toLowerCase());
  if (source === null) throw new SeasonError('not_found');

  const created = await createSeason(client, {
    slug: input.slug,
    name: input.name,
    place: source.place,
    kind: 'mission',
    timeZone: source.timeZone,
    registrationOpensOn: moveDay(source.registrationOpensOn, years),
    registrationClosesOn: moveDay(source.registrationClosesOn, years),
    trainingDay: moveDay(source.trainingDay, years),
    startsOn: moveDay(source.startsOn, years),
    endsOn: moveDay(source.endsOn, years),
    evaluationDay: moveDay(source.evaluationDay, years),
    answersOn: moveDay(source.answersOn, years),
    contributionDueOn: moveDay(source.contributionDueOn, years),
    travelDueOn: moveDay(source.travelDueOn, years),
    startHour: source.startHour,
    trainingVenue: source.trainingVenue,
    trainingAddress: source.trainingAddress,
    trainingHour: source.trainingHour,
  });

  try {
    // The record first: the policy of a team's shell asks for it (0041).
    await client.query(
      `insert into season_clone (season_id, source_id, years, cloned_by) values ($1, $2, $3, $4)`,
      [created.id, source.id, years, personId],
    );
    // The hero, auto-advance and the stated age are not columns a new season is inserted with: one write, one
    // version.
    if (source.hero !== null || !source.autoAdvance || source.statedAge !== null) {
      await client.query(
        `update season
            set hero_asset_id = $2, hero_alt = $3::jsonb, auto_advance = $4, stated_age = $6,
                version = version + 1, updated_at = now()
          where id = $1 and version = $5`,
        [
          created.id,
          source.hero?.asset ?? null,
          source.hero?.alt === null || source.hero?.alt === undefined
            ? null
            : JSON.stringify(source.hero.alt),
          source.autoAdvance,
          created.version,
          source.statedAge,
        ],
      );
    }
    // The lowest age goes with the season as its dates do, and is no part the form counts: the page of a clone
    // says nothing of it (P-297).
    await client.query(
      `insert into season_lowest_age (season_id, age)
       select $2, age from season_lowest_age where season_id = $1`,
      [source.id, created.id],
    );
    const copied: CloneParts = {
      costs: 0,
      words: 0,
      contacts: 0,
      forms: 0,
      templates: 0,
      resources: 0,
      songs: 0,
      teams: 0,
      categories: 0,
    };
    for (const { part } of CLONE_PARTS) {
      // A statement is sent with the values it names: the server refuses a value it has no place for.
      const statement = COPY[part];
      const values = statement.includes('$3')
        ? [source.id, created.id, personId]
        : [source.id, created.id];
      const result = (await client.query(statement, values)) as { rowCount: number | null };
      copied[part] = result.rowCount ?? 0;
    }
    await recordChange(client, {
      action: 'season.clone',
      entity: 'season',
      entityId: created.id,
      fields: [
        'season_clone',
        ...CLONE_PARTS.filter(({ part }) => copied[part] > 0).map(({ table }) => table),
      ],
    });
    const season = await getSeason(client, created.id);
    if (season === null) throw new SeasonError('not_found');
    return { season, copied };
  } catch (error) {
    const refusal = seasonRefusal(error);
    if (refusal !== null) throw refusal;
    throw error;
  }
}
