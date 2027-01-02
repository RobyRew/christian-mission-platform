// The money of a team as its leader reads it (docs/slices/P1-23.md, section 4; docs/slices/P1-22.md, 3.13; FIN-02, FIN-03,
// FIN-05, FIN-11): what they hold, what waits for them, the sum that closes the team and its confirmation, at which address
// it stands for whom, and what the addresses it had do now. The readers of the database are stood in for by
// ./support/leader-world.ts; the pages are drawn with the container API. Every name is invented. The money of the season
// has its own file (money-overview.render.test.ts), and so have the expenses (expenses.render.test.ts).
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { FinanceError } from '@platform/season/finance/errors';
import type * as Advances from '@platform/season/finance/advances';
import type * as Budget from '@platform/season/finance/budget';
import type * as Categories from '@platform/season/finance/categories';
import type * as Expenses from '@platform/season/finance/expenses';
import type * as MoneyOf from '@platform/season/finance/money';
import type * as Ledgers from '@platform/season/finance/reconciliation';
import type * as Summary from '@platform/season/finance/summary';

import type * as Actions from '../src/components/finance/actions.ts';
import { performTeamAction } from '../src/components/finance/actions.ts';
import type * as Closing from '../src/components/finance/closing/actions.ts';
import { performConfirm } from '../src/components/finance/closing/actions.ts';
import type * as Load from '../src/components/finance/load.ts';
import Money from '../src/pages/money/index.astro';
import TeamPage from '../src/pages/money/teams/[team].astro';
import OldTeam from '../src/pages/portal/money/[team]/index.astro';
import OldClose from '../src/pages/portal/money/[team]/reconciliation.astro';
import OldMoney from '../src/pages/portal/money/index.astro';
import type * as PersonOf from '../src/portal/person.ts';
import {
  afterTheCamp,
  duringTheCamp,
  handed,
  HELPER,
  type LeaderWorld,
  NAMES_HERE,
  OTHER_TEAM,
  RUT,
  SAM,
  spentOn,
  TEAM,
} from './support/leader-world.ts';
import { heldOf, ledgerOf, line, SEASON } from './support/money-world.ts';
import { wordsOf } from './support/queue-world.ts';
import { DIRECTOR, LEADER, personOf, shellLocals, type Someone } from './support/shell-world.ts';

const world = vi.hoisted((): { now: unknown; who: unknown; leads: string[] } => ({
  now: undefined,
  who: undefined,
  leads: [],
}));
const has = (): LeaderWorld => world.now as LeaderWorld;

vi.mock('../src/portal/person.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof PersonOf>()),
  portalPerson: () => Promise.resolve({ ...personOf(world.who as Someone), leads: world.leads }),
}));
vi.mock('../src/components/finance/load.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Load>()),
  loadPortalTeams: () =>
    Promise.resolve(has().teams.map((each) => ({ ...each, asks: { confirm: 0, answer: 0 } }))),
  teamInReach: (_client: unknown, _permission: unknown, id: string) => {
    const found = has().teams.find((each) => each.team.id === id);
    return found === undefined
      ? Promise.reject(new FinanceError('not_found'))
      : Promise.resolve(found);
  },
}));
vi.mock('../src/components/finance/actions.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Actions>()),
  performTeamAction: vi.fn(),
}));
vi.mock('../src/components/finance/closing/actions.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Closing>()),
  performConfirm: vi.fn(),
}));
vi.mock('@platform/season/finance/advances', async (importOriginal) => ({
  ...(await importOriginal<typeof Advances>()),
  listAdvances: () => Promise.resolve(has().advances),
}));
vi.mock('@platform/season/finance/budget', async (importOriginal) => ({
  ...(await importOriginal<typeof Budget>()),
  readBudget: () =>
    Promise.resolve({
      allocations: has().currency === null ? [] : [{ team: TEAM.id, currency: has().currency }],
    }),
}));
vi.mock('@platform/season/finance/categories', async (importOriginal) => ({
  ...(await importOriginal<typeof Categories>()),
  listCategories: async () => (await import('./support/money-world.ts')).KINDS,
}));
vi.mock('@platform/season/finance/expenses', async (importOriginal) => ({
  ...(await importOriginal<typeof Expenses>()),
  listExpenses: () => Promise.resolve(has().expenses),
  readExpense: async (_client: unknown, id: string) =>
    (await import('./support/leader-world.ts')).askedOf(id),
}));
vi.mock('@platform/season/finance/money', async (importOriginal) => ({
  ...(await importOriginal<typeof MoneyOf>()),
  moneyNames: () => Promise.resolve(has().names),
  readSeasonSpan: () => Promise.resolve({ startsOn: '2027-08-01', endsOn: has().endsOn }),
}));
vi.mock('@platform/season/finance/reconciliation', async (importOriginal) => ({
  ...(await importOriginal<typeof Ledgers>()),
  readLedger: () => Promise.resolve(has().ledger),
}));
vi.mock('@platform/season/finance/summary', async (importOriginal) => ({
  ...(await importOriginal<typeof Summary>()),
  readFigures: () =>
    Promise.resolve({
      teams: [
        {
          team: TEAM.id,
          allocationMinor: null,
          advances: [],
          unconfirmed: has().advances.filter((each) => each.confirmedAt === null).length,
          spending: [],
          flagged: 0,
          ...has().figures,
        },
      ],
    }),
}));

