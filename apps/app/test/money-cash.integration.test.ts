/**
 * The cash in hand of a team's page in the portal beside the team's reconciliation (docs/slices/P3-01.md and
 * P3-04.md; FIN-03, FIN-11), for the teams of the seed: both are asked of the seeded database as `app_rw`, the
 * first counted from the rows the page draws, the second by the database (`team_ledger`). And the day of a
 * new expense, which the form asks as today, yesterday or another day.
 */
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { cashOf } from '@platform/season/finance/summary';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../../../packages/db/src/client.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { performNewExpense } from '../src/components/finance/actions.ts';
import { loadPortalReconciliation } from '../src/components/finance/closing/load.ts';
import { loadTeamMoneyPage } from '../src/components/finance/load.ts';
import { asStaff } from '../src/staff.ts';

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;
let pool: pg.Pool;
let season: string;
let teams: string[];
let treasurer: Actor;

async function rows(text: string, values: unknown[] = []): Promise<string[]> {
  return withClient(database.urls.admin, async (client) =>
    (await client.query<{ value: string }>(text, values)).rows.map((row) => row.value),
  );
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 4);
  const [found] = await rows(
    `select id::text as value from season where slug = 'summer-camps-2027'`,
  );
  const [person] = await rows(
    `select person_id::text as value from role_assignment
      where role = 'treasurer' and active and revoked_at is null limit 1`,
  );
  const persona = PERSONAS.find((each) => each.name === 'treasurer of season A');
  const actor = persona === undefined ? undefined : actorOf(persona);
  if (found === undefined || person === undefined || actor === undefined) {
    throw new Error('The seed gives no season or no treasurer');
  }
  season = found;
  teams = await rows(`select id::text as value from team where season_id = $1`, [season]);
  treasurer = {
    ...actor,
    person,
    assignments: actor.assignments.map((each) => ({
      ...each,
      scope: { type: 'season' as const, id: season },
    })),
  };
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('the cash in hand and the reconciliation count the same cash', () => {
  test('for every team of the seed, by currency: what was confirmed, and what was accepted of what it paid', async () => {
    let compared = 0;
    for (const team of teams) {
      const page = await loadTeamMoneyPage(pool, treasurer, team);
      const { ledger } = await loadPortalReconciliation(pool, treasurer, team);
      const cash = cashOf(page.advances, page.expenses);
      for (const line of ledger.live) {
        const own = cash.find((each) => each.currency === line.currency);
        expect(own?.handedMinor ?? 0).toBe(line.handed);
        expect(own?.acceptedMinor ?? 0).toBe(line.advance);
        // Once nothing waits, the two differ by the leader's own money alone.
        if (ledger.pending === 0) expect((own?.leftMinor ?? 0) - line.own).toBe(line.balance);
        compared += 1;
      }
      // A currency the reconciliation does not name holds nothing it would count.
      for (const own of cash) {
        if (ledger.live.some((line) => line.currency === own.currency)) continue;
        expect([own.handedMinor, own.acceptedMinor]).toEqual([0, 0]);
      }
    }
    expect(compared).toBeGreaterThanOrEqual(2);
  });
});

describe('the day of a new expense', () => {
  const enter = async (fields: Record<string, string>): Promise<string | undefined> => {
    const { id } = await asStaff(pool, treasurer, 'expenses.enter', (client) =>
      performNewExpense(
        client,
        { season },
        new URLSearchParams({
          action: 'expense.draft',
          team: teams[0] ?? '',
          amount: '20',
          currency: 'MDL',
          category: 'ca7e0000-0000-4000-8000-000000000001',
          document: 'invoice',
          paidFrom: 'other',
          ...fields,
        }),
      ),
    );
    const [day] = await rows(
      `select to_char(spent_on, 'YYYY-MM-DD') as value from expense_revision where expense_id = $1`,
      [id],
    );
    return day;
  };

  test('"Another day" is the day of its own field; a day posted alone is that day', async () => {
    expect(await enter({ spentOn: 'other', spentOnOther: '2026-07-02' })).toBe('2026-07-02');
    expect(await enter({ spentOn: '2026-07-01', spentOnOther: '2026-07-02' })).toBe('2026-07-01');
    expect(await enter({ spentOn: '2026-07-01' })).toBe('2026-07-01');
  });

  test('"Another day" without a day is refused on the day', async () => {
    await expect(enter({ spentOn: 'other', spentOnOther: '' })).rejects.toMatchObject({
      code: 'invalid',
      fields: ['spentOn'],
    });
  });
});
