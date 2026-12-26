/**
 * The view of the staff table: its filters, its order, its columns and its page, read from an address and
 * written back (docs/slices/P1-13.md, decisions 7 and 27). Pure.
 *
 * An address holds ids, codes and keys, and never a text someone typed: the search is posted (decision 8)
 * and a church is named by `church_key`, the digest of its folded name. A view is written in one order with
 * its defaults left out, so that two equal views have one address. An unknown parameter is ignored, so that
 * an address saved before a filter exists still opens.
 */
import { normalId } from '@platform/core/access/scopes';
import type { AccessFilter, AccessValue } from '@platform/db/records';
import { COUNTRIES, isCountry } from '@platform/i18n';

import {
  type ColumnKey,
  COLUMNS,
  defaultColumns,
  isColumnKey,
  isSortColumn,
  type SortColumn,
} from './columns.ts';

/** The statuses staff see, in the order of the process: a draft is nobody's but its person's (decision 2). */
export const STATUSES = [
  'submitted',
  'in_review',
  'accepted',
  'waitlisted',
  'declined',
  'withdrawn',
] as const;

export type Status = (typeof STATUSES)[number];

/** The bands of the age on the season's first day: 0 to 17, 18 to 25, 26 to 40, 41 and over. */
export const AGE_BANDS = ['under_18', 'from_18', 'from_26', 'from_41'] as const;

export type AgeBand = (typeof AGE_BANDS)[number];

export const FLAGS = ['minor', 'below_age', 'consent_missing', 'returning', 'dependents'] as const;

export type Flag = (typeof FLAGS)[number];

/**
 * The groups of a season's people the table shows by one press (docs/slices/P1-22.md, 3.4; docs/slices/P1-23.md): who
 * waits for an answer, who is accepted and has no team, who misses something, who misses nothing, and the waiting list.
 * Somebody accepted is ready or misses something, and stands among those without a team as well.
 */
export const GROUPS = ['decide', 'teamless', 'missing', 'ready', 'waiting'] as const;

export type Group = (typeof GROUPS)[number];

/** What somebody accepted may still miss, in the order it is said; a reminder names the same (`REMINDER_THINGS`). */
export const MISSING = ['contribution', 'travel', 'rules', 'guardian'] as const;

export type MissingThing = (typeof MISSING)[number];

/** In the place of a season's id, on the address of the table alone: the applications of every season. */
export const EVERY_SEASON = 'all';

/** In the place of a region's id: the applications of a country of no region. */
export const NO_REGION = 'none';

/** The applications of one page. */
export const PAGE_SIZE = 50;

/** The last page an address names. */
export const LAST_PAGE = 9999;

export interface View {
  /** A season's id. */
  season?: string | undefined;
  /** Any of them; none is every status. */
  status: readonly Status[];
  /** Regions' ids, any of them; `none` among them is the applications of no region. */
  region: readonly string[];
  /** ISO codes of the platform's list, any of them. */
  country: readonly string[];
  /** The key of a church's folded name, as `church_key` of the database makes it. */
  church?: string;
  /** Any of them. */
  age: readonly AgeBand[];
  /** All of them hold. */
  flag: readonly Flag[];
  /** One of the groups. */
  show?: Group | undefined;
  /** Accepted, and any of these is missing. */
  missing?: readonly MissingThing[] | undefined;
  sort: { column: SortColumn; descending: boolean };
  /** The columns shown, `name` first and the others in the order of `COLUMNS`. */
  columns: readonly ColumnKey[];
  /** From 1. */
  page: number;
}

const CHURCH_KEY = /^[0-9a-f]{16}$/;
const PAGE = /^[1-9][0-9]{0,3}$/;
const DEFAULT_SORT = '-submitted';

export function isStatus(value: unknown): value is Status {
  return (STATUSES as readonly unknown[]).includes(value);
}

/** A parameter as it was read: its values in form, and whether one was out of form. */
interface Values<T> {
  values: T[];
  refused: boolean;
}

/**
 * The values of a parameter that repeats, each once. An empty one counts as not given: a form sent by `GET`
 * writes a field nobody filled as an empty parameter.
 */
