/**
 * The posts of the money pages (docs/slices/P3-01.md), each run inside the page's transaction through
 * `@platform/season/finance/*`, which refuses with a `FinanceError`. Each gives the word of the line `?done=`
 * shows after it. A post that names no action of its page is `UnknownAction` (400).
 */
import { confirmAdvance, recordAdvance, voidAdvance } from '@platform/season/finance/advances';
import { type PlanSum, savePlan } from '@platform/season/finance/budget';
import {
  addCategory,
  changeCategory,
  readCategoryName,
  setCategoryArchived,
  setCategoryHidden,
} from '@platform/season/finance/categories';
import { FinanceError } from '@platform/season/finance/errors';
import {
  answerQuery,
  createExpense,
  type ExpenseField,
  readExpenseValues,
  reviseExpense,
  submitExpense,
} from '@platform/season/finance/expenses';
import {
  BASE_CURRENCY,
  readCurrency,
  readDay,
  readId,
  readMinor,
  readText,
} from '@platform/season/finance/money';
import { confirmCapture } from '@platform/season/finance/receipts';
import type { Queryable } from '@platform/db/context';

import { askedFor } from '../lists/posts.ts';
import { UnknownAction, versionOf } from '../staff/form.ts';

/** The value of the team field that names the season's pot. */
export const POT_FIELD = 'pot';

/** The fields of the expense form, as the form names them. */
const EXPENSE_FIELDS: readonly ExpenseField[] = [
  'amount',
  'currency',
  'spentOn',
  'category',
  'merchant',
  'document',
  'paidFrom',
  'note',
];

/**
 * The value of the day's choice that says another day than today or yesterday was meant, which the field
 * `OTHER_DAY_FIELD` then holds (components/finance/ExpenseFields.astro). A post with a day alone, as a device
 * keeps one, is read as before.
 */
export const OTHER_DAY = 'other';
export const OTHER_DAY_FIELD = 'spentOnOther';

/** Whether a post was one of a revision's two: saved, or saved and sent. */
function isRevision(posted: Readonly<Record<string, string>> | undefined): boolean {
  return posted?.['action'] === 'expense.revise' || posted?.['action'] === 'expense.revise_submit';
}

/**
 * Whether the form of a revision is drawn in place of the expense: for whoever may revise it, once they asked
 * for it (`?edit=yes`) or when a revision they posted was refused.
 */
export function revisionOpen(
  mayRevise: boolean,
  asked: boolean,
  posted: Readonly<Record<string, string>> | undefined,
): boolean {
  return mayRevise && (asked || isRevision(posted));
}

function expenseInput(form: URLSearchParams): Record<ExpenseField, unknown> {
  const input = Object.fromEntries(
    EXPENSE_FIELDS.map((field) => [field, form.get(field)]),
  ) as Record<ExpenseField, unknown>;
  if (input.spentOn === OTHER_DAY) input.spentOn = form.get(OTHER_DAY_FIELD);
  return input;
}

/** The version a sum of the plan was read at: none for one that was not set. */
function readAt(form: URLSearchParams, field: string): number | null {
  return versionOf(new URLSearchParams({ expected: form.get(`${field}-at`) ?? '' }));
}

/**
 * The post of the plan of the season `season`, under `budgets.set`: `plan.set` holds the season's sum, its currency and
 * note, the sum of each team and of the pot, and the line of each kind of expense, all in one form (PlanForm.astro). A
 * sum that was read at a version names it beside itself (`<field>-at`). Every amount that is none is named at once.
 */
