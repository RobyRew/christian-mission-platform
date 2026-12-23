/**
 * The people directory (docs/slices/P2-01.md; ADM-03, APL-20): the list of people with its search and filters,
 * and one person's page with their facts, their seasons and the people who may be the same person.
 *
 * Every function runs on the connection `withContext` gives, in a context made for `applications.read` for the
 * organisation (the directory's policies, 0032_people.sql), and sends raw SQL with bound values only. A list
 * and a person's page each write one record of the read: the filters as keys, a search as `true`, never a typed
 * text; a person's page names the person and each candidate for a merge it read, and counts them all.
 */
import { recordAccess } from '@platform/db/records';

import type { ApplicationStatus, Client } from '../application.ts';
import { lineText, PeopleError, requireId } from './errors.ts';

/** The rows of one page of the list. */
export const PEOPLE_PAGE_SIZE = 50;
/** The most code points a search holds. */
export const PEOPLE_SEARCH_LONGEST = 100;
/** The most people offered as possibly the same person. */
export const MOST_CANDIDATES = 20;

/** How a person came to be known: they signed up, were imported, or were entered as staff. */
export const PERSON_SOURCES = ['self', 'imported', 'staff'] as const;
export type PersonSource = (typeof PERSON_SOURCES)[number];

/** Which people the list holds: those who stand, those with or without an account, the suspended, the merged. */
export const PERSON_STATES = ['standing', 'account', 'no_account', 'suspended', 'merged'] as const;
export type PersonState = (typeof PERSON_STATES)[number];

export interface PeopleView {
  /** The search as typed, empty for none. */
  search: string;
  source: PersonSource | null;
  state: PersonState;
  /** From 1. */
  page: number;
}

export const DEFAULT_PEOPLE_VIEW: PeopleView = {
  search: '',
  source: null,
  state: 'standing',
  page: 1,
};

function isSource(value: string | null): value is PersonSource {
  return value !== null && (PERSON_SOURCES as readonly string[]).includes(value);
}

function isState(value: string | null): value is PersonState {
  return value !== null && (PERSON_STATES as readonly string[]).includes(value);
}

/**
 * The view an address names (`q`, `source`, `state`, `page`). A value that names nothing is left out, and a
 * search longer than it may be is refused as `invalid`.
 */
export function peopleViewOf(params: URLSearchParams): PeopleView {
  const typed = params.get('q') ?? '';
  const search = typed.trim() === '' ? '' : lineText('q', typed, 1, PEOPLE_SEARCH_LONGEST);
  const source = params.get('source');
  const state = params.get('state');
  const page = Number(params.get('page') ?? '1');
  return {
    search,
    source: isSource(source) ? source : null,
    state: isState(state) ? state : 'standing',
    page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
  };
}

/** The parameters of an address for `view`, without those at their defaults. */
export function peopleViewParams(view: PeopleView): URLSearchParams {
  const params = new URLSearchParams();
  if (view.search !== '') params.set('q', view.search);
  if (view.source !== null) params.set('source', view.source);
  if (view.state !== 'standing') params.set('state', view.state);
  if (view.page > 1) params.set('page', String(view.page));
  return params;
}

/** A person as a line of the list. */
export interface PersonRow {
  id: string;
  givenName: string;
  familyName: string;
  email: string | null;
  verified: boolean;
  country: string | null;
  city: string | null;
  source: PersonSource;
  account: boolean;
  suspended: boolean;
  merged: boolean;
  /** Sent applications and imported participations. */
  seasons: number;
}

export interface PeoplePage {
  view: PeopleView;
  rows: PersonRow[];
  total: number;
  pages: number;
}

/** The conditions of a state, on `person p`. */
const STATE_SQL: Readonly<Record<PersonState, string>> = {
  standing: 'p.merged_into is null',
  account: 'p.merged_into is null and p.account_sub is not null',
  no_account: 'p.merged_into is null and p.account_sub is null',
  suspended: 'p.suspended_at is not null',
  merged: 'p.merged_into is not null',
};

interface ListedRow {
  id: string;
  given_name: string;
  family_name: string;
  email: string | null;
  verified: boolean;
  country: string | null;
  city: string | null;
  source: PersonSource;
  account: boolean;
  suspended: boolean;
  merged: boolean;
  seasons: number;
  total: string;
}

/**
 * One page of the people of `view`, by family name, given name and id, and how many there are. The search
 * finds a part of a name, an address or a city, whatever its case and accents (`fold_text`).
 */
