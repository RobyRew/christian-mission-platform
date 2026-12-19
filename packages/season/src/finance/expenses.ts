/**
 * Expenses of a team or of the season's pot, their revisions and the moves of their state
 * (docs/slices/P3-01.md, FIN-05, FIN-06, FIN-09, FIN-10). Entered, revised, submitted and answered in a
 * context made for `expenses.enter` that reaches the team or the season; reviewed in one made for
 * `expenses.review`; read under `money.view` too. Nothing is overwritten: an edit is a new revision, a move of
 * state is an event, an accepted expense changes only through a correcting entry. Every function runs in its
 * caller's transaction and sends raw SQL with bound values only.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';

import { FinanceError, refusing } from './errors.ts';
import {
  type Currency,
  isCurrency,
  type Money,
  readCurrency,
  readDay,
  readMinor,
  readText,
  rowsOf,
} from './money.ts';

/** The states of an expense (FIN-09). */
export const EXPENSE_STATES = ['draft', 'submitted', 'accepted', 'queried', 'rejected'] as const;
export type ExpenseState = (typeof EXPENSE_STATES)[number];

export function isExpenseState(value: unknown): value is ExpenseState {
  return (EXPENSE_STATES as readonly unknown[]).includes(value);
}

/** The kinds of document an expense has (FIN-06). */
export const DOCUMENTS = ['fiscal_receipt', 'invoice', 'voucher', 'none'] as const;
export type ExpenseDocument = (typeof DOCUMENTS)[number];

export function isDocument(value: unknown): value is ExpenseDocument {
  return (DOCUMENTS as readonly unknown[]).includes(value);
}

/** How an expense was paid (FIN-05). */
export const PAID_FROM = ['advance', 'own', 'other'] as const;
export type PaidFrom = (typeof PAID_FROM)[number];

export function isPaidFrom(value: unknown): value is PaidFrom {
  return (PAID_FROM as readonly unknown[]).includes(value);
}

/** What a reviewer decides of a submitted expense. */
export const DECISIONS = ['accepted', 'queried', 'rejected'] as const;
export type Decision = (typeof DECISIONS)[number];

/** The kinds of the events of an expense. */
export type ExpenseEventKind = 'submitted' | 'answered' | Decision;

/** The longest merchant and note, in characters. */
export const EXPENSE_LIMITS = { merchant: 120, note: 1000 } as const;

/** The values of one revision of an expense. */
export interface ExpenseValues {
  money: Money;
  /** The day it was spent, `YYYY-MM-DD`. */
  spentOn: string;
  category: string;
  merchant: string | null;
  document: ExpenseDocument;
  paidFrom: PaidFrom;
  note: string | null;
}

/** The fields of the expense form, by their names in it. */
export type ExpenseField =
  'amount' | 'currency' | 'spentOn' | 'category' | 'merchant' | 'document' | 'paidFrom' | 'note';

/**
 * The values of the expense form: an amount above zero (a signed one, never zero, for a correcting entry),
 * one of the four currencies, a day that exists, a category, a merchant on one line, a document type, how it
 * was paid, and a note, which an expense without a document needs (FIN-06). `invalid` names every field at
 * fault.
 */
