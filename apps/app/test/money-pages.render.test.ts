// What the money pages of the panel, and a leader's reconciliation in the portal, say of what waits
// (docs/slices/P3-01.md, P3-04.md): the next expense of the queue, no verdict on a balance before its cash is
// confirmed, a question counted apart from what waits for a reviewer, one name for each state, and the lines of a
// row on a phone. What is read is given by the test; the pages are drawn with the container API. Every name is
// invented.
import { readFileSync } from 'node:fs';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';
import type { ExpenseRow, ExpenseState } from '@platform/season/finance/expenses';
import type { TeamLedger } from '@platform/season/finance/reconciliation';
import type { Figures } from '@platform/season/finance/summary';

import type * as Actions from '../src/components/finance/closing/actions.ts';
import type * as Closing from '../src/components/finance/closing/load.ts';
import type * as Load from '../src/components/finance/load.ts';
import type * as Rates from '../src/components/finance/rates/load.ts';
import { dayShort } from '../src/components/finance/words.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import type * as Staff from '../src/staff.ts';
import AdvancesPage from '../src/pages/admin/money/advances.astro';
import ExpensesPage from '../src/pages/admin/money/expenses/index.astro';
import OverviewPage from '../src/pages/admin/money/index.astro';
import ReconciliationsPage from '../src/pages/admin/money/reconciliation/index.astro';
import ReviewExpensePage from '../src/pages/admin/money/review/[expense].astro';
import ReviewPage from '../src/pages/admin/money/review/index.astro';
import SummaryPage from '../src/pages/admin/money/summary.astro';
import OwnReconciliationPage from '../src/pages/portal/money/[team]/reconciliation.astro';
import { loadSettings } from '../src/settings.ts';

const APP_ORIGIN = 'https://app.example.org';
const NORTH = '5eed0003-0000-4000-8000-000000000001';
const RIVERSIDE = '5eed0003-0000-4000-8000-000000000002';
const LEADER = '5eed0001-0000-4000-8000-000000000001';
const FOOD = 'ca7e0000-0000-4000-8000-000000000001';
const SEASON = {
  id: '5eed0002-0000-4000-8000-000000000001',
  slug: 'example-season',
  name: { en: 'Example Season' },
  state: 'registration_open' as const,
  featured: true,
};
const CHOICE = { seasons: [SEASON], season: SEASON };
const TEAMS = [
  { id: NORTH, name: 'Example North' },
  { id: RIVERSIDE, name: 'Example Riverside' },
];
const NAMES = new Map([
  [LEADER, { id: LEADER, givenName: 'Nadia', familyName: 'Example', leads: NORTH }],
]);
const CATEGORIES = [
  {
    id: FOOD,
    key: null,
    name: { en: 'Food' },
    position: 1,
    archived: false,
    hidden: false,
    version: 1,
  },
];
const BUDGET = {
  budget: {
    season: SEASON.id,
    currency: 'USD' as const,
    totalMinor: 1_200_000,
    note: null,
    reason: null,
    setBy: LEADER,
    setAt: new Date('2027-01-10T10:00:00Z'),
    version: 1,
  },
  lines: [
    {
      category: FOOD,
      amountMinor: 400_000,
      setBy: LEADER,
      setAt: new Date('2027-01-10T10:00:00Z'),
      version: 1,
    },
  ],
  allocations: [],
  allocatedMinor: 0,
  linedMinor: 400_000,
};

const expenseId = (number: number): string =>
  `5eed0004-0000-4000-8000-${String(number).padStart(12, '0')}`;

function expense(number: number, state: ExpenseState, amountMinor: number): ExpenseRow {
  return {
    id: expenseId(number),
    season: SEASON.id,
    team: NORTH,
    author: LEADER,
    state,
    corrects: null,
    enteredByTreasurer: false,
    version: 1,
    createdAt: new Date('2027-07-02T10:00:00Z'),
    updatedAt: new Date('2027-07-02T10:00:00Z'),
    current: {
      number: 1,
      money: { amountMinor, currency: 'USD' },
      spentOn: '2027-07-02',
      category: FOOD,
      merchant: 'Example Shop',
      document: 'invoice',
      paidFrom: 'advance',
      note: null,
      writtenBy: LEADER,
      writtenAt: new Date('2027-07-02T10:00:00Z'),
    },
  };
}

