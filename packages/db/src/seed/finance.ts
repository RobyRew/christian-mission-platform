/**
 * The invented money of the featured season (docs/slices/P3-01.md), so that every money screen shows
 * something: a budget of 12,000 USD with three lines, allocations to the three teams and the season's pot,
 * one category the season hides, three advances (Radu's confirmed, Nadia's waiting for her, one voided), and
 * eight expenses in every state: Nadia's team's accepted, submitted, queried (no document), draft and a
 * correcting entry of the accepted one; Radu's team's accepted and rejected; one of the pot that Sam entered.
 * Ana, a System Admin, reviewed them; Sam, the season's Coordinator, set the budget and handed the cash.
 * What was read of two receipts (docs/slices/P3-02.md): the accepted one's code, recognised, and the draft's,
 * not recognised; the register of the first remembers its merchant. The seed keeps no photograph: the media
 * store of a seeded database is empty.
 *
 * The ids of the season, the teams, the people and the ten categories are the ones data.ts, teams.ts and
 * 0048_finance.sql give them; this module repeats them as text so that it imports nothing of either. The rows
 * carry fixed moments of November and December 2026: a history has an order. Every place is invented.
 */
import type {
  allocation,
  budget,
  budgetLine,
  cashAdvance,
  expense,
  expenseCategoryHidden,
  expenseEvent,
  expenseRevision,
  fxRate,
  moneyExportPack,
  receiptExtraction,
  registerMerchant,
  teamReconciliation,
} from '../schema.ts';

export type SeedBudget = typeof budget.$inferInsert;
export type SeedBudgetLine = typeof budgetLine.$inferInsert;
export type SeedAllocation = typeof allocation.$inferInsert & { id: string };
export type SeedCategoryHidden = typeof expenseCategoryHidden.$inferInsert;
export type SeedAdvance = typeof cashAdvance.$inferInsert & { id: string };
export type SeedExpense = typeof expense.$inferInsert & { id: string };
export type SeedExpenseRevision = typeof expenseRevision.$inferInsert;
export type SeedExpenseEvent = typeof expenseEvent.$inferInsert & { id: string };
export type SeedReceiptExtraction = typeof receiptExtraction.$inferInsert & { id: string };
export type SeedRegisterMerchant = typeof registerMerchant.$inferInsert;
export type SeedFxRate = typeof fxRate.$inferInsert & { id: string };
export type SeedReconciliation = typeof teamReconciliation.$inferInsert;
export type SeedMoneyPack = typeof moneyExportPack.$inferInsert & { id: string };

/** What the money of the seed adds, in the order `seed.ts` writes it. */
export interface SeedFinance {
  hidden: readonly SeedCategoryHidden[];
  budgets: readonly SeedBudget[];
  lines: readonly SeedBudgetLine[];
  allocations: readonly SeedAllocation[];
  advances: readonly SeedAdvance[];
  /** Originals before the entries that correct them. */
  expenses: readonly SeedExpense[];
  /** Each expense's revisions in their order, an original's before its correcting entry's. */
  revisions: readonly SeedExpenseRevision[];
  events: readonly SeedExpenseEvent[];
  /** What was read of receipts, each joined to its expense (docs/slices/P3-02.md). */
  extractions: readonly SeedReceiptExtraction[];
  /** The merchants registers were confirmed for. */
  registers: readonly SeedRegisterMerchant[];
  /** The daily rates (docs/slices/P3-03.md), written before the revisions, which are rated as they go in. */
  rates: readonly SeedFxRate[];
  /** The reconciliations of teams (docs/slices/P3-04.md), written after every row of their money. */
  reconciliations: readonly SeedReconciliation[];
  /** The packs of receipt photographs asked of the season (docs/slices/P4-09.md), dated from the day seeded. */
  packs: readonly SeedMoneyPack[];
}

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const ANA = '5eed0001-0000-4000-8000-000000000001';
const SAM = '5eed0001-0000-4000-8000-000000000004';
/** Nadia leads the first team, Radu the second (teams.ts). */
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const RADU = '5eed0203-0001-4000-8000-000000000006';
const TEAM_NORTH = '5eed0203-0021-4000-8000-000000000001';
const TEAM_RIVERSIDE = '5eed0203-0021-4000-8000-000000000002';
const TEAM_HILL = '5eed0203-0021-4000-8000-000000000003';

