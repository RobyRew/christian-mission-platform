// The expenses as they are drawn and posted (src/pages/money/expenses, src/pages/admin/money/{expenses,review,export};
// docs/slices/P1-22.md, 3.6; docs/slices/P1-23.md, sections 4 and 10): the chips and the teams with what each has left,
// the open one with its receipt and its three answers, Later and Next, no way back but a correction, who was faster, the
// same expense opened from Today, the one sheet of the export, the old addresses, which lead on, and the one of the review
// for whoever sees no money. What the database gives whom is tested in money-review.integration.test.ts; here it is
// given. Every name and sum is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { FinanceError } from '@platform/season/finance/errors';

import { performReviewDecision } from '../src/components/finance/closing/actions.ts';
import type * as ClosingActions from '../src/components/finance/closing/actions.ts';
import { decidedText } from '../src/components/finance/closing/load.ts';
import type * as Closing from '../src/components/finance/closing/load.ts';
import {
  loadPacks,
  type PacksPage,
  performAskPack,
} from '../src/components/finance/closing/packs.ts';
import type * as Packs from '../src/components/finance/closing/packs.ts';
import {
  loadAside,
  loadBoard,
  loadDouble,
  loadOpened,
  loadWaiting,
  type OpenedExpense,
  seasonOf,
} from '../src/components/finance/expenses/load.ts';
import type * as Load from '../src/components/finance/expenses/load.ts';
import { loadExpensePage, loadNewExpensePage } from '../src/components/finance/load.ts';
import type * as Money from '../src/components/finance/load.ts';
import OldOne from '../src/pages/admin/money/expenses/[expense].astro';
import OldList from '../src/pages/admin/money/expenses/index.astro';
import OldNew from '../src/pages/admin/money/expenses/new.astro';
import OldExport from '../src/pages/admin/money/export/index.astro';
import PacksPost from '../src/pages/admin/money/export/packs/index.astro';
import Review from '../src/pages/admin/money/review/[expense].astro';
import OldReview from '../src/pages/admin/money/review/index.astro';
import One from '../src/pages/money/expenses/[expense].astro';
import List from '../src/pages/money/expenses/index.astro';
import New from '../src/pages/money/expenses/new.astro';
import type * as TodayOf from '../src/panel/queue/today.ts';
import type * as PersonOf from '../src/portal/person.ts';
import { TREASURER } from './support/contributions-world.ts';
import {
  ALIKE,
  boardOf,
  expenseId,
  openedOf,
  ORCHARD,
  photoOf,
  SEASON,
  standInFor,
  TEO,
  WAITING,
} from './support/expenses-world.ts';
import { elementOf, linksOf, wordsOf } from './support/queue-world.ts';
import { LEADER, personOf, shellLocals, type Someone } from './support/shell-world.ts';

const world = vi.hoisted((): { who: unknown; as: unknown } => ({ who: undefined, as: undefined }));

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PersonOf>();
  return {
    ...actual,
    portalPerson: () => {
      const person = personOf(world.who as Someone);
      return Promise.resolve(world.as === undefined ? person : { ...person, roles: world.as });
    },
  };
});
vi.mock('../src/panel/queue/today.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof TodayOf>();
  return { ...actual, readBeside: () => Promise.resolve(undefined) };
});
vi.mock('../src/components/finance/expenses/load.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Load>()),
  loadAside: vi.fn(),
  loadBoard: vi.fn(),
  loadDouble: vi.fn(),
  loadOpened: vi.fn(),
  loadWaiting: vi.fn(),
  seasonOf: vi.fn(),
}));
vi.mock('../src/components/finance/load.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Money>()),
  loadExpensePage: vi.fn(),
  loadNewExpensePage: vi.fn(),
}));
vi.mock('../src/components/finance/closing/load.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Closing>()),
  decidedText: vi.fn(),
}));
vi.mock('../src/components/finance/closing/actions.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof ClosingActions>()),
  performReviewDecision: vi.fn(),
}));
vi.mock('../src/components/finance/closing/packs.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Packs>()),
  loadPacks: vi.fn(),
  performAskPack: vi.fn(),
}));

const LIST = '/money/expenses';
const pathOf = (number: number): string => `${LIST}/${expenseId(number)}`;
const reviewOf = (number: number): string => `/admin/money/review/${expenseId(number)}`;
const numberOf = (id: string): number => Number(id.slice(-4));

