// The season's money and a team's as they are drawn and posted (src/pages/money/index.astro, src/pages/money/teams,
// src/pages/admin/money/{index,budget,advances,summary,reconciliation}; docs/slices/P1-23.md, section 4;
// docs/slices/P1-22.md, 3.6): one bar of four parts, one line per team with who does what next, the plan with one Save,
// a team beside the table, no verdict before the cash is confirmed, nothing to decide for whoever confirmed the sum,
// who received the cash that came back, and the old addresses, which lead on and keep their posts. What the rules and
// the database do has its own tests (money-plan.test.ts, money-next.test.ts, packages/season); here it is given. Every
// name and sum is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { FinanceError } from '@platform/season/finance/errors';

import { performAdvanceAction, performPlanAction } from '../src/components/finance/actions.ts';
import type * as Actions from '../src/components/finance/actions.ts';
import {
  performReconciliationAction,
  performSeasonClose,
} from '../src/components/finance/closing/actions.ts';
import type * as Closing from '../src/components/finance/closing/actions.ts';
import { loadReceipt } from '../src/components/finance/receipt.ts';
import type * as Receipt from '../src/components/finance/receipt.ts';
import { loadPlan, loadSeasonMoney, loadTeamMoney } from '../src/components/finance/season.ts';
import type * as Season from '../src/components/finance/season.ts';
import { bigSize } from '../src/components/finance/words.ts';
import OldAdvances from '../src/pages/admin/money/advances.astro';
import OldPlan from '../src/pages/admin/money/budget.astro';
import OldMoney from '../src/pages/admin/money/index.astro';
import OldTeam from '../src/pages/admin/money/reconciliation/[team].astro';
import OldTeams from '../src/pages/admin/money/reconciliation/index.astro';
import OldSummary from '../src/pages/admin/money/summary.astro';
import Money from '../src/pages/money/index.astro';
import Team from '../src/pages/money/teams/[team].astro';
import type * as PersonOf from '../src/portal/person.ts';
import type * as Staff from '../src/staff.ts';
import { TREASURER } from './support/contributions-world.ts';
import { standInFor } from './support/expenses-world.ts';
import {
  ANA,
  cashOf,
  FOUNTAINS,
  heldOf,
  ledgerOf,
  line,
  moneyOf,
  NO_WAY,
  ORCHARD,
  overWith,
  RADU,
  receiptOf,
  SAM,
  SEASON,
  teamOf,
  TEO,
} from './support/money-world.ts';
import { elementOf, linksOf, wordsOf } from './support/queue-world.ts';
import {
  actorNamed,
  DIRECTOR,
  personOf,
  shellLocals,
  type Someone,
} from './support/shell-world.ts';

const world = vi.hoisted((): { who: unknown; season: string } => ({
  who: undefined,
  season: '5eed0002-0000-4000-8000-000000000001',
}));

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PersonOf>();
  return { ...actual, portalPerson: () => Promise.resolve(personOf(world.who as Someone)) };
});
// The one thing read outside the loaders is the season of a team.
vi.mock('../src/staff.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Staff>()),
  asStaff: (
    _pool: unknown,
    _actor: unknown,
    _permission: unknown,
    run: (client: object) => unknown,
  ) =>
    Promise.resolve(
      run({ query: () => Promise.resolve({ rows: [{ season: world.season }], rowCount: 1 }) }),
    ),
}));
vi.mock('../src/components/finance/season.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Season>()),
  loadSeasonMoney: vi.fn(),
  loadTeamMoney: vi.fn(),
  loadPlan: vi.fn(),
  planSeason: () => Promise.resolve(world.season),
}));
vi.mock('../src/components/finance/receipt.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Receipt>()),
  loadReceipt: vi.fn(),
}));
vi.mock('../src/components/finance/actions.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Actions>()),
  performPlanAction: vi.fn(),
  performAdvanceAction: vi.fn(),
}));
vi.mock('../src/components/finance/closing/actions.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Closing>()),
  performReconciliationAction: vi.fn(),
  performSeasonClose: vi.fn(),
}));