/** The built-in categories of 0048_finance.sql, by their key. */
function category(number: number): string {
  return `ca7e0000-0000-4000-8000-${String(number).padStart(12, '0')}`;
}
const FOOD = category(1);
const TRANSPORT = category(2);
const ACCOMMODATION = category(3);
const MATERIALS = category(4);
const PRINTING = category(6);
const HEALTH = category(8);
const COMMUNICATIONS = category(9);
const OTHER = category(10);

/** An id of this module: `5eed0301` (the slice), the kind of row, and its number. */
function id(kind: string, number: number): string {
  return `5eed0301-${kind}-4000-8000-${String(number).padStart(12, '0')}`;
}

const SET_AT = new Date('2026-11-20T09:00:00.000Z');
const HANDED_AT = new Date('2026-11-28T16:00:00.000Z');

export const SEED_CATEGORIES_HIDDEN: readonly SeedCategoryHidden[] = [
  { seasonId: SUMMER_CAMPS, categoryId: HEALTH, createdAt: SET_AT },
];

export const SEED_BUDGETS: readonly SeedBudget[] = [
  {
    seasonId: SUMMER_CAMPS,
    currency: 'USD',
    totalMinor: 1_200_000,
    note: 'Agreed at the planning meeting of November.',
    setBy: SAM,
    setAt: SET_AT,
    createdAt: SET_AT,
  },
];

function line(categoryId: string, amountMinor: number): SeedBudgetLine {
  return {
    seasonId: SUMMER_CAMPS,
    categoryId,
    amountMinor,
    setBy: SAM,
    setAt: SET_AT,
    createdAt: SET_AT,
  };
}

export const SEED_BUDGET_LINES: readonly SeedBudgetLine[] = [
  line(FOOD, 400_000),
  line(TRANSPORT, 250_000),
  line(MATERIALS, 150_000),
];

function allocated(
  number: number,
  teamId: string | null,
  amountMinor: number,
  note?: string,
): SeedAllocation {
  return {
    id: id('0001', number),
    seasonId: SUMMER_CAMPS,
    teamId,
    amountMinor,
    currency: 'USD',
    ...(note === undefined ? {} : { note }),
    setBy: SAM,
    setAt: SET_AT,
    createdAt: SET_AT,
  };
}

export const SEED_ALLOCATIONS: readonly SeedAllocation[] = [
  allocated(1, TEAM_NORTH, 350_000, 'The largest group of children.'),
  allocated(2, TEAM_RIVERSIDE, 300_000),
  allocated(3, TEAM_HILL, 250_000),
  allocated(4, null, 200_000, 'Shared transport and the closing day.'),
];

export const SEED_ADVANCES: readonly SeedAdvance[] = [
  {
    id: id('0002', 1),
    seasonId: SUMMER_CAMPS,
    teamId: TEAM_RIVERSIDE,
    leaderId: RADU,
    amountMinor: 500_000,
    currency: 'MDL',
    handedOn: '2026-11-28',
    handedBy: SAM,
    recordedAt: HANDED_AT,
    confirmedAt: new Date('2026-11-28T18:30:00.000Z'),
  },
  {
    id: id('0002', 2),
    seasonId: SUMMER_CAMPS,
    teamId: TEAM_NORTH,
    leaderId: NADIA,
    amountMinor: 800_000,
    currency: 'MDL',
    handedOn: '2026-11-28',
    note: 'In an envelope, counted together.',
    handedBy: SAM,
    recordedAt: HANDED_AT,
  },
  {
    id: id('0002', 3),
    seasonId: SUMMER_CAMPS,
    teamId: TEAM_NORTH,
    leaderId: NADIA,
    amountMinor: 10_000,
    currency: 'EUR',
    handedOn: '2026-11-27',
    note: 'Recorded twice by mistake.',
    handedBy: SAM,
    recordedAt: new Date('2026-11-27T10:00:00.000Z'),
    voidedAt: new Date('2026-11-27T10:05:00.000Z'),
    voidedBy: SAM,
    version: 2,
  },
];

/** Expenses by their number, as the comments of the module name them. */
const ACCEPTED_FOOD = id('0003', 1);
const SUBMITTED_FUEL = id('0003', 2);
const QUERIED_STALL = id('0003', 3);
const DRAFT_PRINTING = id('0003', 4);
const RIVERSIDE_ROOMS = id('0003', 5);
const RIVERSIDE_REJECTED = id('0003', 6);
const POT_PHONES = id('0003', 7);
const CORRECTION = id('0003', 8);

