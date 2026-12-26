/**
 * The staff table of applications (docs/slices/P1-13.md, decisions 2, 6 to 8 and 26): the rows of a view, how
 * many there are, how many of each status, the text search, and what the filters offer.
 *
 * Every function runs on the connection `withContext` gives, in a context made for `applications.read`, and
 * sends raw SQL with bound values only. Row security gives the rows; each statement names the same rule
 * again (`application_in_reach`), since a person's own policy opens their own application, a draft too, in
 * every context they act in. A list is one statement for its rows, one for its total and one for its counts,
 * however many rows it has, and each drawing writes one record with its filters and the number of rows: ids
 * and keys, a church and a search as `true`, never a typed text.
 *
 * The conditions and the order of a view are written once, in `conditionsOf` and `orderOf`: an export reads
 * the same rows under its own permission.
 */
import type { PermissionKey } from '@platform/core/access/catalogue';
import type { SeasonState } from '@platform/core/season/states';
import { recordAccess } from '@platform/db/records';
import { BASE_LOCALE, countryNames, type Locale } from '@platform/i18n';

import { ADULT_AGE } from '../age.ts';
import type { Client } from '../application.ts';
import type { SortColumn } from './columns.ts';
import { typedText } from './errors.ts';
import { groupConditions, type Known } from './groups.ts';
import {
  type AgeBand,
  type Flag,
  NO_REGION,
  PAGE_SIZE,
  recordedView,
  type Status,
  STATUSES,
  type View,
} from './view.ts';

/** The most code points a search holds (decision 8). */
export const SEARCH_LONGEST = 100;

/** An application as a line of the table. Seasons and regions by id: `filterChoices` gives their names. */
export interface Row {
  id: string;
  version: number;
  status: Status;
  /** The season's id. */
  season: string;
  givenName: string;
  familyName: string;
  /** The region's id; null for a country of no region. */
  region: string | null;
  /** ISO 3166-1 alpha-2. */
  country: string | null;
  city: string | null;
  church: string | null;
  /** Full years on the season's first day, computed at this reading; null while the season has no such day. */
  age: number | null;
  /** Under 18 on that day, by the same reading: the season's dates may have moved since the last write. */
  minor: boolean;
  /** Younger on that day than the age the season says (`BELOW_AGE`). */
  belowAge: boolean;
  /** A minor without a guardian's consent in force. */
  consentMissing: boolean;
  returning: boolean;
  /** How many children travel with them. */
  dependents: number;
  submittedAt: Date;
  updatedAt: Date;
  /** Whether it is the acting person's own, which a colleague handles (decision 5). */
  own: boolean;
  /** With the column `languages`: the keys of `LANGUAGES`. */
  languages?: string[];
  /** With the column `tshirt`: the size and the fit. */
  tshirt?: [string, string];
  /** With the column `email`: the verified address. */
  email?: string | null;
  /** With the column `phone`: in E.164. */
  phone?: string | null;
}

/** What the filters offer: what the applications in reach hold, and what the view already names. */
export interface FilterChoices {
  seasons: {
    id: string;
    slug: string;
    /** The name in each language it has. */
    name: Record<string, string>;
    state: SeasonState;
  }[];
  regions: { id: string; name: Record<string, string> }[];
  /** ISO codes. */
  countries: string[];
  /** One entry for each folded name: its key, its most usual spelling and how many name it. */
  churches: { key: string; name: string; count: number }[];
}

/** The values of a statement, each bound under the number it is written with. */
export class Bindings {
  readonly values: unknown[] = [];

  /** Binds a value and gives its place in the statement, `$1` for the first. */
  bind(value: unknown): string {
    this.values.push(value);
    return `$${String(this.values.length)}`;
  }
}

/**
 * The full years on the season's first day as `application_derive` computes them (0021): a birthday of 29
 * February turns on 1 March in a common year. A text that is no day gives null. `s` is the season.
 */
const AGE = `extract(year from age(
  s.starts_on::timestamp,
  case when a.core ->> 'birthDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         and pg_input_is_valid(a.core ->> 'birthDate', 'date')
       then (a.core ->> 'birthDate')::date::timestamp end))::integer`;

/**
 * What a view is read from: `a` the application, `s` its season, `r` its region, `c` the applicant's
 * verified address, `aged.years` the age. Each joins at most one row to an application.
 */
export const APPLICATIONS = `application a
  join season s on s.id = a.season_id
  left join region r on r.id = a.region_id
  left join person_contact c on c.person_id = a.person_id and c.verified_at is not null
  cross join lateral (select ${AGE} as years) aged`;

/** Over `APPLICATIONS`: a minor without a guardian's consent in force. */
export const CONSENT_MISSING = `case when aged.years < ${String(ADULT_AGE)}
  then not application_guardian_consent(a.id) else false end`;