const ORIGIN = 'https://app.example.org';
/** The director of the pictures, who is in the money's own world. */
const READER: Actor = { ...actorNamed('director'), person: ANA };
const TEAM = `/money/teams/${ORCHARD}`;
const OLD_TEAM = `/admin/money/reconciliation/${ORCHARD}`;

interface Drawn {
  /** The page's own part, without the frame. */
  main: string;
  status: number;
  led: string | undefined;
}

async function draw(
  page: unknown,
  path: string,
  {
    who = DIRECTOR,
    actor,
    form,
  }: { who?: Someone; actor?: Actor; form?: Readonly<Record<string, string>> } = {},
): Promise<Drawn> {
  world.who = who;
  const locals = shellLocals(who);
  if (actor !== undefined) locals.access = { ...locals.access, person: actor.person, actor };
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
    params: path.includes(ORCHARD) ? { team: ORCHARD } : {},
    locals,
    partial: false,
  });
  const drawn = await response.text();
  return {
    main: /<main\b[\s\S]*<\/main>/.exec(drawn)?.[0] ?? '',
    status: response.status,
    led: locals.seeOther,
  };
}

const teamsOf = (main: string): string => elementOf(main, 'section', 'class="mo-teams"');
/** The lines of the teams, each in words. */
const linesOf = (main: string): string[] =>
  [...teamsOf(main).matchAll(/<li\b[\s\S]*?<\/li>/g)].map(([row]) => wordsOf(row));
/** What each team waits for: its name, and the words of its next step. */
const stepsOf = (main: string): [string, string][] =>
  [...teamsOf(main).matchAll(/<li\b[\s\S]*?<\/li>/g)].map(([row]) => [
    wordsOf(/class="mo-team-name[^>]*>[\s\S]*?</.exec(row)?.[0].replace(/^[^>]*>|<$/g, '') ?? ''),
    wordsOf(row.slice(row.indexOf('class="mo-next')).replace(/^[^>]*>/, '')),
  ]);
const sheetOf = (main: string): string => elementOf(main, 'section', 'class="pk-beside-sheet"');
/** The question open over the page. */
const questionOf = (main: string): string => elementOf(main, 'dialog', 'class="pk-question"');
const buttonsOf = (markup: string): string[] =>
  [
    ...markup.matchAll(
      /<(?:a|button)\b[^>]*class="se-button[^"]*"[^>]*>([\s\S]*?)<\/(?:a|button)>/g,
    ),
  ].map(([, inner]) => wordsOf(inner ?? ''));
const fieldsOf = (markup: string): string[] =>
  [...markup.matchAll(/<(?:input|select|textarea)\b[^>]*\bname="([^"]*)"/g)].map(
    ([, name]) => name ?? '',
  );
const valueOf = (markup: string, name: string): string | undefined => {
  const field = [...markup.matchAll(/<input\b[^>]*>/g)]
    .map(([each]) => each)
    .find((each) => each.includes(`name="${name}"`));
  return /\bvalue="([^"]*)"/.exec(field ?? '')?.[1];
};

/** Livada Veche with its reconciliation at `state`, as the sheet beside the table reads it. */
const heldTeam = (
  state: Parameters<typeof heldOf>[0],
  more: Parameters<typeof teamOf>[0] = {},
  held: Parameters<typeof heldOf>[1] = {},
) => {
  const part = teamOf().part;
  const reconciliation = heldOf(state, held);
  return teamOf({
    part: { ...part, ledger: ledgerOf(ORCHARD, { reconciliation }) },
    ...more,
  });
};