/** The figures of a team that has spent `amounts` in each state, in the budget's currency. */
function figures(team: string | null, amounts: Partial<Record<ExpenseState, number>>): Figures {
  return {
    team,
    allocationMinor: 100_000,
    advances: [],
    unconfirmed: 0,
    flagged: 0,
    spending: (Object.entries(amounts) as [ExpenseState, number][]).map(([state, amountMinor]) => ({
      state,
      count: 1,
      unrated: 0,
      money: { amountMinor, currency: 'USD' },
      base: { amountMinor, currency: 'USD' },
    })),
  };
}

const WAITS: TeamLedger = {
  team: NORTH,
  live: [{ currency: 'MDL', handed: 0, advance: 125_050, own: 0, other: 0, balance: -125_050 }],
  pending: 5,
  waiting: [{ currency: 'MDL', cash: 800_000, expenses: 125_150 }],
  reconciliation: null,
};
const DECIDED: TeamLedger = {
  team: RIVERSIDE,
  live: [{ currency: 'MDL', handed: 0, advance: 125_050, own: 0, other: 0, balance: -125_050 }],
  pending: 0,
  waiting: [],
  reconciliation: null,
};

/** What the loaders give: a question open or not, where the expense stands, and what waits after a decision. */
const given = vi.hoisted(() => ({
  asked: true,
  place: true,
  reviews: true,
  next: undefined as string | undefined,
  /** The team each loader of the queue was asked for. */
  teams: [] as (string | undefined)[],
}));

// A post is taken as decided: what the rule and the database do with it has its own tests.
vi.mock('../src/staff.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Staff>()),
  asStaffHolding: (
    _pool: unknown,
    _actor: unknown,
    _permission: unknown,
    _holds: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => work({}),
}));
vi.mock('../src/components/finance/closing/actions.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Actions>()),
  performReviewDecision: () => Promise.resolve('review.accepted'),
}));

const overview = (): Load.OverviewPage => ({
  ...CHOICE,
  teams: TEAMS,
  budget: BUDGET,
  figures: {
    teams: [
      figures(NORTH, {
        accepted: 21_406,
        submitted: 9_124,
        ...(given.asked && { queried: 1_829 }),
      }),
      figures(RIVERSIDE, {}),
    ],
    pot: figures(null, {}),
  },
});

vi.mock('../src/components/finance/load.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Load>()),
  leaderRequest: () =>
    Promise.resolve({ actor: director(), person: LEADER, locale: 'en', t: translator('en') }),
  loadOverviewPage: () => Promise.resolve(overview()),
  loadExpensesPage: (): Promise<Load.ExpensesPage> =>
    Promise.resolve({
      ...CHOICE,
      teams: TEAMS,
      categories: CATEGORIES,
      names: NAMES,
      rows: [
        expense(1, 'accepted', 21_406),
        expense(2, 'submitted', 9_124),
        ...(given.asked ? [expense(3, 'queried', 1_829)] : []),
      ],
      totals: [],
      canEnter: false,
    }),
  loadAdvancesPage: (): Promise<Load.AdvancesPage> =>
    Promise.resolve({
      ...CHOICE,
      teams: TEAMS,
      names: NAMES,
      canRecord: false,
      advances: [
        {
          id: expenseId(9),
          team: NORTH,
          leader: LEADER,
          amountMinor: 800_000,
          currency: 'MDL',
          handedOn: '2027-07-01',
          note: 'Example: in an envelope',
          handedBy: LEADER,
          recordedAt: new Date('2027-07-01T10:00:00Z'),
          confirmedAt: null,
          voidedAt: null,
          voidedBy: null,
          version: 1,
        },
      ],
    }),
}));

vi.mock('../src/components/finance/rates/load.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Rates>()),
  loadShownAmounts: (
    _pool: unknown,
    _actor: unknown,
    rows: readonly ExpenseRow[],
  ): Promise<unknown> =>
    Promise.resolve({
      currency: 'USD',
      at: undefined,
      byExpense: new Map(
        rows.map((row) => [
          row.id,
          { shown: { money: row.current.money, provisional: false, source: 'same' } },
        ]),
      ),
    }),
}));