export function readExpenseValues(
  input: Readonly<Record<ExpenseField, unknown>>,
  options: { correction?: boolean } = {},
): ExpenseValues {
  const faults: string[] = [];
  const attempt = <T>(read: () => T): T | undefined => {
    try {
      return read();
    } catch (error) {
      if (error instanceof FinanceError) faults.push(...(error.fields ?? []));
      else throw error;
      return undefined;
    }
  };
  const amount = attempt(() =>
    readMinor(
      input.amount,
      'amount',
      options.correction === true ? { signed: true } : { positive: true },
    ),
  );
  const currency = attempt(() => readCurrency(input.currency));
  const spentOn = attempt(() => readDay(input.spentOn, 'spentOn'));
  const category =
    typeof input.category === 'string' && isId(input.category.trim().toLowerCase())
      ? input.category.trim().toLowerCase()
      : undefined;
  if (category === undefined) faults.push('category');
  const merchant = attempt(() => readText(input.merchant, 'merchant', EXPENSE_LIMITS.merchant));
  const document = isDocument(input.document) ? input.document : undefined;
  if (document === undefined) faults.push('document');
  const paidFrom = isPaidFrom(input.paidFrom) ? input.paidFrom : undefined;
  if (paidFrom === undefined) faults.push('paidFrom');
  const note = attempt(() => readText(input.note, 'note', EXPENSE_LIMITS.note, { lines: true }));
  if (document === 'none' && (note === null || note === undefined) && !faults.includes('note')) {
    faults.push('note');
  }
  if (
    faults.length > 0 ||
    amount === undefined ||
    currency === undefined ||
    spentOn === undefined ||
    category === undefined ||
    merchant === undefined ||
    document === undefined ||
    paidFrom === undefined ||
    note === undefined
  ) {
    throw new FinanceError('invalid', [...new Set(faults)]);
  }
  return {
    money: { amountMinor: amount, currency },
    spentOn,
    category,
    merchant,
    document,
    paidFrom,
    note,
  };
}

/** A revision as it was written. */
export interface ExpenseRevision extends ExpenseValues {
  number: number;
  writtenBy: string;
  writtenAt: Date;
}

/** An expense as a list draws it: its head and its last revision. */
export interface ExpenseRow {
  id: string;
  season: string;
  /** The team; null for the season's pot. */
  team: string | null;
  author: string;
  state: ExpenseState;
  /** The accepted expense this one corrects. */
  corrects: string | null;
  enteredByTreasurer: boolean;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  /** The last revision: the expense's values now. */
  current: ExpenseRevision;
}

/** Whether the reviewer is told to look closer: an expense without a document (FIN-06, A-10). */
export function isFlagged(row: Pick<ExpenseRow, 'current'>): boolean {
  return row.current.document === 'none';
}

interface ExpenseSqlRow {
  id: string;
  season: string;
  team: string | null;
  author: string;
  state: ExpenseState;
  corrects: string | null;
  entered_by_treasurer: boolean;
  version: number;
  created_at: Date;
  updated_at: Date;
  number: number;
  amount_minor: string;
  currency: Currency;
  spent_on: string;
  category: string;
  merchant: string | null;
  document: ExpenseDocument;
  paid_from: PaidFrom;
  note: string | null;
  written_by: string;
  written_at: Date;
}

const EXPENSE_SELECT = `
  select e.id::text as id, e.season_id::text as season, e.team_id::text as team,
         e.author_id::text as author, e.state, e.corrects::text as corrects,
         e.entered_by_treasurer, e.version, e.created_at, e.updated_at,
         r.number, r.amount_minor::text as amount_minor, r.currency,
         to_char(r.spent_on, 'YYYY-MM-DD') as spent_on, r.category_id::text as category, r.merchant,
         r.document, r.paid_from, r.note, r.written_by::text as written_by, r.written_at
    from expense e
    join lateral (
      select * from expense_revision x where x.expense_id = e.id order by x.number desc limit 1
    ) r on true`;

function revisionOf(row: Omit<ExpenseSqlRow, keyof ExpenseRowHead>): ExpenseRevision {
  return {
    number: row.number,
    money: { amountMinor: Number(row.amount_minor), currency: row.currency },
    spentOn: row.spent_on,
    category: row.category,
    merchant: row.merchant,
    document: row.document,
    paidFrom: row.paid_from,
    note: row.note,
    writtenBy: row.written_by,
    writtenAt: row.written_at,
  };
}

type ExpenseRowHead = Pick<
  ExpenseSqlRow,
  | 'id'
  | 'season'
  | 'team'
  | 'author'
  | 'state'
  | 'corrects'
  | 'entered_by_treasurer'
  | 'version'
  | 'created_at'
  | 'updated_at'
>;