const ORIGIN = 'https://app.example.org';
const OLD = `/portal/money/${TEAM.id}`;
const DURING = '2027-08-04';
const AFTER = '2027-08-17';

interface Asked {
  who?: Someone;
  day?: string;
  form?: Readonly<Record<string, string>>;
}

interface Drawn {
  main: string;
  words: string;
  status: number;
  led: string | undefined;
}

async function draw(
  page: unknown,
  path: string,
  now: LeaderWorld,
  { who = LEADER, day = DURING, form }: Asked = {},
): Promise<Drawn> {
  vi.useFakeTimers({ now: new Date(`${day}T09:20:00Z`), toFake: ['Date'] });
  world.now = now;
  world.who = who;
  const locals = shellLocals(who);
  const body = form === undefined ? undefined : new URLSearchParams(form).toString();
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page as never, {
    request: new Request(
      new URL(path, ORIGIN),
      body === undefined
        ? undefined
        : {
            method: 'POST',
            body,
            headers: {
              'content-type': 'application/x-www-form-urlencoded',
              'content-length': String(Buffer.byteLength(body)),
              origin: ORIGIN,
            },
          },
    ),
    params: path.includes(TEAM.id) ? { team: TEAM.id } : {},
    locals,
    partial: false,
  });
  const main = /<main\b[\s\S]*<\/main>/.exec(await response.text())?.[0] ?? '';
  // The state of a step is hidden words after its name.
  const words = wordsOf(main).replaceAll(' :', ':');
  return { main, words, status: response.status, led: locals.seeOther };
}

/** The addresses of the links in `markup` whose words are `words`. */
const linksOf = (markup: string, words: string): string[] =>
  [...markup.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)]
    .filter((each) => wordsOf(each[2] ?? '') === words)
    .map((each) => (each[1] ?? '').replaceAll('&#38;', '&').replaceAll('&amp;', '&'));
/** The buttons and links in the colour of the main action, by their words; the one tile of the receipt among them. */
const orange = (markup: string): string[] => [
  ...[...markup.matchAll(/<(a|button)\b[^>]*pk-button--primary[^>]*>([\s\S]*?)<\/\1>/g)].map(
    (each) => wordsOf(each[2] ?? ''),
  ),
  ...(markup.includes('class="pe-drop"') ? ['Add a receipt'] : []),
];

/** 5,000 lei nobody confirmed beside 3,000 that were, and 1,000 recorded by mistake. */
const unconfirmed = (leader: string = RUT): LeaderWorld =>
  duringTheCamp({
    advances: [
      handed(1, { amountMinor: 300_000 }),
      handed(2, { amountMinor: 500_000, handedOn: DURING, confirmedAt: null, leader }),
      handed(3, {
        amountMinor: 100_000,
        handedOn: '2027-07-30',
        confirmedAt: null,
        voidedAt: new Date('2027-07-31T09:00:00Z'),
        voidedBy: SAM,
      }),
    ],
    ledger: ledgerOf(TEAM.id, {
      live: [line({ handed: 300_000, advance: 35_000, balance: 265_000 })],
      pending: 4,
      waiting: [{ currency: 'MDL', cash: 500_000, expenses: 90_050 }],
    }),
  });