/** The sample expense `number` as the reader has it open; `loadOpened` finds what a test puts here. */
const opened = new Map<number, OpenedExpense>();

const packsOf = (more: Partial<PacksPage> = {}): PacksPage => ({
  seasons: [SEASON],
  season: SEASON,
  packs: [],
  askers: new Map([[TEO, { givenName: 'Teo', familyName: 'Ionescu' }]]),
  ...more,
});

interface Drawn {
  body: string;
  status: number;
  led: string | undefined;
}

interface Ask {
  who?: Someone;
  /** What they may do, in the place of what the roles of `who` give. */
  as?: Actor;
  form?: Readonly<Record<string, string>>;
  held?: App.Locals['held'];
}

async function draw(
  page: unknown,
  path: string,
  { who = TREASURER, as, form, held }: Ask = {},
): Promise<Drawn> {
  world.who = who;
  world.as = as;
  const url = new URL(path, 'https://app.example.org');
  const locals = shellLocals(who);
  if (held !== undefined) locals.held = held;
  if (as !== undefined) locals.access = { ...locals.access, person: as.person, actor: as };
  const body = form === undefined ? undefined : new URLSearchParams(form).toString();
  const expense = /[0-9a-f-]{36}$/.exec(url.pathname)?.[0];
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page as never, {
    request: new Request(
      url,
      body === undefined
        ? undefined
        : {
            method: 'POST',
            body,
            headers: {
              'content-type': 'application/x-www-form-urlencoded',
              'content-length': String(Buffer.byteLength(body)),
              origin: 'https://app.example.org',
            },
          },
    ),
    params: expense === undefined ? {} : { expense },
    locals,
    partial: false,
  });
  return { body: await response.text(), status: response.status, led: locals.seeOther };
}

const chipsOf = (body: string): string => elementOf(body, 'nav', 'class="ap-chips"');
const listOf = (body: string): string => elementOf(body, 'section', 'class="pk-beside-list"');
const footOf = (body: string): string => elementOf(body, 'div', 'class="pk-foot"');
const receiptOf = (body: string): string => elementOf(body, 'section', 'class="ex-receipt"');
const sheetOf = (body: string): string => elementOf(body, 'dialog', 'id="money-export"');
/** The groups of the list: the words of each heading, and the expenses under it. */
const groupsOf = (body: string): [string, number[]][] =>
  [...listOf(body).matchAll(/<section class="ex-group"[\s\S]*?<\/section>/g)].map(([group]) => [
    wordsOf(elementOf(group, 'h3', 'class="ex-team"')),
    linksOf(elementOf(group, 'ul', 'role="list"')).map((href) =>
      numberOf(new URL(href, 'https://app.example.org').pathname),
    ),
  ]);
/** The controls of the foot by what they say, each with its class. */
const answersOf = (body: string): Map<string, string> =>
  new Map(
    [
      ...footOf(body).matchAll(
        /<(?:a|button)\b[^>]*class="(se-button[^"]*)"[^>]*>([\s\S]*?)<\/(?:a|button)>/g,
      ),
    ].map(([, classes, inner]) => [wordsOf(inner ?? ''), classes ?? '']),
  );
