/**
 * The expenses of a season as their page reads and answers them (docs/slices/P1-22.md, 3.6 "Expenses"; docs/slices/P1-23.md,
 * sections 4, 9 and 10; docs/slices/P3-04.md, choice 7; FIN-09), asked of the seeded database as `app_rw` through the
 * loaders and the post of the page: the order of the list and the round it is worked through in, what each team has
 * left, the expense that looks like another, the same queue on Today, whoever was handed the review and sees no money or
 * that of one team alone (src/components/finance/reach.ts), and the shops a new one is completed from. The
 * seed has three expenses waiting: two of one team and one of the season's pot, sent between them.
 */
import type { APIContext } from 'astro';
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { loadActor } from '@platform/db/actor';
import { createPool } from '@platform/db/client';
import { translator } from '@platform/i18n';
import { createExpense, readExpense } from '@platform/season/finance/expenses';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { performReviewDecision } from '../src/components/finance/closing/actions.ts';
import { loadAside, loadWaiting } from '../src/components/finance/expenses/load.ts';
import {
  type ExpenseScreen,
  nextOf,
  readExpenses,
  readExpenseScreen,
} from '../src/components/finance/expenses/screen.ts';
import { leftIn } from '../src/components/finance/overview.ts';
import { loadSeasonMoney } from '../src/components/finance/season.ts';
import { POST as shops } from '../src/pages/admin/complete/shops.ts';
import { expensesToReview } from '../src/panel/queue/expenses.ts';
import { asStaff, asStaffHolding } from '../src/staff.ts';
import { standInFor } from './support/expenses-world.ts';

const LONG_TIMEOUT = 180_000;
const SEASON = '5eed0002-0000-4000-8000-000000000001';
const where = { requestId: 'example-request', page: 'example' };

let database: MigratedDatabase;
let pool: pg.Pool;
/** Who reviews, who leads the team of two of the three, and who leads another team. */
let ana: Actor;
let nadia: Actor;
let radu: Actor;
let fuel: string;
let phones: string;
let correction: string;
let north: string;

const askedBy = (actor: Actor, address: string) => ({
  pool,
  actor,
  url: new URL(address, 'https://app.example.org'),
  t: translator('en'),
  locale: 'en' as const,
  where,
});

/** The page of the expenses, or of the one whose id is given, as `actor` has it. */
async function screenOf(actor: Actor, address: string, expense?: string): Promise<ExpenseScreen> {
  const asked = askedBy(actor, address);
  const read =
    expense === undefined ? await readExpenses(asked) : await readExpenseScreen(asked, expense);
  if (read.kind !== 'drawn') throw new Error(`The page was not drawn: ${read.kind}`);
  return read.screen;
}

const orderOf = (screen: ExpenseScreen): string[] =>
  (screen.list?.groups ?? []).flatMap((group) => group.rows.map((row) => row.id));

/** Decides on `expense` as the page's post does. */
async function decide(expense: string, decision: string, note = ''): Promise<void> {
  const { version } = await asStaff(pool, ana, 'money.view', (client) =>
    readExpense(client, expense),
  );
  await asStaffHolding(pool, ana, 'expenses.review', ['entered_by_treasurer'], (client) =>
    performReviewDecision(
      client,
      expense,
      new URLSearchParams({ decision, expected: String(version), note }),
    ),
  );
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 4);
  const loaded = async (person: string | undefined): Promise<Actor> => {
    const actor =
      person === undefined ? undefined : await loadActor(pool, person, { secondFactor: true });
    if (actor === undefined) throw new Error('The seed has not who the test asks for');
    return actor;
  };
  ana = await loaded(SEED_PEOPLE.find((each) => each.givenName === 'Ana')?.id);
  const waiting = [...((await loadWaiting(pool, ana, SEASON, where))?.keys() ?? [])];
  const [first, second, third] = waiting;
  if (first === undefined || second === undefined || third === undefined || waiting.length !== 3) {
    throw new Error('The seed no longer has three expenses waiting');
  }
  [fuel, phones, correction] = [first, second, third];
  const rows = (await screenOf(ana, '/money/expenses')).list?.board.rows ?? [];
  const sent = rows.find((row) => row.id === fuel);
  north = sent?.team ?? '';
  // Her role waits for a second factor in the seed: here she is given what it gives once that is set up.
  const leader = PERSONAS.find((each) => each.name === 'team leader of team A');
  const leads = leader === undefined ? undefined : actorOf(leader);
  if (sent === undefined || leads === undefined) throw new Error('There is no leader to ask');
  nadia = {
    ...leads,
    person: sent.author,
    assignments: leads.assignments.map((each) => ({
      ...each,
      scope: { type: 'team', id: north, season: SEASON },
    })),
  };
  radu = await loaded(rows.find(({ team }) => team !== null && team !== north)?.author);
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('the list', () => {
  test('has the two of the team first and the pot last, and goes round in that order', async () => {
    const screen = await screenOf(ana, '/money/expenses');
    expect(screen.list?.chip).toBe('review');
    expect(orderOf(screen)).toEqual([fuel, correction, phones]);
    // The first is drawn beside the list, with its answers.
    expect([screen.first, screen.opened?.expense.id, screen.reviews]).toEqual([true, fuel, true]);
    const last = await screenOf(ana, '/money/expenses', phones);
    expect(last.around).toEqual({ at: 3, total: 3, previous: correction, next: fuel });
  });

  test('narrowed to a team keeps to it, and the pot has its own', async () => {
    const team = await screenOf(ana, `/money/expenses?team=${north}&state=submitted`);
    expect(orderOf(team)).toEqual([fuel, correction]);
    const pot = await screenOf(ana, '/money/expenses?team=pot&state=submitted');
    expect(orderOf(pot)).toEqual([phones]);
  });

  test('says of each team what the overview says it has left', async () => {
    const { list } = await screenOf(ana, '/money/expenses');
    const money = await loadSeasonMoney(pool, ana, SEASON);
    const currency = money?.budget.budget?.currency;
    if (money === undefined || currency === undefined) throw new Error('The seed has no budget');
    const left = new Map(
      [...money.teams, money.pot].flatMap(({ figures }) => {
        const amountMinor = leftIn(figures, currency);
        return amountMinor === undefined
          ? []
          : [[figures.team, { amountMinor, currency }] as const];
      }),
    );
    expect(left.has(north)).toBe(true);
    expect(list?.board.aside.left).toEqual(left);
  });

  test('gives a leader the expenses of their own team, none of them to answer', async () => {
    const { list, reviews } = await screenOf(nadia, '/money/expenses?state=all');
    const teams = new Set(list?.board.rows.map((row) => row.team));
    expect([...teams]).toEqual([north]);
    expect([reviews, list?.board.waiting]).toEqual([false, undefined]);
    const other = await readExpenseScreen(askedBy(nadia, '/money/expenses'), phones);
    expect(other.kind).toBe('missing');
  });
});