vi.mock('../src/components/finance/closing/load.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Closing>()),
  decidedText: () => Promise.resolve(undefined),
  loadReviewQueue: (): Promise<Closing.ReviewQueuePage> =>
    Promise.resolve({
      ...CHOICE,
      teams: TEAMS,
      categories: CATEGORIES,
      names: NAMES,
      queue: ['Example Shop', null].map((merchant, index) => ({
        id: expenseId(index + 1),
        team: NORTH,
        author: LEADER,
        version: 1,
        amountMinor: 9_124,
        currency: 'USD',
        spentOn: '2027-07-02',
        category: FOOD,
        merchant,
        document: 'invoice',
        paidFrom: 'advance',
        waitingSince: new Date('2027-07-03T10:00:00Z'),
        answered: false,
        corrects: null,
      })),
    }),
  nextWaiting: (_pool: unknown, _actor: unknown, _decided: string, team?: string) => {
    given.teams.push(team);
    return Promise.resolve(given.next);
  },
  loadReviewExpense: (
    _pool: unknown,
    _actor: unknown,
    _id: string,
    team?: string,
  ): Promise<Closing.ReviewExpensePage> => {
    given.teams.push(team);
    return Promise.resolve({
      expense: { ...expense(2, 'submitted', 9_124), revisions: [], events: [], corrections: [] },
      season: SEASON,
      teams: TEAMS,
      categories: CATEGORIES,
      names: NAMES,
      choices: { revise: false, submit: false, answer: false, correct: false },
      receipts: { photos: [], capture: null },
      reviews: given.reviews,
      place: given.place
        ? { number: 2, total: 3, previous: expenseId(1), next: expenseId(3) }
        : undefined,
      next: given.next,
    });
  },
  loadPortalReconciliation: (): Promise<Closing.PortalReconciliationPage> =>
    Promise.resolve({
      team: { id: NORTH, name: 'Example North' },
      season: SEASON,
      ledger: WAITS,
      figures: { ...figures(NORTH, { draft: 1, submitted: 1, queried: 1 }), unconfirmed: 1 },
      names: NAMES,
      canConfirm: false,
    }),
  loadReconciliations: (): Promise<Closing.ReconciliationsPage> =>
    Promise.resolve({
      ...CHOICE,
      teams: TEAMS,
      ledgers: [WAITS, DECIDED],
      figures: undefined,
      names: NAMES,
      closing: undefined,
      canCloseSeason: false,
    }),
  loadSummary: (): Promise<Closing.SummaryPage> =>
    Promise.resolve({
      ...overview(),
      categories: CATEGORIES,
      spending: [
        {
          category: FOOD,
          currency: 'USD',
          acceptedMinor: 21_406,
          submittedMinor: 9_124,
          queriedMinor: given.asked ? 1_829 : 0,
          count: 3,
          unrated: 0,
        },
      ],
      ledgers: [WAITS, DECIDED],
      income: [
        { state: 'pending', currency: 'EUR', amountMinor: 20_000, count: 2 },
        { state: 'paid', currency: 'EUR', amountMinor: 10_000, count: 1 },
      ],
      closing: undefined,
    }),
}));

/** Every setting of `app` with invented values. */
const FULL: Readonly<Record<string, string>> = {
  APP_ORIGIN,
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
};

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example_reader',
  verifiedEmail: undefined,
};

function director(): Actor {
  const who = PERSONAS.find((each) => each.name === 'director');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no director');
  return actor;
}

type Page = Parameters<Awaited<ReturnType<typeof AstroContainer.create>>['renderToString']>[0];

/** The page's own part, without the frame. */
async function drawn(
  page: Page,
  path: string,
  params: Record<string, string> = {},
): Promise<string> {
  return (await answered(page, path, params)).markup;
}

