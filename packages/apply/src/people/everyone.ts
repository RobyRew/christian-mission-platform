/**
 * All people (docs/slices/P1-23.md, sections 4 and 7): everybody over the years as one list, by chip, filter and search,
 * a piece at a time.
 *
 * The rows, the chips and their numbers are put together by `everyone_list` (0102_everyone.sql), in a context made for
 * `applications.read` or `exports.people` for the organisation. Whoever only left an email is among them for a reader
 * who keeps the newsletter's list too; their address leaves this file masked, but for the export's.
 *
 * Each read is recorded as the directory's is (directory.ts): the filters as keys, a search as `true` and never its
 * words, the people and the addresses each under their own subject.
 */
import { isId } from '@platform/core/access/scopes';
import { maskAddress } from '@platform/db/invitations';
import { type AccessFilter, recordAccess } from '@platform/db/records';
import { SEARCH_LONGEST, searchWords } from '@platform/db/search';

import type { ApplicationStatus, Client } from '../application.ts';
import { LANGUAGES } from '../options.ts';
import {
  PEOPLE_PAGE_SIZE,
  PERSON_SOURCES,
  PERSON_STATES,
  type PersonSource,
  type PersonState,
} from './directory.ts';

/** The chips, in the order the page draws them; none of them is everyone. */
export const EVERYONE_GROUPS = ['interested', 'new', 'coming', 'before', 'role'] as const;
export type EveryoneGroup = (typeof EVERYONE_GROUPS)[number];

/** The most pages an address names. */
const MOST_PAGES = 10_000;

/** What an address asks for beside the words of a search, which never stand in one. */
export interface EveryoneView {
  group: EveryoneGroup | null;
  /** A season somebody came in, by its id. */
  came: string | null;
  language: string | null;
  source: PersonSource | null;
  state: PersonState;
  /** From 1. */
  page: number;
}

export const DEFAULT_EVERYONE_VIEW: EveryoneView = {
  group: null,
  came: null,
  language: null,
  source: null,
  state: 'standing',
  page: 1,
};

/** The languages somebody may be looked for by. */
export const EVERYONE_LANGUAGES: readonly string[] = LANGUAGES.filter((key) => key !== 'other');

function oneOf<Key extends string>(keys: readonly Key[], value: string | null): Key | null {
  return keys.find((key) => key === value) ?? null;
}

/** The view an address names; a value that names nothing is left out. */
export function everyoneViewOf(params: URLSearchParams): EveryoneView {
  const came = params.get('came');
  const page = Number(params.get('page') ?? '1');
  return {
    group: oneOf(EVERYONE_GROUPS, params.get('group')),
    came: came !== null && isId(came) ? came.toLowerCase() : null,
    language: oneOf(EVERYONE_LANGUAGES, params.get('language')),
    source: oneOf(PERSON_SOURCES, params.get('source')),
    state: oneOf(PERSON_STATES, params.get('state')) ?? 'standing',
    page: Number.isInteger(page) && page >= 1 && page <= MOST_PAGES ? page : 1,
  };
}

/** The parameters of an address for `view`, without those at their defaults. */
export function everyoneParams(view: EveryoneView): URLSearchParams {
  const params = new URLSearchParams();
  if (view.group !== null) params.set('group', view.group);
  if (view.came !== null) params.set('came', view.came);
  if (view.language !== null) params.set('language', view.language);
  if (view.source !== null) params.set('source', view.source);
  if (view.state !== 'standing') params.set('state', view.state);
  if (view.page > 1) params.set('page', String(view.page));
  return params;
}

/** The filters of the sheet that are set; the chip and the page are none. */
export function everyoneFilters(view: EveryoneView): (keyof EveryoneView)[] {
  return [
    ...(view.came === null ? [] : (['came'] as const)),
    ...(view.language === null ? [] : (['language'] as const)),
    ...(view.state === 'standing' ? [] : (['state'] as const)),
    ...(view.source === null ? [] : (['source'] as const)),
  ];
}

/** The most characters of a search. */
export const EVERYONE_SEARCH_LONGEST = SEARCH_LONGEST;

/** Somebody of the directory. */
export interface PersonEntry {
  kind: 'person';
  id: string;
  givenName: string;
  familyName: string;
  /** Their town, else their church as the list of a year wrote it. */
  place: string | null;
  source: PersonSource;
  account: boolean;
  suspended: boolean;
  /** The seasons they came in, and the one that stands when they come. */
  came: readonly string[];
  /** That of their application for the season that stands. */
  status: ApplicationStatus | null;
  /** The roles they hold now; that they lead a team only once the team is out. */
  roles: readonly string[];
  /** The languages they speak, else the one they are written to in. */
  languages: readonly string[];
  /** The chips they stand under. */
  groups: readonly EveryoneGroup[];
}

/** Whoever only left an email to be told. */
export interface AddressEntry {
  kind: 'address';
  id: string;
  /** Masked: `a…@example.org`. */
  address: string;
  since: Date;
  languages: readonly string[];
}

export type EveryoneEntry = PersonEntry | AddressEntry;

export interface EveryonePage {
  rows: EveryoneEntry[];
  /** How many the search and the filters leave, and of them under each chip. */
  counts: Readonly<Record<EveryoneGroup | 'everyone', number>>;
  /** Those of the chip that is chosen. */
  total: number;
  pages: number;
}