/** What `role` may review, and nothing else of it. */
const review = (role: 'treasurer' | 'coordinator') =>
  standInFor(role, 'expenses.review').assignments;

describe('whoever was handed the review', () => {
  /** What the list of everything holds; the order of the teams is of whoever reads the teams. */
  const heldBy = async (actor: Actor, address: string): Promise<string[]> =>
    orderOf(await screenOf(actor, address)).sort();

  test('and sees no money has the whole list, its answers and the next one, without what is left', async () => {
    const alone: Actor = { ...ana, assignments: review('treasurer') };
    const screen = await screenOf(alone, '/admin/money/review');
    expect(orderOf(screen)).toEqual([fuel, correction, phones]);
    expect([screen.opened?.expense.id, screen.reviews]).toEqual([fuel, true]);
    expect(screen.opened?.names.size).toBeGreaterThan(0);
    expect(screen.list?.groups[0]?.name).toBeDefined();
    expect([screen.list?.board.aside.left.size, screen.list?.board.canEnter]).toEqual([0, false]);
    expect((await screenOf(alone, '/admin/money/review', phones)).around?.at).toBe(3);
    expect(await nextOf(askedBy(alone, '/admin/money/review'), phones)).toBe(fuel);
    expect(await heldBy(alone, `/admin/money/review?season=${SEASON}&state=all`)).toEqual(
      await heldBy(ana, '/money/expenses?state=all'),
    );
  });

  test('and leads a team has what waits everywhere, and opens it from Today', async () => {
    const leads: Actor = {
      ...nadia,
      assignments: [...nadia.assignments, ...review('treasurer')],
    };
    // Nobody reviews their own: what the leader sent is in the list and waits for somebody else.
    const waits = (await screenOf(leads, '/money/expenses')).list?.board.waiting;
    expect(waits?.has(phones)).toBe(true);
    expect(waits?.has(fuel)).toBe(false);
    const opened = await screenOf(leads, '/money/expenses?from=today', phones);
    expect([opened.opened?.expense.id, opened.reviews]).toEqual([phones, true]);
    expect(await heldBy(leads, '/money/expenses?state=all')).toEqual(
      await heldBy(ana, '/money/expenses?state=all'),
    );
  });
});

describe('an expense that looks like another', () => {
  let again: string;

  beforeAll(async () => {
    again = await asStaff(pool, nadia, 'expenses.enter', async (client) => {
      const { current } = await readExpense(client, fuel);
      return createExpense(client, {
        season: null,
        team: north,
        values: { ...current, merchant: `  ${(current.merchant ?? '').toUpperCase()}` },
        submit: true,
      });
    });
  }, LONG_TIMEOUT);

  const alike = async () => (await loadAside(pool, ana, SEASON, [], where)).alike;

  test('is the later of the two, by its shop, its day and its amount', async () => {
    const found = await alike();
    expect(found.get(again)).toMatchObject({ id: fuel, state: 'submitted', acceptedOn: null });
    // The first one is no double, and a correcting entry is none of what it corrects.
    expect([...found.keys()]).toEqual([again]);
  });

  test('stands beside the photograph of the other, and says when that one was accepted', async () => {
    await decide(fuel, 'accepted');
    const { opened } = await screenOf(ana, '/money/expenses', again);
    expect(opened?.double?.id).toBe(fuel);
    expect(opened?.double?.acceptedOn).toBeInstanceOf(Date);
  });

  test('rejected, it is told no more', async () => {
    await decide(again, 'rejected', 'Example: sent twice');
    expect((await alike()).size).toBe(0);
  });
});