function spent(
  number: number,
  teamId: string | null,
  authorId: string,
  state: NonNullable<SeedExpense['state']>,
  at: string,
  extra: Partial<SeedExpense> = {},
): SeedExpense {
  return {
    id: id('0003', number),
    seasonId: SUMMER_CAMPS,
    teamId,
    authorId,
    state,
    createdAt: new Date(at),
    updatedAt: new Date(at),
    ...extra,
  };
}

export const SEED_EXPENSES: readonly SeedExpense[] = [
  spent(1, TEAM_NORTH, NADIA, 'accepted', '2026-12-01T12:00:00.000Z', { version: 3 }),
  spent(2, TEAM_NORTH, NADIA, 'submitted', '2026-12-02T09:00:00.000Z', { version: 3 }),
  spent(3, TEAM_NORTH, NADIA, 'queried', '2026-12-03T15:00:00.000Z', { version: 3 }),
  spent(4, TEAM_NORTH, NADIA, 'draft', '2026-12-05T11:00:00.000Z'),
  spent(5, TEAM_RIVERSIDE, RADU, 'accepted', '2026-12-01T17:00:00.000Z', { version: 3 }),
  spent(6, TEAM_RIVERSIDE, RADU, 'rejected', '2026-12-02T17:00:00.000Z', { version: 3 }),
  spent(7, null, SAM, 'submitted', '2026-12-04T10:00:00.000Z', { version: 2 }),
  spent(8, TEAM_NORTH, NADIA, 'submitted', '2026-12-06T08:00:00.000Z', {
    corrects: ACCEPTED_FOOD,
    version: 2,
  }),
];

function revision(
  expenseId: string,
  number: number,
  writtenBy: string,
  at: string,
  values: Omit<SeedExpenseRevision, 'expenseId' | 'number' | 'writtenBy' | 'writtenAt'>,
): SeedExpenseRevision {
  return { expenseId, number, writtenBy, writtenAt: new Date(at), ...values };
}

export const SEED_EXPENSE_REVISIONS: readonly SeedExpenseRevision[] = [
  revision(ACCEPTED_FOOD, 1, NADIA, '2026-12-01T12:00:00.000Z', {
    amountMinor: 125_050,
    currency: 'MDL',
    spentOn: '2026-12-01',
    categoryId: FOOD,
    merchant: 'Example Market',
    document: 'fiscal_receipt',
    paidFrom: 'advance',
  }),
  revision(SUBMITTED_FUEL, 1, NADIA, '2026-12-02T09:00:00.000Z', {
    amountMinor: 80_000,
    currency: 'MDL',
    spentOn: '2026-12-02',
    categoryId: TRANSPORT,
    merchant: 'Example Fuel Station',
    document: 'invoice',
    paidFrom: 'advance',
  }),
  revision(SUBMITTED_FUEL, 2, NADIA, '2026-12-02T09:20:00.000Z', {
    amountMinor: 84_000,
    currency: 'MDL',
    spentOn: '2026-12-02',
    categoryId: TRANSPORT,
    merchant: 'Example Fuel Station',
    document: 'invoice',
    paidFrom: 'advance',
    note: 'The invoice adds the washer fluid.',
  }),
  revision(QUERIED_STALL, 1, NADIA, '2026-12-03T15:00:00.000Z', {
    amountMinor: 31_200,
    currency: 'MDL',
    spentOn: '2026-12-03',
    categoryId: MATERIALS,
    merchant: 'Example Craft Stall',
    document: 'none',
    paidFrom: 'own',
    note: 'Paper and glue bought at a market stall; no receipt was given.',
  }),
  revision(DRAFT_PRINTING, 1, NADIA, '2026-12-05T11:00:00.000Z', {
    amountMinor: 15_000,
    currency: 'MDL',
    spentOn: '2026-12-05',
    categoryId: PRINTING,
    merchant: 'Example Print Shop',
    document: 'fiscal_receipt',
    paidFrom: 'advance',
  }),
  revision(RIVERSIDE_ROOMS, 1, RADU, '2026-12-01T17:00:00.000Z', {
    amountMinor: 240_000,
    currency: 'MDL',
    spentOn: '2026-11-30',
    categoryId: ACCOMMODATION,
    merchant: 'Example Guest House',
    document: 'invoice',
    paidFrom: 'advance',
  }),
  revision(RIVERSIDE_REJECTED, 1, RADU, '2026-12-02T17:00:00.000Z', {
    amountMinor: 9_000,
    currency: 'MDL',
    spentOn: '2026-12-02',
    categoryId: OTHER,
    merchant: 'Example Kiosk',
    document: 'fiscal_receipt',
    paidFrom: 'advance',
  }),
  revision(POT_PHONES, 1, SAM, '2026-12-04T10:00:00.000Z', {
    amountMinor: 4_500,
    currency: 'USD',
    spentOn: '2026-12-04',
    categoryId: COMMUNICATIONS,
    merchant: 'Example Telecom',
    document: 'invoice',
    paidFrom: 'other',
    note: 'Prepaid cards for the team phones.',
  }),
  revision(CORRECTION, 1, NADIA, '2026-12-06T08:00:00.000Z', {
    amountMinor: -5_050,
    currency: 'MDL',
    spentOn: '2026-12-01',
    categoryId: FOOD,
    merchant: 'Example Market',
    document: 'fiscal_receipt',
    paidFrom: 'advance',
    note: 'The market gave back the money for one crate.',
  }),
];

