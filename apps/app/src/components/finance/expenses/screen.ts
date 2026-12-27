/**
 * What the page of the expenses draws, read in one place for each of its addresses (docs/slices/P1-22.md, 3.6;
 * docs/slices/P1-23.md, sections 4 and 10): the list, the list with one open, and the two addresses that keep the posts and
 * draw the page again when one is refused.
 *
 * Whoever opened the expense from Today has what waits there beside it, and the ones before and after it are those of
 * their own queue; anybody else has the list of the season, whose order is the order of Later and Next.
 */
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import { type ConversionAsk, conversionAskOf, dayOf } from '@platform/season/finance/rates';
import type { Locale, Translate } from '@platform/i18n';
import type pg from 'pg';

import { sees } from '../../../panel/nav.ts';
import type { Values } from '../../staff/form.ts';
import { isFromToday } from '../../today/from.ts';
import { revisionOpen } from '../actions.ts';
import { decidedText } from '../closing/load.ts';
import { loadExpensePage } from '../load.ts';
import { DECIDED_PARAMETER, NEW_EXPENSE_PATH } from '../paths.ts';
import { type Refusal, refusalCode, refusalOf } from '../refusal.ts';
import { doneText, receiptErrorText, refusalText } from '../words.ts';
import {
  type Around,
  aroundOf,
  type BoardAsk,
  boardAskOf,
  type Chip,
  chipOf,
  type Group,
  groupsOf,
  kept,
  nextToReview,
  rowsOf,
} from './board.ts';
import {
  type Board,
  loadAside,
  loadBoard,
  loadDouble,
  loadOpened,
  loadWaiting,
  type OpenedExpense,
  seasonOf,
  type Where,
} from './load.ts';
import { decisionOn, fasterText } from './words.ts';

/** What was just done, or refused, as the line over the strip says it. */
export interface SaidLine {
  done: string;
  tone: 'done' | 'told';
  /** The accepted expense a correcting entry may be entered for. */
  correct?: string | undefined;
}

/** The list as it is drawn beside the open one. */
export interface ListPart {
  board: Board & { season: NonNullable<Board['season']> };
  ask: BoardAsk;
  convert: ConversionAsk;
  chip: Chip;
  groups: Group[];
}

/** What a list without a row says, there and beside it. */
export interface Nothing {
  title: string;
  icon: 'filter' | 'checkCircle' | 'list';
}

export interface ExpenseScreen {
  /** The list; none for an expense opened from Today, whose list is Today's. */
  list: ListPart | undefined;
  opened: OpenedExpense | undefined;
  /** Whether the one drawn was opened by nobody: the first of the list. */
  first: boolean;
  /** What stands in its place when nothing is open. */
  empty: Nothing;
  around: Around | undefined;
  /** Whether the reader decides on it now. */
  reviews: boolean;
  /** The sheet that is asked for: a question, or why it is rejected. */
  asks: 'question' | 'reject' | undefined;
  /** Whether the form of its next revision is open in place of its facts. */
  editing: boolean;
  /** The place of each team, which its colour follows. */
  orders: ReadonlyMap<string, number>;
  said: SaidLine | undefined;
  posted: Values | undefined;
  refusal: Refusal | undefined;
  /** What every link carries on of the address. */
  query: Record<string, string>;
  url: URL;
  locale: Locale;
}

export type Read =
  | { kind: 'drawn'; screen: ExpenseScreen; status: number }
  /** The reader reaches no season's money. */
  | { kind: 'none' }
  | { kind: 'missing' }
  | { kind: 'failed'; status: number };

export interface Asked {
  pool: pg.Pool;
  actor: Actor;
  url: URL;
  t: Translate;
  locale: Locale;
  where: Where;
}

/** A refused post, which draws the page again with what was typed. */
export interface Refused {
  refusal: Refusal;
  posted: Values | undefined;
}

