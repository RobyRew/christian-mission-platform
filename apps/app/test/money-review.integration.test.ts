/**
 * Where the review queue leads (docs/slices/P3-04.md, choice 7; FIN-09), asked of the seeded database as `app_rw`
 * through the loaders of its two pages: from an expense to the one after it, from a decision to the one after it,
 * from an expense somebody decided meanwhile, and within the team the list was narrowed to. The seed has three
 * expenses waiting: two of one team and, between them, one of the season's pot.
 */
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../../../packages/db/src/client.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { performReviewDecision } from '../src/components/finance/closing/actions.ts';
import {
  loadReviewExpense,
  loadReviewQueue,
  nextWaiting,
} from '../src/components/finance/closing/load.ts';
import { asStaffHolding } from '../src/staff.ts';

const LONG_TIMEOUT = 90_000;

let database: MigratedDatabase;
let pool: pg.Pool;
let season: string;
let treasurer: Actor;
let fuel: string;
let phones: string;
let correction: string;
let north: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 4);
  const rows = async (text: string, values: unknown[] = []): Promise<string[]> =>
    withClient(database.urls.admin, async (client) =>
      (await client.query<{ value: string }>(text, values)).rows.map((row) => row.value),
    );
  const [found] = await rows(
    `select id::text as value from season where slug = 'summer-camps-2027'`,
  );
  // Whoever reviews here entered nothing and leads no team.
  const [person] = await rows(
    `select a.person_id::text as value from application a
      where a.season_id = $1 and a.status = 'accepted'
        and not exists (select from team_member m where m.season_id = $1 and m.person_id = a.person_id)
        and not exists (select from expense e where e.author_id = a.person_id)
      order by a.person_id limit 1`,
    [found],
  );
  const persona = PERSONAS.find((each) => each.name === 'treasurer of the organisation');
  const actor = persona === undefined ? undefined : actorOf(persona);
  if (found === undefined || person === undefined || actor === undefined) {
    throw new Error('The seed gives no season or nobody to review');
  }
  season = found;
  treasurer = { ...actor, person };
  const { queue } = await loadReviewQueue(pool, treasurer, season);
  const [first, second, third] = queue;
  if (queue.length !== 3 || !first?.team || second?.team !== null || third?.team !== first.team) {
    throw new Error(
      'The seed no longer has a team, the pot and the same team waiting, in this order',
    );
  }
  [fuel, phones, correction, north] = [first.id, second.id, third.id, first.team];
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

/** Decides on `expense` as the page's post does. */
async function ask(expense: string): Promise<void> {
  const { expense: read } = await loadReviewExpense(pool, treasurer, expense);
  await asStaffHolding(pool, treasurer, 'expenses.review', ['entered_by_treasurer'], (client) =>
    performReviewDecision(
      client,
      expense,
      new URLSearchParams({
        decision: 'queried',
        expected: String(read.version),
        note: 'Example: which shop?',
      }),
    ),
  );
}

describe('the way through the review queue', () => {
  test('counts the whole season, or the team the list was narrowed to', async () => {
    const whole = await loadReviewExpense(pool, treasurer, fuel);
    expect(whole.place).toEqual({ number: 1, total: 3, previous: correction, next: phones });
    expect(whole.next).toBe(phones);

    const narrowed = await loadReviewExpense(pool, treasurer, fuel, north);
    expect(narrowed.place).toEqual({ number: 1, total: 2, previous: correction, next: correction });
    expect((await loadReviewExpense(pool, treasurer, phones, 'pot')).place).toBeUndefined();
  });

  test('goes on after the expense decided, also from its page opened again, and stays in the team', async () => {
    await ask(phones);
    expect(await nextWaiting(pool, treasurer, phones)).toBe(correction);
    // A button pressed twice, or a page left open while somebody else decided: no place, and a way onwards.
    const stale = await loadReviewExpense(pool, treasurer, phones);
    expect([stale.reviews, stale.place, stale.next]).toEqual([false, undefined, correction]);

    await ask(correction);
    expect(await nextWaiting(pool, treasurer, correction)).toBe(fuel);
    expect(await nextWaiting(pool, treasurer, correction, north)).toBe(fuel);
    expect(await nextWaiting(pool, treasurer, correction, 'pot')).toBeUndefined();

    await ask(fuel);
    expect(await nextWaiting(pool, treasurer, fuel)).toBeUndefined();
    expect((await loadReviewExpense(pool, treasurer, fuel)).next).toBeUndefined();
  });
});
