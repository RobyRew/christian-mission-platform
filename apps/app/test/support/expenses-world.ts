// The expenses of an invented season, as the readers of components/finance/expenses/load.ts give them: five that wait, of
// three teams and of the season's pot, one that is asked about, and four decided. Every name and sum is invented.
import type { Actor } from '@platform/core/access/authorize';
import { type PermissionKey, type RoleKey, ROLES } from '@platform/core/access/catalogue';
import { ROLE_GRANTS } from '@platform/core/access/matrix';
import type { ExpenseDetail, ExpenseRow, ExpenseState } from '@platform/season/finance/expenses';
import type { Currency } from '@platform/season/finance/money';
import type { ReceiptPhoto } from '@platform/season/finance/receipts';

import type { Waits } from '../../src/components/finance/expenses/board.ts';
import type { Alike, Board, OpenedExpense } from '../../src/components/finance/expenses/load.ts';

const uuid = (kind: string, number: number): string =>
  `5eed${kind}-0000-4000-8000-${String(number).padStart(12, '0')}`;
export const expenseId = (number: number): string => uuid('0004', number);
const teamId = (number: number): string => uuid('0003', number);
const personId = (number: number): string => uuid('0001', number);
const categoryId = (number: number): string => uuid('0005', number);

export const SEASON = {
  id: uuid('0002', 1),
  slug: 'summer-camps-2027',
  name: { en: 'Summer Camps 2027', ro: 'Tabere de vară 2027', es: 'Campamentos de verano 2027' },
  state: 'preparation' as const,
  featured: true,
};
export const FOUNTAINS = teamId(1);
export const ORCHARD = teamId(2);
export const BRIDGE = teamId(3);
const TEAMS = [
  { id: FOUNTAINS, name: 'Trei Fântâni' },
  { id: ORCHARD, name: 'Livada Veche' },
  { id: BRIDGE, name: 'Podul Vechi' },
];
const RADU = personId(11);
const IRIS = personId(12);
export const TEO = personId(13);
const ANA = personId(14);
const NAMES = new Map(
  (
    [
      [RADU, 'Radu', 'Câmpie', ORCHARD],
      [IRIS, 'Iris', 'Pavel', FOUNTAINS],
      [TEO, 'Teo', 'Ionescu', null],
      [ANA, 'Ana', 'Marin', null],
    ] as const
  ).map(([id, givenName, familyName, leads]) => [id, { id, givenName, familyName, leads }]),
);
const CATEGORIES = (
  [
    [1, 'Crafts', 'Materiale', 'Manualidades'],
    [2, 'Food', 'Mâncare', 'Comida'],
    [3, 'Travel', 'Transport', 'Transporte'],
  ] as const
).map(([position, en, ro, es]) => ({
  id: categoryId(position),
  key: null,
  name: { en, ro, es },
  position,
  archived: false,
  hidden: false,
  version: 1,
}));

/** Somebody who was handed one permission of a role for the whole organisation, and nothing else of it. */
export function standInFor(role: RoleKey, permission: PermissionKey): Actor {
  return {
    person: personId(15),
    secondFactor: true,
    assignments: [
      {
        role,
        staff: ROLES[role].staff,
        scope: { type: 'org' },
        grants: ROLE_GRANTS[role].filter((grant) => grant.permission === permission),
        delegated: permission,
      },
    ],
  };
}

interface Sample {
  state?: ExpenseState;
  team?: string | null;
  author?: string;
  category?: number;
  merchant?: string | null;
  money?: [number, Currency];
  usd: number;
  on: string;
  document?: ExpenseRow['current']['document'];
  paidFrom?: ExpenseRow['current']['paidFrom'];
  note?: string | null;
  answered?: boolean;
}

