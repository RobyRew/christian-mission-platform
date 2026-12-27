// The money of an invented season, as components/finance/season.ts gives it: six teams at six different steps, the cash
// their leaders carry, what came in and the rates. The expenses are those of ./expenses-world.ts. Every name and sum is
// invented.
import type { Advance } from '@platform/season/finance/advances';
import type { ExpenseRow, ExpenseState } from '@platform/season/finance/expenses';
import type { MoneyPerson } from '@platform/season/finance/money';
import type {
  LedgerLine,
  Reconciliation,
  TeamLedger,
} from '@platform/season/finance/reconciliation';
import type { Figures } from '@platform/season/finance/summary';

import type { WaitingReceipt } from '../../src/components/finance/receipt.ts';
import type {
  MoneyWays,
  SeasonMoney,
  TeamMoney,
  TeamPart,
} from '../../src/components/finance/season.ts';
import {
  BRIDGE,
  expenseId,
  FOUNTAINS,
  openedOf,
  ORCHARD,
  rowOf,
  SEASON,
  TEO,
} from './expenses-world.ts';

export { BRIDGE, FOUNTAINS, ORCHARD, SEASON, TEO };

const id = (kind: string, number: number): string =>
  `5eed${kind}-0000-4000-8000-${String(number).padStart(12, '0')}`;
export const MEADOW = id('0003', 4);
export const MILL = id('0003', 5);
export const SPRING = id('0003', 6);

export const IRIS = id('0001', 12);
export const RADU = id('0001', 11);
export const ANA = id('0001', 14);
export const NOAH = id('0001', 15);
export const TOMAS = id('0001', 16);
export const DARIA = id('0001', 17);
/** Records cash, and leads nobody. */
export const SAM = id('0001', 18);

const person = (
  who: string,
  givenName: string,
  familyName: string,
  leads: string | null = null,
): [string, MoneyPerson] => [who, { id: who, givenName, familyName, leads }];
export const NAMES = new Map([
  person(IRIS, 'Iris', 'Pădure', FOUNTAINS),
  person(RADU, 'Radu', 'Câmpie', ORCHARD),
  person(NOAH, 'Noah', 'Lindgren', BRIDGE),
  person(TOMAS, 'Tomas', 'Vereda', MEADOW),
  person(DARIA, 'Daria', 'Zadă', SPRING),
  person(TEO, 'Teo', 'Ionescu'),
  person(ANA, 'Ana', 'Marin'),
  person(SAM, 'Sam', 'Okafor'),
]);

export const KINDS = (
  [
    [1, 'Crafts', 'Materiale', 'Manualidades'],
    [2, 'Food', 'Mâncare', 'Comida'],
    [3, 'Travel', 'Transport', 'Transporte'],
    [4, 'Tents and tools', 'Corturi și unelte', 'Tiendas y herramientas'],
  ] as const
).map(([position, en, ro, es]) => ({
  id: id('0005', position),
  key: null,
  name: { en, ro, es },
  position,
  archived: false,
  hidden: false,
  version: 1,
}));

const spent = (state: ExpenseState, minor: number, count: number): Figures['spending'][number] => ({
  state,
  money: { amountMinor: minor, currency: 'USD' },
  count,
  base: { amountMinor: minor, currency: 'USD' },
  unrated: 0,
});

export const cashOf = (
  number: number,
  team: string,
  leader: string,
  more: Partial<Advance> = {},
): Advance => ({
  id: id('0009', number),
  team,
  leader,
  amountMinor: 500_000,
  currency: 'MDL',
  handedOn: '2027-06-10',
  note: null,
  handedBy: SAM,
  recordedAt: new Date('2027-06-10T09:00:00Z'),
  confirmedAt: new Date('2027-06-11T09:00:00Z'),
  voidedAt: null,
  voidedBy: null,
  version: 1,
  ...more,
});

export const line = (more: Partial<LedgerLine> = {}): LedgerLine => ({
  currency: 'MDL',
  handed: 2_000_000,
  advance: 1_821_450,
  own: 0,
  other: 0,
  balance: 178_550,
  ...more,
});

export const heldOf = (
  state: Reconciliation['state'],
  more: Partial<Reconciliation> = {},
): Reconciliation => ({
  team: ORCHARD,
  season: SEASON.id,
  state,
  figures: [line()],
  confirmedBy: RADU,
  confirmedAt: new Date('2027-08-18T09:00:00Z'),
  reviewedBy: state === 'reviewed' || state === 'closed' ? TEO : null,
  reviewedAt: state === 'reviewed' || state === 'closed' ? new Date('2027-08-19T09:00:00Z') : null,
  returnedBy: state === 'returned' ? TEO : null,
  returnedAt: state === 'returned' ? new Date('2027-08-19T09:00:00Z') : null,
  closedBy: state === 'closed' ? ANA : null,
  closedAt: state === 'closed' ? new Date('2027-08-20T09:00:00Z') : null,
  cashReceivedBy: null,
  cashReceivedOn: null,
  note: null,
  version: 3,
  ...more,
});