function several<T extends string>(
  query: URLSearchParams,
  name: string,
  read: (value: string) => T | undefined,
): Values<T> {
  const values = new Set<T>();
  let refused = false;
  for (const given of query.getAll(name)) {
    if (given === '') continue;
    const value = read(given);
    if (value === undefined) refused = true;
    else values.add(value);
  }
  return { values: [...values], refused };
}

/** A parameter given once. Two different values of it are out of form: neither is the one meant. */
function once<T extends string>(
  query: URLSearchParams,
  name: string,
  read: (value: string) => T | undefined,
): { value: T | undefined; refused: boolean } {
  const { values, refused } = several(query, name, read);
  if (values.length > 1) return { value: undefined, refused: true };
  return { value: values[0], refused };
}

/** Those of `list` that were given, in the order of the list. */
function inOrder<T extends string>(list: readonly T[], given: readonly T[]): T[] {
  return list.filter((item) => given.includes(item));
}

/** Takes a value that is one of `list`, as it is. */
function oneOf<T extends string>(list: readonly T[]): (value: string) => T | undefined {
  return (value) => list.find((item) => item === value);
}

function sortOf(value: string): string | undefined {
  return isSortColumn(value.startsWith('-') ? value.slice(1) : value) ? value : undefined;
}

/** The view an address names, and whether a parameter of it was out of form. */
function read(query: URLSearchParams): { view: View; refused: boolean } {
  const season = once(query, 'season', (value) =>
    value === EVERY_SEASON ? EVERY_SEASON : normalId(value),
  );
  const status = several(query, 'status', oneOf(STATUSES));
  const region = several(query, 'region', (value) =>
    value === NO_REGION ? NO_REGION : normalId(value),
  );
  const country = several(query, 'country', (value) => (isCountry(value) ? value : undefined));
  const church = once(query, 'church', (value) => (CHURCH_KEY.test(value) ? value : undefined));
  const age = several(query, 'age', oneOf(AGE_BANDS));
  const flag = several(query, 'flag', oneOf(FLAGS));
  const show = once(query, 'show', oneOf(GROUPS));
  const missing = several(query, 'missing', oneOf(MISSING));
  const sort = once(query, 'sort', sortOf);
  const cols = several(query, 'cols', (value) => (isColumnKey(value) ? value : undefined));
  const page = once(query, 'page', (value) => (PAGE.test(value) ? value : undefined));

  const order = sort.value ?? DEFAULT_SORT;
  const descending = order.startsWith('-');
  const column = descending ? order.slice(1) : order;
  const chosen = cols.values;
  const one = season.value === EVERY_SEASON ? undefined : season.value;
  const view: View = {
    ...(one === undefined ? {} : { season: one }),
    status: inOrder(STATUSES, status.values),
    // Ids in the order of their digits, and `none` after them: the order of plain text.
    region: region.values.sort(),
    country: inOrder(COUNTRIES, country.values),
    ...(church.value === undefined ? {} : { church: church.value }),
    age: inOrder(AGE_BANDS, age.values),
    flag: inOrder(FLAGS, flag.values),
    ...(show.value === undefined ? {} : { show: show.value }),
    ...(missing.values.length === 0 ? {} : { missing: inOrder(MISSING, missing.values) }),
    sort: { column: isSortColumn(column) ? column : 'submitted', descending },
    columns:
      chosen.length === 0
        ? defaultColumns(one !== undefined)
        : COLUMNS.map(({ key }) => key).filter((key) => key === 'name' || chosen.includes(key)),
    page: page.value === undefined ? 1 : Number(page.value),
  };
  const refused = [
    season,
    status,
    region,
    country,
    church,
    age,
    flag,
    show,
    missing,
    sort,
    cols,
    page,
  ].some((parameter) => parameter.refused);
  return { view, refused };
}

/**
 * The view an address names. A value out of its form is read as absent. One in form that names nothing the
 * reader may see is kept, and gives the empty list: dropped, it would widen the view to rows its sender did
 * not mean.
 */