const CLOSED_LINE = line({ handed: 1_200_000, advance: 1_006_450, own: 15_000, balance: 178_550 });
const heldAs = (...asked: Parameters<typeof heldOf>): LeaderWorld => {
  const [state, more] = asked;
  return afterTheCamp({
    ledger: ledgerOf(TEAM.id, {
      live: [CLOSED_LINE],
      reconciliation: heldOf(state, {
        team: TEAM.id,
        figures: [CLOSED_LINE],
        confirmedBy: RUT,
        ...more,
      }),
    }),
  });
};

beforeEach(() => {
  world.leads = [TEAM.id];
  vi.mocked(performTeamAction).mockReset();
  vi.mocked(performConfirm).mockReset();
});

describe('what a leader holds', () => {
  test('is the cash they confirmed less every expense paid from it, and under it where each part comes from', async () => {
    const { words, main, status } = await draw(Money, '/money', duringTheCamp());
    expect(status).toBe(200);
    expect(words).toMatch(/^Money /);
    expect(words).toContain('Livada Veche You hold 6,749.50 MDL');
    expect(words).toContain('Handed to you By Sam on 28 July 8,000.00');
    // The rejected expense is in no sum; the draft is, since the money left the envelope.
    expect(words).toContain('4 expenses paid from it 1 not sent yet −1,250.50');
    expect(words).toContain('Planned for the team $137.82 spent of $3,500.00');
    expect(orange(main)).toEqual(['Add a receipt']);
  });

  test('has no cash in it that nobody confirmed: that waits first, and what it would come to is apart', async () => {
    const { words, main } = await draw(Money, '/money', unconfirmed());
    expect(words).not.toContain('You hold');
    expect(words).toContain('Livada Veche Waiting for you Sam handed you 5,000.00 MDL');
    expect(words).toContain('Today, 4 August. Count it, then confirm. I have it');
    expect(words).toContain('Handed over today By Sam, not confirmed 5,000.00');
    expect(words).toContain('If confirmed, you hold 6,749.50 MDL');
    expect(main).toContain('mo-verdict--if');
    expect(main).toMatch(/<form[^>]*action="\/portal\/money\/[^"]*"/);
    expect(main).toMatch(/name="action" value="advance.confirm"/);
    expect(main).toMatch(new RegExp(`name="advance" value="${handed(2).id}"`));
    // The receipt gives its colour to the cash.
    expect(orange(main)).toEqual(['I have it']);
  });

  test('lets nobody confirm the cash of another leader of the team', async () => {
    const { words, main } = await draw(Money, '/money', unconfirmed(HELPER));
    expect(words).not.toContain('I have it');
    expect(main).not.toContain('advance.confirm');
    expect(words).toContain('Cash handed to Radu By Sam, not confirmed 5,000.00');
  });

  test('says what waits for the leader: a question in its own words, and what was not sent', async () => {
    const { words } = await draw(Money, '/money', duringTheCamp());
    expect(words).toContain(
      'Waiting for you “What was the glue for?” Teo, about Magazin la Livadă Papetăria Mică is not sent 150.00 MDL',
    );
    expect(words).toContain('Tuesday 3 August Magazin la Livadă Teo asks you something 312.00');
  });

  test('is said below nothing when more was paid than handed over', async () => {
    const { words } = await draw(
      Money,
      '/money',
      duringTheCamp({ advances: [handed(1, { amountMinor: 100_000 })] }),
    );
    expect(words).toContain('You hold 0.00 MDL');
    expect(words).toContain('Spent beyond the cash confirmed: 250.50 MDL');
  });

  test('shows a dozen expenses and leads to all of them', async () => {
    const many = Array.from({ length: 15 }, (_, index) =>
      spentOn(index + 1, '2027-08-03', 'accepted', 1000),
    );
    const some = await draw(Money, '/money', duringTheCamp({ expenses: many }));
    const count = (markup: string): number => markup.match(/fi-days-name/g)?.length ?? 0;
    expect(count(some.main)).toBe(12);
    const [all] = linksOf(some.main, 'Show all 15');
    expect(all).toBe('/money?all=yes#expenses');
    const whole = await draw(Money, '/money?all=yes', duringTheCamp({ expenses: many }));
    expect(count(whole.main)).toBe(15);
    expect(whole.words).not.toContain('Show all');
  });

  test('lists a dozen expenses that wait for the leader and leads to all of them', async () => {
    const many = Array.from({ length: 15 }, (_, index) =>
      spentOn(index + 1, '2027-08-03', 'draft', 1000),
    );
    const count = (markup: string): number => markup.match(/lm-wait-title/g)?.length ?? 0;
    const some = await draw(Money, '/money', duringTheCamp({ expenses: many }));
    expect(count(some.main)).toBe(12);
    expect(linksOf(some.main, 'Show all 15')).toContain('/money?all=yes#waiting');
    const whole = await draw(Money, '/money?all=yes', duringTheCamp({ expenses: many }));
    expect(count(whole.main)).toBe(15);
  });

  test('gives a sum of a million and more the size that fits a phone', async () => {
    const usual = await draw(Money, '/money', duringTheCamp());
    expect(usual.main).not.toContain('lm-amount--long');
    const large = await draw(
      Money,
      '/money',
      duringTheCamp({ advances: [handed(1, { amountMinor: 98_765_432_100 })] }),
    );
    expect(large.main).toContain('lm-amount--long');
  });

  test('reads in Romanian with the same parts', async () => {
    const { words } = await draw(Money, '/money?lang=ro', unconfirmed());
    expect(words).toContain('Sam ți-a dat 5.000,00 MDL Azi, 4 august. Numără, apoi confirmă.');
    expect(words).toContain('Dacă se confirmă, ai la tine 6.749,50 MDL');
    expect(words).toContain('Miercuri, 4 august');
  });
});