/** What the reader is told over the strip. */
async function saidOf(
  { pool, actor, url, t, locale, where }: Asked,
  opened: OpenedExpense | undefined,
  refused: Refused | undefined,
): Promise<SaidLine | undefined> {
  if (refused !== undefined) {
    const { refusal } = refused;
    // What a field lacks is said at the field, on the sheet that stays open.
    if (refusal.kind === 'refused' && refusal.code === 'invalid') return undefined;
    const faster =
      opened === undefined || refused.posted?.['decision'] === undefined
        ? undefined
        : fasterText(t, locale, opened.expense, opened.names, actor.person);
    return { done: faster ?? refusalText(t, refusalCode(refusal)), tone: 'told' };
  }
  const error = receiptErrorText(t, url.searchParams.get('error'));
  if (error !== undefined) return { done: error, tone: 'told' };
  const done = url.searchParams.get('done');
  if (done === null) return undefined;
  const of = url.searchParams.get(DECIDED_PARAMETER);
  let about: string | undefined;
  try {
    about = of === null ? undefined : await decidedText(pool, actor, t, locale, of);
  } catch (failure) {
    refusalOf(failure, where);
  }
  const text = doneText(t, done, about);
  if (text === undefined) return undefined;
  const correct =
    done === 'review.accepted' && about !== undefined && sees(actor, NEW_EXPENSE_PATH, {})
      ? normalId(of ?? '')
      : undefined;
  return { done: text, tone: 'done', correct };
}

/** The sheet the address asks for, or the one whose words were refused. */
function asksOf(url: URL, refused: Refused | undefined): ExpenseScreen['asks'] {
  if (refused !== undefined) {
    const { refusal, posted } = refused;
    if (refusal.kind !== 'refused' || refusal.code !== 'invalid') return undefined;
    const decision = posted?.['decision'];
    return decision === 'queried' ? 'question' : decision === 'rejected' ? 'reject' : undefined;
  }
  const ask = url.searchParams.get('ask');
  return ask === 'question' || ask === 'reject' ? ask : undefined;
}

const convertOf = (url: URL): ConversionAsk => conversionAskOf(url.searchParams, dayOf(new Date()));

/** The list of `season`, or of the one the address names, with its chip and its teams. */
async function readList(
  { pool, actor, url, where }: Asked,
  season: string | null,
  open?: string,
  only?: 'order',
): Promise<ListPart | undefined> {
  const ask = boardAskOf(url.searchParams);
  const convert = convertOf(url);
  const board = await loadBoard(
    pool,
    actor,
    season,
    ask.filter,
    only === undefined ? convert : undefined,
    where,
  );
  if (board.season === undefined) return undefined;
  const chip = chipOf(ask, board, open);
  return {
    board: { ...board, season: board.season },
    ask,
    convert,
    chip,
    groups: groupsOf(rowsOf(board, chip, ask.filter.state), chip, board),
  };
}

/** Why the list holds nothing: its filters, a queue that was worked through, no open question, or a season without one. */
function nothingOf(t: Translate, list: ListPart | undefined): Nothing {
  if (list !== undefined) {
    if (list.ask.set > 0) return { title: t('finance.empty.filtered'), icon: 'filter' };
    if (list.board.rows.length === 0) return { title: t('finance.empty.expenses'), icon: 'list' };
    if (list.chip === 'asked') return { title: t('finance.board.noneAsked'), icon: 'list' };
  }
  return { title: t('finance.review.empty'), icon: 'checkCircle' };
}

const orderOf = (groups: readonly Group[]): string[] =>
  groups.flatMap((group) => group.rows.map((row) => row.id));