/** Cash of which half is not confirmed, and expenses that wait. */
const waitingTeam = () => {
  const part = teamOf().part;
  return teamOf({
    part: {
      ...part,
      figures: { ...part.figures, unconfirmed: 1 },
      ledger: ledgerOf(ORCHARD, {
        live: [line({ handed: 1_000_000, advance: 362_200, balance: 637_800 })],
        pending: 3,
        waiting: [{ currency: 'MDL', cash: 500_000, expenses: 40_000 }],
      }),
    },
    cash: [
      cashOf(1, ORCHARD, RADU, { amountMinor: 1_000_000 }),
      cashOf(2, ORCHARD, RADU, { confirmedAt: null, handedOn: '2027-06-14' }),
    ],
    balances: new Map(),
  });
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-06-16T10:20:00Z'), toFake: ['Date'] });
  vi.mocked(loadSeasonMoney).mockReset().mockResolvedValue(moneyOf());
  vi.mocked(loadTeamMoney).mockReset().mockResolvedValue(teamOf());
  vi.mocked(loadPlan).mockReset().mockResolvedValue(moneyOf());
  vi.mocked(loadReceipt).mockReset().mockResolvedValue(undefined);
  for (const act of [
    performPlanAction,
    performAdvanceAction,
    performReconciliationAction,
    performSeasonClose,
  ])
    vi.mocked(act).mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the season', () => {
  test('is one sum of a whole and one bar of its four parts, in the order money moves', async () => {
    const { main } = await draw(Money, '/money');
    expect(wordsOf(elementOf(main, 'p', 'class="mo-big"'))).toBe(
      '$5,326 left of $12,400 Edit the plan',
    );
    expect(wordsOf(elementOf(main, 'ul', 'class="mo-key"'))).toBe(
      '$7,010 Spent and accepted $64 To review $2,140 With the leaders $3,186 Not handed out',
    );
    const drawn = [
      ...main.matchAll(/<svg class="mo-part--(\w+)" x="([\d.]+)%" width="([\d.]+)%"/g),
    ];
    expect(drawn.map(([, part]) => part)).toEqual(['accepted', 'review', 'carried', 'rest']);
    // Each begins where the one before it ends, and the four are the whole bar.
    expect(drawn.reduce((sum, [, , , width]) => sum + Number(width), 0)).toBeCloseTo(100, 1);
  });

  test('has one line for each team, with who does what next', async () => {
    const { main } = await draw(Money, '/money');
    expect(stepsOf(main)).toEqual([
      ['Trei Fântâni', 'IP Iris has the cash'],
      ['Livada Veche', 'ME You review 2 receipts'],
      ['Podul Vechi', 'ME You review 1 receipt'],
      ['Lunca Mare', 'TV Tomas confirms the cash'],
      ['Moara de Jos', 'Choose a leader first'],
      ['Izvorul Rece', 'DZ Daria answers a question'],
      ['Season pot', 'Nothing waits'],
    ]);
  });

  test('leads from a team to its money, and from the receipts to the first that waits', async () => {
    const { main } = await draw(Money, `/money?season=${SEASON.id}`);
    const links = linksOf(teamsOf(main));
    expect(links).toContain(`/money/teams/${FOUNTAINS}?season=${SEASON.id}`);
    expect(links.some((each) => each.startsWith('/money/expenses/'))).toBe(true);
  });

  test('leads from what the reader has to do to where it is done, and from nobody else’s step', async () => {
    const stepLink = (main: string, name: string): string | undefined => {
      const row = [...teamsOf(main).matchAll(/<li\b[\s\S]*?<\/li>/g)].find(([each]) =>
        wordsOf(each).startsWith(name),
      )?.[0];
      return linksOf(row?.slice(row.indexOf('class="mo-next')) ?? '')[0];
    };
    vi.mocked(loadSeasonMoney).mockResolvedValue(overWith(heldOf('reviewed')));
    const over = await draw(Money, '/money', { actor: READER });
    expect(stepLink(over.main, 'Livada Veche')).toBe(`/money/teams/${ORCHARD}?season=${SEASON.id}`);
    expect(stepLink(over.main, 'Lunca Mare')).toBeUndefined();

    const [first, ...others] = moneyOf().teams;
    if (first === undefined) throw new Error('The world has no team');
    const authors = [{ team: FOUNTAINS, author: ANA, state: 'queried' as const, count: 1 }];
    vi.mocked(loadSeasonMoney).mockResolvedValue(
      moneyOf({ teams: [{ ...first, authors }, ...others] }),
    );
    const asked = await draw(Money, '/money', { actor: READER });
    expect(stepLink(asked.main, 'Trei Fântâni')).toBe(
      `/money/expenses?season=${SEASON.id}&state=queried&team=${FOUNTAINS}`,
    );
    // Daria's question is hers to answer.
    expect(stepLink(asked.main, 'Izvorul Rece')).toBeUndefined();
  });

  test('a treasurer gets no way to the plan; whoever sets the budget has one, for the season shown', async () => {
    vi.mocked(loadSeasonMoney).mockResolvedValue(
      moneyOf({ ways: { ...NO_WAY, review: true, cash: true, enter: true } }),
    );
    const treasurer = await draw(Money, '/money', { who: TREASURER });
    expect(treasurer.main).not.toContain('edit=plan');
    expect(treasurer.main).not.toContain('/admin/money/budget');
    vi.mocked(loadSeasonMoney).mockResolvedValue(moneyOf());
    const { main } = await draw(Money, `/money?season=${SEASON.id}`);
    expect(linksOf(main).filter((each) => each.includes('edit=plan'))).toEqual([
      `/money?season=${SEASON.id}&edit=plan`,
    ]);
  });

  test('counts what came in with what is still to pay, and rates and kinds on its last lines', async () => {
    const { main } = await draw(Money, '/money');
    const page = wordsOf(main);
    expect(page).toContain('What came in 43 contributions $4,180 5 still to pay $500');
    expect(page).toContain('Rates $1 is 17.50 MDL, 0.88 EUR, 4.55 RON');
    expect(page).toContain('Kinds of expense 4 in use');
  });

  test('opens the first receipt that waits beside the table, with its three answers', async () => {
    vi.mocked(loadReceipt).mockResolvedValue(receiptOf());
    const { main } = await draw(Money, '/money');
    const aside = elementOf(main, 'aside', 'class="mo-receipt"');
    expect(wordsOf(aside)).toContain('1 of 3');
    expect(buttonsOf(aside).slice(-3)).toEqual(['Reject', 'Ask', 'Accept']);
  });

  test('after its last day says how many teams are closed, and closes only when none waits', async () => {
    vi.mocked(loadSeasonMoney).mockResolvedValue(overWith(heldOf('reviewed')));
    const waits = await draw(Money, '/money');
    expect(wordsOf(waits.main)).toContain('1 of 5 teams closed');
    expect(waits.main).not.toContain('do=close');
    const money = overWith(heldOf('closed'), {
      closing: { closedBy: null, closedAt: null, note: null, pending: 0 },
    });
    const teams = money.teams.map((part) => ({
      ...part,
      ledger: ledgerOf(part.team?.id ?? '', {
        reconciliation: heldOf('closed', { team: part.team?.id ?? '' }),
      }),
    }));
    vi.mocked(loadSeasonMoney).mockResolvedValue({ ...money, teams });
    const done = await draw(Money, '/money');
    expect(linksOf(done.main).some((each) => each.includes('do=close'))).toBe(true);
  });
});