describe('the sum that closes the team', () => {
  test('is not there before the season has had its last day', async () => {
    const settled = afterTheCamp();
    const last = await draw(Money, '/money', settled, { day: '2027-08-15' });
    expect(last.words).not.toMatch(/You give back|Confirm the sum|The Treasurer reviews/);
    expect(last.words).toContain('You hold');
    const after = await draw(Money, '/money', settled, { day: '2027-08-16' });
    expect(after.words).toContain('You give back 1,785.50 MDL');
    expect(after.words).not.toContain('You hold');
  });

  test('has one button, which asks once more and changes nothing by itself', async () => {
    const page = await draw(Money, '/money', afterTheCamp(), { day: AFTER });
    expect(page.words).toMatch(/All decided: Done. 13 August You confirm: Now./);
    expect(page.words).toContain('Handed to you By Sam on 28 July and 5 August 12,000.00');
    expect(page.words).toContain('13 expenses paid from it All accepted −10,064.50');
    expect(page.words).toContain('1 paid with your own money Accepted −150.00');
    expect(orange(page.main)).toEqual(['Confirm the sum']);
    expect(page.main).not.toContain('<dialog');
    expect(page.main).not.toContain('name="confirm"');
    expect(linksOf(page.main, 'Confirm the sum')).toEqual(['/money?do=confirm']);

    const asked = await draw(Money, '/money?do=confirm', afterTheCamp(), { day: AFTER });
    expect(asked.words).toContain('Do you give back 1,785.50 MDL? The Treasurer reviews the sum');
    expect(asked.main).toContain(`action="${OLD}/reconciliation"`);
    expect(asked.main).toMatch(/name="confirm" value="yes"/);
    expect(asked.main).not.toContain('name="expected"');
  });

  test('asks which currency is given back and which is owed, where there are both', async () => {
    const both = afterTheCamp({
      ledger: ledgerOf(TEAM.id, {
        live: [
          CLOSED_LINE,
          line({ currency: 'EUR', handed: 0, advance: 0, own: 2000, balance: -2000 }),
        ],
      }),
    });
    const { words } = await draw(Money, '/money?do=confirm', both, { day: AFTER });
    expect(words).toContain('Is the sum right? You give back 1,785.50 MDL You are owed €20.00');
  });

  test('cannot be confirmed while something waits: the page says for whom', async () => {
    const { words, main } = await draw(Money, '/money?do=confirm', duringTheCamp(), { day: AFTER });
    expect(words).toContain('3 to decide: Now.');
    expect(words).toContain('Waiting for you “What was the glue for?”');
    expect(words).toContain('If accepted, you give back 5,849.00 MDL');
    expect(words).toContain('The Treasurer still has 1 expense to review.');
    expect(words).not.toContain('Confirm the sum');
    expect(main).not.toContain('name="confirm"');
  });

  test('says who else has something to do', async () => {
    const world = duringTheCamp({
      expenses: [spentOn(1, '2027-08-04', 'draft', 15_000, { author: HELPER })],
    });
    const { words } = await draw(Money, '/money', world, { day: AFTER });
    expect(words).toContain('Something is still missing from Radu.');
    expect(words).not.toContain('Waiting for you');
  });

  test('takes no expense and no second confirmation once it is confirmed', async () => {
    const { words, main } = await draw(
      Money,
      '/money?done=reconcile.confirm',
      heldAs('confirmed'),
      {
        day: AFTER,
      },
    );
    expect(words).toContain('Thank you: the sum is confirmed and goes to the Treasurer.');
    expect(words).toContain('You confirmed: Done. 18 August The Treasurer reviews: Now.');
    expect(words).not.toMatch(/Add a receipt|Confirm the sum/);
    // By this class the sheet of the page takes the Receipt button out of the bar.
    expect(main).toContain('lm--held');
    expect(orange(main)).toEqual([]);
  });

  test('that was sent back says why, and is confirmed again against the version that was read', async () => {
    const back = heldAs('returned', { note: 'The fuel of Friday is missing.' });
    const page = await draw(Money, '/money', back, { day: AFTER });
    expect(page.words).toContain('“The fuel of Friday is missing.”');
    expect(orange(page.main)).toEqual(['Confirm the sum']);
    const asked = await draw(Money, '/money?do=confirm', back, { day: AFTER });
    expect(asked.main).toMatch(/name="expected" value="3"/);
  });

  test('says who received the cash once it is closed', async () => {
    const { words } = await draw(
      Money,
      '/money',
      heldAs('closed', { cashReceivedBy: SAM, cashReceivedOn: '2027-08-20' }),
      { day: '2027-08-21' },
    );
    expect(words).toContain('Teo reviewed: Done. 19 August Cash back, closed: Done. 20 August');
    expect(words).toContain('Sam Okafor received it on 20 August');
    expect(words).toContain('You gave back 1,785.50 MDL');
    expect(words).not.toContain('You give back');
  });

  test('shows the remark of whoever reviewed it', async () => {
    for (const state of ['reviewed', 'closed'] as const) {
      const now = heldAs(state, { note: 'Next year, one receipt for each shop.' });
      const { words } = await draw(Money, '/money', now, { day: '2027-08-21' });
      expect(words, state).toContain('Next year, one receipt for each shop.');
    }
  });

  test('adds up: what was handed over less what stands under it is what is given back', async () => {
    const { words } = await draw(Money, '/money', afterTheCamp(), { day: AFTER });
    const [handedOver = 0, spent = 0, own = 0, back = 0] = [
      ...words
        .slice(words.indexOf('Handed to you'), words.indexOf('Confirm the sum'))
        .matchAll(/−?[\d,]+\.\d{2}/g),
    ].map(([amount]) => Number(amount.replace('−', '-').replaceAll(',', '')));
    expect(handedOver + spent + own).toBeCloseTo(back, 2);
  });

  test('is confirmed too by a leader whose team paid everything another way', async () => {
    const otherwise = afterTheCamp({
      advances: [],
      expenses: [spentOn(1, '2027-08-13', 'accepted', 61_200, { paidFrom: 'other' })],
      ledger: ledgerOf(TEAM.id, {
        live: [line({ handed: 0, advance: 0, own: 0, other: 61_200, balance: 0 })],
      }),
    });
    const { words, main } = await draw(Money, '/money', otherwise, { day: AFTER });
    expect(words).toContain('You confirm: Now.');
    expect(words).toContain('Nothing to give back');
    expect(words).toContain('Paid otherwise, not counted: 612.00 MDL');
    expect(orange(main)).toEqual(['Confirm the sum']);
  });

  test('is asked of nobody where nothing was handed over or spent', async () => {
    const nothing = { expenses: [], ledger: ledgerOf(TEAM.id, { live: [] }) };
    const mistake = handed(1, { confirmedAt: null, voidedAt: new Date('2027-08-01T09:00:00Z') });
    for (const advances of [[], [mistake]]) {
      const now = afterTheCamp({ ...nothing, advances });
      const { words } = await draw(Money, '/money', now, { day: AFTER });
      expect(words).not.toMatch(/You confirm|Confirm the sum/);
    }
  });
});

