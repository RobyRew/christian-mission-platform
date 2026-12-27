/**
 * The list of the expenses as it is drawn (docs/slices/P1-22.md, 3.6 "Expenses"; docs/slices/P1-23.md, section 10): three
 * chips, the teams of the season each with what it has left, and in a team the expenses by how long they wait. The order
 * drawn is the order Later and Next follow, round and round, so whatever was passed over comes again.
 *
 * What the address says is read and written here alone: the chip and the filters are kept from one expense to the next,
 * from the open one to its question, and through the post of an answer.
 */
import {
  type ExpenseFilter,
  expenseFilterOf,
  expenseFilterParameters,
  type ExpenseRow,
  POT,
} from '@platform/season/finance/expenses';

import { FROM, FROM_TODAY, isFromToday } from '../../today/from.ts';

export const CHIPS = ['review', 'asked', 'all'] as const;
export type Chip = (typeof CHIPS)[number];

/** What a chip writes into the address; the review queue's old address led on to the first of them. */
export const CHIP_STATE: Readonly<Record<Chip, string>> = {
  review: 'submitted',
  asked: 'queried',
  all: 'all',
};

/** What an address asks of the list. */
export interface BoardAsk {
  /** The chip it names; none when it names none. */
  chip: Chip | undefined;
  /** The filters, `state` among them only for what no chip says: accepted, rejected, not sent yet. */
  filter: ExpenseFilter;
  /** How many filters are set. */
  set: number;
}

export function boardAskOf(parameters: URLSearchParams): BoardAsk {
  const { state, ...filter } = expenseFilterOf(parameters);
  const named = parameters.get('state');
  const chip = CHIPS.find((each) => CHIP_STATE[each] === named);
  const kept: ExpenseFilter =
    chip === undefined && state !== undefined ? { ...filter, state } : filter;
  const set =
    Object.keys(expenseFilterParameters(kept)).length +
    ['in', 'at'].filter((name) => (parameters.get(name) ?? '') !== '').length;
  return { chip: chip ?? (kept.state === undefined ? undefined : 'all'), filter: kept, set };
}

/** The parameters of the list an address carries on, in a fixed order. */
const KEPT = [
  'season',
  'state',
  'team',
  'category',
  'from',
  'to',
  'currency',
  'author',
  'document',
  'in',
  'at',
] as const;

/**
 * What every link of the list and of the open expense says besides its own path: the list it stands in. One opened from
 * Today says that alone, and the season when the address carries it.
 */
export function kept(url: URL, season?: { id: string; featured: boolean }): Record<string, string> {
  const query: Record<string, string> = {};
  const carried = url.searchParams.get('season');
  if (season !== undefined ? carried !== null || !season.featured : carried !== null) {
    query['season'] = season?.id ?? carried ?? '';
  }
  if (isFromToday(url)) return { ...query, [FROM]: FROM_TODAY };
  for (const name of KEPT) {
    const value = url.searchParams.get(name);
    if (name !== 'season' && value !== null && value !== '') query[name] = value;
  }
  return query;
}

/** When an expense of the reader's queue was last sent, and whether it came back with an answer. */
export interface Waits {
  since: Date;
  answered: boolean;
}

export interface BoardTeam {
  id: string;
  name: string;
}

/** What the list is made of. */
export interface BoardParts {
  rows: readonly ExpenseRow[];
  /** The expenses that wait for the reader; none for whoever reviews nothing. */
  waiting: ReadonlyMap<string, Waits> | undefined;
  teams: readonly BoardTeam[];
}

/** The rows of a chip. Whoever reviews finds under "To review" what waits for them, and their own under "All". */
export function rowsOf(
  { rows, waiting }: Pick<BoardParts, 'rows' | 'waiting'>,
  chip: Chip,
  state?: ExpenseFilter['state'],
): ExpenseRow[] {
  switch (chip) {
    case 'review':
      return rows.filter((row) =>
        waiting === undefined ? row.state === 'submitted' : waiting.has(row.id),
      );
    case 'asked':
      return rows.filter((row) => row.state === 'queried');
    case 'all':
      return rows.filter((row) => state === undefined || row.state === state);
  }
}

/** The chip drawn: the one the address names; else the one that holds the open expense; else the first. */
export function chipOf(
  ask: Pick<BoardAsk, 'chip' | 'filter'>,
  parts: Pick<BoardParts, 'rows' | 'waiting'>,
  open?: string,
): Chip {
  if (ask.chip !== undefined) return ask.chip;
  if (open !== undefined) {
    const holds = CHIPS.find((chip) => rowsOf(parts, chip).some((row) => row.id === open));
    return holds ?? 'all';
  }
  return Object.keys(expenseFilterParameters(ask.filter)).length > 0 ? 'all' : 'review';
}

export interface Group {
  /** The team; null for the season's own pot. */
  team: string | null;
  /** Its name; none for the pot and for a team that is not among the reader's. */
  name: string | undefined;
  rows: ExpenseRow[];
}

const sinceOf = (row: ExpenseRow, waiting: BoardParts['waiting']): number =>
  (waiting?.get(row.id)?.since ?? row.updatedAt).getTime();

/**
 * The rows by team, in the order the teams have everywhere, the season's own pot last. What waits stands by how long it
 * waits; everything else as it was read, the latest day first.
 */
export function groupsOf(rows: readonly ExpenseRow[], chip: Chip, parts: BoardParts): Group[] {
  const ordered =
    chip === 'all'
      ? rows
      : [...rows].sort(
          (one, other) =>
            sinceOf(one, parts.waiting) - sinceOf(other, parts.waiting) ||
            one.id.localeCompare(other.id),
        );
  const byTeam = new Map<string | null, ExpenseRow[]>();
  for (const row of ordered) {
    const known = byTeam.get(row.team);
    if (known === undefined) byTeam.set(row.team, [row]);
    else known.push(row);
  }
  const place = (team: string | null): number => {
    if (team === null) return parts.teams.length + 1;
    const at = parts.teams.findIndex((each) => each.id === team);
    return at === -1 ? parts.teams.length : at;
  };
  return [...byTeam.entries()]
    .sort(([one], [other]) => place(one) - place(other))
    .map(([team, of]) => ({
      team,
      name: parts.teams.find((each) => each.id === team)?.name,
      rows: of,
    }));
}

/** Where the open one stands in the order drawn, and the ones beside it, round and round. */
export interface Around {
  at: number;
  total: number;
  previous: string | undefined;
  next: string | undefined;
}

export function aroundOf(order: readonly string[], open: string): Around | undefined {
  const at = order.indexOf(open);
  if (at === -1) return undefined;
  const alone = order.length < 2;
  return {
    at: at + 1,
    total: order.length,
    previous: alone ? undefined : order.at(at - 1),
    next: alone ? undefined : order[(at + 1) % order.length],
  };
}

/**
 * The one that opens after `decided` is answered: the next of the order as it was drawn before the answer that still
 * waits for the reader, round to those passed over with Later; none when nothing waits any more.
 */
export function nextToReview(
  order: readonly string[],
  waiting: ReadonlySet<string>,
  decided: string,
): string | undefined {
  const at = order.indexOf(decided);
  const round = at === -1 ? order : [...order.slice(at + 1), ...order.slice(0, at)];
  return (
    round.find((id) => id !== decided && waiting.has(id)) ??
    [...waiting].find((id) => id !== decided)
  );
}

/** The parameter value a team has in an address. */
export const teamValue = (team: string | null): string => team ?? POT;