describe('the way through what waits', () => {
  test('goes on to the next of the list, from Today to the next of Today', async () => {
    const order = await asStaffHolding(
      pool,
      ana,
      'expenses.review',
      ['entered_by_treasurer'],
      (client) => expensesToReview(client, SEASON, 5),
    );
    expect(order.map((row) => row.id)).toEqual([phones, correction]);
    expect(await nextOf(askedBy(ana, '/money/expenses'), correction)).toBe(phones);
    expect(await nextOf(askedBy(ana, '/money/expenses?from=today'), phones)).toBe(correction);
  });

  test('an expense that was answered has no answers any more, and leads on to what still waits', async () => {
    await decide(phones, 'queried', 'Example: which shop?');
    const { reviews, around } = await screenOf(ana, '/money/expenses?state=submitted', phones);
    expect(reviews).toBe(false);
    expect(around).toEqual({ at: 0, total: 0, previous: undefined, next: correction });
    expect((await screenOf(ana, '/money/expenses?state=queried')).list?.board.rows).toContainEqual(
      expect.objectContaining({ id: phones, state: 'queried' }),
    );
  });

  test('after the last one nothing is next', async () => {
    expect(await nextOf(askedBy(ana, '/money/expenses'), correction)).toBeUndefined();
  });
});

describe('the shops of a new expense', () => {
  async function shopsOf(actor: Actor, words: string): Promise<string[]> {
    const url = new URL('https://app.example.org/admin/complete/shops');
    const body = new URLSearchParams({ words }).toString();
    const response = await shops({
      url,
      request: new Request(url, {
        method: 'POST',
        body,
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'content-length': String(body.length),
        },
      }),
      cookies: { get: () => undefined },
      locals: {
        requestId: 'example-request',
        access: { session: { sub: 'example' }, person: actor.person, actor, decision: undefined },
        services: () => ({ pool }),
      },
    } as unknown as APIContext);
    expect(response.status).toBe(200);
    const { answers } = (await response.json()) as { answers: { name: string }[] };
    return answers.map((each) => each.name);
  }

  test('are those of earlier expenses, each once, for a leader those of their own team', async () => {
    expect(await shopsOf(nadia, 'example mark')).toEqual(['Example Market']);
    expect(await shopsOf(radu, 'guest')).toEqual(['Example Guest House']);
    expect(await shopsOf(radu, 'market')).toEqual([]);
    expect(await shopsOf(nadia, 'guest')).toEqual([]);
  });
});

describe('a leader who was handed the review of what a Treasurer entered', () => {
  let entered: string;

  beforeAll(async () => {
    const teo = await loadActor(
      pool,
      SEED_PEOPLE.find((each) => each.givenName === 'Teo')?.id ?? '',
      {
        secondFactor: true,
      },
    );
    if (teo === undefined) throw new Error('The seed has no Treasurer');
    entered = await asStaff(pool, teo, 'expenses.enter', async (client) => {
      const { current } = await readExpense(client, phones);
      return createExpense(client, {
        season: SEASON,
        team: null,
        values: { ...current, merchant: 'Example Printer', spentOn: '2026-07-02' },
        submit: true,
      });
    });
  }, LONG_TIMEOUT);

  test('has it beside the expenses of their own team, the latest day first, and decides on it', async () => {
    const own = orderOf(await screenOf(nadia, '/money/expenses?state=all'));
    const both: Actor = {
      ...nadia,
      assignments: [...nadia.assignments, ...review('coordinator')],
    };
    const { list } = await screenOf(both, '/money/expenses?state=all');
    const rows = list?.board.rows ?? [];
    expect(rows.map((row) => row.id).sort()).toEqual([...own, entered].sort());
    const days = rows.map((row) => row.current.spentOn);
    expect(days).toEqual([...days].sort().reverse());
    expect([...(list?.board.waiting?.keys() ?? [])]).toEqual([entered]);
    const opened = await screenOf(both, '/money/expenses?from=today', entered);
    expect([opened.opened?.expense.team, opened.reviews]).toEqual([null, true]);
    // Of their own team they read as before, and what the review does not open is not there.
    expect((await screenOf(both, '/money/expenses', own[0])).reviews).toBe(false);
    expect((await readExpenseScreen(askedBy(both, '/money/expenses'), phones)).kind).toBe(
      'missing',
    );
  });
});