const SAMPLES: Readonly<Record<number, Sample>> = {
  1: {
    merchant: 'Magazin la Livadă',
    money: [48_650, 'MDL'],
    usd: 2780,
    on: '2027-06-15',
    note: 'For the first two afternoons.',
  },
  2: { merchant: 'Papetăria Mică', money: [21_000, 'MDL'], usd: 1200, on: '2027-06-14' },
  3: {
    team: BRIDGE,
    author: IRIS,
    category: 3,
    merchant: 'Autogara Nord',
    money: [42_350, 'MDL'],
    usd: 2420,
    on: '2027-06-13',
    document: 'none',
    note: 'The driver gave no paper.',
  },
  4: {
    team: FOUNTAINS,
    author: IRIS,
    category: 2,
    merchant: 'Piața Centrală',
    money: [9500, 'MDL'],
    usd: 543,
    on: '2027-06-12',
    answered: true,
  },
  5: {
    team: null,
    author: TEO,
    category: 3,
    merchant: null,
    money: [12_000, 'EUR'],
    usd: 13_920,
    on: '2027-06-11',
    paidFrom: 'own',
  },
  6: {
    state: 'queried',
    team: BRIDGE,
    author: IRIS,
    merchant: 'Magazin la Livadă',
    money: [30_000, 'MDL'],
    usd: 1714,
    on: '2027-06-10',
  },
  7: {
    state: 'accepted',
    merchant: 'Magazin la Livadă',
    money: [48_650, 'MDL'],
    usd: 2780,
    on: '2027-06-15',
  },
  8: {
    state: 'accepted',
    team: FOUNTAINS,
    author: IRIS,
    category: 2,
    merchant: 'Brutăria Spic',
    money: [16_480, 'MDL'],
    usd: 942,
    on: '2027-06-08',
  },
  9: {
    state: 'rejected',
    category: 2,
    merchant: 'Cofetăria Trandafir',
    money: [7600, 'MDL'],
    usd: 434,
    on: '2027-06-07',
  },
  10: {
    state: 'draft',
    merchant: 'Papetăria Mică',
    money: [4400, 'MDL'],
    usd: 251,
    on: '2027-06-15',
  },
};
const USD = new Map(
  Object.entries(SAMPLES).map(([number, { usd }]) => [expenseId(Number(number)), usd]),
);

export function rowOf(number: number, more: Sample | undefined = SAMPLES[number]): ExpenseRow {
  if (more === undefined) throw new Error(`No sample ${String(number)}`);
  const [amountMinor, currency] = more.money ?? [1000, 'USD'];
  const at = new Date(`${more.on}T14:22:00Z`);
  const author = more.author ?? RADU;
  return {
    id: expenseId(number),
    season: SEASON.id,
    team: more.team === undefined ? ORCHARD : more.team,
    author,
    state: more.state ?? 'submitted',
    corrects: null,
    enteredByTreasurer: false,
    version: 3,
    createdAt: at,
    updatedAt: at,
    current: {
      number: 1,
      money: { amountMinor, currency },
      spentOn: more.on,
      category: categoryId(more.category ?? 1),
      merchant: more.merchant ?? null,
      document: more.document ?? 'fiscal_receipt',
      paidFrom: more.paidFrom ?? 'advance',
      note: more.note ?? null,
      writtenBy: author,
      writtenAt: at,
    },
  };
}

const numbers = Object.keys(SAMPLES).map(Number);
/** What the reviewer's queue holds, the longest first. */
export const WAITING: ReadonlyMap<string, Waits> = new Map(
  numbers
    .filter((number) => (SAMPLES[number]?.state ?? 'submitted') === 'submitted')
    .map((number) => [
      expenseId(number),
      { since: rowOf(number).updatedAt, answered: SAMPLES[number]?.answered === true },
    ]),
);
/** The first that waits is the same as one that was accepted. */
export const ALIKE: ReadonlyMap<string, Alike> = new Map([
  [
    expenseId(2),
    {
      id: expenseId(7),
      state: 'accepted',
      sentOn: new Date('2027-06-14T10:00:00Z'),
      acceptedOn: new Date('2027-06-15T09:00:00Z'),
    },
  ],
]);

const ORDERS = new Map(TEAMS.map((team, index) => [team.id, index]));

