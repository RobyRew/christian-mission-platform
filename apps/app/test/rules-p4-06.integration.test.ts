/**
 * Two rules of P4-06 that live in the app (docs/hardening.md, "The rules their builders named", P4-06):
 * who has the answers of the review on an expense, which its page asks of `loadWaiting`
 * (apps/app/src/components/finance/expenses/load.ts) since the queue has no page of its own (docs/slices/P1-23.md), asked of
 * the seeded database as `app_rw` for the actors of the access harness, and `actOnSeason` of the lifecycle's
 * actions (apps/app/src/components/lifecycle/actions.ts), asked of a pool that only counts the connections
 * asked of it, so that a refusal before the store shows as none. Names are invented.
 */
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { LifecycleError } from '@platform/db/lifecycle/errors';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../../../packages/db/src/client.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { loadWaiting } from '../src/components/finance/expenses/load.ts';
import { actOnSeason } from '../src/components/lifecycle/actions.ts';
import { UnknownAction } from '../src/components/staff/form.ts';

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;
let pool: pg.Pool;

function personaActor(name: string) {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor ${name}`);
  return actor;
}

interface Found {
  id: string;
  author: string;
  season: string;
}

async function expenseWhere(condition: string): Promise<Found> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<Found>(
      `select id::text as id, author_id::text as author, season_id::text as season
         from expense where ${condition} order by id limit 1`,
    );
    const [row] = rows;
    if (row === undefined) throw new Error(`The seed holds no expense where ${condition}`);
    return row;
  });
}

/** Whether `expense` waits for the answer of `actor`: only then has its page the three answers. */
async function decides(actor: Actor, expense: Found): Promise<boolean> {
  const where = { requestId: 'example-request', page: 'example' };
  const waiting = await loadWaiting(pool, actor, expense.season, where);
  return waiting?.has(expense.id) === true;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 2);
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('only a submitted expense that the reader may review and did not write waits for their answer', () => {
  test('the reviewers of the organisation are given true for a submitted expense of someone else', async () => {
    const submitted = await expenseWhere(`state = 'submitted'`);
    for (const reviewer of ['system admin', 'treasurer of the organisation']) {
      expect(await decides(personaActor(reviewer), submitted)).toBe(true);
    }
  });

  test('the same reviewers are given false for an expense that is not submitted', async () => {
    for (const state of ['accepted', 'draft', 'queried', 'rejected']) {
      const expense = await expenseWhere(`state = '${state}'`);
      expect(await decides(personaActor('system admin'), expense)).toBe(false);
    }
  });

  test('a reviewer is given false for the expense they wrote themselves', async () => {
    const submitted = await expenseWhere(`state = 'submitted'`);
    const author = { ...personaActor('system admin'), person: submitted.author };
    expect(await decides(author, submitted)).toBe(false);
  });

  test('a reader who holds the review nowhere is given false for a submitted expense', async () => {
    const submitted = await expenseWhere(`state = 'submitted'`);
    for (const reader of ['director', 'missionary of season A']) {
      expect(await decides(personaActor(reader), submitted)).toBe(false);
    }
  });
});

describe('actOnSeason refuses `unconfirmed` without the box and an unknown action as UnknownAction', () => {
  let connections = 0;
  const counting = {
    connect: (): Promise<never> => {
      connections += 1;
      return Promise.reject(new Error('The store was reached'));
    },
    query: (): Promise<never> => {
      connections += 1;
      return Promise.reject(new Error('The store was reached'));
    },
  } as unknown as pg.Pool;
  const season = '5eed0002-0000-4000-8000-000000000001';
  const input = (form: Record<string, string>) => ({
    season,
    form: new URLSearchParams(form),
    organisation: 'Example Mission',
    locale: 'en',
  });
  const act = (form: Record<string, string>) =>
    actOnSeason(counting, personaActor('system admin'), input(form));

  test('a decision without the box is refused as unconfirmed before the store is reached, with any other value of it too', async () => {
    for (const form of [
      { action: 'decide' },
      { action: 'decide', confirm: 'no' },
      { action: 'decide', confirm: 'on' },
    ]) {
      connections = 0;
      const refusal = await act(form).catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(LifecycleError);
      expect((refusal as LifecycleError).code).toBe('unconfirmed');
      expect(connections).toBe(0);
    }
  });

  test('a decision with the box reaches the store', async () => {
    connections = 0;
    await expect(act({ action: 'decide', confirm: 'yes' })).rejects.toThrow(
      'The store was reached',
    );
    expect(connections).toBe(1);
  });

  test('an unknown action, and none, are refused as UnknownAction before the store is reached', async () => {
    for (const form of [{ action: 'erase', confirm: 'yes' }, {}]) {
      connections = 0;
      await expect(act(form)).rejects.toBeInstanceOf(UnknownAction);
      expect(connections).toBe(0);
    }
  });

  test('an export needs no box and reaches the store', async () => {
    connections = 0;
    await expect(act({ action: 'export' })).rejects.toThrow('The store was reached');
    expect(connections).toBe(1);
  });
});