function moved(
  number: number,
  expenseId: string,
  kind: SeedExpenseEvent['kind'],
  personId: string,
  at: string,
  note?: string,
): SeedExpenseEvent {
  return {
    id: id('0004', number),
    expenseId,
    kind,
    personId,
    at: new Date(at),
    ...(note === undefined ? {} : { note }),
  };
}

export const SEED_EXPENSE_EVENTS: readonly SeedExpenseEvent[] = [
  moved(1, ACCEPTED_FOOD, 'submitted', NADIA, '2026-12-01T12:00:00.000Z'),
  moved(2, ACCEPTED_FOOD, 'accepted', ANA, '2026-12-02T08:00:00.000Z'),
  moved(3, SUBMITTED_FUEL, 'submitted', NADIA, '2026-12-02T09:20:00.000Z'),
  moved(4, QUERIED_STALL, 'submitted', NADIA, '2026-12-03T15:00:00.000Z'),
  moved(
    5,
    QUERIED_STALL,
    'queried',
    ANA,
    '2026-12-04T09:00:00.000Z',
    'Which stall was it, and what did the paper and glue go to?',
  ),
  moved(6, RIVERSIDE_ROOMS, 'submitted', RADU, '2026-12-01T17:00:00.000Z'),
  moved(7, RIVERSIDE_ROOMS, 'accepted', ANA, '2026-12-02T08:05:00.000Z'),
  moved(8, RIVERSIDE_REJECTED, 'submitted', RADU, '2026-12-02T17:00:00.000Z'),
  moved(
    9,
    RIVERSIDE_REJECTED,
    'rejected',
    ANA,
    '2026-12-03T08:00:00.000Z',
    'Snacks for the drive home are not a team expense.',
  ),
  moved(10, POT_PHONES, 'submitted', SAM, '2026-12-04T10:00:00.000Z'),
  moved(11, CORRECTION, 'submitted', NADIA, '2026-12-06T08:00:00.000Z'),
];

/** The invented register of the market's receipt, and the link its code carries (07 §2). */
const MARKET_REGISTER = 'J403001234';
const MARKET_LINK = `https://mev.sfs.md/receipt-verifier/${MARKET_REGISTER}/1250.50/0042/01.12.2026`;

export const SEED_RECEIPT_EXTRACTIONS: readonly SeedReceiptExtraction[] = [
  {
    id: id('0005', 1),
    seasonId: SUMMER_CAMPS,
    teamId: TEAM_NORTH,
    capturedBy: NADIA,
    codeText: MARKET_LINK,
    codeFields: {
      link: MARKET_LINK,
      register: MARKET_REGISTER,
      receipt: '0042',
      amountMinor: 125_050,
      currency: 'MDL',
      spentOn: '2026-12-01',
    },
    reader: 'none',
    proposed: {},
    expenseId: ACCEPTED_FOOD,
    createdAt: new Date('2026-12-01T11:58:00.000Z'),
    joinedAt: new Date('2026-12-01T12:00:00.000Z'),
  },
  {
    id: id('0005', 2),
    seasonId: SUMMER_CAMPS,
    teamId: TEAM_NORTH,
    capturedBy: NADIA,
    codeText: 'EXAMPLE-PRINT-SHOP-CARD-0007',
    reader: 'none',
    proposed: {},
    expenseId: DRAFT_PRINTING,
    createdAt: new Date('2026-12-05T10:58:00.000Z'),
    joinedAt: new Date('2026-12-05T11:00:00.000Z'),
  },
];

export const SEED_REGISTER_MERCHANTS: readonly SeedRegisterMerchant[] = [
  {
    register: MARKET_REGISTER,
    merchant: 'Example Market',
    updatedAt: new Date('2026-12-01T12:00:00.000Z'),
  },
];