export function viewOf(query: URLSearchParams): View {
  return read(query).view;
}

/**
 * The same for an export, or undefined when a value is out of its form (decision 23): a filter read as
 * absent would put more into the file than was meant.
 */
export function strictViewOf(query: URLSearchParams): View | undefined {
  const { view, refused } = read(query);
  return refused ? undefined : view;
}

function sameColumns(one: readonly ColumnKey[], other: readonly ColumnKey[]): boolean {
  return one.length === other.length && one.every((key) => other.includes(key));
}

/** The parameters of a view, in one order, its defaults left out; `viewOf` of them is the view again. */
export function viewQuery(view: View): URLSearchParams {
  const query = new URLSearchParams();
  if (view.season !== undefined) query.append('season', view.season);
  for (const status of inOrder(STATUSES, view.status)) query.append('status', status);
  for (const region of [...new Set(view.region)].sort()) query.append('region', region);
  for (const country of inOrder(COUNTRIES, view.country)) query.append('country', country);
  if (view.church !== undefined) query.append('church', view.church);
  for (const age of inOrder(AGE_BANDS, view.age)) query.append('age', age);
  for (const flag of inOrder(FLAGS, view.flag)) query.append('flag', flag);
  if (view.show !== undefined) query.append('show', view.show);
  for (const thing of inOrder(MISSING, view.missing ?? [])) query.append('missing', thing);
  const sort = `${view.sort.descending ? '-' : ''}${view.sort.column}`;
  if (sort !== DEFAULT_SORT) query.append('sort', sort);
  const columns = COLUMNS.map(({ key }) => key).filter(
    (key) => key === 'name' || view.columns.includes(key),
  );
  if (!sameColumns(columns, defaultColumns(view.season !== undefined))) {
    // The name is shown whatever is chosen: it is written only where it is the one column.
    const others = columns.filter((key) => key !== 'name');
    for (const key of others.length === 0 ? columns : others) query.append('cols', key);
  }
  if (view.page !== 1) query.append('page', String(view.page));
  return query;
}

/**
 * What a saved view keeps (decision 27): the address without its page. The language, the ticked rows, the
 * opened groups and the message of what was done are no part of a view, so none of them is in it.
 */
export function savedQuery(view: View): string {
  return viewQuery({ ...view, page: 1 }).toString();
}

/** Whether a filter narrows the view; its order, its columns and its page narrow nothing. */
export function isNarrowed(view: View): boolean {
  return (
    view.season !== undefined ||
    view.church !== undefined ||
    view.show !== undefined ||
    [view.status, view.region, view.country, view.age, view.flag, view.missing ?? []].some(
      (list) => list.length > 0,
    )
  );
}

/** The most items of a list a record names; a longer one is recorded by its length. */
const MOST_RECORDED = { region: 8, country: 25 } as const;

/**
 * The filters of a view as a record of a reading names them (decision 26; P-150): ids and keys, countries in
 * lower case, and a church as `true`, since its key could be compared with a list of churches. A list longer
 * than a record takes is written as `true` with its length under `<name>_count`, so that a record always
 * fits and an address with many countries still opens.
 */
export function recordedView(view: View): AccessFilter {
  const filter: Record<string, AccessValue | readonly AccessValue[]> = {};
  const list = (name: string, values: readonly string[], most: number): void => {
    if (values.length === 0) return;
    if (values.length <= most) filter[name] = values;
    else {
      filter[name] = true;
      filter[`${name}_count`] = values.length;
    }
  };
  if (view.season !== undefined) filter['season'] = view.season;
  list('status', view.status, STATUSES.length);
  list('region', view.region, MOST_RECORDED.region);
  list(
    'country',
    view.country.map((code) => code.toLowerCase()),
    MOST_RECORDED.country,
  );
  if (view.church !== undefined) filter['church'] = true;
  list('age', view.age, AGE_BANDS.length);
  list('flag', view.flag, FLAGS.length);
  if (view.show !== undefined) filter['show'] = view.show;
  list('missing', view.missing ?? [], MISSING.length);
  return filter;
}
