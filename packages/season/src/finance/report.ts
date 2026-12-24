/**
 * What the export pack of a season's money reads (docs/slices/P3-04.md; FIN-12, FIN-13): its scope is the
 * filter of the expense list (the slice's choice 10), read in a context made for `money.view` (choice 9), so
 * the rows are those the reader reaches. The words and the files are the caller's: this module gathers the
 * rows, sums them and names the photographs. Every export is recorded as one (`recordExport`). Every function
 * runs in its caller's transaction and sends raw SQL with bound values only.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';

import { type BudgetView, readBudget } from './budget.ts';
import { type Category, listCategories } from './categories.ts';
import { FinanceError } from './errors.ts';
import {
  type ExpenseFilter,
  expenseFilterParameters,
  type ExpenseRow,
  listExpenses,
} from './expenses.ts';
import {
  type Currency,
  listMoneyTeams,
  type MoneyPerson,
  type MoneyTeam,
  moneyNames,
  rowsOf,
} from './money.ts';
import { type IncomePart, readIncome, readLedgers, type TeamLedger } from './reconciliation.ts';
import { type Figures, readFigures } from './summary.ts';

/** The formats of the export pack (FIN-13). */
export const EXPORT_FORMATS = ['xlsx', 'csv', 'pdf', 'zip'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export function isExportFormat(value: unknown): value is ExportFormat {
  return (EXPORT_FORMATS as readonly unknown[]).includes(value);
}

/** The columns of the ledger a person may choose, in their order. */
export const LEDGER_COLUMNS = [
  'day',
  'team',
  'category',
  'merchant',
  'amount',
  'currency',
  'baseAmount',
  'baseCurrency',
  'rate',
  'rateDay',
  'rateSource',
  'state',
  'document',
  'paidFrom',
  'author',
  'note',
  'corrects',
  'id',
] as const;
export type LedgerColumn = (typeof LEDGER_COLUMNS)[number];

/** The columns an export takes when the address chooses none. */
export const DEFAULT_COLUMNS: readonly LedgerColumn[] = [
  'day',
  'team',
  'category',
  'merchant',
  'amount',
  'currency',
  'baseAmount',
  'baseCurrency',
  'state',
  'document',
  'paidFrom',
  'author',
];

/** The columns `?column=` names, in the order of `LEDGER_COLUMNS`; every default one when it names none. */
export function columnsOf(parameters: URLSearchParams): LedgerColumn[] {
  const asked = new Set(parameters.getAll('column'));
  const chosen = LEDGER_COLUMNS.filter((column) => asked.has(column));
  return chosen.length === 0 ? [...DEFAULT_COLUMNS] : chosen;
}

/** The conversion of an expense's current revision (docs/slices/P3-03.md). */
export interface LedgerRate {
  baseCurrency: Currency;
  baseMinor: number | null;
  rate: string | null;
  rateOn: string | null;
  source: string;
  provisional: boolean;
}

/** One row of the ledger: an expense now, with its conversion and the number of its photographs. */
export interface LedgerRow {
  expense: ExpenseRow;
  rate: LedgerRate | null;
  photos: number;
}

/** One photograph of the ledger's expenses, for the ZIP and the receipt index. */
export interface ReportPhoto {
  id: string;
  expense: string;
  asset: string;
  kind: 'image' | 'pdf';
}

/** A daily rate the ledger's days use (07 §4). */
export interface ReportRate {
  day: string;
  currency: Currency;
  mdlPerUnit: string;
  source: string;
  replaced: boolean;
}

/** Everything an export draws. */
export interface ReportData {
  season: string;
  filter: ExpenseFilter;
  budget: BudgetView;
  teams: MoneyTeam[];
  figures: { teams: Figures[]; pot: Figures };
  categories: Category[];
  names: Map<string, MoneyPerson>;
  ledger: LedgerRow[];
  photos: ReportPhoto[];
  rates: ReportRate[];
  ledgers: TeamLedger[];
  income: IncomePart[];
}

/**
 * The rows of an export of `season`, narrowed by `filter` for the ledger, the photographs and the rates; the
 * summary, the teams and the reconciliations are the season's whole, as the reader reaches it.
 */
export async function readReport(
  client: Queryable,
  season: string,
  filter: ExpenseFilter,
): Promise<ReportData> {
  if (!isId(season)) throw new FinanceError('not_found');
  const teams = await listMoneyTeams(client, season);
  const expenses = await listExpenses(client, season, filter);
  const ids = expenses.map((row) => row.id);
  const rates = rowsOf<{
    expense: string;
    number: number;
    base_currency: Currency;
    base_minor: string | null;
    rate: string | null;
    rate_on: string | null;
    source: string;
    provisional: boolean;
  }>(
    await client.query(
      `select expense_id::text as expense, number, base_currency, base_minor::text as base_minor,
              rate::text as rate, to_char(rate_on, 'YYYY-MM-DD') as rate_on, source, provisional
         from expense_rate where expense_id = any($1::uuid[])`,
      [ids],
    ),
  );
  const photos = rowsOf<ReportPhoto>(
    await client.query(
      `select f.id::text as id, f.expense_id::text as expense, f.asset_id::text as asset, a.kind
         from receipt_file f
         join media_asset a on a.id = f.asset_id
        where f.expense_id = any($1::uuid[])
        order by f.created_at, f.id`,
      [ids],
    ),
  );
  const rateOf = new Map(rates.map((row) => [`${row.expense}:${String(row.number)}`, row]));
  const ledger = expenses.map((expense): LedgerRow => {
    const found = rateOf.get(`${expense.id}:${String(expense.current.number)}`);
    return {
      expense,
      rate:
        found === undefined
          ? null
          : {
              baseCurrency: found.base_currency,
              baseMinor: found.base_minor === null ? null : Number(found.base_minor),
              rate: found.rate,
              rateOn: found.rate_on,
              source: found.source,
              provisional: found.provisional,
            },
      photos: photos.filter((photo) => photo.expense === expense.id).length,
    };
  });
  const days = ledger.flatMap((row) => [row.expense.current.spentOn, row.rate?.rateOn ?? null]);
  const known = days.filter((day): day is string => day !== null).sort();
  const daily =
    known.length === 0
      ? []
      : rowsOf<{
          day: string;
          currency: Currency;
          mdl_per_unit: string;
          source: string;
          replaced: boolean;
        }>(
          await client.query(
            `select to_char(r.rate_on, 'YYYY-MM-DD') as day, r.currency, r.mdl_per_unit::text as mdl_per_unit,
                    r.source,
                    exists (select from fx_rate n where n.replaces = r.id) as replaced
               from fx_rate r
              where r.rate_on between $1 and $2
              order by r.rate_on, r.currency, r.created_at`,
            [known[0], known.at(-1)],
          ),
        );
  return {
    season,
    filter,
    budget: await readBudget(client, season),
    teams,
    figures: await readFigures(
      client,
      season,
      teams.map((team) => team.id),
    ),
    categories: await listCategories(client, season),
    names: await moneyNames(client, season),
    ledger,
    photos,
    rates: daily.map((row) => ({
      day: row.day,
      currency: row.currency,
      mdlPerUnit: row.mdl_per_unit,
      source: row.source,
      replaced: row.replaced,
    })),
    ledgers: await readLedgers(
      client,
      teams.map((team) => team.id),
    ),
    income: await readIncome(client, season),
  };
}

/**
 * Records an export of the money of `season` (FIN-13: every export is logged): its format, its filter and its
 * number of ledger rows, as an export of personal data (`data_access_event`).
 */
export async function recordExport(
  client: Queryable,
  report: Pick<ReportData, 'season' | 'filter' | 'ledger'>,
  format: ExportFormat,
): Promise<void> {
  const filter = expenseFilterParameters(report.filter);
  await recordAccess(client, {
    kind: 'export',
    subject: 'expense',
    filter: {
      season_id: report.season,
      format,
      ...(filter['team'] === undefined ? {} : { team_id: filter['team'] }),
      ...(filter['state'] === undefined ? {} : { state: filter['state'] }),
      ...(filter['category'] === undefined ? {} : { category_id: filter['category'] }),
      ...(filter['from'] === undefined ? {} : { from: filter['from'] }),
      ...(filter['to'] === undefined ? {} : { to: filter['to'] }),
      ...(filter['currency'] === undefined ? {} : { currency: filter['currency'].toLowerCase() }),
      ...(filter['author'] === undefined ? {} : { author_id: filter['author'] }),
      ...(filter['document'] === undefined ? {} : { document: filter['document'] }),
    },
    rowCount: report.ledger.length,
  });
}

/** The accepted spending of each category, in the base currency it was rated in (By category). */
export function spendingByCategory(
  ledger: readonly LedgerRow[],
): Map<string, { currency: Currency; amountMinor: number; count: number }[]> {
  const sums = new Map<string, Map<Currency, { amountMinor: number; count: number }>>();
  for (const row of ledger) {
    if (row.expense.state !== 'accepted' || row.rate?.baseMinor === undefined) continue;
    if (row.rate.baseMinor === null) continue;
    const byCurrency =
      sums.get(row.expense.current.category) ??
      new Map<Currency, { amountMinor: number; count: number }>();
    const known = byCurrency.get(row.rate.baseCurrency) ?? { amountMinor: 0, count: 0 };
    known.amountMinor += row.rate.baseMinor;
    known.count += 1;
    byCurrency.set(row.rate.baseCurrency, known);
    sums.set(row.expense.current.category, byCurrency);
  }
  return new Map(
    [...sums.entries()].map(([category, byCurrency]) => [
      category,
      [...byCurrency.entries()].map(([currency, sum]) => ({ currency, ...sum })),
    ]),
  );
}

/** What a category's expenses of a season come to in one base currency, by their state. */
export interface CategorySpending {
  category: string;
  currency: Currency;
  acceptedMinor: number;
  /** Sent, and waiting for a reviewer. */
  submittedMinor: number;
  /** With a question open, and waiting for the author. */
  queriedMinor: number;
  count: number;
  /** Expenses of the category not yet rated, not counted above. */
  unrated: number;
}

/**
 * The spending of `season` by category (FIN-12: the summary's "By category"), each expense at its amount in
 * the base currency it was rated in, from the rows the context reaches; rejected and draft ones are left out.
 */
export async function readCategorySpending(
  client: Queryable,
  season: string,
): Promise<CategorySpending[]> {
  if (!isId(season)) throw new FinanceError('not_found');
  return rowsOf<{
    category: string;
    currency: Currency;
    accepted_minor: string;
    submitted_minor: string;
    queried_minor: string;
    count: number;
    unrated: number;
  }>(
    await client.query(
      `select r.category_id::text as category, coalesce(k.base_currency, r.currency) as currency,
              coalesce(sum(k.base_minor) filter (where e.state = 'accepted'), 0)::text as accepted_minor,
              coalesce(sum(k.base_minor) filter (where e.state = 'submitted'), 0)::text as submitted_minor,
              coalesce(sum(k.base_minor) filter (where e.state = 'queried'), 0)::text as queried_minor,
              count(*)::integer as count,
              count(*) filter (where k.base_minor is null)::integer as unrated
         from expense e
         join lateral (
           select x.number, x.currency, x.category_id from expense_revision x
            where x.expense_id = e.id order by x.number desc limit 1
         ) r on true
         left join expense_rate k on k.expense_id = e.id and k.number = r.number
        where e.season_id = $1 and e.state in ('accepted', 'submitted', 'queried')
        group by r.category_id, coalesce(k.base_currency, r.currency)
        order by r.category_id`,
      [season],
    ),
  ).map((row) => ({
    category: row.category,
    currency: row.currency,
    acceptedMinor: Number(row.accepted_minor),
    submittedMinor: Number(row.submitted_minor),
    queriedMinor: Number(row.queried_minor),
    count: row.count,
    unrated: row.unrated,
  }));
}

/** A part of a name in a ZIP: ASCII letters, digits and hyphens, at most `most` characters. */
export function asciiPart(text: string, most: number): string {
  const folded = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (folded === '' ? 'x' : folded).slice(0, most).replace(/-+$/, '');
}

/**
 * The name of a photograph in the ZIP (FIN-13; the slice's choice 12): `<team>/<day>_<merchant>_<amount>-
 * <currency>_<n>.<extension>`, the team `season` for the pot, in ASCII so that every program reads it.
 */
export function photoName(photo: {
  team: string;
  day: string;
  merchant: string | null;
  amountMinor: number;
  currency: string;
  number: number;
  extension: string;
}): string {
  const sign = photo.amountMinor < 0 ? '-' : '';
  const magnitude = Math.abs(photo.amountMinor);
  const amount = `${sign}${String(Math.floor(magnitude / 100))}.${String(magnitude % 100).padStart(2, '0')}`;
  return [
    `${asciiPart(photo.team, 40)}/`,
    `${photo.day}_${asciiPart(photo.merchant ?? 'receipt', 40)}_${amount}-${photo.currency}`,
    `_${String(photo.number)}.${photo.extension}`,
  ].join('');
}