/** The page's own part, and the address it leads to instead when a post was taken. */
async function answered(
  page: Page,
  path: string,
  params: Record<string, string>,
  posted?: Record<string, string>,
): Promise<{ markup: string; to: string | undefined }> {
  const actor = director();
  const container = await AstroContainer.create();
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: { session: SESSION, person: actor.person, actor, decision: undefined },
    services: () => ({ pool: undefined }) as unknown as AppServices,
  };
  const form = new URLSearchParams(posted).toString();
  const body = await container.renderToString(page, {
    request: new Request(new URL(path, APP_ORIGIN), {
      headers: {
        'accept-language': 'en',
        ...(posted !== undefined && {
          'content-type': 'application/x-www-form-urlencoded',
          'content-length': String(form.length),
        }),
      },
      ...(posted !== undefined && { method: 'POST', body: form }),
    }),
    params,
    locals,
  });
  return { markup: /<main\b[\s\S]*<\/main>/.exec(body)?.[0] ?? '', to: locals.seeOther };
}

/** What a drawn part says, its tags taken out and its blanks folded. */
const said = (markup: string): string =>
  markup
    .replaceAll(/<[^>]*>/g, ' ')
    .replaceAll(/[\s\u00a0]+/g, ' ')
    .trim();

/** The names of the columns of the table that `caption` names. */
const columnsOf = (markup: string, caption: string): string[] => {
  const table = [...markup.matchAll(/<table\b[\s\S]*?<\/table>/g)]
    .map((found) => found[0])
    .find((each) => said(/<caption[\s\S]*?<\/caption>/.exec(each)?.[0] ?? '').startsWith(caption));
  return [...(table ?? '').matchAll(/<th scope="col"[\s\S]*?<\/th>/g)].map((found) =>
    said(found[0]),
  );
};

/** The rows of the first table of a page. */
const rowsOf = (markup: string): string[] =>
  [...(/<tbody[\s\S]*?<\/tbody>/.exec(markup)?.[0] ?? '').matchAll(/<tr\b[\s\S]*?<\/tr>/g)].map(
    (found) => found[0],
  );

beforeEach(() => {
  Object.assign(given, {
    asked: true,
    place: true,
    reviews: true,
    next: expenseId(3),
    teams: [],
  });
});

describe('an expense of the review queue', () => {
  const path = `/admin/money/review/${expenseId(2)}`;
  const places = (markup: string): string[] =>
    [...markup.matchAll(/href="\/admin\/money\/review\/([0-9a-f-]+)[^"]*"/g)].map(
      (found) => found[1] ?? '',
    );

  test('leads to the one before it and to the one after it, and says its place', async () => {
    const markup = await drawn(ReviewExpensePage, path, { expense: expenseId(2) });
    const head = /<nav[^>]*class="fi-place"[\s\S]*?<\/nav>/.exec(markup)?.[0] ?? '';
    expect(said(head)).toBe('Previous 2 of 3 Next');
    expect(places(head)).toEqual([expenseId(1), expenseId(3)]);
  });

  test('decided meanwhile it has no place, and leads on to the one after it', async () => {
    Object.assign(given, { place: false, reviews: false });
    const markup = await drawn(ReviewExpensePage, path, { expense: expenseId(2) });
    const head = /<nav[^>]*class="fi-place"[\s\S]*?<\/nav>/.exec(markup)?.[0] ?? '';
    expect([said(head), places(head)]).toEqual(['Next', [expenseId(3)]]);
  });

  test('opened from the list of one team it stays in that team, a decision included', async () => {
    const params = { expense: expenseId(2) };
    const markup = await drawn(ReviewExpensePage, `${path}?team=${NORTH}`, params);
    const head = /<nav[^>]*class="fi-place"[\s\S]*?<\/nav>/.exec(markup)?.[0] ?? '';
    expect([...head.matchAll(/href="([^"]*)"/g)].map((found) => found[1])).toEqual([
      `/admin/money/review/${expenseId(1)}?team=${NORTH}`,
      `/admin/money/review/${expenseId(3)}?team=${NORTH}`,
    ]);
    expect(markup).toContain(`action="${path}?team=${NORTH}"`);

    const decision = { decision: 'accepted', expected: '1' };
    const { to } = await answered(ReviewExpensePage, `${path}?team=${NORTH}`, params, decision);
    expect(to).toBe(
      `/admin/money/review/${expenseId(3)}?team=${NORTH}&done=review.accepted&of=${expenseId(2)}`,
    );
    // The last of the team leads back to the whole list, where what other teams have waiting is seen.
    given.next = undefined;
    const last = await answered(ReviewExpensePage, `${path}?team=${NORTH}`, params, decision);
    expect(last.to).toBe(`/admin/money/review?done=review.accepted&of=${expenseId(2)}`);
    expect(given.teams).toEqual([NORTH, NORTH, NORTH]);
  });

  test('alone in the queue it leads to none', async () => {
    Object.assign(given, { place: false, next: undefined });
    const markup = await drawn(ReviewExpensePage, path, { expense: expenseId(2) });
    expect(markup).toContain('Accept');
    expect(markup).not.toContain('fi-place');
  });
});