export function boardOf(more: Partial<Board> = {}): Board {
  const rows = more.rows ?? numbers.map((number) => rowOf(number));
  return {
    seasons: [SEASON],
    season: SEASON,
    teams: TEAMS,
    categories: CATEGORIES,
    names: NAMES,
    rows,
    totals: [],
    canEnter: true,
    waiting: WAITING,
    aside: {
      orders: ORDERS,
      left: new Map<string | null, { amountMinor: number; currency: Currency }>([
        [FOUNTAINS, { amountMinor: 42_000, currency: 'USD' }],
        [ORCHARD, { amountMinor: 38_500, currency: 'USD' }],
        [BRIDGE, { amountMinor: -1500, currency: 'USD' }],
      ]),
      alike: ALIKE,
    },
    shown: {
      currency: 'USD',
      at: undefined,
      byExpense: new Map(
        rows.map((row) => [
          row.id,
          {
            stored: undefined,
            shown: {
              money: { amountMinor: USD.get(row.id) ?? 0, currency: 'USD' },
              rate: null,
              rateOn: null,
              source: 'same',
              provisional: false,
            },
          },
        ]),
      ),
    },
    ...more,
  };
}

export const photoOf = (number: number): ReceiptPhoto => ({
  id: uuid('0006', number),
  expense: expenseId(number),
  kind: 'image',
  contentType: 'image/jpeg',
  ready: true,
  addedBy: RADU,
  createdAt: new Date('2027-06-15T14:30:00Z'),
});

/** One of them, open. */
export function openedOf(
  number: number,
  { detail, ...more }: Partial<OpenedExpense> & { detail?: Partial<ExpenseDetail> } = {},
): OpenedExpense {
  const row = rowOf(number);
  const { money } = row.current;
  const event = (
    kind: ExpenseDetail['events'][number]['kind'],
    note: string | null,
    person: string,
    at: string,
  ) => ({
    id: uuid('0007', Number(at.slice(8, 10))),
    kind,
    note,
    person,
    at: new Date(at),
  });
  const events = {
    draft: [],
    submitted: [event('submitted', null, row.author, '2027-06-15T14:31:00Z')],
    queried: [
      event('submitted', null, row.author, '2027-06-10T14:31:00Z'),
      event('queried', 'What were the ropes for?', TEO, '2027-06-11T08:10:00Z'),
    ],
    accepted: [
      event('submitted', null, row.author, '2027-06-14T14:31:00Z'),
      event('accepted', null, TEO, '2027-06-15T09:00:00Z'),
    ],
    rejected: [
      event('submitted', null, row.author, '2027-06-07T14:31:00Z'),
      event('rejected', 'A birthday cake is not of the mission.', TEO, '2027-06-08T09:00:00Z'),
    ],
  } as const;
  return {
    expense: {
      ...row,
      revisions: [row.current],
      events: [...events[row.state]],
      corrections: [],
      ...detail,
    },
    season: SEASON,
    teams: TEAMS,
    categories: CATEGORIES,
    names: NAMES,
    choices: { revise: false, submit: false, answer: false, correct: row.state === 'accepted' },
    receipts: {
      photos: row.current.document === 'none' ? [] : [photoOf(number)],
      capture:
        number === 1
          ? {
              id: uuid('0008', 1),
              season: SEASON.id,
              team: row.team,
              photo: null,
              capturedBy: row.author,
              codeText: 'https://receipts.example.org/r/1',
              code: {
                link: 'https://receipts.example.org/r/1',
                register: '1',
                receipt: '0418',
                amountMinor: money.amountMinor,
                currency: 'MDL',
                spentOn: row.current.spentOn,
              },
              reader: 'code',
              proposal: {},
              waiting: false,
              unread: false,
              remembered: null,
              expense: row.id,
              createdAt: row.createdAt,
            }
          : null,
    },
    conversion: {
      stored: {
        base: 'USD',
        baseMinor: USD.get(row.id) ?? null,
        rate: '0.0571428571',
        rateOn: row.current.spentOn,
        source: 'same',
        provisional: false,
      },
      day: row.current.spentOn,
      asked: false,
      shown: [],
    },
    double: undefined,
    ...more,
  };
}