export async function listPeople(client: Client, view: PeopleView): Promise<PeoplePage> {
  const { rows } = await client.query(
    `select p.id::text as id, p.given_name, p.family_name, c.email,
            c.verified_at is not null as verified, p.country, p.city, p.source,
            p.account_sub is not null as account, p.suspended_at is not null as suspended,
            p.merged_into is not null as merged,
            ((select count(*) from application a
               where a.person_id = p.id and a.submitted_at is not null)
             + (select count(*) from participation pa where pa.person_id = p.id))::int as seasons,
            count(*) over () as total
       from person p
       left join person_contact c on c.person_id = p.id
      where ${STATE_SQL[view.state]}
        and ($1::text is null or p.source = $1)
        and ($2::text = ''
             or strpos(fold_text(p.given_name || ' ' || p.family_name), fold_text($2)) > 0
             or strpos(fold_text(p.family_name || ' ' || p.given_name), fold_text($2)) > 0
             or strpos(coalesce(c.email, ''), lower($2)) > 0
             or strpos(fold_text(coalesce(p.city, '')), fold_text($2)) > 0)
      order by fold_text(p.family_name), fold_text(p.given_name), p.id
      limit $3 offset $4`,
    [view.source, view.search, PEOPLE_PAGE_SIZE, (view.page - 1) * PEOPLE_PAGE_SIZE],
  );
  const listed = rows as ListedRow[];
  const total = Number(listed[0]?.total ?? 0);
  await recordAccess(client, {
    kind: 'read',
    subject: 'person',
    filter: {
      state: view.state,
      ...(view.source === null ? {} : { source: view.source }),
      ...(view.search === '' ? {} : { search: true }),
      page: view.page,
    },
    rowCount: listed.length,
  });
  return {
    view,
    total,
    pages: Math.max(1, Math.ceil(total / PEOPLE_PAGE_SIZE)),
    rows: listed.map((row) => ({
      id: row.id,
      givenName: row.given_name,
      familyName: row.family_name,
      email: row.email,
      verified: row.verified,
      country: row.country,
      city: row.city,
      source: row.source,
      account: row.account,
      suspended: row.suspended,
      merged: row.merged,
      seasons: row.seasons,
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------
// One person
// ---------------------------------------------------------------------------------------------------------

/** Someone named on a person's page, by id and names. */
export interface Named {
  id: string;
  givenName: string;
  familyName: string;
}

export interface PersonFacts extends Named {
  birthDate: string | null;
  country: string | null;
  /** The region's name per language. */
  region: Record<string, string> | null;
  city: string | null;
  locale: string;
  source: PersonSource;
  email: string | null;
  verified: boolean;
  phone: string | null;
  tshirtSize: string | null;
  tshirtFit: string | null;
  account: boolean;
  suspendedAt: Date | null;
  suspendedBy: Named | null;
  mergedInto: Named | null;
  mergedAt: Date | null;
  createdAt: Date;
  /** Whether it may be folded into another (no account, application or role; not suspended nor merged). */
  mergeable: boolean;
}

/** A season of a person: a sent application, or a participation the import wrote. */
export interface PersonSeason {
  season: string;
  name: Record<string, string>;
  startsOn: string | null;
  kind: 'application' | 'participation';
  /** For an application: its id and its status. */
  application: string | null;
  status: ApplicationStatus | null;
  /** For a participation: the church as the list wrote it. */
  church: string | null;
}

/**
 * Someone who may be the same person: the same family name and the same first two letters of the given name
 * (Ion and Ioan), the same address, or the same birth date and one of the names the same. Those born the same
 * day come first.
 */
export interface Candidate extends Named {
  email: string | null;
  birthDate: string | null;
  city: string | null;
  source: PersonSource;
  account: boolean;
  /** Whether that record may be folded into this person. */
  mergeable: boolean;
  seasons: number;
}

export interface PersonPage {
  person: PersonFacts;
  seasons: PersonSeason[];
  /** The records merged into this person. */
  merged: Named[];
  candidates: Candidate[];
}

interface FactsRow {
  id: string;
  given_name: string;
  family_name: string;
  birth_date: string | null;
  country: string | null;
  region: Record<string, string> | null;
  city: string | null;
  locale: string;
  source: PersonSource;
  email: string | null;
  verified: boolean;
  phone: string | null;
  tshirt_size: string | null;
  tshirt_fit: string | null;
  account: boolean;
  suspended_at: Date | null;
  suspended_by: string | null;
  suspender_given: string | null;
  suspender_family: string | null;
  merged_into: string | null;
  target_given: string | null;
  target_family: string | null;
  merged_at: Date | null;
  created_at: Date;
  mergeable: boolean;
}

/** One person's page: their facts, seasons, the records merged into them and the people who may be them. */
export async function readPerson(client: Client, id: string): Promise<PersonPage> {
  const person = requireId(id);
  const { rows } = await client.query(
    `select p.id::text as id, p.given_name, p.family_name, p.birth_date::text as birth_date, p.country,
            r.name as region, p.city, p.locale, p.source, c.email, c.verified_at is not null as verified,
            c.phone, p.tshirt_size, p.tshirt_fit, p.account_sub is not null as account,
            p.suspended_at, p.suspended_by::text as suspended_by,
            s.given_name as suspender_given, s.family_name as suspender_family,
            p.merged_into::text as merged_into, t.given_name as target_given,
            t.family_name as target_family, p.merged_at, p.created_at,
            person_mergeable(p.id) as mergeable
       from person p
       left join person_contact c on c.person_id = p.id
       left join region r on r.id = p.region_id
       left join person s on s.id = p.suspended_by
       left join person t on t.id = p.merged_into
      where p.id = $1`,
    [person],
  );
  const [row] = rows as FactsRow[];
  if (row === undefined) throw new PeopleError('not_found');

  const seasons = await client.query(
    `select a.season_id::text as season, s.name, s.starts_on::text as starts_on, 'application' as kind,
            a.id::text as application, a.status, null as church
       from application a
       join season s on s.id = a.season_id
      where a.person_id = $1 and a.submitted_at is not null
     union all
     select pa.season_id::text, s.name, s.starts_on::text, 'participation', null, null, pa.church
       from participation pa
       join season s on s.id = pa.season_id
      where pa.person_id = $1
      order by starts_on desc nulls last, season`,
    [person],
  );

  const merged = await client.query(
    `select id::text as id, given_name, family_name from person
      where merged_into = $1 order by fold_text(family_name), fold_text(given_name), id`,
    [person],
  );

  const candidates =
    row.merged_into === null
      ? await client.query(
          `select p.id::text as id, p.given_name, p.family_name, c.email,
                  p.birth_date::text as birth_date, p.city, p.source,
                  p.account_sub is not null as account, person_mergeable(p.id) as mergeable,
                  ((select count(*) from application a
                     where a.person_id = p.id and a.submitted_at is not null)
                   + (select count(*) from participation pa where pa.person_id = p.id))::int as seasons
             from person p
             left join person_contact c on c.person_id = p.id
             cross join (
               select me.given_name, me.family_name, me.birth_date, mc.email
                 from person me left join person_contact mc on mc.person_id = me.id
                where me.id = $1
             ) me
            where p.id <> $1
              and p.merged_into is null
              and ((fold_text(p.family_name) = fold_text(me.family_name)
                    and left(fold_text(p.given_name), 2) = left(fold_text(me.given_name), 2))
                   or (c.email is not null and c.email = me.email)
                   or (p.birth_date = me.birth_date
                       and (fold_text(p.given_name) = fold_text(me.given_name)
                            or fold_text(p.family_name) = fold_text(me.family_name))))
              and ($2 or person_mergeable(p.id))
            order by (p.birth_date is not distinct from me.birth_date) desc,
                     fold_text(p.family_name), fold_text(p.given_name), p.id
            limit $3`,
          [person, row.mergeable, MOST_CANDIDATES],
        )
      : { rows: [] };

  // The record names and counts every person the page read: the person, and the candidates for a merge,
  // whose names, address, birth date and city the page draws too (P2-01.2: they were read unrecorded).
  const candidateIds = (candidates.rows as { id: string }[]).map((candidate) => candidate.id);
  await recordAccess(client, {
    kind: 'read',
    subject: 'person',
    filter: { id: person, candidates: candidateIds },
    rowCount: 1 + candidateIds.length,
  });

  const named = (key: string | null, given: string | null, family: string | null): Named | null =>
    key === null ? null : { id: key, givenName: given ?? '', familyName: family ?? '' };

  return {
    person: {
      id: row.id,
      givenName: row.given_name,
      familyName: row.family_name,
      birthDate: row.birth_date,
      country: row.country,
      region: row.region,
      city: row.city,
      locale: row.locale,
      source: row.source,
      email: row.email,
      verified: row.verified,
      phone: row.phone,
      tshirtSize: row.tshirt_size,
      tshirtFit: row.tshirt_fit,
      account: row.account,
      suspendedAt: row.suspended_at,
      suspendedBy: named(row.suspended_by, row.suspender_given, row.suspender_family),
      mergedInto: named(row.merged_into, row.target_given, row.target_family),
      mergedAt: row.merged_at,
      createdAt: row.created_at,
      mergeable: row.mergeable,
    },
    seasons: (
      seasons.rows as {
        season: string;
        name: Record<string, string>;
        starts_on: string | null;
        kind: 'application' | 'participation';
        application: string | null;
        status: ApplicationStatus | null;
        church: string | null;
      }[]
    ).map((each) => ({
      season: each.season,
      name: each.name,
      startsOn: each.starts_on,
      kind: each.kind,
      application: each.application,
      status: each.status,
      church: each.church,
    })),
    merged: (merged.rows as { id: string; given_name: string; family_name: string }[]).map(
      (each) => ({ id: each.id, givenName: each.given_name, familyName: each.family_name }),
    ),
    candidates: (
      candidates.rows as {
        id: string;
        given_name: string;
        family_name: string;
        email: string | null;
        birth_date: string | null;
        city: string | null;
        source: PersonSource;
        account: boolean;
        mergeable: boolean;
        seasons: number;
      }[]
    ).map((each) => ({
      id: each.id,
      givenName: each.given_name,
      familyName: each.family_name,
      email: each.email,
      birthDate: each.birth_date,
      city: each.city,
      source: each.source,
      account: each.account,
      mergeable: each.mergeable,
      seasons: each.seasons,
    })),
  };
}