export const ledgerOf = (team: string, more: Partial<TeamLedger> = {}): TeamLedger => ({
  team,
  live: [line()],
  pending: 0,
  waiting: [],
  reconciliation: null,
  ...more,
});

/** One team, with what the table needs of it. */
export function partOf(
  order: number,
  team: string,
  name: string,
  figures: Partial<Figures>,
  more: Partial<TeamPart> = {},
): TeamPart {
  return {
    team: { id: team, name },
    order,
    figures: {
      team,
      allocationMinor: 50_000,
      advances: [{ amountMinor: 500_000, currency: 'MDL' }],
      unconfirmed: 0,
      spending: [],
      flagged: 0,
      ...figures,
    },
    ledger: ledgerOf(team),
    leaders: [...NAMES.values()].filter((each) => each.leads === team),
    secret: false,
    leaderless: false,
    authors: [],
    queue: [],
    ...more,
  };
}

/** What waits for the reader, as the queue of the reviews gives it. */
export function waitingOf(number: number): SeasonMoney['queue'][number] {
  const row = rowOf(number);
  return {
    id: row.id,
    team: row.team,
    author: row.author,
    version: row.version,
    ...row.current.money,
    spentOn: row.current.spentOn,
    category: row.current.category,
    merchant: row.current.merchant,
    document: row.current.document,
    paidFrom: row.current.paidFrom,
    waitingSince: row.updatedAt,
    answered: false,
    corrects: null,
  };
}

export const EVERY_WAY: MoneyWays = {
  plan: true,
  cash: true,
  review: true,
  close: true,
  enter: true,
};
export const NO_WAY: MoneyWays = {
  plan: false,
  cash: false,
  review: false,
  close: false,
  enter: false,
};

const TEAMS: TeamPart[] = [
  partOf(0, FOUNTAINS, 'Trei Fântâni', { spending: [spent('accepted', 8000, 3)] }),
  partOf(
    1,
    ORCHARD,
    'Livada Veche',
    { spending: [spent('accepted', 7500, 4), spent('submitted', 4000, 2)] },
    { queue: [waitingOf(1), waitingOf(2)] },
  ),
  partOf(
    2,
    BRIDGE,
    'Podul Vechi',
    { spending: [spent('accepted', 6100, 2), spent('submitted', 2400, 1)] },
    { queue: [waitingOf(3)] },
  ),
  partOf(3, MEADOW, 'Lunca Mare', { spending: [spent('accepted', 2000, 1)], unconfirmed: 1 }),
  partOf(
    4,
    MILL,
    'Moara de Jos',
    { allocationMinor: null, advances: [] },
    { leaderless: true, ledger: ledgerOf(MILL, { live: [] }) },
  ),
  partOf(
    5,
    SPRING,
    'Izvorul Rece',
    { spending: [spent('accepted', 6000, 2)] },
    { authors: [{ team: SPRING, author: DARIA, state: 'queried', count: 1 }] },
  ),
];
const POT: TeamPart = {
  ...partOf(6, '', '', {}),
  team: null,
  figures: {
    team: null,
    allocationMinor: null,
    advances: [],
    unconfirmed: 0,
    spending: [],
    flagged: 0,
  },
  ledger: undefined,
  leaders: [],
};

const rate = (currency: 'USD' | 'EUR' | 'RON', mdlPerUnit: string) => ({
  id: id('000a', mdlPerUnit.length),
  day: '2027-06-16',
  currency,
  mdlPerUnit,
  source: 'bnm' as const,
  note: null,
  replaces: null,
  createdAt: new Date('2027-06-16T05:00:00Z'),
  current: true,
});