export async function performPlanAction(
  client: Queryable,
  season: string,
  form: URLSearchParams,
): Promise<string> {
  if (form.get('action') !== 'plan.set') throw new UnknownAction();
  const faults: string[] = [];
  const attempt = <T>(read: () => T): T | undefined => {
    try {
      return read();
    } catch (error) {
      if (!(error instanceof FinanceError)) throw error;
      faults.push(...(error.fields ?? []));
      return undefined;
    }
  };
  /** The sums of the fields that begin with `prefix`, each with what it is for. */
  const sums = (prefix: 'team' | 'kind'): { of: string; sum: PlanSum }[] =>
    [...new Set(form.keys())].flatMap((field) => {
      if (!field.startsWith(`${prefix}-`) || field.endsWith('-at')) return [];
      const written = (form.get(field) ?? '').trim();
      const amountMinor = written === '' ? null : attempt(() => readMinor(written, field));
      return amountMinor === undefined
        ? []
        : [
            {
              of: field.slice(prefix.length + 1),
              sum: { amountMinor, expected: readAt(form, field) },
            },
          ];
    });
  const totalMinor = attempt(() => readMinor(form.get('total'), 'total'));
  const currency = attempt(() =>
    form.get('currency') === null ? BASE_CURRENCY : readCurrency(form.get('currency')),
  );
  const note = attempt(() => readText(form.get('note'), 'note', 500, { lines: true }));
  const reason = attempt(() => readText(form.get('reason'), 'reason', 500, { lines: true }));
  const allocations = sums('team').map(({ of, sum }) => ({
    ...sum,
    team: of === POT_FIELD ? null : readId(of),
  }));
  const lines = sums('kind').map(({ of, sum }) => ({ ...sum, category: readId(of) }));
  if (
    faults.length > 0 ||
    totalMinor === undefined ||
    currency === undefined ||
    note === undefined ||
    reason === undefined
  ) {
    throw new FinanceError('invalid', faults);
  }
  await savePlan(client, {
    season,
    currency,
    totalMinor,
    note,
    reason,
    expected: readAt(form, 'total'),
    allocations,
    lines,
  });
  return 'plan.set';
}

/**
 * A post of the advances' page, under `advances.record`: `advance.record` (a team and one of its leaders, an
 * amount and its currency, the day, a note) and `advance.void` (an advance and the version read).
 */
export async function performAdvanceAction(
  client: Queryable,
  form: URLSearchParams,
): Promise<string> {
  switch (form.get('action')) {
    case 'advance.record': {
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
      const amountMinor = attempt(() =>
        readMinor(form.get('amount'), 'amount', { positive: true }),
      );
      const currency = attempt(() => readCurrency(form.get('currency')));
      const handedOn = attempt(() => readDay(form.get('handedOn'), 'handedOn'));
      const note = attempt(() => readText(form.get('note'), 'note', 500, { lines: true }));
      // The recipient is a team and one of its leaders, `<team>:<leader>`, as the form's one menu names them.
      const [teamPart, leaderPart] = (form.get('recipient') ?? '').split(':');
      const recipient = attempt(() => {
        try {
          return { team: readId(teamPart), leader: readId(leaderPart) };
        } catch {
          throw new FinanceError('invalid', ['leader']);
        }
      });
      if (
        faults.length > 0 ||
        amountMinor === undefined ||
        currency === undefined ||
        handedOn === undefined ||
        note === undefined ||
        recipient === undefined
      ) {
        throw new FinanceError('invalid', faults);
      }
      await recordAdvance(client, {
        team: recipient.team,
        leader: recipient.leader,
        money: { amountMinor, currency },
        handedOn,
        note,
      });
      return 'advance.record';
    }
    case 'advance.void': {
      const expected = versionOf(form);
      if (expected === null) throw new FinanceError('stale');
      await voidAdvance(client, { advance: readId(form.get('advance')), expected });
      return 'advance.void';
    }
    default:
      throw new UnknownAction();
  }
}

/** What a post of the kinds of expense did, and to which, by its id. */
export interface KindDone {
  done: 'add' | 'save' | 'hide' | 'show' | 'archive' | 'restore';
  kind: string;
}

/**
 * A post of the kinds of expense for the season `season`, under `budgets.set`: `category.add` and `category.change` (the
 * organisation's catalogue, the names in three languages), `category.archive` and `category.restore`, which put one away
 * and bring it back, and `category.hide` and `category.show` (the season's choice). A button of a row says which in the
 * field `do`, and nothing that was typed beside it is saved.
 */