/**
 * Invented daily rates (docs/slices/P3-03.md): MDL per unit of EUR, USD and RON from 23 November to 4
 * December 2026, as the job would have stored them from the bank, and the Treasurer's correction of the euro
 * of 2 December. None is kept after 4 December, so an expense spent on the 5th takes the rate of the 4th and
 * is provisional. The values are made up near each other; they are no bank's.
 */
const RATE_DAYS = [
  '2026-11-23',
  '2026-11-24',
  '2026-11-25',
  '2026-11-26',
  '2026-11-27',
  '2026-11-28',
  '2026-11-29',
  '2026-11-30',
  '2026-12-01',
  '2026-12-02',
  '2026-12-03',
  '2026-12-04',
] as const;

/** The invented values of each day, EUR, USD and RON, in the order of `RATE_DAYS`. */
const RATE_VALUES: readonly (readonly [string, string, string])[] = [
  ['19.6215', '17.0412', '3.9461'],
  ['19.6380', '17.0558', '3.9487'],
  ['19.6102', '17.0301', '3.9433'],
  ['19.5874', '17.0127', '3.9402'],
  ['19.5990', '17.0215', '3.9418'],
  ['19.5990', '17.0215', '3.9418'],
  ['19.5990', '17.0215', '3.9418'],
  ['19.6233', '17.0490', '3.9455'],
  ['19.6411', '17.0623', '3.9479'],
  ['19.6587', '17.0745', '3.9506'],
  ['19.6302', '17.0539', '3.9461'],
  ['19.6155', '17.0388', '3.9442'],
];

/** The id of the rate of day `day` (1 to 12) and currency `currency` (1 to 3), and of the correction (99). */
function rateId(day: number, currency: number): string {
  return `f0a70000-0000-4000-8000-${String(day * 10 + currency).padStart(12, '0')}`;
}

export const SEED_FX_RATES: readonly SeedFxRate[] = [
  ...RATE_DAYS.flatMap((day, index) =>
    (['EUR', 'USD', 'RON'] as const).map((currency, column) => ({
      id: rateId(index + 1, column + 1),
      rateOn: day,
      currency,
      mdlPerUnit: RATE_VALUES[index]?.[column] ?? '1',
      source: 'bnm',
      createdAt: new Date(`${day}T11:00:05Z`),
    })),
  ),
  {
    id: rateId(99, 9),
    rateOn: '2026-12-02',
    currency: 'EUR',
    mdlPerUnit: '19.6578',
    source: 'entered',
    note: 'The list of the day was read with a wrong last digit; written as the bank’s site shows it.',
    replaces: rateId(10, 1),
    createdAt: new Date('2026-12-02T15:20:00Z'),
  },
];

/**
 * Riverside's reconciliation (docs/slices/P3-04.md): every expense of the team is decided and its advance
 * confirmed, so Radu confirmed it on 7 December, with the figures `team_ledger` counts for it (5,000.00 MDL
 * handed, 2,400.00 MDL spent from it: 2,600.00 MDL to return), and Ana, a System Admin, reviewed it the next
 * day; a Coordinator closes it. Nadia's team still waits on its expenses and its advance; Hill has no money.
 */
export const SEED_RECONCILIATIONS: readonly SeedReconciliation[] = [
  {
    teamId: TEAM_RIVERSIDE,
    seasonId: SUMMER_CAMPS,
    state: 'reviewed',
    figures: [
      { currency: 'MDL', handed: 500_000, advance: 240_000, own: 0, other: 0, balance: 260_000 },
    ],
    confirmedBy: RADU,
    confirmedAt: new Date('2026-12-07T17:00:00.000Z'),
    reviewedBy: ANA,
    reviewedAt: new Date('2026-12-08T09:30:00.000Z'),
    note: 'The returned cash was counted with the leader; it matches.',
    version: 2,
    createdAt: new Date('2026-12-07T17:00:00.000Z'),
  },
];

const DAY_MS = 86_400_000;
/** Teo, the Treasurer of the organisation (data.ts). */
const TEO = '5eed0001-0000-4000-8000-00000000000f';

