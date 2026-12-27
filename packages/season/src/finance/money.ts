/**
 * What every rule of a season's money shares (docs/slices/P3-01.md): the four currencies, amounts in whole
 * minor units read from what a person typed, the texts and days of a form, and the seasons whose money a
 * context reaches. Every function that touches the database runs in its caller's transaction and sends raw
 * SQL with bound values only.
 */
import { isId, normalId } from '@platform/core/access/scopes';
import type { SeasonState } from '@platform/core/season/states';
import type { Queryable } from '@platform/db/context';

import { FinanceError } from './errors.ts';

/** The currencies of money (FIN-05): the country's, and the three the organisation works in. */
export const CURRENCIES = ['MDL', 'EUR', 'USD', 'RON'] as const;
export type Currency = (typeof CURRENCIES)[number];

export function isCurrency(value: unknown): value is Currency {
  return (CURRENCIES as readonly unknown[]).includes(value);
}

/** The base currency of a budget when nobody chose another (FIN-01, D-33). */
export const BASE_CURRENCY: Currency = 'USD';

/** An amount in minor units of its currency; negative only in a correcting entry. */
export interface Money {
  amountMinor: number;
  currency: Currency;
}

/** The digits of the minor unit: each of the four currencies counts in hundredths. */
export const MINOR_DIGITS = 2;

/** The largest amount the tables hold, in minor units. */
export const MOST_MINOR = 100_000_000_000;

/** An amount as a person writes it: an optional sign, whole units, and hundredths after a point or a comma. */
const AMOUNT = /^(-)?([0-9]{1,12})(?:[.,]([0-9]{1,2}))?$/;

/**
 * The same with its thousands grouped, as the pages write amounts: `1.250,50` or `1,250.50`. Only with both
 * separators: `1.250` alone is a thousand to one reader and a mistyped fraction to another.
 */
const GROUPED = /^-?[0-9]{1,3}(?:(?:\.[0-9]{3})+,|(?:,[0-9]{3})+\.)[0-9]{1,2}$/;

/** The amount without the separator that groups its thousands, when it is written with both. */
function ungrouped(written: string): string {
  if (!GROUPED.test(written)) return written;
  return written.replaceAll(written.lastIndexOf(',') > written.lastIndexOf('.') ? '.' : ',', '');
}

/**
 * The minor units of what a person typed in the field `field`: `invalid` for a text that is no amount, one
 * above what the tables hold, a negative one where `signed` is not given, and zero where `positive` is
 * (every amount but a budget's, a line's and an allocation's).
 */
export function readMinor(
  value: unknown,
  field: string,
  options: { signed?: boolean; positive?: boolean } = {},
): number {
  const written = typeof value === 'string' ? value.trim().replaceAll(' ', '') : '';
  const match = AMOUNT.exec(ungrouped(written));
  if (match === null) throw new FinanceError('invalid', [field]);
  const negative = match[1] === '-';
  if (negative && options.signed !== true) throw new FinanceError('invalid', [field]);
  const fraction = (match[3] ?? '').padEnd(MINOR_DIGITS, '0');
  const magnitude = Number(match[2] ?? '0') * 10 ** MINOR_DIGITS + Number(fraction);
  if (!Number.isSafeInteger(magnitude) || magnitude > MOST_MINOR) {
    throw new FinanceError('invalid', [field]);
  }
  if ((options.positive === true || options.signed === true) && magnitude === 0) {
    throw new FinanceError('invalid', [field]);
  }
  return negative ? -magnitude : magnitude;
}

/** A currency a form names, or `invalid` on `field`. */
export function readCurrency(value: unknown, field = 'currency'): Currency {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!isCurrency(code)) throw new FinanceError('invalid', [field]);
  return code;
}

/** An amount in units and hundredths, as a person types it back into a form. */
export function amountInput(amountMinor: number): string {
  const sign = amountMinor < 0 ? '-' : '';
  const magnitude = Math.abs(amountMinor);
  const units = Math.floor(magnitude / 10 ** MINOR_DIGITS);
  const fraction = String(magnitude % 10 ** MINOR_DIGITS).padStart(MINOR_DIGITS, '0');
  return fraction === '00' ? `${sign}${String(units)}` : `${sign}${String(units)}.${fraction}`;
}

/** Control characters a line of text may not hold; a text of several lines keeps its line breaks. */
const CONTROL_LINE = /\p{Cc}/u;
const CONTROL_TEXT = /(?!\n)\p{Cc}/u;

/** The length of a text in code points, as the database's `char_length` counts it. */
function codePoints(text: string): number {
  let count = 0;
  for (const point of text) if (point !== '') count += 1;
  return count;
}

/**
 * A text a form gives, trimmed, with its line breaks as `\n`: null when empty, `invalid` on `field` when
 * longer than `most` characters or holding a control character (a line break too, unless `lines`).
 */
export function readText(
  value: unknown,
  field: string,
  most: number,
  options: { lines?: boolean } = {},
): string | null {
  const text = typeof value === 'string' ? value.replaceAll('\r\n', '\n').trim() : '';
  if (text === '') return null;
  const control = options.lines === true ? CONTROL_TEXT : CONTROL_LINE;
  if (codePoints(text) > most || control.test(text)) throw new FinanceError('invalid', [field]);
  return text;
}