function expenseOf(row: ExpenseSqlRow): ExpenseRow {
  return {
    id: row.id,
    season: row.season,
    team: row.team,
    author: row.author,
    state: row.state,
    corrects: row.corrects,
    enteredByTreasurer: row.entered_by_treasurer,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    current: revisionOf(row),
  };
}

/** The team a list keeps: one team, the season's pot (`pot`), or every one. */
export const POT = 'pot';

/** What a list of expenses is narrowed by. */
export interface ExpenseFilter {
  team?: string | undefined;
  state?: ExpenseState | undefined;
  category?: string | undefined;
  /** The first and the last day spent, each `YYYY-MM-DD` (docs/slices/P3-04.md, FIN-12). */
  from?: string | undefined;
  to?: string | undefined;
  /** The original currency. */
  currency?: Currency | undefined;
  /** The author, by id. */
  author?: string | undefined;
  document?: ExpenseDocument | undefined;
}

/** A day of an address `YYYY-MM-DD` that exists, or nothing. */
function filterDay(value: string | null): string | undefined {
  if (value === null || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return undefined;
  const moment = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(moment.getTime()) && moment.toISOString().slice(0, 10) === value
    ? value
    : undefined;
}

/**
 * The filter an address gives: a team id or `pot`, a state, a category id, the days spent from and to, a
 * currency, an author's id, a document type; anything else is no filter.
 */
export function expenseFilterOf(parameters: URLSearchParams): ExpenseFilter {
  const team = parameters.get('team')?.toLowerCase() ?? null;
  const state = parameters.get('state');
  const category = parameters.get('category')?.toLowerCase() ?? null;
  const currency = parameters.get('currency')?.toUpperCase() ?? null;
  const author = parameters.get('author')?.toLowerCase() ?? null;
  const document = parameters.get('document');
  return {
    team: team !== null && (team === POT || isId(team)) ? team : undefined,
    state: isExpenseState(state) ? state : undefined,
    category: category !== null && isId(category) ? category : undefined,
    from: filterDay(parameters.get('from')),
    to: filterDay(parameters.get('to')),
    currency: isCurrency(currency) ? currency : undefined,
    author: author !== null && isId(author) ? author : undefined,
    document: isDocument(document) ? document : undefined,
  };
}

/** The filter as the parameters of an address, in a fixed order; an empty one gives none. */
export function expenseFilterParameters(filter: ExpenseFilter): Record<string, string> {
  const entries: [string, string | undefined][] = [
    ['team', filter.team],
    ['state', filter.state],
    ['category', filter.category],
    ['from', filter.from],
    ['to', filter.to],
    ['currency', filter.currency],
    ['author', filter.author],
    ['document', filter.document],
  ];
  return Object.fromEntries(
    entries.filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

/**
 * The expenses of `season` the context reaches, narrowed by `filter`, the latest spent first. The reading is
 * recorded with its season, its filter and its number of rows.
 */
export async function listExpenses(
  client: Queryable,
  season: string,
  filter: ExpenseFilter = {},
): Promise<ExpenseRow[]> {
  if (!isId(season)) throw new FinanceError('not_found');
  const team = filter.team === undefined || filter.team === POT ? null : filter.team;
  const rows = rowsOf<ExpenseSqlRow>(
    await client.query(
      `${EXPENSE_SELECT}
        where e.season_id = $1
          and ($2::boolean is false or e.team_id is null)
          and ($3::uuid is null or e.team_id = $3)
          and ($4::text is null or e.state = $4)
          and ($5::uuid is null or r.category_id = $5)
          and ($6::date is null or r.spent_on >= $6)
          and ($7::date is null or r.spent_on <= $7)
          and ($8::text is null or r.currency = $8)
          and ($9::uuid is null or e.author_id = $9)
          and ($10::text is null or r.document = $10)
        order by r.spent_on desc, e.created_at desc, e.id`,
      [
        season,
        filter.team === POT,
        team,
        filter.state ?? null,
        filter.category ?? null,
        filter.from ?? null,
        filter.to ?? null,
        filter.currency ?? null,
        filter.author ?? null,
        filter.document ?? null,
      ],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'expense',
    filter: {
      season_id: season,
      ...(filter.team === undefined ? {} : { team_id: filter.team }),
      ...(filter.state === undefined ? {} : { state: filter.state }),
      ...(filter.category === undefined ? {} : { category_id: filter.category }),
      ...(filter.from === undefined ? {} : { from: filter.from }),
      ...(filter.to === undefined ? {} : { to: filter.to }),
      // A key of a record is written in lower case.
      ...(filter.currency === undefined ? {} : { currency: filter.currency.toLowerCase() }),
      ...(filter.author === undefined ? {} : { author_id: filter.author }),
      ...(filter.document === undefined ? {} : { document: filter.document }),
    },
    rowCount: rows.length,
  });
  return rows.map(expenseOf);
}

/** One move of an expense's state. */
export interface ExpenseEvent {
  id: string;
  kind: ExpenseEventKind;
  note: string | null;
  person: string;
  at: Date;
}

/** An expense with every revision, every event, and the correcting entries that name it. */
export interface ExpenseDetail extends ExpenseRow {
  /** Every revision, the first first. */
  revisions: ExpenseRevision[];
  events: ExpenseEvent[];
  corrections: ExpenseRow[];
}

/**
 * One expense the context reaches, its revisions, events and correcting entries; `not_found` for one it does
 * not reach. The reading is recorded.
 */
export async function readExpense(client: Queryable, id: string): Promise<ExpenseDetail> {
  if (!isId(id)) throw new FinanceError('not_found');
  const [head] = rowsOf<ExpenseSqlRow>(
    await client.query(`${EXPENSE_SELECT} where e.id = $1`, [id]),
  );
  if (head === undefined) throw new FinanceError('not_found');
  const revisions = rowsOf<Omit<ExpenseSqlRow, keyof ExpenseRowHead>>(
    await client.query(
      `select number, amount_minor::text as amount_minor, currency,
              to_char(spent_on, 'YYYY-MM-DD') as spent_on, category_id::text as category, merchant,
              document, paid_from, note, written_by::text as written_by, written_at
         from expense_revision where expense_id = $1 order by number`,
      [id],
    ),
  ).map(revisionOf);
  const events = rowsOf<{
    id: string;
    kind: ExpenseEventKind;
    note: string | null;
    person: string;
    at: Date;
  }>(
    await client.query(
      `select id::text as id, kind, note, person_id::text as person, at
         from expense_event where expense_id = $1 order by at, id`,
      [id],
    ),
  );
  const corrections = rowsOf<ExpenseSqlRow>(
    await client.query(`${EXPENSE_SELECT} where e.corrects = $1 order by e.created_at, e.id`, [id]),
  ).map(expenseOf);
  await recordAccess(client, {
    kind: 'read',
    subject: 'expense',
    filter: { id },
    rowCount: 1,
  });
  return { ...expenseOf(head), revisions, events, corrections };
}

/** The version of an expense the context reaches; `not_found` for one it does not reach. */
async function versionNow(client: Queryable, expense: string): Promise<number> {
  const [row] = rowsOf<{ version: number }>(
    await client.query(`select version from expense where id = $1`, [expense]),
  );
  if (row === undefined) throw new FinanceError('not_found');
  return row.version;
}

/** Writes revision `number` of an expense. */
async function writeRevision(
  client: Queryable,
  expense: string,
  number: number,
  values: ExpenseValues,
): Promise<void> {
  await refusing(() =>
    client.query(
      `insert into expense_revision (expense_id, number, amount_minor, currency, spent_on, category_id,
                                     merchant, document, paid_from, note)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        expense,
        number,
        values.money.amountMinor,
        values.money.currency,
        values.spentOn,
        values.category,
        values.merchant,
        values.document,
        values.paidFrom,
        values.note,
      ],
    ),
  );
}

/** Writes an event of an expense. */
async function writeEvent(
  client: Queryable,
  expense: string,
  kind: ExpenseEventKind,
  note: string | null,
): Promise<void> {
  await refusing(() =>
    client.query(`insert into expense_event (expense_id, kind, note) values ($1, $2, $3)`, [
      expense,
      kind,
      note,
    ]),
  );
}

/** What a new expense says. */
export interface NewExpense {
  /** The season of an expense of the pot; one of a team is of the team's season. */
  season: string | null;
  /** The team, or null for the season's pot. */
  team: string | null;
  values: ExpenseValues;
  /** Submitted for review at once; else kept as a draft. */
  submit: boolean;
  /** The accepted expense this one corrects. */
  corrects?: string | null | undefined;
}

/**
 * Enters an expense, as a draft or submitted, and gives its id. Refused: `not_found` for a team or a season
 * the context does not reach, `category`, `correction`, `future`, `archived`.
 */
export async function createExpense(client: Queryable, input: NewExpense): Promise<string> {
  const corrects = input.corrects ?? null;
  if (
    (input.team === null ? !isId(input.season) : !isId(input.team)) ||
    (corrects !== null && !isId(corrects))
  ) {
    throw new FinanceError('not_found');
  }
  const [row] = rowsOf<{ id: string }>(
    await refusing(() =>
      client.query(
        `insert into expense (season_id, team_id, corrects)
         values (coalesce(team_season($2::uuid), $1::uuid), $2, $3)
         returning id::text as id`,
        [input.season, input.team, corrects],
      ),
    ),
  );
  if (row === undefined) throw new FinanceError('not_found');
  await writeRevision(client, row.id, 1, input.values);
  if (input.submit) await writeEvent(client, row.id, 'submitted', null);
  await recordChange(client, {
    action: corrects === null ? 'expense.enter' : 'expense.correct',
    entity: 'expense',
    entityId: row.id,
    fields: [
      'amount_minor',
      'currency',
      'spent_on',
      'category_id',
      'merchant',
      'document',
      'paid_from',
      'note',
    ],
  });
  return row.id;
}

/**
 * Writes a new revision of an expense its author is changing (draft, submitted or queried); `number` is the
 * revision expected next, so that a change made since is `stale`. With `submit`, a draft is submitted with
 * it. Refused: `not_yours`, `state`, `stale`, `category`, `correction`, `future`, `not_found`.
 */
export async function reviseExpense(
  client: Queryable,
  change: { expense: string; number: number; values: ExpenseValues; submit?: boolean },
): Promise<void> {
  if (!isId(change.expense)) throw new FinanceError('not_found');
  await versionNow(client, change.expense);
  await writeRevision(client, change.expense, change.number, change.values);
  if (change.submit === true) await writeEvent(client, change.expense, 'submitted', null);
  await recordChange(client, {
    action: 'expense.revise',
    entity: 'expense',
    entityId: change.expense,
    fields: [
      'amount_minor',
      'currency',
      'spent_on',
      'category_id',
      'merchant',
      'document',
      'paid_from',
      'note',
    ],
  });
}

/**
 * The version of an expense the context reaches, read under the row's lock (`expense_lock`, 0068), which
 * the caller's transaction holds to its end: a revision or an event of another transaction waits for it,
 * and this waits for one under way. `not_found` for an expense the context does not reach.
 */
async function lockedVersion(client: Queryable, expense: string): Promise<number> {
  const [row] = rowsOf<{ version: number | null }>(
    await client.query(`select expense_lock($1) as version`, [expense]),
  );
  if (row === undefined || row.version === null) throw new FinanceError('not_found');
  return row.version;
}

/**
 * Moves an expense by an event, against the version read. The version is compared under the row's lock
 * (P3-01.2 of docs/hardening.md): a plain read let an author's revision committed between the comparison and
 * the event through, under a version the reviewer had not read.
 */
async function move(
  client: Queryable,
  change: { expense: string; expected: number },
  kind: ExpenseEventKind,
  note: string | null,
): Promise<void> {
  if (!isId(change.expense)) throw new FinanceError('not_found');
  if ((await lockedVersion(client, change.expense)) !== change.expected) {
    throw new FinanceError('stale');
  }
  await writeEvent(client, change.expense, kind, note);
  await recordChange(client, {
    action: `expense.${kind}`,
    entity: 'expense',
    entityId: change.expense,
    fields: ['state'],
  });
}

/** The author submits a draft for review. Refused: `not_yours`, `state`, `stale`, `not_found`. */
export async function submitExpense(
  client: Queryable,
  change: { expense: string; expected: number },
): Promise<void> {
  await move(client, change, 'submitted', null);
}

/**
 * The author answers a query, which submits the expense again; the answer is required. Refused as
 * `submitExpense`, and `invalid` on `answer` without one.
 */
export async function answerQuery(
  client: Queryable,
  change: { expense: string; expected: number; answer: unknown },
): Promise<void> {
  const answer = readText(change.answer, 'answer', EXPENSE_LIMITS.note, { lines: true });
  if (answer === null) throw new FinanceError('invalid', ['answer']);
  await move(client, change, 'answered', answer);
}

/**
 * A reviewer accepts, queries or rejects a submitted expense, in a context made for `expenses.review`; a
 * query and a rejection need a note. Nobody reviews their own (03 §4, invariant 4). Refused: `self`,
 * `state`, `stale`, `not_found`, and `invalid` on `note`. No screen of this slice calls it (P3-04 draws the
 * review).
 */
export async function reviewExpense(
  client: Queryable,
  change: { expense: string; expected: number; decision: Decision; note: unknown },
): Promise<void> {
  if (!(DECISIONS as readonly string[]).includes(change.decision)) {
    throw new FinanceError('invalid', ['decision']);
  }
  const note = readText(change.note, 'note', EXPENSE_LIMITS.note, { lines: true });
  if (note === null && change.decision !== 'accepted') throw new FinanceError('invalid', ['note']);
  await move(client, change, change.decision, note);
}

/** What the person reading an expense may do to it, as its page draws the forms. */
export interface ExpenseChoices {
  /** Write a new revision: its author, while draft, submitted or queried. */
  revise: boolean;
  /** Submit a draft: its author. */
  submit: boolean;
  /** Answer a query: its author. */
  answer: boolean;
  /** Enter a correcting entry: anyone who enters expenses there, of an accepted original. */
  correct: boolean;
}

/**
 * The forms an expense's page draws for `person`, who may enter expenses for its team or season when
 * `enters`: decided from the expense alone; the database refuses anything else on its own.
 */
export function expenseChoices(
  expense: Pick<ExpenseRow, 'author' | 'state' | 'corrects'>,
  person: string,
  enters: boolean,
): ExpenseChoices {
  const own = enters && expense.author === person;
  return {
    revise: own && ['draft', 'submitted', 'queried'].includes(expense.state),
    submit: own && expense.state === 'draft',
    answer: own && expense.state === 'queried',
    correct: enters && expense.state === 'accepted' && expense.corrects === null,
  };
}

/** The total of `rows` by currency and state, as the lists and the summary show them. */
export interface SpendingTotal {
  currency: Currency;
  state: ExpenseState;
  amountMinor: number;
  count: number;
}

/** The totals of `rows` by currency and state, in the order of the currencies and of the states. */
export function spendingTotals(rows: readonly ExpenseRow[]): SpendingTotal[] {
  const totals = new Map<string, SpendingTotal>();
  for (const row of rows) {
    const { currency, amountMinor } = row.current.money;
    const key = `${currency}:${row.state}`;
    const total = totals.get(key) ?? { currency, state: row.state, amountMinor: 0, count: 0 };
    total.amountMinor += amountMinor;
    total.count += 1;
    totals.set(key, total);
  }
  const order = (state: ExpenseState): number => EXPENSE_STATES.indexOf(state);
  return [...totals.values()].sort(
    (one, other) =>
      one.currency.localeCompare(other.currency) || order(one.state) - order(other.state),
  );
}
