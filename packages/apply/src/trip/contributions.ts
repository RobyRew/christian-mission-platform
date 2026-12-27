/**
 * The contribution of each person accepted for a season (docs/slices/P2-04.md, APL-19; D-18): the amount
 * expected, from the season's cost for the region of the application unless staff set one, and its state:
 * pending, paid, scholarship or waived. Staff read it in a context made for
 * `applications.read_contribution` (or `contributions.set`) and set it in one made for `contributions.set`.
 * No payment is taken here. Every function runs in its caller's transaction and sends raw SQL with bound
 * values only.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';

import { refusing, TripError } from './errors.ts';

/** The states of a contribution (APL-19), as the table's check names them. */
export const CONTRIBUTION_STATES = ['pending', 'paid', 'scholarship', 'waived'] as const;
export type ContributionState = (typeof CONTRIBUTION_STATES)[number];

export function isContributionState(value: unknown): value is ContributionState {
  return (CONTRIBUTION_STATES as readonly unknown[]).includes(value);
}

/** An amount in the minor units of its currency. */
export interface Money {
  amountMinor: number;
  currency: string;
}

/** The largest amount the table holds, in minor units. */
const MOST_MINOR = 100_000_000_000;

/** The digits after the point of a currency's minor unit, as `Intl` gives them. */
export function minorDigits(currency: string): number {
  return (
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

/** Whether `code` is a currency `Intl` knows. */
function isCurrency(code: string): boolean {
  return /^[A-Z]{3}$/.test(code) && Intl.supportedValuesOf('currency').includes(code);
}

/** An amount as a person writes it: whole units, and a fraction after a point or a comma. */
const AMOUNT = /^([0-9]{1,12})(?:[.,]([0-9]{1,3}))?$/;

/**
 * The amount a form gives, in minor units of `currency`: both blank is no amount (the season's cost is then
 * expected); one without the other, a currency `Intl` does not know, a fraction longer than the currency's
 * minor unit, or more than the table holds is `invalid` on `amount` or `currency`.
 */
export function readAmount(amount: unknown, currency: unknown): Money | null {
  const written = typeof amount === 'string' ? amount.trim() : '';
  const code = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
  if (written === '' && code === '') return null;
  const faults: string[] = [];
  const match = AMOUNT.exec(written);
  if (match === null) faults.push('amount');
  if (!isCurrency(code)) faults.push('currency');
  if (match === null || faults.length > 0) throw new TripError('invalid', faults);
  const digits = minorDigits(code);
  const fraction = match[2] ?? '';
  if (fraction.length > digits) throw new TripError('invalid', ['amount']);
  const amountMinor =
    Number(match[1] ?? '0') * 10 ** digits + Number(fraction.padEnd(digits, '0') || '0');
  if (!Number.isSafeInteger(amountMinor) || amountMinor > MOST_MINOR) {
    throw new TripError('invalid', ['amount']);
  }
  return { amountMinor, currency: code };
}

/** An amount as a row holds it, in its two columns; null while they are empty. */
function moneyOf(minor: string | null, currency: string | null): Money | null {
  return minor === null || currency === null ? null : { amountMinor: Number(minor), currency };
}

/**
 * The amount a person is expected to give: the one set, else the season's cost; null when neither. Of a paid
 * contribution it is what was written down on the day it was marked paid (0098), and never the cost of today: null when
 * none was asked then.
 */
export function expectedOf(row: {
  state: ContributionState | null;
  amount_minor: string | null;
  currency: string | null;
  cost_minor: string | null;
  cost_currency: string | null;
  paid_minor: string | null;
  paid_currency: string | null;
}): Money | null {
  if (row.state === 'paid') return moneyOf(row.paid_minor, row.paid_currency);
  return moneyOf(row.amount_minor, row.currency) ?? moneyOf(row.cost_minor, row.cost_currency);
}

/** One accepted person of a season and their contribution, as the staff page lists them. */
export interface ContributionRow {
  application: string;
  person: string;
  givenName: string;
  familyName: string;
  region: string | null;
  /**
   * The country of the application, given only to a context that also reaches the application under
   * `applications.read` (0067); null for the others, a Treasurer's among them.
   */
  country: string | null;
  state: ContributionState;
  /** The season's cost for the region of the application, when it has an amount. */
  cost: Money | null;
  /** The amount staff set, when they set one. */
  set: Money | null;
  /** What is expected: `set`, else `cost`; once it is paid, what was paid. */
  expected: Money | null;
  /** Who set the state last and when; null while nobody has. */
  setBy: { givenName: string; familyName: string; at: Date } | null;
  /** The version a change is made against; null while the contribution has no row. */
  version: number | null;
}

interface ListRow {
  application: string;
  person: string;
  given_name: string;
  family_name: string;
  region: string | null;
  country: string | null;
  cost_minor: string | null;
  cost_currency: string | null;
  state: ContributionState;
  amount_minor: string | null;
  currency: string | null;
  paid_minor: string | null;
  paid_currency: string | null;
  set_by_given: string | null;
  set_by_family: string | null;
  set_at: Date | null;
  version: number | null;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** A row of `contribution_list` as a screen reads it. */
function contributionRowOf(row: ListRow): ContributionRow {
  return {
    application: row.application,
    person: row.person,
    givenName: row.given_name,
    familyName: row.family_name,
    region: row.region,
    country: row.country,
    state: row.state,
    cost: moneyOf(row.cost_minor, row.cost_currency),
    set: moneyOf(row.amount_minor, row.currency),
    expected: expectedOf(row),
    setBy:
      row.set_by_given === null || row.set_by_family === null || row.set_at === null
        ? null
        : { givenName: row.set_by_given, familyName: row.set_by_family, at: row.set_at },
    version: row.version,
  };
}

/**
 * The accepted people of the season whose contributions the context reaches, by family name and given
 * name, through `contribution_list` (0035; 0067), which gives names and nothing else of the application, and
 * its country only where the context may read the application. The reading is recorded with its season and
 * its number of rows.
 */
export async function readSeasonContributions(
  client: Queryable,
  season: string,
): Promise<ContributionRow[]> {
  if (!isId(season)) throw new TripError('not_found');
  const rows = rowsOf<ListRow>(
    await client.query(
      `select application::text as application, person::text as person, given_name, family_name,
              region::text as region, country, cost_minor::text as cost_minor, cost_currency, state,
              amount_minor::text as amount_minor, currency, paid_minor::text as paid_minor, paid_currency,
              set_by_given, set_by_family, set_at, version
         from contribution_list($1)
        order by family_name, given_name, application`,
      [season],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'contribution',
    filter: { season_id: season },
    rowCount: rows.length,
  });
  return rows.map(contributionRowOf);
}

/**
 * The contribution of one accepted application of the season, as the staff page of the application draws it
 * (docs/slices/P2-15.md): through `contribution_list`, in a context made for `applications.read_contribution`
 * or `contributions.set` that reaches it; null when the application is not accepted or out of reach. The
 * reading is recorded with the application.
 */
export async function readApplicationContribution(
  client: Queryable,
  season: string,
  application: string,
): Promise<ContributionRow | null> {
  if (!isId(season) || !isId(application)) return null;
  const [row] = rowsOf<ListRow>(
    await client.query(
      `select application::text as application, person::text as person, given_name, family_name,
              region::text as region, country, cost_minor::text as cost_minor, cost_currency, state,
              amount_minor::text as amount_minor, currency, paid_minor::text as paid_minor, paid_currency,
              set_by_given, set_by_family, set_at, version
         from contribution_list($1)
        where application = $2`,
      [season, application],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'contribution',
    filter: { application_id: application },
    rowCount: row === undefined ? 0 : 1,
  });
  return row === undefined ? null : contributionRowOf(row);
}

/** What the staff list is narrowed by: a state, a region, or the rows of no region (`none`). */
export interface ContributionFilter {
  state?: ContributionState | undefined;
  region?: string | undefined;
}

/** The region filter's value for the rows whose application has no region. */
export const NO_REGION = 'none';

/** The filter an address gives: a state of the list and a region id or `none`; anything else is no filter. */
export function contributionFilterOf(parameters: URLSearchParams): ContributionFilter {
  const state = parameters.get('state');
  const region = parameters.get('region');
  return {
    state: isContributionState(state) ? state : undefined,
    region: region !== null && (region === NO_REGION || isId(region)) ? region : undefined,
  };
}

/** The rows a filter keeps. */
export function filterContributions(
  rows: readonly ContributionRow[],
  filter: ContributionFilter,
): ContributionRow[] {
  return rows.filter(
    (row) =>
      (filter.state === undefined || row.state === filter.state) &&
      (filter.region === undefined ||
        (filter.region === NO_REGION ? row.region === null : row.region === filter.region)),
  );
}

/** A total of a season's contributions: one currency, one state. */
export interface ContributionTotal {
  currency: string;
  state: ContributionState;
  amountMinor: number;
  count: number;
}

/** The figures of a list of contributions. */
export interface ContributionFigures {
  /** How many people are in each state. */
  counts: Record<ContributionState, number>;
  /** The amounts expected, or paid, by currency and state, in the order of the currencies and of the states. */
  totals: ContributionTotal[];
  /** How many expect no amount: a voluntary contribution, or a region without a cost. */
  voluntary: number;
}

/** The counts and the totals of `rows`, as the staff page shows them above the list. */
export function figuresOf(rows: readonly ContributionRow[]): ContributionFigures {
  const counts: Record<ContributionState, number> = {
    pending: 0,
    paid: 0,
    scholarship: 0,
    waived: 0,
  };
  const totals = new Map<string, ContributionTotal>();
  let voluntary = 0;
  for (const row of rows) {
    counts[row.state] += 1;
    if (row.expected === null) {
      voluntary += 1;
      continue;
    }
    const key = `${row.expected.currency}:${row.state}`;
    const total = totals.get(key) ?? {
      currency: row.expected.currency,
      state: row.state,
      amountMinor: 0,
      count: 0,
    };
    total.amountMinor += row.expected.amountMinor;
    total.count += 1;
    totals.set(key, total);
  }
  const order = (state: ContributionState): number => CONTRIBUTION_STATES.indexOf(state);
  return {
    counts,
    totals: [...totals.values()].sort(
      (one, other) =>
        one.currency.localeCompare(other.currency) || order(one.state) - order(other.state),
    ),
    voluntary,
  };
}

/** What a change of a contribution says. */
export interface ContributionChange {
  application: string;
  state: ContributionState;
  /** The amount expected, or null to follow the season's cost; left out, the one staff set stays as it is. */
  amount?: Money | null;
  /** The version read, or null when the contribution had no row yet. */
  expected: number | null;
}

/**
 * Sets the state and the amount of an accepted person's contribution, in a context made for
 * `contributions.set`. Refused: `not_found` for an application the context does not reach, whatever it is
 * (missing, not accepted, archived, one's own: `contribution_guard` checks the reach before it reads the
 * application, 0067), then `self` for one's own, `not_accepted` and `archived` as the database holds them,
 * `stale` when it changed since it was read.
 */
export async function setContribution(
  client: Queryable,
  change: ContributionChange,
): Promise<void> {
  if (!isId(change.application) || !isContributionState(change.state)) {
    throw new TripError('invalid');
  }
  /** Marked paid and taken back, for one or for many, say nothing of the amount. */
  const kept = change.amount === undefined;
  const amountMinor = change.amount?.amountMinor ?? null;
  const currency = change.amount?.currency ?? null;
  let written: { application_id: string }[];
  if (change.expected === null) {
    written = rowsOf(
      await refusing(() =>
        client.query(
          `insert into contribution (application_id, state, amount_minor, currency)
           values ($1, $2, $3, $4)
           on conflict (application_id) do nothing
           returning application_id::text as application_id`,
          [change.application, change.state, amountMinor, currency],
        ),
      ),
    );
  } else {
    written = rowsOf(
      await refusing(() =>
        client.query(
          `update contribution
              set state = $2,
                  amount_minor = case when $6 then amount_minor else $3 end,
                  currency = case when $6 then currency else $4 end,
                  version = version + 1
            where application_id = $1 and version = $5
           returning application_id::text as application_id`,
          [change.application, change.state, amountMinor, currency, change.expected, kept],
        ),
      ),
    );
  }
  if (written.length === 0) {
    // Nothing written: a row the context reaches says it changed since; none says it is out of reach.
    const found = rowsOf(
      await client.query(`select 1 from contribution where application_id = $1`, [
        change.application,
      ]),
    );
    throw new TripError(found.length > 0 || change.expected === null ? 'stale' : 'not_found');
  }
  await recordChange(client, {
    action: 'contribution.set',
    entity: 'contribution',
    entityId: change.application,
    fields: kept ? ['state'] : ['state', 'amount_minor', 'currency'],
  });
}