const AGE_OF: Readonly<Record<AgeBand, string>> = {
  under_18: 'aged.years < 18',
  from_18: 'aged.years between 18 and 25',
  from_26: 'aged.years between 26 and 40',
  from_41: 'aged.years >= 41',
};

/**
 * Over `APPLICATIONS`: younger than the age the season says, and taken all the same (docs/slices/P1-22.md, P-297).
 * The applicant is told nothing of it; whoever may read the age is.
 */
export const BELOW_AGE = 'coalesce(aged.years < s.stated_age, false)';

const FLAG_OF: Readonly<Record<Flag, string>> = {
  minor: `aged.years < ${String(ADULT_AGE)}`,
  below_age: BELOW_AGE,
  consent_missing: `(${CONSENT_MISSING})`,
  returning: 'a.returnee',
  dependents: 'exists (select from dependent d where d.application_id = a.id)',
};

/** The applications the context's permission reaches, over `a`: sent, and where the permission is held. */
export function reachOf(permission: PermissionKey, bound: Bindings): string {
  return `a.submitted_at is not null
    and application_in_reach(${bound.bind(permission)}, a.season_id, a.region_id)`;
}

/**
 * The conditions of a view over `APPLICATIONS`, with the reach of the permission the context was made for.
 * `without` leaves the status out, for the counts under the other filters; `known` is what other permissions said of
 * the season's people (groups.ts), for a view that names one of its groups.
 *
 * A group is told under `applications.read` alone. Another context does not see who said how they travel or who read
 * the rules, and would take everybody for somebody who has not: it is a fault to ask, and is thrown as one.
 */
export function conditionsOf(
  view: View,
  permission: PermissionKey,
  bound: Bindings,
  { without, known = {} }: { without?: 'status'; known?: Known } = {},
): string {
  const all = [reachOf(permission, bound)];
  const groups = groupConditions(view, known, bound);
  if (groups.length > 0 && permission !== 'applications.read') {
    throw new Error('A group of the people is read under applications.read');
  }
  all.push(...groups);
  if (view.season !== undefined) all.push(`a.season_id = ${bound.bind(view.season)}::uuid`);
  if (view.status.length > 0 && without !== 'status') {
    all.push(`a.status = any (${bound.bind([...view.status])}::text[])`);
  }
  if (view.region.length > 0) {
    const ids = view.region.filter((region) => region !== NO_REGION);
    const any: string[] = [];
    if (ids.length > 0) any.push(`a.region_id = any (${bound.bind(ids)}::uuid[])`);
    if (ids.length < view.region.length) any.push('a.region_id is null');
    all.push(`(${any.join(' or ')})`);
  }
  if (view.country.length > 0) {
    all.push(`a.country = any (${bound.bind([...view.country])}::text[])`);
  }
  if (view.church !== undefined) {
    all.push(`church_key(a.core ->> 'church') = ${bound.bind(view.church)}`);
  }
  if (view.age.length > 0) all.push(`(${view.age.map((band) => AGE_OF[band]).join(' or ')})`);
  for (const flag of view.flag) all.push(FLAG_OF[flag]);
  return all.join('\n    and ');
}

/**
 * The order of a view over `APPLICATIONS`, ending with the id, so that rows with equal values keep their
 * places from page to page. Texts compare folded, a status by the order of the process, a season by its
 * first day, a country by its name in `locale`, and a region by its name there. What is missing comes last,
 * whichever way the column is sorted.
 */
export function orderOf(view: Pick<View, 'sort'>, locale: Locale, bound: Bindings): string {
  const name = (of: string): string =>
    `fold_text(coalesce(${of} ->> ${bound.bind(locale)}, ${of} ->> '${BASE_LOCALE}'))`;
  const by: Readonly<Record<SortColumn, () => string[]>> = {
    name: () => [`fold_text(a.core ->> 'familyName')`, `fold_text(a.core ->> 'givenName')`],
    status: () => [`array_position(${bound.bind([...STATUSES])}::text[], a.status)`],
    season: () => ['s.starts_on', name('s.name')],
    region: () => [name('r.name')],
    country: () => [
      `array_position(${bound.bind(countryNames(locale).map(({ code }) => code))}::text[], a.country)`,
    ],
    city: () => [`fold_text(nullif(a.core ->> 'city', ''))`],
    church: () => [`fold_text(nullif(a.core ->> 'church', ''))`],
    age: () => ['aged.years'],
    submitted: () => ['a.submitted_at'],
    changed: () => ['a.updated_at'],
  };
  const direction = view.sort.descending ? 'desc' : 'asc';
  return [
    ...by[view.sort.column]().map((value) => `${value} ${direction} nulls last`),
    'a.id',
  ].join(', ');
}

// ---------------------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------------------