/** The receipt index of a pack as the request writes it, in English, one row per photograph. */
function packManifest(
  files: readonly (readonly [name: string, day: string, merchant: string, amount: number])[],
): Record<string, unknown> {
  return {
    entries: files.map(([name]) => ({ name, key: null })),
    index: {
      name: 'Receipt index',
      columns: [
        { header: 'File', width: 60 },
        { header: 'Team', width: 20 },
        { header: 'Day', width: 12 },
        { header: 'Shop or supplier', width: 24 },
        { header: 'Amount', width: 12 },
        { header: 'Currency', width: 10 },
        { header: 'Expense number', width: 38 },
        { header: 'In the ZIP', width: 12 },
      ],
      rows: files.map(([name, day, merchant, amount]) => [
        { type: 'text', value: name },
        { type: 'text', value: 'North' },
        { type: 'date', value: day },
        { type: 'text', value: merchant },
        { type: 'number', value: amount },
        { type: 'text', value: 'MDL' },
        { type: 'text', value: ACCEPTED_FOOD },
        { type: 'text', value: 'Yes' },
      ]),
    },
    inZip: 7,
    yes: 'Yes',
    missing: 'Missing',
    separator: ',',
  };
}

/**
 * The packs of the summer camps' receipt photographs, for the day of `now` (docs/slices/P4-09.md): Teo, the
 * Treasurer, asked one of the whole season yesterday, ready, one of its photographs not found in the store;
 * Sam, the Coordinator, asked one of team North two days ago that failed. Each is kept seven days from when it
 * was asked. The seed writes no file to the store: the ready pack's download answers 404 until one is made.
 */
export function seedPackRows(now: number): SeedMoneyPack[] {
  const today = Date.UTC(
    new Date(now).getUTCFullYear(),
    new Date(now).getUTCMonth(),
    new Date(now).getUTCDate(),
  );
  const at = (days: number, hours: number): Date =>
    new Date(today - days * DAY_MS + hours * 3_600_000);
  const files = [
    ['north/2026-12-01_example-market_1250.50-mdl_1.webp', '2026-12-01', 'Example Market', 1250.5],
    [
      'north/2026-12-02_example-fuel-station_840.00-mdl_1.webp',
      '2026-12-02',
      'Example Fuel Station',
      840,
    ],
    [
      'north/2026-12-02_example-fuel-station_840.00-mdl_2.pdf',
      '2026-12-02',
      'Example Fuel Station',
      840,
    ],
  ] as const;
  const ready = '5eed0409-0001-4000-8000-000000000001';
  return [
    {
      id: ready,
      seasonId: SUMMER_CAMPS,
      askedBy: TEO,
      askedAt: at(1, 9),
      expiresAt: at(-6, 9),
      state: 'ready',
      filter: {},
      name: 'money-summer-camps-2027.zip',
      manifest: packManifest(files),
      photos: files.length,
      startedAt: at(1, 9),
      madeAt: at(1, 9),
      file: `exports/money/${ready}.zip`,
      size: 48_213,
      missing: 1,
    },
    {
      id: '5eed0409-0001-4000-8000-000000000002',
      seasonId: SUMMER_CAMPS,
      askedBy: SAM,
      askedAt: at(2, 15),
      expiresAt: at(-5, 15),
      state: 'failed',
      filter: { team: TEAM_NORTH },
      name: 'money-summer-camps-2027-north.zip',
      manifest: packManifest(files.slice(0, 2)),
      photos: 2,
      startedAt: at(2, 15),
      madeAt: at(2, 15),
      file: null,
      size: null,
      missing: null,
    },
  ];
}

export const SEED_PACKS: readonly SeedMoneyPack[] = seedPackRows(Date.now());

export const SEED_FINANCE: SeedFinance = {
  hidden: SEED_CATEGORIES_HIDDEN,
  budgets: SEED_BUDGETS,
  lines: SEED_BUDGET_LINES,
  allocations: SEED_ALLOCATIONS,
  advances: SEED_ADVANCES,
  expenses: SEED_EXPENSES,
  revisions: SEED_EXPENSE_REVISIONS,
  events: SEED_EXPENSE_EVENTS,
  extractions: SEED_RECEIPT_EXTRACTIONS,
  registers: SEED_REGISTER_MERCHANTS,
  rates: SEED_FX_RATES,
  reconciliations: SEED_RECONCILIATIONS,
  packs: SEED_PACKS,
};

/** No money: for data that leaves it out, such as a test's few rows. */
export const NO_FINANCE: SeedFinance = {
  hidden: [],
  budgets: [],
  lines: [],
  allocations: [],
  advances: [],
  expenses: [],
  revisions: [],
  events: [],
  extractions: [],
  registers: [],
  rates: [],
  reconciliations: [],
  packs: [],
};