describe('where it stands', () => {
  const two = (): LeaderWorld => {
    world.leads = [TEAM.id, OTHER_TEAM.id];
    return duringTheCamp({
      teams: [
        { team: TEAM, season: SEASON },
        { team: OTHER_TEAM, season: SEASON },
      ],
    });
  };

  test('a leader of several teams chooses at Money, and each team has its own address and way back', async () => {
    const list = await draw(Money, '/money', two());
    expect(list.words).toContain('Livada Veche Summer Camps 2027 6,749.50 MDL');
    expect(list.main).toContain(`href="/money/teams/${TEAM.id}"`);
    const one = await draw(TeamPage, `/money/teams/${TEAM.id}`, two());
    expect(one.led).toBeUndefined();
    expect(one.words).toContain('You hold 6,749.50 MDL');
    expect(linksOf(one.main, 'Money')).toEqual(['/money']);
  });

  test('a leader of one team has no second address of it', async () => {
    const { led } = await draw(TeamPage, `/money/teams/${TEAM.id}?lang=ro`, duringTheCamp());
    expect(led).toBe('/money?lang=ro');
  });

  test('a team that is out of reach is 404 and says nothing of itself', async () => {
    world.leads = [TEAM.id, OTHER_TEAM.id];
    const none = duringTheCamp({ teams: [] });
    const { status, words } = await draw(TeamPage, `/money/teams/${TEAM.id}`, none);
    expect(status).toBe(404);
    expect(words).not.toMatch(/Livada Veche|6,749/);
  });

  test('the addresses it had lead on in one step, with the language and what was done', async () => {
    const now = duringTheCamp();
    expect((await draw(OldMoney, '/portal/money?lang=ro', now)).led).toBe('/money?lang=ro');
    expect((await draw(OldTeam, `${OLD}?done=expense.submit`, now)).led).toBe(
      '/money?done=expense.submit',
    );
    expect((await draw(OldClose, `${OLD}/reconciliation?lang=es`, now)).led).toBe(
      '/money?lang=es#close',
    );
    const several = two();
    expect((await draw(OldTeam, OLD, several)).led).toBe(`/money/teams/${TEAM.id}`);
  });

  test('whoever works in the office too reads the money of their own team where it was', async () => {
    const list = await draw(OldMoney, '/portal/money', duringTheCamp(), { who: DIRECTOR });
    expect(list.led).toBeUndefined();
    expect(list.words).toContain('You hold 6,749.50 MDL');
    const one = await draw(OldTeam, OLD, duringTheCamp(), { who: DIRECTOR });
    // One address for one team: the way back of the second led to the page it stood on.
    expect(one.led).toBe('/portal/money');
    expect(list.main).not.toMatch(/class="pn-back"[^>]*href="\/portal\/money"/);
    expect(list.main).not.toMatch(/href="\/portal\/money"[^>]*class="pn-back"/);

    const both = two();
    const chosen = await draw(OldTeam, OLD, both, { who: DIRECTOR });
    expect(chosen.led).toBeUndefined();
    expect(chosen.words).toContain('You hold 6,749.50 MDL');
    expect(chosen.main).toMatch(/<a class="pn-back" href="\/portal\/money"/);
  });
});