const hrefNamed = (markup: string, words: string): string | undefined =>
  [...markup.matchAll(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)]
    .find(([, , inner]) => wordsOf(inner ?? '').startsWith(words))?.[1]
    ?.replaceAll('&amp;', '&');

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-06-16T10:20:00Z'), toFake: ['Date'] });
  opened.clear();
  vi.mocked(loadBoard)
    .mockReset()
    .mockImplementation(() => Promise.resolve(boardOf()));
  vi.mocked(loadOpened)
    .mockReset()
    .mockImplementation((_pool, _actor, id) => {
      const number = numberOf(id);
      return Promise.resolve(number > 10 ? undefined : (opened.get(number) ?? openedOf(number)));
    });
  vi.mocked(loadExpensePage)
    .mockReset()
    .mockImplementation((_pool, _actor, id) =>
      Promise.resolve(opened.get(numberOf(id)) ?? openedOf(numberOf(id))),
    );
  vi.mocked(loadDouble)
    .mockReset()
    .mockImplementation((_pool, _actor, alike) =>
      Promise.resolve(alike && { ...alike, photo: photoOf(numberOf(alike.id)) }),
    );
  vi.mocked(loadWaiting).mockReset().mockResolvedValue(WAITING);
  vi.mocked(loadAside)
    .mockReset()
    .mockImplementation(() => Promise.resolve(boardOf().aside));
  vi.mocked(seasonOf).mockReset().mockResolvedValue(SEASON.id);
  vi.mocked(decidedText).mockReset().mockResolvedValue('Papetăria Mică, MDL 210.00');
  vi.mocked(loadPacks).mockReset().mockResolvedValue(packsOf());
  vi.mocked(performAskPack).mockReset().mockResolvedValue(SEASON.id);
  vi.mocked(performReviewDecision).mockReset().mockResolvedValue('review.accepted');
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the list', () => {
  test('has three chips with what each holds, and the first is the one shown', async () => {
    const { body, status } = await draw(List, LIST);
    expect(status).toBe(200);
    const chips = chipsOf(body);
    expect(wordsOf(chips)).toBe('To review 5 Question asked 1 All 10');
    expect(wordsOf(elementOf(chips, 'a', 'aria-current="true"'))).toBe('To review 5');
  });

  test('stands by team, each with what it has left, and what waits longest first', async () => {
    const { body } = await draw(List, LIST);
    expect(groupsOf(body)).toEqual([
      ['Trei Fântâni $420.00 left', [4]],
      ['Livada Veche $385.00 left', [2, 1]],
      ['Podul Vechi $15.00 over', [3]],
      ['Season pot', [5]],
    ]);
  });

  test('says in a row why to look closer, else the kind and the day', async () => {
    const list = listOf((await draw(List, LIST)).body);
    const row = (number: number): string => {
      const mark = `id="expense-${expenseId(number)}"`;
      return wordsOf(
        [...list.matchAll(/<li class="pk-person[\s\S]*?<\/li>/g)]
          .map(([each]) => each)
          .find((each) => each.includes(mark)) ?? '',
      );
    };
    expect(row(2)).toBe('Papetăria Mică Looks like another MDL 210.00');
    expect(row(3)).toBe('Autogara Nord No receipt MDL 423.50');
    expect(row(4)).toBe('Piața Centrală Question answered MDL 95.00');
    expect(row(1)).toBe('Magazin la Livadă Crafts, 15 June MDL 486.50');
  });

  test('has its first expense beside it, which a phone leaves out', async () => {
    const { body } = await draw(List, LIST);
    expect(elementOf(body, 'div', 'class="ex-open ex-first"')).toContain('Piața Centrală');
    // Nobody opened it: a narrow window keeps its list, and the sheet beside it has no way back.
    expect(body).not.toContain('pk-beside--open');
  });

  test('with nothing left to review says so, and the orange button is the new expense', async () => {
    vi.mocked(loadBoard).mockResolvedValue(boardOf({ waiting: new Map() }));
    const { body } = await draw(List, LIST);
    expect(body).toContain('Nothing is waiting for you');
    expect(footOf(body)).toBe('');
    expect(body).toMatch(/class="[^"]*pk-button--primary[^"]*" href="\/money\/expenses\/new/);
  });

  test('of a season without an expense says that, and not that everything was answered', async () => {
    vi.mocked(loadBoard).mockResolvedValue(boardOf({ rows: [], waiting: new Map() }));
    for (const path of [LIST, `${LIST}?state=all`, `${LIST}?state=queried`]) {
      const main = wordsOf(elementOf((await draw(List, path)).body, 'main', 'id="main"'));
      expect(main.split('No expense has been entered for this season yet.')).toHaveLength(3);
      expect(main).not.toContain('Nothing is waiting for you');
    }
    const narrowed = await draw(List, `${LIST}?team=${ORCHARD}`);
    expect(wordsOf(narrowed.body)).toContain('No expense matches these filters.');
  });

  test('of a season the reader reaches none of is no page of expenses', async () => {
    vi.mocked(loadBoard).mockResolvedValue({ ...boardOf(), season: undefined });
    const { body, status } = await draw(List, LIST);
    expect(status).toBe(200);
    expect(body).not.toContain('pk-beside');
  });
});

describe('the open expense', () => {
  test('has its receipt, its facts in words, and the three answers with the version that was read', async () => {
    const { body, status } = await draw(One, pathOf(1));
    expect(status).toBe(200);
    expect(receiptOf(body)).toContain(`/admin/money/receipts/${photoOf(1).id}`);
    expect(wordsOf(body)).toContain('Radu Câmpie');
    const foot = footOf(body);
    expect([...answersOf(body).keys()]).toEqual(['Reject', 'Ask', 'Accept']);
    expect(answersOf(body).get('Accept')).toContain('pk-button--primary');
    expect(foot).toContain(`action="${reviewOf(1)}"`);
    expect(foot).toContain('name="expected" value="3"');
    // Facts are parted by a comma or by their line, never by a dot.
    expect(wordsOf(elementOf(body, 'main', 'id="main"'))).not.toContain('·');
  });

  test('below a desk has the one before it, its place and the one after it in its head', async () => {
    const stepsOf = (body: string): unknown[] => {
      const steps = elementOf(body, 'nav', 'class="pk-record-steps"');
      const to = (rel: string) => new RegExp(`href="([^"]*)" rel="${rel}"`).exec(steps)?.[1];
      return [to('prev'), wordsOf(steps), to('next')];
    };
    expect(stepsOf((await draw(One, pathOf(2))).body)).toEqual([pathOf(4), '2 of 5', pathOf(1)]);
    expect(stepsOf((await draw(One, pathOf(5))).body)).toEqual([pathOf(3), '5 of 5', pathOf(4)]);
    // One that was answered stands in no place of the queue, and leads on to what still waits.
    const over = await draw(One, `${pathOf(7)}?state=submitted`);
    expect(stepsOf(over.body)).toEqual([undefined, '', `${pathOf(4)}?state=submitted`]);
  });

  test('Later passes over it, and from the last leads round to the first', async () => {
    const second = receiptOf((await draw(One, pathOf(2))).body);
    expect(wordsOf(second)).toContain('Receipt 2 of 5');
    expect(hrefNamed(second, 'Later')).toBe(pathOf(1));
    const last = receiptOf((await draw(One, pathOf(5))).body);
    expect(hrefNamed(last, 'Later')).toBe(pathOf(4));
  });

  test('carries its chip and its filters to the next, to the question and through the answer', async () => {
    const { body } = await draw(One, `${pathOf(2)}?state=submitted&category=x&team=${ORCHARD}`);
    const kept = `state=submitted&team=${ORCHARD}`;
    expect(hrefNamed(receiptOf(body), 'Later')).toContain(kept);
    expect(hrefNamed(footOf(body), 'Ask')).toContain(kept);
    expect(footOf(body).replaceAll('&amp;', '&')).toContain(`action="${reviewOf(2)}?${kept}`);
  });

  test('that looks like another shows the two receipts, and Accept is not the orange button', async () => {
    const { body } = await draw(One, pathOf(2));
    expect(ALIKE.has(expenseId(2))).toBe(true);
    expect(receiptOf(body)).toContain(photoOf(2).id);
    expect(receiptOf(body)).toContain(photoOf(7).id);
    expect(answersOf(body).get('Accept')).toContain('pk-button--secondary');
    expect(footOf(body)).not.toContain('pk-button--primary');
  });

  test('has no answers for whoever does not review it', async () => {
    vi.mocked(loadBoard).mockResolvedValue(boardOf({ waiting: undefined }));
    const { body } = await draw(One, pathOf(1));
    expect(footOf(body)).toBe('');
  });

  test('that is not there is a page of its own with 404', async () => {
    const { body, status } = await draw(One, pathOf(99));
    expect(status).toBe(404);
    expect(body).not.toContain('pk-beside');
  });

  test('asked about is answered by its author on the same page', async () => {
    opened.set(
      6,
      openedOf(6, { choices: { revise: true, submit: false, answer: true, correct: false } }),
    );
    const { body } = await draw(One, `${pathOf(6)}?state=queried`);
    expect(wordsOf(body)).toContain('What were the ropes for?');
    expect(body).toMatch(/<textarea[^>]*name="answer"/);
    expect([...answersOf(body).keys()]).toEqual(['Send the answer']);
    expect(body).toContain(`action="/admin/money/expenses/${expenseId(6)}?state=queried"`);
  });
});

describe('Ask and Reject', () => {
  test.each([
    ['question', 'queried', 'Send'],
    ['reject', 'rejected', 'Reject'],
  ])(
    '%s asks for the words on a sheet and sends them with the version',
    async (ask, decision, does) => {
      const { body } = await draw(One, `${pathOf(1)}?ask=${ask}`);
      const sheet = elementOf(body, 'dialog', 'class="pk-question"');
      expect(sheet).toContain(`action="${reviewOf(1)}"`);
      expect(sheet).toContain(`name="decision" value="${decision}"`);
      expect(sheet).toContain('name="expected" value="3"');
      expect(sheet).toMatch(/<textarea[^>]*name="note"[^>]*required/);
      expect(wordsOf(sheet)).toContain(does);
    },
  );

  test('is asked of nobody who cannot answer', async () => {
    const { body } = await draw(One, `${pathOf(7)}?ask=reject`);
    expect(body).not.toContain('name="decision"');
  });

  test('without its words comes back open, with what lacks at the field', async () => {
    vi.mocked(performReviewDecision).mockRejectedValue(new FinanceError('invalid', ['note']));
    const form = { decision: 'rejected', expected: '3', note: ' ' };
    const { body, status, led } = await draw(Review, reviewOf(1), { form });
    expect([status, led]).toEqual([422, undefined]);
    const sheet = elementOf(body, 'dialog', 'class="pk-question"');
    expect(sheet).toMatch(/<textarea[^>]*aria-invalid="true"/);
    expect(sheet).toContain('id="review-note-fault"');
  });
});

describe('an answer', () => {
  const accept = { decision: 'accepted', expected: '3' };

  test('leads to the next of the order the reader has before them, in the same list', async () => {
    const { led } = await draw(Review, `${reviewOf(2)}?state=submitted`, { form: accept });
    expect(led).toBe(`${pathOf(1)}?state=submitted&done=review.accepted&of=${expenseId(2)}`);
  });

  test('at the end leads round to those that were passed over', async () => {
    const { led } = await draw(Review, reviewOf(5), { form: accept });
    expect(led).toBe(`${pathOf(4)}?done=review.accepted&of=${expenseId(5)}`);
  });

  test('to the last one that waits leads to the list, which says that nothing does', async () => {
    vi.mocked(loadBoard).mockResolvedValue(
      boardOf({ waiting: new Map([...WAITING].filter(([id]) => id === expenseId(3))) }),
    );
    const { led } = await draw(Review, `${reviewOf(3)}?team=x`, { form: accept });
    expect(led).toBe(`${LIST}?state=submitted&done=review.accepted&of=${expenseId(3)}`);
  });

  test('has no Undo: an accepted one offers a correction, the others offer nothing', async () => {
    const accepted = await draw(One, `${pathOf(1)}?done=review.accepted&of=${expenseId(2)}`);
    const line = elementOf(accepted.body, 'div', 'class="pk-done');
    expect(wordsOf(line)).toContain('Accepted: Papetăria Mică, MDL 210.00');
    expect(hrefNamed(line, 'Correct')).toBe(`${LIST}/new?corrects=${expenseId(2)}`);
    for (const done of ['review.rejected', 'review.queried']) {
      const { body } = await draw(One, `${pathOf(1)}?done=${done}&of=${expenseId(2)}`);
      const said = elementOf(body, 'div', 'class="pk-done');
      expect(wordsOf(said)).toContain('Papetăria Mică');
      expect(linksOf(said)).toEqual([]);
    }
    expect(accepted.body).not.toMatch(/>\s*Undo\s*</);
  });

  test('that came after somebody else’s says who was faster, and leaves the expense as they left it', async () => {
    vi.mocked(performReviewDecision).mockRejectedValue(new FinanceError('state'));
    const form = { decision: 'rejected', expected: '2', note: 'Example' };
    const { body, status, led } = await draw(Review, reviewOf(7), { form });
    expect([status, led]).toEqual([409, undefined]);
    expect(wordsOf(body)).toContain('Teo Ionescu accepted it at 12:00. Your answer was not saved.');
    expect(body).not.toContain('name="decision"');
  });

  test('that says the same as a colleague’s is no second press: it says who was faster', async () => {
    vi.mocked(performReviewDecision).mockRejectedValue(new FinanceError('state'));
    const form = { decision: 'accepted', expected: '2' };
    const { body, status, led } = await draw(Review, reviewOf(7), { form });
    expect([status, led]).toEqual([409, undefined]);
    expect(wordsOf(body)).toContain('Teo Ionescu accepted it at 12:00.');
  });

  test('pressed twice is answered as the first press was', async () => {
    vi.mocked(performReviewDecision).mockRejectedValue(new FinanceError('state'));
    const reader = personOf(TREASURER).roles?.person ?? '';
    const one = openedOf(7);
    const own = {
      ...one.expense,
      events: one.expense.events.map((each) => ({ ...each, person: reader })),
    };
    opened.set(7, { ...one, expense: own });
    const twice = await draw(Review, reviewOf(7), {
      form: { decision: 'accepted', expected: '2' },
    });
    expect(twice.led).toContain('done=review.accepted');
    // Another version than the one the first press sent is an answer of its own, and is refused.
    const other = await draw(Review, reviewOf(7), {
      form: { decision: 'accepted', expected: '1' },
    });
    expect([other.status, other.led]).toEqual([409, undefined]);
    const against = await draw(Review, reviewOf(7), {
      form: { decision: 'rejected', expected: '2' },
    });
    expect([against.status, against.led]).toEqual([409, undefined]);
  });
});

describe('an expense opened from Today', () => {
  test('is the same one, beside what waits there, and goes on in that queue', async () => {
    const { body } = await draw(One, `${pathOf(2)}?from=today`);
    expect(vi.mocked(loadBoard)).not.toHaveBeenCalled();
    expect([...answersOf(body).keys()]).toEqual(['Reject', 'Ask', 'Accept']);
    expect(receiptOf(body)).toContain(photoOf(7).id);
    // Today has them by how long they wait alone; the team counts only in the list of the season.
    const order = [...WAITING.keys()];
    const next = order[(order.indexOf(expenseId(2)) + 1) % order.length] ?? '';
    expect(hrefNamed(receiptOf(body), 'Later')).toBe(`${LIST}/${next}?from=today`);
    expect(footOf(body)).toContain(`action="${reviewOf(2)}?from=today"`);
  });

  test('answered leads to the next of Today, and with none left stays with what was answered', async () => {
    const form = { decision: 'accepted', expected: '3' };
    const next = await draw(Review, `${reviewOf(4)}?from=today`, { form });
    expect(next.led).toBe(`${pathOf(5)}?from=today&done=review.accepted&of=${expenseId(4)}`);
    vi.mocked(loadWaiting).mockResolvedValue(new Map([...WAITING].slice(0, 1)));
    const last = await draw(Review, `${reviewOf(1)}?from=today`, { form });
    expect(last.led).toBe(`${pathOf(1)}?from=today&done=review.accepted&of=${expenseId(1)}`);
  });
});

describe('the export', () => {
  const opens = (query: string, ask?: Ask): Promise<Drawn> =>
    draw(List, `${LIST}?export=1${query}`, ask);

  test('is one sheet over the list: the season, the receipts, the kind of file', async () => {
    const other = { ...SEASON, id: '5eed0002-0000-4000-8000-000000000002', featured: false };
    vi.mocked(loadPacks).mockResolvedValue(packsOf({ seasons: [SEASON, other] }));
    const sheet = sheetOf((await opens('')).body);
    expect(sheet).toContain('action="/admin/money/export/packs"');
    expect(sheet).toMatch(/<select[^>]*name="season"/);
    expect(sheet).toMatch(/<input type="checkbox" name="receipts" value="yes"(?! checked)/);
    expect(sheet).toMatch(/name="format" value="xlsx" checked/);
    // Nothing narrows the list: there is nothing to choose of it.
    expect(sheet).not.toContain('name="narrowed"');
  });

  test('offers only what the list shows when the list is narrowed', async () => {
    const sheet = sheetOf((await opens(`&team=${ORCHARD}`)).body);
    expect(sheet).toContain(`name="team" value="${ORCHARD}"`);
    expect(sheet).toMatch(new RegExp(`name="narrowed" value="${SEASON.id}" checked`));
  });

  test('has a link at the foot of the list, for a phone, whose title has no room for its button', async () => {
    const { body } = await draw(List, `${LIST}?state=all`);
    const links = [...body.matchAll(/<a([^>]*)href="([^"]*export=1[^"]*)"/g)];
    expect(links.map(([, before = '']) => before.includes('ap-desk'))).toEqual([true, false]);
    expect(new Set(links.map(([, , href]) => href)).size).toBe(1);
    expect(wordsOf(elementOf(body, 'p', 'class="ex-foot"'))).toBe('Export');
  });

  test('is neither offered nor drawn to whoever exports no money', async () => {
    const { body } = await opens('', { who: LEADER });
    expect(sheetOf(body)).toBe('');
    expect(body).not.toContain('export=1');
    expect(vi.mocked(loadPacks)).not.toHaveBeenCalled();
  });

  test('without the receipts leads to the file of what was chosen', async () => {
    const form = { season: SEASON.id, format: 'csv', team: ORCHARD, narrowed: SEASON.id };
    const { led } = await draw(PacksPost, '/admin/money/export/packs', { form });
    const file = new URL(led ?? '', 'https://app.example.org');
    expect(file.pathname).toBe('/admin/money/export/file');
    expect(Object.fromEntries(file.searchParams)).toEqual({
      season: SEASON.id,
      team: ORCHARD,
      format: 'csv',
    });
    expect(performAskPack).not.toHaveBeenCalled();
  });

  test('leaves the filters out with the box unticked, and for another season than theirs', async () => {
    for (const narrowed of ['', '5eed0002-0000-4000-8000-000000000009']) {
      const form = { season: SEASON.id, format: 'xlsx', team: ORCHARD, narrowed };
      const { led } = await draw(PacksPost, '/admin/money/export/packs', { form });
      expect(led).not.toContain('team=');
    }
  });

  test('with the receipts asks for a pack and leads back to the sheet', async () => {
    const form = { season: SEASON.id, format: 'xlsx', receipts: 'yes' };
    const { led } = await draw(PacksPost, '/admin/money/export/packs', { form });
    expect(vi.mocked(performAskPack).mock.calls[0]?.[2].get('season')).toBe(SEASON.id);
    expect(led).toBe(`${LIST}?season=${SEASON.id}&export=1&done=pack.asked`);
  });

  test('refused is drawn again over the list, with what was ticked', async () => {
    vi.mocked(performAskPack).mockRejectedValue(new FinanceError('waiting'));
    const form = { season: SEASON.id, format: 'pdf', receipts: 'yes' };
    const { body, status, led } = await draw(PacksPost, '/admin/money/export/packs', { form });
    expect([status, led]).toEqual([409, undefined]);
    const sheet = sheetOf(body);
    expect(sheet).toContain('role="alert"');
    expect(sheet).toMatch(/name="receipts" value="yes" checked/);
    expect(sheet).toMatch(/name="format" value="pdf" checked/);
    expect(listOf(body)).not.toBe('');
  });

  test('whose packs cannot be read leaves the list where it is', async () => {
    vi.mocked(loadPacks).mockRejectedValue(new Error('no database'));
    const { body, status } = await opens('');
    expect(status).toBe(200);
    expect(sheetOf(body)).not.toContain('<form method="post"');
    expect(groupsOf(body)).toHaveLength(4);
  });
});

describe('the old addresses', () => {
  test.each([
    [OldList, '/admin/money/expenses?season=x&state=queried', `${LIST}?season=x&state=queried`],
    [OldOne, `/admin/money/expenses/${expenseId(3)}?lang=ro`, `${pathOf(3)}?lang=ro`],
    [
      OldNew,
      `/admin/money/expenses/new?corrects=${expenseId(7)}`,
      `${LIST}/new?corrects=${expenseId(7)}`,
    ],
    [OldReview, '/admin/money/review?team=y', `${LIST}?team=y&state=submitted`],
    [Review, `${reviewOf(3)}?from=today`, `${pathOf(3)}?from=today`],
    [OldExport, '/admin/money/export?season=x', `${LIST}?season=x&export=1`],
    [PacksPost, '/admin/money/export/packs?season=x', `${LIST}?season=x&export=1`],
  ])('lead on in one step with what they carry (%#)', async (page, path, to) => {
    const { led } = await draw(page, path);
    const at = new URL(led ?? '', 'https://app.example.org');
    const wanted = new URL(to, 'https://app.example.org');
    expect(at.pathname).toBe(wanted.pathname);
    expect(Object.fromEntries(at.searchParams)).toEqual(Object.fromEntries(wanted.searchParams));
  });
});

describe('whoever reviews and sees no money', () => {
  const REVIEW = '/admin/money/review';
  const as = standInFor('treasurer', 'expenses.review');
  /** Every address of the body that opens an expense or the list of them. */
  const ofExpenses = (body: string): string[] =>
    [...body.matchAll(/\b(?:href|action)="([^"]*)"/g)].flatMap(([, to = '']) =>
      /^(\/admin)?\/money\/(expenses|review)/.test(to) ? [to.replaceAll('&amp;', '&')] : [],
    );

  test('has the list at the address of the review, and every link stays there', async () => {
    vi.mocked(loadBoard).mockResolvedValue(boardOf({ canEnter: false }));
    const { body, status, led } = await draw(OldReview, REVIEW, { as });
    expect([status, led]).toEqual([200, undefined]);
    expect(groupsOf(body).map(([, rows]) => rows)).toEqual([[4], [2, 1], [3], [5]]);
    const ways = ofExpenses(body);
    expect(ways.length).toBeGreaterThan(8);
    expect(ways.filter((to) => !to.startsWith(REVIEW))).toEqual([]);
    // What is drawn is their part of Money, and the menu holds it.
    expect(wordsOf(elementOf(body, 'h1', ''))).toBe('Money');
    expect(body).not.toContain('export=1');
  });

  test('has the open one there, answers it there and is led to the next one there', async () => {
    const { body, status, led } = await draw(Review, `${reviewOf(2)}?team=${ORCHARD}`, { as });
    expect([status, led]).toEqual([200, undefined]);
    expect([...answersOf(body).keys()]).toEqual(['Reject', 'Ask', 'Accept']);
    expect(hrefNamed(footOf(body), 'Ask')).toBe(`${reviewOf(2)}?team=${ORCHARD}&ask=question`);
    expect(hrefNamed(receiptOf(body), 'Later')).toBe(`${reviewOf(1)}?team=${ORCHARD}`);
    const form = { decision: 'accepted', expected: '3' };
    const next = await draw(Review, reviewOf(2), { as, form });
    expect(next.led).toBe(`${reviewOf(1)}?done=review.accepted&of=${expenseId(2)}`);
    vi.mocked(loadBoard).mockResolvedValue(
      boardOf({ waiting: new Map([...WAITING].filter(([id]) => id === expenseId(3))) }),
    );
    const last = await draw(Review, reviewOf(3), { as, form });
    expect(last.led).toBe(`${REVIEW}?state=submitted&done=review.accepted&of=${expenseId(3)}`);
  });

  test('is told there of an expense that is not there, and of one that cannot be read', async () => {
    expect((await draw(Review, reviewOf(99), { as })).status).toBe(404);
    vi.mocked(loadBoard).mockRejectedValue(new Error('no database'));
    const { body, status } = await draw(OldReview, REVIEW, { as });
    expect(status).toBe(500);
    expect(body).not.toContain('pk-beside');
  });
});