describe('the list of the review queue', () => {
  const ways = (markup: string): string[] =>
    rowsOf(markup).map((row) => /<a href="([^"]*)"/.exec(row)?.[1] ?? '');

  test('narrowed to a team, opens each expense in that team', async () => {
    const whole = [1, 2].map((number) => `/admin/money/review/${expenseId(number)}`);
    expect(ways(await drawn(ReviewPage, '/admin/money/review'))).toEqual(whole);
    expect(ways(await drawn(ReviewPage, `/admin/money/review?team=${NORTH}`))).toEqual(
      whole.map((path) => `${path}?team=${NORTH}`),
    );
  });

  test('asked for a team with nothing waiting, shows what waits instead of saying that nothing does', async () => {
    const markup = await drawn(ReviewPage, `/admin/money/review?team=${RIVERSIDE}`);
    expect(rowsOf(markup)).toHaveLength(2);
    expect(markup).not.toContain('Nothing is waiting for you');
  });
});

test('the reconciliations say who owes whom only of a team with nothing waiting', async () => {
  const [waits, decided] = rowsOf(
    await drawn(ReconciliationsPage, '/admin/money/reconciliation'),
  ).map(said);
  expect(waits).toContain('Handed, not yet confirmed: MDL 8,000.00');
  expect(waits).toContain('If confirmed and accepted: MDL 5,498.00 to return');
  expect(waits).not.toMatch(/Owed to the leader|Cash to return/);
  expect(decided).toContain('Owed to the leader: MDL 1,250.50');
});

test('a leader reads what they return on its condition, and who has to act on what waits', async () => {
  const page = said(
    await drawn(OwnReconciliationPage, `/portal/money/${NORTH}/reconciliation`, { team: NORTH }),
  );
  expect(page).toContain('If confirmed and accepted, you return MDL 5,498.00');
  expect(page).not.toMatch(/You are owed|Only accepted expenses/);
  // The first three are the leader's; the last names who it waits for, or it reads as a fourth thing to do.
  expect(page).toContain(
    'Drafts to send 1 Questions to answer 1 Cash to confirm 1 To review (Treasurer) 1',
  );
});

describe('a question is counted apart from what waits for a reviewer', () => {
  test('on the overview, with what "Left" counts behind its "i"', async () => {
    const markup = await drawn(OverviewPage, '/admin/money');
    const parts = /<dl class="fi-spent-parts"[\s\S]*?<\/dl>/.exec(markup)?.[0] ?? '';
    expect(said(parts)).toBe(
      'Accepted $214.06 To review $91.24 Question asked $18.29 Left $11,676.41 If everything waiting is accepted.',
    );
    expect(parts).toMatch(/<summary[^>]*aria-label="Help: Left"/);
    expect(columnsOf(markup, 'Each team and the season pot, in USD')).toEqual([
      'Team',
      'Allocation',
      'Cash advances',
      'Accepted',
      'To review',
      'Question asked',
      'Left',
    ]);
  });

  test('on the list of the expenses, in the words of a row', async () => {
    const markup = await drawn(ExpensesPage, '/admin/money/expenses');
    expect(said(/<p class="fi-total"[\s\S]*?<\/p>/.exec(markup)?.[0] ?? '')).toBe(
      'Accepted $214.06 To review $91.24 Question asked $18.29',
    );
    expect(rowsOf(markup).map((row) => /To review|Question asked/.exec(said(row))?.[0])).toEqual([
      undefined,
      'To review',
      'Question asked',
    ]);
  });

  test('on the summary, by team and by category', async () => {
    const markup = await drawn(SummaryPage, '/admin/money/summary');
    expect(columnsOf(markup, 'Each team and the season pot')).toEqual([
      'Team',
      'Allocation',
      'Accepted',
      'To review',
      'Question asked',
      'Left',
      'Reconciliation',
    ]);
    expect(columnsOf(markup, 'By category')).toEqual([
      'Category',
      'Budget',
      'Accepted',
      'To review',
      'Question asked',
    ]);
    expect(said(markup)).toContain('Food $4,000.00 $214.06 $91.24 $18.29');
  });

  test('and is not named in a season without one', async () => {
    given.asked = false;
    expect(await drawn(ExpensesPage, '/admin/money/expenses')).not.toMatch(
      /<strong>\$18\.29|Question asked <strong>/,
    );
    const summary = await drawn(SummaryPage, '/admin/money/summary');
    expect(columnsOf(summary, 'By category')).not.toContain('Question asked');
    expect(columnsOf(await drawn(OverviewPage, '/admin/money'), 'Each team')).not.toContain(
      'Question asked',
    );
  });
});