describe('the years before, and what cannot be changed any more', () => {
  const EARLIER = { ...SEASON, state: 'archived' as const, name: { en: 'Summer Camps 2026' } };
  const before = (more: Partial<LeaderWorld> = {}): LeaderWorld =>
    duringTheCamp({
      teams: [
        { team: TEAM, season: SEASON },
        { team: OTHER_TEAM, season: EARLIER },
      ],
      ...more,
    });

  test('a leader of one team finds the team of an earlier year under its money', async () => {
    const { words, main } = await draw(Money, '/money?lang=en', before());
    expect(words).toContain('Livada Veche You hold 6,749.50 MDL');
    expect(words).toMatch(/Earlier years Podul Vechi Summer Camps 2026/);
    expect(main).toContain(`href="/money/teams/${OTHER_TEAM.id}?lang=en"`);
  });

  test('a team that is closed holds nothing: the list says that it is closed', async () => {
    world.leads = [TEAM.id, OTHER_TEAM.id];
    const { words } = await draw(
      Money,
      '/money',
      before({
        ledger: heldAs('closed').ledger,
        teams: [
          { team: TEAM, season: SEASON },
          { team: OTHER_TEAM, season: SEASON },
        ],
      }),
    );
    expect(words).toContain('Livada Veche Summer Camps 2027 Closed');
    expect(words).not.toContain('6,749.50');
  });

  test('in an archived season nothing is asked that the database would refuse', async () => {
    world.leads = [];
    const { words, main } = await draw(
      TeamPage,
      `/money/teams/${TEAM.id}`,
      { ...unconfirmed(), teams: [{ team: TEAM, season: EARLIER }] },
      { day: '2028-01-10' },
    );
    expect(words).toContain('Handed to you');
    expect(words).not.toMatch(/Waiting for you|I have it|You confirm|Add a receipt|still has/);
    expect(orange(main)).toEqual([]);
  });
});