describe('a new expense', () => {
  const { teams, categories } = boardOf();
  const given = { seasons: [SEASON], season: SEASON, teams, categories, pot: true };

  test('begins with its receipt, and every form is posted to the address that takes it', async () => {
    vi.mocked(loadNewExpensePage).mockResolvedValue({
      ...given,
      original: undefined,
      capture: undefined,
    });
    const start = await draw(New, `${LIST}/new`);
    expect(start.body).toMatch(/<input[^>]*type="file"/);
    expect(wordsOf(start.body)).toContain('Drop the receipt here');
    const typed = await draw(New, `${LIST}/new?typed=yes`);
    expect(typed.body).toMatch(/<form[^>]*method="post"[^>]*action="\/admin\/money\/expenses\/new/);
    // The shop is completed from the shops of earlier expenses.
    expect(typed.body).toContain('/admin/complete/shops');
  });

  test('that corrects another says which, and is of its kind and its currency', async () => {
    vi.mocked(loadNewExpensePage).mockResolvedValue({
      ...given,
      original: openedOf(7).expense,
      capture: undefined,
    });
    const { body } = await draw(New, `${LIST}/new?corrects=${expenseId(7)}`);
    expect(vi.mocked(loadNewExpensePage).mock.calls[0]?.[3]).toBe(expenseId(7));
    expect(wordsOf(body)).toContain('MDL 486.50');
    expect(body).toMatch(
      /name="category" value="5eed0005-0000-4000-8000-000000000001"[^>]* checked/,
    );
    expect(body).toMatch(new RegExp(`name="corrects" value="${expenseId(7)}"`));
  });
});