const ROW_COLUMNS = `a.id::text as id, a.version, a.status, a.season_id::text as season,
  a.core ->> 'givenName' as given_name, a.core ->> 'familyName' as family_name,
  a.region_id::text as region, a.country, a.core ->> 'city' as city, a.core ->> 'church' as church,
  aged.years as age, ${BELOW_AGE} as below_age, ${CONSENT_MISSING} as consent_missing, a.returnee,
  (select count(*)::integer from dependent d where d.application_id = a.id) as dependents,
  a.submitted_at, a.updated_at, a.person_id = ctx_person() as own,
  a.core -> 'languages' as languages, a.core ->> 'tshirtSize' as tshirt_size,
  a.core ->> 'tshirtFit' as tshirt_fit, c.email, a.core ->> 'phone' as phone`;

interface RawRow {
  id: string;
  version: number;
  status: Status;
  season: string;
  given_name: string | null;
  family_name: string | null;
  region: string | null;
  country: string | null;
  city: string | null;
  church: string | null;
  age: number | null;
  below_age: boolean;
  consent_missing: boolean;
  returnee: boolean;
  dependents: number;
  submitted_at: Date;
  updated_at: Date;
  own: boolean;
  languages: unknown;
  tshirt_size: string | null;
  tshirt_fit: string | null;
  email: string | null;
  phone: string | null;
}

function isText(value: unknown): value is string {
  return typeof value === 'string';
}

/** A line of the table, with the four personal columns only where the view shows them. */
function rowOf(raw: RawRow, columns: View['columns']): Row {
  const row: Row = {
    id: raw.id,
    version: raw.version,
    status: raw.status,
    season: raw.season,
    givenName: raw.given_name ?? '',
    familyName: raw.family_name ?? '',
    region: raw.region,
    country: raw.country,
    city: raw.city,
    church: raw.church,
    age: raw.age,
    minor: raw.age !== null && raw.age < ADULT_AGE,
    belowAge: raw.below_age,
    consentMissing: raw.consent_missing,
    returning: raw.returnee,
    dependents: raw.dependents,
    submittedAt: raw.submitted_at,
    updatedAt: raw.updated_at,
    own: raw.own,
  };
  if (columns.includes('languages')) {
    row.languages = Array.isArray(raw.languages) ? raw.languages.filter(isText) : [];
  }
  if (columns.includes('tshirt')) row.tshirt = [raw.tshirt_size ?? '', raw.tshirt_fit ?? ''];
  if (columns.includes('email')) row.email = raw.email;
  if (columns.includes('phone')) row.phone = raw.phone;
  return row;
}

/** How many applications meet `where`, over `APPLICATIONS`. */
async function countOf(client: Client, where: string, bound: Bindings): Promise<number> {
  const { rows } = await client.query(
    `select count(*)::integer as n from ${APPLICATIONS} where ${where}`,
    bound.values,
  );
  return (rows as { n: number }[])[0]?.n ?? 0;
}

/**
 * A page of the view, how many applications it holds in all, and how many there are of each status under
 * its other filters (decision 7). In a context made for `applications.read`. A filter that names nothing in
 * reach gives no row. `locale` is the language whose names order the countries and the regions, `known` what
 * other permissions say of the people, for a view of one of the groups (groups.ts).
 */
export async function listApplications(
  client: Client,
  view: View,
  locale: Locale = BASE_LOCALE,
  known: Known = {},
): Promise<{ rows: Row[]; total: number; counts: Record<Status, number> }> {
  const bound = new Bindings();
  const where = conditionsOf(view, 'applications.read', bound, { known });
  const { rows: raw } = await client.query(
    `select ${ROW_COLUMNS} from ${APPLICATIONS}
      where ${where}
      order by ${orderOf(view, locale, bound)}
      limit ${bound.bind(PAGE_SIZE)} offset ${bound.bind((view.page - 1) * PAGE_SIZE)}`,
    bound.values,
  );
  const rows = (raw as RawRow[]).map((row) => rowOf(row, view.columns));

  const all = new Bindings();
  const total = await countOf(client, conditionsOf(view, 'applications.read', all, { known }), all);

  const each = new Bindings();
  const { rows: grouped } = await client.query(
    `select a.status, count(*)::integer as n from ${APPLICATIONS}
      where ${conditionsOf(view, 'applications.read', each, { without: 'status', known })}
      group by a.status`,
    each.values,
  );
  const counts = Object.fromEntries(STATUSES.map((status) => [status, 0])) as Record<
    Status,
    number
  >;
  for (const { status, n } of grouped as { status: Status; n: number }[]) counts[status] = n;

  await recordAccess(client, {
    kind: 'read',
    subject: 'application',
    filter: { ...recordedView(view), page: view.page },
    rowCount: rows.length,
  });
  return { rows, total, counts };
}