describe('what is posted', () => {
  test('cash is confirmed at the address it had, and the page comes back with the line of what was done', async () => {
    vi.mocked(performTeamAction).mockResolvedValue('advance.confirm');
    const { led } = await draw(OldTeam, OLD, unconfirmed(), {
      form: { action: 'advance.confirm', advance: handed(2).id },
    });
    expect(performTeamAction).toHaveBeenCalledOnce();
    expect(led).toBe('/money?done=advance.confirm');
  });

  test('a refused post draws the page again with its status, and leads nowhere', async () => {
    vi.mocked(performTeamAction).mockRejectedValue(new FinanceError('done'));
    const { led, status, words } = await draw(OldTeam, OLD, unconfirmed(), {
      form: { action: 'advance.confirm', advance: handed(2).id },
    });
    expect(led).toBeUndefined();
    expect(status).toBe(409);
    expect(words).toContain('Sam handed you 5,000.00 MDL');
  });

  test('the sum is confirmed for the team of the address, in the context of the leader', async () => {
    vi.mocked(performConfirm).mockResolvedValue('reconcile.confirm');
    const { led } = await draw(OldClose, `${OLD}/reconciliation`, afterTheCamp(), {
      day: AFTER,
      form: { confirm: 'yes' },
    });
    expect(performConfirm).toHaveBeenCalledWith(expect.anything(), RUT, TEAM.id, expect.anything());
    expect(led).toBe('/money?done=reconcile.confirm#close');
  });
});

test('nothing on the page writes a currency before its number', async () => {
  for (const now of [duringTheCamp(), unconfirmed()]) {
    expect((await draw(Money, '/money', now)).words).not.toMatch(/MDL\s?[\d−]/);
  }
  expect((await draw(Money, '/money', heldAs('closed'), { day: AFTER })).words).not.toMatch(
    /MDL\s?[\d−]/,
  );
  expect(NAMES_HERE.get(RUT)?.leads).toBe(TEAM.id);
});