describe('the plan', () => {
  test('is one form with one Save, whose sums are the budget, a team each and a kind each', async () => {
    const { main } = await draw(Money, '/money?edit=plan');
    const forms = [...main.matchAll(/<form\b[^>]*method="post"[^>]*>/g)].map(([form]) => form);
    expect(forms).toHaveLength(1);
    expect(forms[0]).toMatch(/action="\/admin\/money\/budget/);
    const names = fieldsOf(main);
    expect(names).toContain('total');
    expect(names.filter((each) => /^team-.*(?<!-at)$/.test(each))).toHaveLength(7);
    expect(names.filter((each) => /^kind-.*(?<!-at)$/.test(each))).toHaveLength(4);
    expect(buttonsOf(main).filter((each) => each.startsWith('Save'))).toEqual(['Save the plan']);
    expect(valueOf(main, `team-${ORCHARD}`)).toBe('500');
  });

  test('is posted at the address the budget had, and leads back to Money', async () => {
    vi.mocked(performPlanAction).mockResolvedValue('plan');
    const { led } = await draw(OldPlan, '/admin/money/budget', {
      form: { season: SEASON.id, total: '12400' },
    });
    expect(led).toBe(`/money?season=${SEASON.id}&done=plan`);
  });

  test('refused for more than the season has, it keeps what was typed and asks the reason', async () => {
    vi.mocked(performPlanAction).mockRejectedValue(new FinanceError('over_budget', ['reason']));
    const { main, status, led } = await draw(OldPlan, '/admin/money/budget', {
      form: { season: SEASON.id, total: '2000', [`team-${ORCHARD}`]: '900' },
    });
    expect([status >= 400, led]).toEqual([true, undefined]);
    expect([valueOf(main, 'total'), valueOf(main, `team-${ORCHARD}`)]).toEqual(['2000', '900']);
    expect(fieldsOf(main)).toContain('reason');
    // "Left" goes by the sums in the fields, not by those that stand saved.
    const lefts = (page: string): string[] =>
      [...page.matchAll(/<td[^>]*data-label="Left"[^>]*>([\s\S]*?)<\/td>/g)].map(([, cell]) =>
        wordsOf(cell ?? ''),
      );
    const read = lefts((await draw(Money, '/money?edit=plan')).main);
    expect(read.slice(0, 8)).toEqual(['$420', '$385', '$415', '$480', '—', '$440', '—', '$5,326']);
    expect(lefts(main).slice(0, 8)).toEqual(read.slice(0, 8).with(1, '$785').with(7, '-$5,074'));
    // Without the refusal nothing asks for it.
    expect(fieldsOf((await draw(Money, '/money?edit=plan')).main)).not.toContain('reason');
  });

  test('refused because somebody else set a sum meanwhile, it says what that is now and may be saved again', async () => {
    const form = {
      season: SEASON.id,
      total: '12400',
      'total-at': '4',
      // Livada Veche was read at 1 and is at 2; Trei Fântâni was read as it is.
      [`team-${ORCHARD}`]: '900',
      [`team-${ORCHARD}-at`]: '1',
      [`team-${FOUNTAINS}`]: '700',
      [`team-${FOUNTAINS}-at`]: '2',
    };
    vi.mocked(performPlanAction).mockRejectedValue(new FinanceError('stale'));
    const { main, status } = await draw(OldPlan, '/admin/money/budget', { form });
    expect(status).toBe(409);
    expect(valueOf(main, `team-${ORCHARD}`)).toBe('900');
    expect(valueOf(main, `team-${ORCHARD}-at`)).toBe('2');
    const now = elementOf(main, 'small', `id="now-team-${ORCHARD}"`);
    expect(wordsOf(now)).toBe('Now $500');
    expect(main.match(/id="now-/g)).toHaveLength(1);
    expect(main).toMatch(new RegExp(`name="team-${ORCHARD}"[^>]*aria-describedby="now-team-`));

    // Refused for anything else, the versions stay those that were read: the next save is asked of them again.
    vi.mocked(performPlanAction).mockRejectedValue(new FinanceError('over_budget', ['reason']));
    const other = await draw(OldPlan, '/admin/money/budget', {
      form: { ...form, 'total-at': '3' },
    });
    expect(valueOf(other.main, `team-${ORCHARD}-at`)).toBe('1');
    expect(valueOf(other.main, 'total-at')).toBe('3');
    expect(other.main).not.toContain('id="now-');
  });

  test('refused for a sum that is none, the large number goes by what was read, and the field says what is wrong', async () => {
    vi.mocked(performPlanAction).mockRejectedValue(
      new FinanceError('invalid', ['total', `team-${ORCHARD}`]),
    );
    const { main } = await draw(OldPlan, '/admin/money/budget', {
      form: { season: SEASON.id, total: 'about 12000', [`team-${ORCHARD}`]: '900' },
    });
    // $9,900 were not given to a team; Livada Veche would take $400 more of them.
    expect(wordsOf(elementOf(main, 'p', 'class="mo-big'))).toBe('$9,500 not given to a team yet');
    expect(valueOf(main, 'total')).toBe('about 12000');
    expect(main).toMatch(/name="total"[^>]*aria-invalid="true"/);
    // The line over the form names no field: a team's sum has no name in words, and it would tell half of them.
    expect(wordsOf(elementOf(main, 'div', 'role="alert"'))).toBe(
      'Some fields are not right. Look at them and send again.',
    );
  });

  test('a sum too long for a phone at its full size takes a smaller one', () => {
    const size = (amountMinor: number) => bigSize('en', { amountMinor, currency: 'USD' });
    expect([size(532_600), size(1_234_500), size(98_764_724_755)]).toEqual([
      undefined,
      undefined,
      'mo-big--longest',
    ]);
    expect(size(123_456_700)).toBeUndefined();
    expect(size(123_456_789)).toBe('mo-big--long');
  });
});

describe('the plan of whoever sets it and sees no money', () => {
  /** A coordinator's stand-in for `budgets.set`, in the season of the page, and nothing else. */
  const [held] = standInFor('coordinator', 'budgets.set').assignments;
  if (held === undefined) throw new Error('There is no stand-in to ask');
  const alone = {
    actor: {
      ...standInFor('coordinator', 'budgets.set'),
      assignments: [{ ...held, scope: { type: 'season', id: SEASON.id } }],
    } satisfies Actor,
  };

  test('is drawn at the address the budget had, without a word of what was spent', async () => {
    const { main, led, status } = await draw(OldPlan, '/admin/money/budget', alone);
    expect([status, led]).toEqual([200, undefined]);
    expect(fieldsOf(main).filter((each) => /^team-.*(?<!-at)$/.test(each))).toHaveLength(7);
    expect(buttonsOf(main).slice(-2)).toEqual(['Cancel', 'Save the plan']);
    expect(wordsOf(main)).not.toMatch(/Spent|Left/);
    // No link leads to a page of Money that is closed to them; the kinds of expense are theirs, as the plan is.
    expect(linksOf(main).filter((each) => each.startsWith('/money'))).toEqual(['/money/kinds']);
  });

  test('leads back there once it is saved, and is drawn there again when it is refused', async () => {
    vi.mocked(performPlanAction).mockResolvedValue('plan.set');
    const form = { season: SEASON.id, total: '2000' };
    const saved = await draw(OldPlan, '/admin/money/budget', { ...alone, form });
    expect(saved.led).toBe(`/admin/money/budget?season=${SEASON.id}&done=plan.set`);

    vi.mocked(performPlanAction).mockRejectedValue(new FinanceError('over_budget', ['reason']));
    const refused = await draw(OldPlan, '/admin/money/budget', { ...alone, form });
    expect(refused.status).toBe(422);
    expect(valueOf(refused.main, 'total')).toBe('2000');
    expect(fieldsOf(refused.main)).toContain('reason');
    expect(vi.mocked(loadSeasonMoney)).not.toHaveBeenCalled();
  });

  test('of a season that is archived is read, and has no field', async () => {
    vi.mocked(loadPlan).mockResolvedValue(moneyOf({ open: false }));
    const { main } = await draw(OldPlan, '/admin/money/budget', alone);
    expect(fieldsOf(main).filter((each) => each !== 'season' && !each.endsWith('-at'))).toEqual([]);
    expect(buttonsOf(main)).toEqual([]);
    expect(wordsOf(main)).toContain('Livada Veche Radu $500');
  });
});

describe('a team’s money', () => {
  test('stands beside the table, whose line is the open one', async () => {
    const { main, status } = await draw(Team, TEAM);
    expect(status).toBe(200);
    expect(linesOf(main)).toHaveLength(7);
    expect(wordsOf(sheetOf(main))).toMatch(/Livada Veche \$460 left of \$1,500/);
    expect(teamsOf(main).match(/aria-current="true"/g)).toHaveLength(1);
  });

  test('hands nothing to a team whose sum is held, whatever the address asks', async () => {
    const asksCash = async () => questionOf((await draw(Team, `${TEAM}?do=hand`)).main);
    expect(fieldsOf(await asksCash())).toContain('amount');
    vi.mocked(loadTeamMoney).mockResolvedValue(heldTeam('confirmed'));
    expect(await asksCash()).toBe('');
    vi.mocked(loadTeamMoney).mockResolvedValue(heldTeam('returned'));
    expect(fieldsOf(await asksCash())).toContain('amount');
  });

  test('is 404 where the reader reaches no such team', async () => {
    vi.mocked(loadTeamMoney).mockResolvedValue(undefined);
    expect((await draw(Team, TEAM)).status).toBe(404);
  });

  test('says no verdict while cash is not confirmed, only what it would be', async () => {
    vi.mocked(loadTeamMoney).mockResolvedValue(waitingTeam());
    const waits = wordsOf(sheetOf((await draw(Team, TEAM)).main));
    expect(waits).toContain('If confirmed and accepted, Radu gives back');
    expect(waits).toContain('Handed over on 14 June By Sam, not confirmed');
    expect(waits).not.toMatch(/(?<!accepted, )Radu gives back|You owe|owes/);
    vi.mocked(loadTeamMoney).mockResolvedValue(teamOf());
    const decided = wordsOf(sheetOf((await draw(Team, TEAM)).main));
    expect(decided).toContain('Radu gives back');
    expect(decided).not.toContain('If ');
  });

  test('has a line for a currency in which cash only waits', async () => {
    const part = teamOf().part;
    vi.mocked(loadTeamMoney).mockResolvedValue(
      teamOf({
        part: {
          ...part,
          figures: { ...part.figures, unconfirmed: 1 },
          ledger: ledgerOf(ORCHARD, {
            live: [],
            pending: 1,
            waiting: [{ currency: 'EUR', cash: 10_000, expenses: 0 }],
          }),
        },
        cash: [
          cashOf(1, ORCHARD, RADU, { amountMinor: 10_000, currency: 'EUR', confirmedAt: null }),
        ],
        expenses: [],
        balances: new Map(),
      }),
    );
    const sheet = wordsOf(sheetOf((await draw(Team, TEAM)).main));
    expect(sheet).toContain('If confirmed, Radu gives back €100');
    expect(sheet).not.toContain('Nothing to give back');
  });

  test('offers the review to another, and nothing to whoever confirmed the sum', async () => {
    vi.mocked(loadSeasonMoney).mockResolvedValue(overWith(heldOf('confirmed')));
    vi.mocked(loadTeamMoney).mockResolvedValue(
      heldTeam('confirmed', { canReview: true, canReturn: true }),
    );
    const other = await draw(Team, TEAM);
    expect(buttonsOf(sheetOf(other.main))).toEqual(['Send back', 'Mark as reviewed']);
    expect(sheetOf(other.main)).toContain(`action="${OLD_TEAM}`);

    vi.mocked(loadSeasonMoney).mockResolvedValue(
      overWith(heldOf('confirmed', { confirmedBy: ANA })),
    );
    vi.mocked(loadTeamMoney).mockResolvedValue(heldTeam('confirmed', {}, { confirmedBy: ANA }));
    const own = await draw(Team, TEAM);
    expect(buttonsOf(sheetOf(own.main))).toEqual([]);
    expect(sheetOf(own.main)).not.toContain('<form');
  });

  test('is closed with who received the cash and on which day', async () => {
    const receivers = [
      { id: SAM, givenName: 'Sam', familyName: 'Okafor' },
      { id: TEO, givenName: 'Teo', familyName: 'Ionescu' },
    ];
    vi.mocked(loadSeasonMoney).mockResolvedValue(overWith(heldOf('reviewed')));
    vi.mocked(loadTeamMoney).mockResolvedValue(
      heldTeam('reviewed', { canClose: true, canReturn: true, receivers }),
    );
    const { main } = await draw(Team, `${TEAM}?do=close`);
    const question = questionOf(main);
    expect(wordsOf(question)).toContain('Close Livada Veche? Radu gives back MDL 1,785.50.');
    expect(fieldsOf(question)).toEqual(expect.arrayContaining(['receivedBy', 'receivedOn']));
    expect(wordsOf(elementOf(question, 'select', 'name="receivedBy"'))).toBe(
      'Choose… Sam Okafor Teo Ionescu',
    );

    vi.mocked(performReconciliationAction).mockRejectedValue(
      new FinanceError('invalid', ['receivedBy', 'receivedOn']),
    );
    const refused = await draw(OldTeam, OLD_TEAM, {
      form: { action: 'reconcile.close', expected: '3', season: SEASON.id, receivedBy: '' },
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    const again = questionOf(refused.main);
    expect(again.match(/aria-invalid="true"/g)).toHaveLength(2);
    expect(fieldsOf(again)).toEqual(expect.arrayContaining(['receivedBy', 'receivedOn']));
  });

  test('nothing given back, its close asks for no receiver', async () => {
    const part = teamOf().part;
    const even = line({ handed: 1_821_450, balance: 0 });
    const reconciliation = heldOf('reviewed', { figures: [even] });
    vi.mocked(loadSeasonMoney).mockResolvedValue(overWith(reconciliation));
    vi.mocked(loadTeamMoney).mockResolvedValue(
      teamOf({
        part: { ...part, ledger: ledgerOf(ORCHARD, { live: [even], reconciliation }) },
        balances: new Map(),
        canClose: true,
      }),
    );
    const { main } = await draw(Team, `${TEAM}?do=close`);
    expect(wordsOf(questionOf(main))).toContain('Close Livada Veche?');
    expect(fieldsOf(questionOf(main))).not.toContain('receivedBy');
  });

  test('closed, it says who received the cash and when, and offers nothing more', async () => {
    vi.mocked(loadSeasonMoney).mockResolvedValue(overWith(heldOf('closed')));
    vi.mocked(loadTeamMoney).mockResolvedValue(
      heldTeam('closed', {}, { cashReceivedBy: SAM, cashReceivedOn: '2027-08-20' }),
    );
    const sheet = sheetOf((await draw(Team, TEAM)).main);
    expect(wordsOf(sheet)).toContain('Sam Okafor received it on 20 August');
    expect(buttonsOf(sheet)).toEqual([]);
  });

  test('cash handed over is recorded at the address it had, and leads back to the team', async () => {
    vi.mocked(performAdvanceAction).mockResolvedValue('advance.record');
    const form = {
      action: 'advance.record',
      recipient: `${ORCHARD}:${RADU}`,
      amount: '500',
      currency: 'MDL',
      handedOn: '2027-06-14',
    };
    const recorded = await draw(OldAdvances, '/admin/money/advances', { form });
    expect(recorded.led).toBe(`${TEAM}?done=advance.record`);

    vi.mocked(loadTeamMoney).mockResolvedValue(waitingTeam());
    vi.mocked(performAdvanceAction).mockRejectedValue(new FinanceError('invalid', ['amount']));
    const refused = await draw(OldAdvances, '/admin/money/advances', {
      form: { ...form, amount: 'abc' },
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(valueOf(questionOf(refused.main), 'amount')).toBe('abc');
  });
});

describe('an address the money had before', () => {
  test.each([
    ['/admin/money', OldMoney, `/money?season=${SEASON.id}`],
    ['/admin/money/budget', OldPlan, `/money?season=${SEASON.id}&edit=plan`],
    ['/admin/money/summary', OldSummary, `/money?season=${SEASON.id}`],
    ['/admin/money/advances', OldAdvances, `/money?season=${SEASON.id}#teams`],
    ['/admin/money/reconciliation', OldTeams, `/money?season=${SEASON.id}#teams`],
    [OLD_TEAM, OldTeam, `${TEAM}?season=${SEASON.id}`],
  ] as const)('%s leads on in one step, with the season it names', async (path, page, to) => {
    expect((await draw(page, `${path}?season=${SEASON.id}`)).led).toBe(to);
  });

  test('a season is closed at the address it had', async () => {
    vi.mocked(performSeasonClose).mockResolvedValue('season.closed');
    const { led } = await draw(OldTeams, '/admin/money/reconciliation', {
      form: { season: SEASON.id, note: '' },
    });
    expect(led).toBe(`/money?season=${SEASON.id}&done=season.closed`);
  });
});