export function moneyOf(more: Partial<SeasonMoney> = {}): SeasonMoney {
  const teams = more.teams ?? TEAMS;
  const spending = [
    { category: KINDS[2]?.id ?? '', acceptedMinor: 287_000 },
    { category: KINDS[1]?.id ?? '', acceptedMinor: 194_000 },
    { category: KINDS[0]?.id ?? '', acceptedMinor: 114_000 },
    { category: KINDS[3]?.id ?? '', acceptedMinor: 106_000 },
  ].map((each) => ({
    ...each,
    currency: 'USD' as const,
    submittedMinor: 0,
    queriedMinor: 0,
    count: 3,
    unrated: 0,
  }));
  return {
    seasons: [SEASON],
    season: SEASON,
    span: { startsOn: '2027-08-01', endsOn: '2027-08-15' },
    today: '2027-06-16',
    over: false,
    open: true,
    names: NAMES,
    budget: {
      budget: {
        season: SEASON.id,
        currency: 'USD',
        totalMinor: 1_240_000,
        note: null,
        reason: null,
        setBy: ANA,
        setAt: new Date('2027-02-01T09:00:00Z'),
        version: 4,
      },
      lines: [],
      allocations: TEAMS.flatMap((part, index) =>
        part.team === null || part.figures.allocationMinor === null
          ? []
          : [
              {
                id: id('000b', index),
                team: part.team.id,
                amountMinor: part.figures.allocationMinor,
                currency: 'USD' as const,
                note: null,
                reason: null,
                setBy: ANA,
                setAt: new Date('2027-02-01T09:00:00Z'),
                version: 2,
              },
            ],
      ),
      allocatedMinor: 250_000,
      linedMinor: 0,
    },
    teams,
    // What was spent for the whole season stands in the pot.
    pot: {
      ...POT,
      figures: { ...POT.figures, spending: [spent('accepted', 671_400, 9)] },
    },
    carried: { minor: 214_000, unrated: [] },
    categories: KINDS,
    spending,
    income: [
      { state: 'paid', currency: 'USD', amountMinor: 418_000, count: 43 },
      { state: 'pending', currency: 'USD', amountMinor: 50_000, count: 5 },
    ],
    closing: { closedBy: null, closedAt: null, note: null, pending: 7 },
    rates: {
      USD: rate('USD', '17.5000'),
      EUR: rate('EUR', '19.9100'),
      RON: rate('RON', '3.8462'),
    },
    queue: teams.flatMap((part) => part.queue),
    ways: EVERY_WAY,
    ...more,
  };
}

/** The receipt beside the table: the first that waits. */
export function receiptOf(number = 1): WaitingReceipt {
  return {
    opened: openedOf(number),
    around: { at: 1, total: 3, previous: expenseId(3), next: expenseId(2) },
  };
}

const paidOf = (number: number, more: Partial<ExpenseRow['current']> = {}): ExpenseRow => {
  const row = rowOf(8);
  return {
    ...row,
    id: expenseId(20 + number),
    team: ORCHARD,
    author: RADU,
    current: {
      ...row.current,
      merchant: 'Piața Centrală',
      money: { amountMinor: 113_840, currency: 'MDL' },
      ...more,
    },
  };
};

/** The money of Livada Veche, whose sixteen expenses are decided. */
export function teamOf(more: Partial<TeamMoney> = {}): TeamMoney {
  const ledger = more.part?.ledger ?? ledgerOf(ORCHARD);
  return {
    part: {
      ...partOf(1, ORCHARD, 'Livada Veche', {
        allocationMinor: 150_000,
        spending: [spent('accepted', 104_000, 16)],
      }),
      team: { id: ORCHARD, name: 'Livada Veche' },
      ledger,
    },
    cash: [cashOf(1, ORCHARD, RADU, { amountMinor: 2_000_000 })],
    expenses: [
      ...Array.from({ length: 14 }, (_, index) => paidOf(index)),
      paidOf(14, {
        merchant: 'Autogara Nord',
        document: 'none',
        note: 'The driver gave no paper.',
        money: { amountMinor: 113_845, currency: 'MDL' },
      }),
      { ...paidOf(15, { merchant: 'Papetăria Mică' }), corrects: expenseId(21) },
    ],
    canReview: false,
    canClose: false,
    canReturn: false,
    balances: new Map([['MDL' as const, { amountMinor: 10_203, currency: 'USD' as const }]]),
    receivers: [],
    ...more,
  };
}

/** The season after its last day, with Livada Veche at `state`. */
export function overWith(
  held: Reconciliation | null,
  more: Partial<SeasonMoney> = {},
): SeasonMoney {
  const [fountains, orchard, bridge, meadow, , spring] = TEAMS;
  const settled = (part: TeamPart | undefined, reconciliation: Reconciliation | null): TeamPart => {
    if (part === undefined || part.team === null) throw new Error('No such team');
    return {
      ...part,
      queue: [],
      authors: [],
      figures: {
        ...part.figures,
        unconfirmed: 0,
        spending: part.figures.spending.filter((each) => each.state === 'accepted'),
      },
      ledger: ledgerOf(part.team.id, { reconciliation }),
    };
  };
  return moneyOf({
    today: '2027-08-21',
    over: true,
    teams: [
      settled(fountains, heldOf('closed', { team: FOUNTAINS, confirmedBy: IRIS })),
      settled(orchard, held),
      settled(bridge, heldOf('confirmed', { team: BRIDGE, confirmedBy: NOAH })),
      settled(meadow, null),
      settled(spring, heldOf('returned', { team: SPRING, confirmedBy: DARIA })),
    ],
    ...more,
  });
}