/**
 * The applications of the view whose name, verified address, city or church holds `text`, the first 50 by
 * name, and how many there are (decision 8). In a context made for `applications.read`. Both sides are
 * folded, and the text is looked for as it is (`strpos`): `%` and `_` stand for themselves. A first and a
 * last name typed together are found in either order. The view's filters hold; its order and page do not.
 *
 * Refused as `invalid`, before anything is read: a text that is empty, longer than 100 code points, or not
 * one line. The record of the reading says that a search was made and never what for.
 */
export async function searchApplications(
  client: Client,
  view: View,
  text: string,
  known: Known = {},
): Promise<{ rows: Row[]; total: number }> {
  const typed = typedText('text', text, { least: 1, most: SEARCH_LONGEST, multiline: false });
  const matching = (bound: Bindings): string => {
    const sought = `fold_text(${bound.bind(typed)})`;
    const texts = [
      `concat_ws(' ', a.core ->> 'givenName', a.core ->> 'familyName')`,
      `concat_ws(' ', a.core ->> 'familyName', a.core ->> 'givenName')`,
      'c.email',
      `a.core ->> 'city'`,
      `a.core ->> 'church'`,
    ];
    // A text that folds to nothing (an accent alone) would be a part of every text.
    return `${conditionsOf(view, 'applications.read', bound, { known })}
    and ${sought} <> ''
    and (${texts.map((value) => `strpos(fold_text(${value}), ${sought}) > 0`).join(' or ')})`;
  };

  const bound = new Bindings();
  const where = matching(bound);
  const byName = { sort: { column: 'name', descending: false } } as const;
  const { rows: raw } = await client.query(
    `select ${ROW_COLUMNS} from ${APPLICATIONS}
      where ${where}
      order by ${orderOf(byName, BASE_LOCALE, bound)}
      limit ${bound.bind(PAGE_SIZE)}`,
    bound.values,
  );
  const rows = (raw as RawRow[]).map((row) => rowOf(row, view.columns));

  const all = new Bindings();
  const total = await countOf(client, matching(all), all);

  await recordAccess(client, {
    kind: 'read',
    subject: 'application',
    filter: { ...recordedView(view), search: true },
    rowCount: rows.length,
  });
  return { rows, total };
}

/**
 * What the filters offer, in a context made for `applications.read`: the seasons, regions and countries of
 * the applications in reach, whatever the view narrows, and the churches of those of the view's season, so
 * that the list stays one a person reads. What the view names is always among them, so that a form drawn from
 * this posts the same view back. It writes no record: it is drawn with the list, which writes one.
 */
export async function filterChoices(client: Client, view: View): Promise<FilterChoices> {
  const season = view.season ?? null;

  const ofSeasons = new Bindings();
  const { rows: seasons } = await client.query(
    `select s.id::text as id, s.slug, s.name, s.state from season s
      where s.id = ${ofSeasons.bind(season)}::uuid
         or exists (select from application a
                     where a.season_id = s.id and ${reachOf('applications.read', ofSeasons)})
      order by s.starts_on desc nulls last, s.slug`,
    ofSeasons.values,
  );

  const ofRegions = new Bindings();
  const named = view.region.filter((region) => region !== NO_REGION);
  const { rows: regions } = await client.query(
    `select r.id::text as id, r.name from region r
      where r.id = any (${ofRegions.bind(named)}::uuid[])
         or exists (select from application a
                     where a.region_id = r.id and ${reachOf('applications.read', ofRegions)})
      order by r.position, r.key`,
    ofRegions.values,
  );

  const ofCountries = new Bindings();
  const { rows: countries } = await client.query(
    `select distinct a.country from application a
      where a.country is not null and ${reachOf('applications.read', ofCountries)}`,
    ofCountries.values,
  );
  const codes = new Set([
    ...view.country,
    ...(countries as { country: string }[]).map((row) => row.country),
  ]);

  const ofChurches = new Bindings();
  const inSeason = `(${ofChurches.bind(season)}::uuid is null or held.season_id = $1::uuid)`;
  const { rows: churches } = await client.query(
    `select held.key, mode() within group (order by held.name) as name,
            count(*) filter (where ${inSeason})::integer as count
       from (select a.season_id, btrim(a.core ->> 'church') as name,
                    church_key(a.core ->> 'church') as key
               from application a
              where fold_text(a.core ->> 'church') <> ''
                and ${reachOf('applications.read', ofChurches)}) held
      group by held.key
     having count(*) filter (where ${inSeason}) > 0
         or held.key = ${ofChurches.bind(view.church ?? null)}
      order by fold_text(mode() within group (order by held.name)), held.key`,
    ofChurches.values,
  );

  return {
    seasons: seasons as FilterChoices['seasons'],
    regions: regions as FilterChoices['regions'],
    countries: [...codes].sort(),
    churches: churches as FilterChoices['churches'],
  };
}