export async function performCategoryAction(
  client: Queryable,
  season: string | null,
  form: URLSearchParams,
): Promise<KindDone> {
  const name = (): ReturnType<typeof readCategoryName> =>
    readCategoryName({
      nameEn: form.get('nameEn'),
      nameRo: form.get('nameRo'),
      nameEs: form.get('nameEs'),
    });
  const read = (): { category: string; expected: number } => {
    const expected = versionOf(form);
    if (expected === null) throw new FinanceError('stale');
    return { category: readId(form.get('category')), expected };
  };
  switch (askedFor(form)) {
    case 'category.add':
      return { done: 'add', kind: await addCategory(client, name()) };
    case 'category.change': {
      const { category, expected } = read();
      await changeCategory(client, { category, name: name(), archived: false, expected });
      return { done: 'save', kind: category };
    }
    case 'category.archive':
    case 'category.restore': {
      const archived = askedFor(form) === 'category.archive';
      const { category, expected } = read();
      await setCategoryArchived(client, { category, archived, expected });
      return { done: archived ? 'archive' : 'restore', kind: category };
    }
    case 'category.hide':
    case 'category.show': {
      if (season === null) throw new FinanceError('not_found');
      const hidden = askedFor(form) === 'category.hide';
      const category = readId(form.get('category'));
      await setCategoryHidden(client, { season, category, hidden });
      return { done: hidden ? 'hide' : 'show', kind: category };
    }
    default:
      throw new UnknownAction();
  }
}

/**
 * The post of a new expense, under `expenses.enter`: `expense.draft` keeps it a draft, `expense.submit` sends
 * it for review. Its team is `team` when the page names one (the portal), else the form's (`pot` for the
 * season's pot); a correcting entry names its original in `corrects`; an expense entered from the reader's
 * capture of a receipt names it in `capture`, which joins the new expense with its photograph
 * (docs/slices/P3-02.md). Gives the action and the new id.
 */
export async function performNewExpense(
  client: Queryable,
  where: { season: string | null; team?: string | undefined },
  form: URLSearchParams,
): Promise<{ done: string; id: string }> {
  const action = form.get('action');
  if (action !== 'expense.draft' && action !== 'expense.submit') throw new UnknownAction();
  const correctsField = (form.get('corrects') ?? '').trim();
  const corrects = correctsField === '' ? null : readId(correctsField);
  const captureField = (form.get('capture') ?? '').trim();
  const capture = captureField === '' || corrects !== null ? null : readId(captureField);
  const values = readExpenseValues(expenseInput(form), { correction: corrects !== null });
  const teamField = where.team ?? form.get('team');
  let team: string | null;
  if (teamField === POT_FIELD) team = null;
  else {
    try {
      team = readId(teamField);
    } catch {
      throw new FinanceError('invalid', ['team']);
    }
  }
  const id = await createExpense(client, {
    season: where.season,
    team,
    values,
    submit: action === 'expense.submit',
    corrects,
  });
  if (capture !== null) await confirmCapture(client, { capture, expense: id });
  return { done: corrects === null ? action : 'expense.correct', id };
}

/**
 * A post of an expense's page, under `expenses.enter`: `expense.revise` (a new revision; `submit=yes` also
 * submits a draft), `expense.submit` and `expense.answer` (the answer to a query), each against what was
 * read: the revision expected next, or the version.
 */
export async function performExpenseAction(
  client: Queryable,
  expense: string,
  form: URLSearchParams,
): Promise<string> {
  switch (form.get('action')) {
    case 'expense.revise':
    case 'expense.revise_submit': {
      const number = Number(form.get('number') ?? '');
      if (!Number.isInteger(number) || number < 2 || number > 1000) throw new FinanceError('stale');
      const correction = (form.get('correction') ?? '') === 'yes';
      await reviseExpense(client, {
        expense,
        number,
        values: readExpenseValues(expenseInput(form), { correction }),
        submit: form.get('action') === 'expense.revise_submit',
      });
      return form.get('action') === 'expense.revise_submit' ? 'expense.submit' : 'expense.revise';
    }
    case 'expense.submit': {
      const expected = versionOf(form);
      if (expected === null) throw new FinanceError('stale');
      await submitExpense(client, { expense, expected });
      return 'expense.submit';
    }
    case 'expense.answer': {
      const expected = versionOf(form);
      if (expected === null) throw new FinanceError('stale');
      await answerQuery(client, { expense, expected, answer: form.get('answer') });
      return 'expense.answer';
    }
    default:
      throw new UnknownAction();
  }
}

/** The leader's post on their team's page, in their own context: `advance.confirm`. */
export async function performTeamAction(client: Queryable, form: URLSearchParams): Promise<string> {
  if (form.get('action') !== 'advance.confirm') throw new UnknownAction();
  await confirmAdvance(client, readId(form.get('advance')));
  return 'advance.confirm';
}