test('a contribution has on the summary the names its own page gives it', async () => {
  const markup = await drawn(SummaryPage, '/admin/money/summary');
  const section = markup.slice(markup.indexOf('id="contributions"'));
  expect(rowsOf(section).map(said)).toEqual(['Not paid 2 €200.00', 'Paid 1 €100.00']);
});

describe('a row on a phone', () => {
  /** A day as a list writes it, its year only when it is not this one. */
  const day = (each: string): string => said(dayShort('en', each));

  /** The cells a phone draws under the name of a row, and whether each stands at the end of its line. */
  const cellsOf = (row: string): [string, boolean][] =>
    [...row.matchAll(/<td\b[^>]*class="([^"]*)"[^>]*>([\s\S]*?)<\/td>/g)]
      .filter((found) => / pk-td--sub\b/.test(found[1] ?? ''))
      .map((found) => [
        said((found[2] ?? '').replaceAll(/<span class="[^"]*fi-wide[^"]*"[\s\S]*?<\/span>/g, '')),
        / fi-end\b/.test(found[1] ?? ''),
      ]);

  test('of the review queue has the team, then the category with the day at the end', async () => {
    const markup = await drawn(ReviewPage, '/admin/money/review');
    const [shop, unnamed] = rowsOf(markup).map(cellsOf);
    expect(shop).toEqual([
      ['Example North', false],
      ['Food', false],
      [day('2027-07-02'), true],
    ]);
    // Without a shop the row is named by its category, and the day stands in the category's place.
    expect(unnamed).toEqual([
      ['Example North', false],
      [day('2027-07-02'), false],
    ]);
  });

  test('of the expenses has the state at the end of the first line, and no point between two values', async () => {
    const markup = await drawn(ExpensesPage, '/admin/money/expenses');
    expect(cellsOf(rowsOf(markup)[1] ?? '')).toEqual([
      ['Example North', false],
      ['Food', false],
      [day('2027-07-02'), true],
      ['To review', true],
    ]);
  });

  test('of the advances has the note on its own line', async () => {
    const markup = await drawn(AdvancesPage, '/admin/money/advances');
    expect(cellsOf(rowsOf(markup)[0] ?? '')).toEqual([
      [`${day('2027-07-01')} Example: in an envelope`, false],
      ['Not yet confirmed', true],
    ]);
  });

  test('the three lists take the sheet that lays those lines out and draws no point', async () => {
    for (const [page, path] of [
      [ReviewPage, '/admin/money/review'],
      [ExpensesPage, '/admin/money/expenses'],
      [AdvancesPage, '/admin/money/advances'],
    ] as const) {
      expect(await drawn(page, path)).toMatch(/<div class="pk-table-wrap[^"]* fi-rows\b/);
    }
    const sheet = readFileSync(
      new URL('../src/components/finance/finance.css', import.meta.url),
      'utf8',
    );
    expect(sheet.replaceAll(/\s+/g, ' ')).toMatch(
      /\.fi-rows \.pk-table \.pk-td\.pk-cell\.pk-td--sub[^{]*::after \{ content: none; \}/,
    );
  });
});
