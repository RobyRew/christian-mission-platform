/**
 * What a contribution came to is written down on the day it is marked paid (0098; docs/slices/P1-23.md, step C, Money,
 * Contributions): `contribution_guard` writes `paid_minor` and `paid_currency`, and `contribution_list` and
 * `money_income` read them, so that a later price of a region changes nothing that was paid. Contributions are written
 * as `app_rw` in a context of `contributions.set`, prices as the superuser, in one transaction that is rolled back.
 * Names are invented.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { withContext } from '../src/context.ts';
import { seed } from '../src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
  MIGRATIONS_DIRECTORY,
} from './support/database.ts';

const LONG_TIMEOUT = 120_000;

let database: MigratedDatabase;
let actor: string;
let season: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  await withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Ilie', 'Example', 'staff')
       returning id::text as id`,
    );
    actor = rows[0]?.id ?? '';
    const found = await client.query<{ id: string }>(
      `select id::text as id from season where slug = 'summer-camps-2027'`,
    );
    season = found.rows[0]?.id ?? '';
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

interface Listed {
  state: string;
  cost: string | null;
  amount: string | null;
  paid: string | null;
  paid_currency: string | null;
}

/** One accepted person of the season without a contribution, whose region has a price, and the statements of a test. */
interface Bench {
  application: string;
  region: string;
  /** A statement of the application, in the context of `contributions.set`. */
  app: (text: string, values?: unknown[]) => Promise<pg.QueryResult>;
  /** The price of the region from now on; null takes it away. */
  price: (minor: number | null) => Promise<void>;
  /** The contribution as the list of the season gives it. */
  listed: () => Promise<Listed | undefined>;
  /** The sum of the paid contributions in the currency of the region, as the money of the season counts it. */
  income: () => Promise<number>;
}

/** `work` in one transaction that is rolled back. */
async function bench(work: (at: Bench) => Promise<void>): Promise<void> {
  const marker = new Error('roll back');
  await withClient(database.urls.admin, (client) =>
    withContext(
      client,
      {
        actor: {
          person: actor,
          purpose: 'contributions.set',
          permissions: ['contributions.set', 'money.view'],
          regions: [],
          seasons: [],
          teams: [],
        },
      },
      async (inner) => {
        const { rows } = await inner.query<{ application: string; region: string }>(
          `select a.id::text as application, a.region_id::text as region
             from application a
             join season_cost k on k.season_id = a.season_id and k.region_id = a.region_id
            where a.season_id = $1 and a.status = 'accepted' and a.person_id <> $2
              and k.amount_minor is not null
              and not exists (select from contribution c where c.application_id = a.id)
            order by a.id limit 1`,
          [season, actor],
        );
        const [found] = rows;
        if (found === undefined) throw new Error('The seed gives no such application');
        const as = async <T>(role: string, run: () => Promise<T>): Promise<T> => {
          await inner.query(`set local role ${role}`);
          try {
            return await run();
          } finally {
            await inner.query('reset role').catch(() => undefined);
          }
        };
        await work({
          ...found,
          app: (text, values = []) => as('app_rw', () => inner.query(text, values)),
          price: async (minor) => {
            await inner.query(`delete from season_cost where season_id = $1 and region_id = $2`, [
              season,
              found.region,
            ]);
            if (minor === null) return;
            await inner.query(
              `insert into season_cost (season_id, region_id, amount_minor, currency)
               values ($1, $2, $3, 'RON')`,
              [season, found.region, minor],
            );
          },
          listed: async () => {
            const list = await as('app_rw', () =>
              inner.query<Listed>(
                `select state, cost_minor::text as cost, amount_minor::text as amount,
                        paid_minor::text as paid, paid_currency
                   from contribution_list($1) where application = $2`,
                [season, found.application],
              ),
            );
            return list.rows[0];
          },
          income: async () => {
            const sums = await as('app_rw', () =>
              inner.query<{ sum: string | null }>(
                `select amount_minor::text as sum from money_income($1)
                  where state = 'paid' and currency = 'RON'`,
                [season],
              ),
            );
            return Number(sums.rows[0]?.sum ?? 0);
          },
        });
        throw marker;
      },
    ).catch((error: unknown) => {
      if (error !== marker) throw error;
    }),
  );
}

const PAY = `insert into contribution (application_id, state) values ($1, 'paid')`;
const STATE = `update contribution set state = $2, version = version + 1 where application_id = $1`;
const AMOUNT = `update contribution set amount_minor = $2, currency = 'RON', version = version + 1
                 where application_id = $1`;