interface Row {
  entry: string;
  kind: 'person' | 'address';
  given_name: string | null;
  family_name: string | null;
  place: string | null;
  country: string | null;
  email?: string | null;
  phone?: string | null;
  since: string | null;
  source: PersonSource | null;
  account: boolean;
  suspended: boolean;
  came: string[];
  status: ApplicationStatus | null;
  roles: string[];
  languages: string[];
  chips: EveryoneGroup[];
}

function entryOf(row: Row): EveryoneEntry {
  if (row.kind === 'address') {
    return {
      kind: 'address',
      id: row.entry,
      address: maskAddress(row.email ?? ''),
      since: new Date(row.since ?? 0),
      languages: row.languages,
    };
  }
  return {
    kind: 'person',
    id: row.entry,
    givenName: row.given_name ?? '',
    familyName: row.family_name ?? '',
    place: row.place,
    source: row.source ?? 'self',
    account: row.account,
    suspended: row.suspended,
    came: row.came,
    status: row.status,
    roles: row.roles,
    languages: row.languages,
    groups: row.chips,
  };
}

interface Asked {
  season: string | null;
  view: EveryoneView;
  words: readonly string[];
  many: number;
  skipped: number;
  among: readonly string[] | null;
}

interface Counts {
  everyone: number;
  interested: number;
  fresh: number;
  coming: number;
  before: number;
  with_role: number;
  rows: Row[];
}

async function ask(client: Client, asked: Asked): Promise<Counts> {
  const { view } = asked;
  const { rows } = await client.query(
    `select everyone, interested, fresh, coming, before, with_role, rows
       from everyone_list($1, $2, $3, $4, $5, $6::text[], $7, $8, $9, $10::uuid[])`,
    [
      asked.season,
      view.state,
      view.source,
      view.came,
      view.language,
      [...asked.words],
      view.group,
      asked.many,
      asked.skipped,
      asked.among === null ? null : [...asked.among],
    ],
  );
  const [row] = rows as Counts[];
  if (row === undefined) throw new Error('All people were read without an answer');
  return row;
}

async function record(
  client: Client,
  kind: 'read' | 'export',
  rows: readonly Row[],
  filter: AccessFilter,
): Promise<void> {
  const addresses = rows.filter((row) => row.kind === 'address').length;
  await recordAccess(client, {
    kind,
    subject: 'person',
    filter,
    rowCount: rows.length - addresses,
  });
  if (addresses === 0) return;
  await recordAccess(client, {
    kind,
    subject: 'newsletter_subscription',
    filter,
    rowCount: addresses,
  });
}

/**
 * One piece of the list by the name as it is read, with the numbers of the chips under the same search and filters.
 * `season` is the one that stands, which says who is new, who comes and where everybody stands now. A page past the
 * last is the last.
 */
export async function readEveryone(
  client: Client,
  a: { season: string | null; view: EveryoneView; search: string },
): Promise<EveryonePage> {
  const words = searchWords(a.search);
  const at = (page: number): Promise<Counts> =>
    ask(client, {
      season: a.season,
      view: a.view,
      words,
      many: PEOPLE_PAGE_SIZE,
      skipped: (page - 1) * PEOPLE_PAGE_SIZE,
      among: null,
    });
  let page = a.view.page;
  let read = await at(page);
  const totalOf = (counts: Counts): number =>
    ({
      everyone: counts.everyone,
      interested: counts.interested,
      new: counts.fresh,
      coming: counts.coming,
      before: counts.before,
      role: counts.with_role,
    })[a.view.group ?? 'everyone'];
  const pages = Math.max(1, Math.ceil(totalOf(read) / PEOPLE_PAGE_SIZE));
  if (page > pages) {
    page = pages;
    read = await at(page);
  }
  await record(client, 'read', read.rows, {
    state: a.view.state,
    ...(a.view.group === null ? {} : { group: a.view.group }),
    ...(a.view.came === null ? {} : { came: a.view.came }),
    ...(a.view.language === null ? {} : { language: a.view.language }),
    ...(a.view.source === null ? {} : { source: a.view.source }),
    ...(words.length === 0 ? {} : { search: true }),
    page,
  });
  return {
    rows: read.rows.map(entryOf),
    counts: {
      everyone: read.everyone,
      interested: read.interested,
      new: read.fresh,
      coming: read.coming,
      before: read.before,
      role: read.with_role,
    },
    total: totalOf(read),
    pages,
  };
}

/** Somebody as a file holds them. */
export interface EveryoneFileRow extends PersonEntry {
  email: string | null;
  phone: string | null;
  country: string | null;
}

/**
 * The ticked people for a file, in a context made for `exports.people` for the organisation. Whoever only left an email
 * is left out: they asked for news and gave nothing else. Recorded as an export, with its format, before a row is given.
 */
export async function exportEveryone(
  client: Client,
  a: { season: string | null; people: readonly string[]; format: string },
): Promise<EveryoneFileRow[]> {
  const people = [...new Set(a.people.filter((id) => isId(id)))].slice(0, PEOPLE_PAGE_SIZE);
  if (people.length === 0) return [];
  // The chip and the state of the page say nothing here: who was ticked is in the file.
  const read = await ask(client, {
    season: a.season,
    view: DEFAULT_EVERYONE_VIEW,
    words: [],
    many: PEOPLE_PAGE_SIZE,
    skipped: 0,
    among: people,
  });
  const rows = read.rows.filter((row) => row.kind === 'person');
  await record(client, 'export', rows, { format: a.format, picked: true });
  return rows.map((row) => ({
    ...(entryOf(row) as PersonEntry),
    email: row.email ?? null,
    phone: row.phone ?? null,
    country: row.country,
  }));
}