/** The page of the expense `id`, with the list it stands in; a refused post draws it with what was typed. */
export async function readExpenseScreen(
  asked: Asked,
  id: string,
  refused?: Refused,
): Promise<Read> {
  const { pool, actor, url, t, locale, where } = asked;
  try {
    if (refused?.refusal.kind === 'failed') return { kind: 'failed', status: 500 };
    const opened = await loadOpened(pool, actor, id, convertOf(url).at, where);
    if (opened === undefined) return { kind: 'missing' };
    const { expense } = opened;
    const fromToday = isFromToday(url);
    const list = fromToday ? undefined : await readList(asked, expense.season, expense.id);
    const waiting = fromToday
      ? await loadWaiting(pool, actor, expense.season, where)
      : list?.board.waiting;
    const aside =
      list?.board.aside ?? (await loadAside(pool, actor, expense.season, opened.teams, where));
    const order = fromToday ? [...(waiting?.keys() ?? [])] : orderOf(list?.groups ?? []);
    const around = aroundOf(order, expense.id);
    const posted = refused?.posted;
    const reviews = expense.state === 'submitted' && waiting?.has(expense.id) === true;
    return {
      kind: 'drawn',
      status: refused?.refusal.status ?? 200,
      screen: {
        list,
        opened: {
          ...opened,
          double: await loadDouble(pool, actor, aside.alike.get(expense.id), where),
        },
        first: false,
        empty: nothingOf(t, list),
        // One that was just decided stands in no list of what waits: the way on is to what still does.
        around:
          around ??
          (order[0] === undefined
            ? undefined
            : { at: 0, total: 0, previous: undefined, next: order[0] }),
        reviews,
        asks: asksOf(url, refused),
        editing: revisionOpen(
          opened.choices.revise,
          url.searchParams.get('edit') === 'yes',
          posted,
        ),
        orders: aside.orders,
        said: await saidOf(asked, opened, refused),
        posted,
        refusal: refused?.refusal,
        query: kept(url, opened.season),
        url,
        locale,
      },
    };
  } catch (error) {
    return { kind: 'failed', status: refusalOf(error, where).status };
  }
}

/** The list alone, with its first expense beside it where there is room. */
export async function readExpenses(asked: Asked): Promise<Read> {
  const { pool, actor, url, t, locale, where } = asked;
  try {
    const list = await readList(asked, url.searchParams.get('season'));
    if (list === undefined) return { kind: 'none' };
    const { board, groups } = list;
    const order = orderOf(groups);
    const [head] = order;
    const found =
      head === undefined
        ? undefined
        : await loadOpened(pool, actor, head, convertOf(url).at, where);
    const opened = found && {
      ...found,
      double: await loadDouble(pool, actor, board.aside.alike.get(found.expense.id), where),
    };
    return {
      kind: 'drawn',
      status: 200,
      screen: {
        list,
        opened,
        first: true,
        empty: nothingOf(t, list),
        around: head === undefined ? undefined : aroundOf(order, head),
        reviews:
          opened?.expense.state === 'submitted' && board.waiting?.has(opened.expense.id) === true,
        asks: undefined,
        editing: false,
        orders: board.aside.orders,
        said: await saidOf(asked, opened, undefined),
        posted: undefined,
        refusal: undefined,
        query: kept(url, board.season),
        url,
        locale,
      },
    };
  } catch (error) {
    return { kind: 'failed', status: refusalOf(error, where).status };
  }
}

/**
 * Which expense opens after `decided` is answered, read while it still stands in the list: the next one of the order the
 * reader has before them. What cannot be read leads back to the list, and the answer is given all the same.
 */
export async function nextOf(asked: Asked, decided: string): Promise<string | undefined> {
  const { pool, actor, url, where } = asked;
  try {
    const season = await seasonOf(pool, actor, decided);
    if (season === undefined) return undefined;
    if (isFromToday(url)) {
      const waiting = [...((await loadWaiting(pool, actor, season, where))?.keys() ?? [])];
      return nextToReview(waiting, new Set(waiting), decided);
    }
    const list = await readList(asked, season, decided, 'order');
    if (list === undefined) return undefined;
    return nextToReview(orderOf(list.groups), new Set(list.board.waiting?.keys() ?? []), decided);
  } catch (error) {
    refusalOf(error, where);
    return undefined;
  }
}

/**
 * Whether a refused answer had been given already by the same press: two presses of one button send two posts, and the
 * second finds the expense decided as it asks. It is then answered as the first was.
 */
export async function pressedTwice(
  { pool, actor, where }: Asked,
  id: string,
  { refusal, posted }: Refused,
): Promise<boolean> {
  const decision = posted?.['decision'];
  if (refusal.kind !== 'refused' || refusal.status !== 409 || decision === undefined) return false;
  try {
    const { expense } = await loadExpensePage(pool, actor, id);
    const last = decisionOn(expense);
    return (
      last?.kind === decision &&
      last.person === actor.person &&
      String(expense.version - 1) === posted?.['expected']
    );
  } catch (error) {
    refusalOf(error, where);
    return false;
  }
}