describe('what was paid is written down on the day it is marked paid (0098 contribution_guard)', () => {
  test('a later price changes neither the list nor the income of the season', async () => {
    await bench(async ({ application, app, price, listed, income }) => {
      await price(50000);
      const before = await income();
      await app(PAY, [application]);
      expect(await listed()).toMatchObject({ state: 'paid', paid: '50000', paid_currency: 'RON' });
      expect(await income()).toBe(before + 50000);
      await price(70000);
      expect(await listed()).toMatchObject({ cost: '70000', paid: '50000' });
      expect(await income()).toBe(before + 50000);
      // Written again as it stands, by a change that says nothing of the sum.
      await app(STATE, [application, 'paid']);
      expect(await listed()).toMatchObject({ paid: '50000' });
    });
  });

  test('the amount staff set is what was paid, and a new one is written over it', async () => {
    await bench(async ({ application, app, price, listed }) => {
      await price(50000);
      await app(PAY, [application]);
      await app(AMOUNT, [application, 30000]);
      expect(await listed()).toMatchObject({ amount: '30000', paid: '30000' });
    });
  });

  test('taken back it is as it was: nothing paid, the amount staff set kept, the price of the day followed', async () => {
    await bench(async ({ application, app, price, listed }) => {
      await price(50000);
      await app(PAY, [application]);
      await app(STATE, [application, 'pending']);
      expect(await listed()).toMatchObject({ state: 'pending', amount: null, paid: null });
      await price(70000);
      await app(STATE, [application, 'paid']);
      expect(await listed()).toMatchObject({ amount: null, paid: '70000' });
      await app(AMOUNT, [application, 30000]);
      await app(STATE, [application, 'pending']);
      expect(await listed()).toMatchObject({ amount: '30000', paid: null });
    });
  });

  test('where no sum was asked none is written, and a price that comes later is not read as paid', async () => {
    await bench(async ({ application, app, price, listed, income }) => {
      await price(null);
      const before = await income();
      await app(PAY, [application]);
      expect(await listed()).toMatchObject({ state: 'paid', cost: null, paid: null });
      await price(70000);
      expect(await listed()).toMatchObject({ cost: '70000', paid: null });
      expect(await income()).toBe(before);
    });
  });

  test('no statement of the application writes it', async () => {
    await bench(async ({ application, app }) => {
      await expect(
        app(
          `insert into contribution (application_id, state, paid_minor, paid_currency)
           values ($1, 'paid', 1, 'RON')`,
          [application],
        ),
      ).rejects.toMatchObject({ code: '42501' });
    });
    await bench(async ({ application, app }) => {
      await app(PAY, [application]);
      await expect(
        app(`update contribution set paid_minor = 1 where application_id = $1`, [application]),
      ).rejects.toMatchObject({ code: '42501' });
    });
  });
});

test('what was paid before 0098 has the amount it was read with until then', async () => {
  const text = readFileSync(join(MIGRATIONS_DIRECTORY, '0098_contribution_paid.sql'), 'utf8');
  const from = text.indexOf('alter table contribution no force');
  const end = 'alter table contribution force row level security;';
  const statements = text.slice(from, text.indexOf(end) + end.length);
  await withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await client.query('alter table contribution disable trigger contribution_guard');
      await client.query('update contribution set paid_minor = null, paid_currency = null');
      // As the owner of the tables, who runs the migrations and whom row security binds.
      await client.query('set local role migrator');
      await client.query(statements);
      await client.query('reset role');
      const { rows } = await client.query<Record<string, string | null>>(
        `select c.state, c.paid_minor::text as paid, c.paid_currency as currency,
                coalesce(c.amount_minor, k.amount_minor)::text as was,
                case when c.amount_minor is null then k.currency else c.currency end as was_currency
           from contribution c
           join application a on a.id = c.application_id
           left join season_cost k on k.season_id = a.season_id and k.region_id = a.region_id`,
      );
      const paid = rows.filter((row) => row['state'] === 'paid');
      expect(paid.length).toBeGreaterThan(0);
      for (const row of paid) {
        expect([row['paid'], row['currency']]).toEqual([row['was'], row['was_currency']]);
      }
      for (const row of rows.filter((each) => each['state'] !== 'paid')) {
        expect(row['paid']).toBeNull();
      }
    } finally {
      await client.query('rollback');
    }
  });
});