/** A day `YYYY-MM-DD` that exists, or `invalid` on `field`. */
export function readDay(value: unknown, field: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(text)) throw new FinanceError('invalid', [field]);
  const moment = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(moment.getTime()) || moment.toISOString().slice(0, 10) !== text) {
    throw new FinanceError('invalid', [field]);
  }
  return text;
}

/** An id a form or an address gives, or `not_found`: what names no row names nothing in reach. */
export function readId(value: unknown): string {
  const id = typeof value === 'string' ? normalId(value.trim()) : undefined;
  if (id === undefined) throw new FinanceError('not_found');
  return id;
}

/** The rows of a driver's result. */
export function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** A season whose money a context reaches. */
export interface MoneySeason {
  id: string;
  slug: string;
  /** Its name in the three languages; in English always. */
  name: { en: string; ro?: string; es?: string };
  state: SeasonState;
  featured: boolean;
}

/**
 * The seasons whose money the context of `permission` reaches, the latest start first: held for the
 * organisation, made for the season, or for a team of it. Seasons are the organisation's facts.
 */
export async function listMoneySeasons(
  client: Queryable,
  permission: string,
): Promise<MoneySeason[]> {
  return rowsOf<MoneySeason>(
    await client.query(
      `select s.id::text as id, s.slug, s.name, s.state, s.featured
         from season s
        where money_in_reach($1, s.id, null)
           or (ctx_for($1) and s.id in (select team_season(t) from unnest(ctx_teams()) as t))
        order by s.starts_on desc nulls last, s.slug`,
      [permission],
    ),
  );
}

/**
 * The season a page shows: the one its address names by its id or its slug, as the frame reads it (`panelFrame` of the
 * app). When it names none, or one that is not listed, the featured season that is not archived, else the first listed.
 * Nothing when none is listed.
 */
export function chosenMoneySeason(
  seasons: readonly MoneySeason[],
  asked: string | null,
): MoneySeason | undefined {
  const id = asked === null ? undefined : normalId(asked);
  return (
    seasons.find((season) => season.id === id || season.slug === asked) ??
    seasons.find((season) => season.featured && season.state !== 'archived') ??
    seasons[0]
  );
}

/**
 * The season an export names: the one asked when it is listed, nothing when it is not. Only an address with
 * no season falls back as `chosenMoneySeason` does. An export used to take `chosenMoneySeason`, which answers
 * an asked season out of the list with the featured one, so a season out of reach was answered with another
 * season's file, recorded as that season's export (hardening review H2, P3-04.3).
 */
export function askedMoneySeason(
  seasons: readonly MoneySeason[],
  asked: string | null,
): MoneySeason | undefined {
  if (asked === null) return chosenMoneySeason(seasons, null);
  const id = normalId(asked);
  return id === undefined ? undefined : seasons.find((season) => season.id === id);
}

/** The first and the last day of a season, `YYYY-MM-DD`, where it has them. */
export interface SeasonSpan {
  startsOn: string | null;
  endsOn: string | null;
}

/** The days of `season` as the context reads them; neither for one out of its reach. */
export async function readSeasonSpan(client: Queryable, season: string): Promise<SeasonSpan> {
  if (!isId(season)) throw new FinanceError('not_found');
  const [row] = rowsOf<{ starts_on: string | null; ends_on: string | null }>(
    await client.query(
      `select to_char(starts_on, 'YYYY-MM-DD') as starts_on, to_char(ends_on, 'YYYY-MM-DD') as ends_on
         from season where id = $1`,
      [season],
    ),
  );
  return { startsOn: row?.starts_on ?? null, endsOn: row?.ends_on ?? null };
}

/** A team of a season whose money the context reaches. */
export interface MoneyTeam {
  id: string;
  name: string;
}

/** The teams of `season` whose money the context reaches, by name (`money_teams` of 0048). */
export async function listMoneyTeams(client: Queryable, season: string): Promise<MoneyTeam[]> {
  if (!isId(season)) throw new FinanceError('not_found');
  return rowsOf<MoneyTeam>(
    await client.query(`select id::text as id, name from money_teams($1)`, [season]),
  );
}

/** A person a money row names, and the team they lead, when they lead one the reader's money reaches. */
export interface MoneyPerson {
  id: string;
  givenName: string;
  familyName: string;
  /** The team they lead, when the reader reaches its money. */
  leads: string | null;
}

/**
 * The people the reader's money rows of `season` name, and the leaders of its teams whose money the reader
 * reaches (`money_names` of 0048), by id.
 */
export async function moneyNames(
  client: Queryable,
  season: string,
): Promise<Map<string, MoneyPerson>> {
  if (!isId(season)) throw new FinanceError('not_found');
  const rows = rowsOf<{
    person: string;
    given_name: string;
    family_name: string;
    team: string | null;
  }>(
    await client.query(
      `select person::text as person, given_name, family_name, team::text as team
         from money_names($1)`,
      [season],
    ),
  );
  const names = new Map<string, MoneyPerson>();
  for (const row of rows) {
    const known = names.get(row.person);
    names.set(row.person, {
      id: row.person,
      givenName: row.given_name,
      familyName: row.family_name,
      leads: known?.leads ?? row.team,
    });
  }
  return names;
}

/** The leaders of each team, as `moneyNames` gives them. */
export function leadersOf(names: ReadonlyMap<string, MoneyPerson>, team: string): MoneyPerson[] {
  return [...names.values()]
    .filter((person) => person.leads === team)
    .sort(
      (one, other) =>
        one.familyName.localeCompare(other.familyName) ||
        one.givenName.localeCompare(other.givenName),
    );
}
