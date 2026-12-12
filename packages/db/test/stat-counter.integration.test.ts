/**
 * The counter of the donate action against a database (docs/slices/P1-10.md, "Part 2: the contract", 3 to 5
 * and 7; migrations/0028_stat_counter.sql): `count_stat` adds one to the row of today, in UTC, of a kind, a
 * country and the host a visitor came from; a day holds at most 200 hosts of a kind; `web_ro` runs the
 * function and reads nothing. Rows are read back and prepared through the superuser.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 60_000;
const DENIED = '42501';
const CHECK = '23514';
const INVALID_ARGUMENT = '22023';

/** The most hosts of one kind that a day tells apart. */
const HOSTS = 200;

let database: MigratedDatabase;

beforeAll(async () => {
  database = await migratedDatabase();
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await admin('delete from stat_counter');
});

async function admin<T = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

interface Row {
  today: boolean;
  kind: string;
  country: string;
  referrer: string;
  count: number;
}

async function rows(): Promise<Row[]> {
  return admin<Row>(
    `select day = (now() at time zone 'UTC')::date as today, kind, country, referrer, count::int as count
       from stat_counter order by day, kind, country, referrer`,
  );
}

/** Counts each click in turn, on one connection of the public site's role. */
async function count(...clicks: (readonly [country: string, referrer: string])[]): Promise<void> {
  await withClient(database.urls.web, async (client) => {
    for (const [country, referrer] of clicks) {
      await client.query(`select count_stat('donate', $1, $2)`, [country, referrer]);
    }
  });
}

/** The code a statement is refused with on a connection of its own, or `accepted`. */
async function outcome(url: string, text: string, values: unknown[] = []): Promise<string> {
  return withClient(url, (client) => client.query(text, values)).then(
    () => 'accepted',
    (error: unknown) => (error as { code?: string }).code ?? 'no code',
  );
}

/** Fills a day, counted back from today in UTC, with `hosts` different hosts of the kind. */
async function fill(hosts: number, daysAgo = 0): Promise<void> {
  await admin(
    `insert into stat_counter (day, kind, country, referrer)
     select (now() at time zone 'UTC')::date - $2::int, 'donate', 'RO', 'site-' || n || '.example'
       from generate_series(1, $1::int) as n`,
    [hosts, daysAgo],
  );
}

describe('count_stat', () => {
  test('two clicks of one country and host are one row of today with the count two', async () => {
    await count(['RO', 'search.example'], ['RO', 'search.example']);

    expect(await rows()).toEqual([
      { today: true, kind: 'donate', country: 'RO', referrer: 'search.example', count: 2 },
    ]);
  });

  test('another country, another host and no host are rows of their own', async () => {
    await count(['RO', 'search.example'], ['ES', 'search.example'], ['RO', 'news.example']);
    await count(['ZZ', ''], ['ZZ', '']);

    expect(await rows()).toEqual([
      { today: true, kind: 'donate', country: 'ES', referrer: 'search.example', count: 1 },
      { today: true, kind: 'donate', country: 'RO', referrer: 'news.example', count: 1 },
      { today: true, kind: 'donate', country: 'RO', referrer: 'search.example', count: 1 },
      { today: true, kind: 'donate', country: 'ZZ', referrer: '', count: 2 },
    ]);
  });

  test('clicks that arrive together are each counted', async () => {
    await Promise.all(Array.from({ length: 12 }, () => count(['RO', 'search.example'])));

    expect(await rows()).toEqual([
      { today: true, kind: 'donate', country: 'RO', referrer: 'search.example', count: 12 },
    ]);
  });

  test('the day is the day in UTC, whatever time zone the session reads the clock in', async () => {
    // Fourteen hours ahead and eleven behind: at any moment one of the two is on another day than UTC.
    for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      await withClient(database.urls.web, async (client) => {
        await client.query(`select set_config('TimeZone', $1, false)`, [zone]);
        await client.query(`select count_stat('donate', 'RO', '')`);
      });
    }

    expect(await rows()).toEqual([
      { today: true, kind: 'donate', country: 'RO', referrer: '', count: 2 },
    ]);
  });

  test('the 200th host of a day has a row of its own', async () => {
    await fill(HOSTS - 1);
    await count(['ES', 'last.example']);

    const counted = await rows();
    expect(counted).toHaveLength(HOSTS);
    expect(counted.filter((row) => row.referrer === 'last.example')).toHaveLength(1);
    expect(counted.filter((row) => row.referrer === 'other')).toEqual([]);
  });

  test('the 201st host and those after it are counted together under other', async () => {
    await fill(HOSTS);
    await count(['ES', 'late-one.example'], ['ES', 'late-two.example'], ['RO', 'late-one.example']);

    const counted = await rows();
    expect(counted.filter((row) => row.referrer.startsWith('late-'))).toEqual([]);
    expect(counted.filter((row) => row.referrer === 'other')).toEqual([
      { today: true, kind: 'donate', country: 'ES', referrer: 'other', count: 2 },
      { today: true, kind: 'donate', country: 'RO', referrer: 'other', count: 1 },
    ]);
  });

  test('on a full day a host already counted, and no host, keep their own rows', async () => {
    await fill(HOSTS);
    // `site-1.example` was counted from Romania: from Spain it is still the same host of that day.
    await count(['RO', 'site-1.example'], ['ES', 'site-1.example'], ['ES', '']);

    const counted = await rows();
    expect(counted.filter((row) => ['site-1.example', ''].includes(row.referrer))).toEqual([
      { today: true, kind: 'donate', country: 'ES', referrer: '', count: 1 },
      { today: true, kind: 'donate', country: 'ES', referrer: 'site-1.example', count: 1 },
      { today: true, kind: 'donate', country: 'RO', referrer: 'site-1.example', count: 2 },
    ]);
    expect(counted.filter((row) => row.referrer === 'other')).toEqual([]);
  });

  test('a visit without a host and the clicks under other are none of the 200', async () => {
    await fill(HOSTS - 1);
    await count(['RO', ''], ['RO', 'other'], ['RO', 'last.example']);

    expect((await rows()).filter((row) => row.referrer === 'last.example')).toEqual([
      { today: true, kind: 'donate', country: 'RO', referrer: 'last.example', count: 1 },
    ]);
  });

  test('the hosts of another day do not count against today', async () => {
    await fill(HOSTS, 1);
    await count(['RO', 'search.example']);

    expect((await rows()).filter((row) => row.today)).toEqual([
      { today: true, kind: 'donate', country: 'RO', referrer: 'search.example', count: 1 },
    ]);
  });

  test.each([
    ['a missing kind', [null, 'RO', ''], INVALID_ARGUMENT],
    ['a missing country', ['donate', null, ''], INVALID_ARGUMENT],
    ['a missing host', ['donate', 'RO', null], INVALID_ARGUMENT],
    ['a kind that is not counted', ['visit', 'RO', ''], CHECK],
    ['a country in small letters', ['donate', 'ro', ''], CHECK],
    ['a country of three letters', ['donate', 'ROU', ''], CHECK],
    ['a host in capitals', ['donate', 'RO', 'Search.example'], CHECK],
    ['a host with a port', ['donate', 'RO', 'search.example:8443'], CHECK],
    ['an address with a path', ['donate', 'RO', 'search.example/people'], CHECK],
    ['a host of 254 characters', ['donate', 'RO', 'a'.repeat(254)], CHECK],
  ])('%s is refused and counts nothing', async (_name, values, code) => {
    expect(await outcome(database.urls.web, 'select count_stat($1, $2, $3)', values)).toBe(code);
    expect(await rows()).toEqual([]);
  });

  test('a host of 253 characters is taken', async () => {
    const longest = 'a'.repeat(253);
    await count(['RO', longest]);

    expect((await rows()).map((row) => row.referrer)).toEqual([longest]);
  });
});

describe('who may do what with the counter', () => {
  test('web_ro reads and writes nothing of the table', async () => {
    await count(['RO', 'search.example']);
    for (const statement of [
      'select count from stat_counter',
      'select count(*) from stat_counter',
      `insert into stat_counter (day, kind, country, referrer) values (current_date, 'donate', 'RO', '')`,
      'update stat_counter set count = 100',
      'delete from stat_counter',
      'truncate stat_counter',
    ]) {
      expect([statement, await outcome(database.urls.web, statement)]).toEqual([statement, DENIED]);
    }

    expect(await rows()).toEqual([
      { today: true, kind: 'donate', country: 'RO', referrer: 'search.example', count: 1 },
    ]);
  });

  test('the other services neither run the function nor read the table', async () => {
    for (const role of ['app', 'worker'] as const) {
      const url = database.urls[role];
      expect([role, await outcome(url, `select count_stat('donate', 'RO', '')`)]).toEqual([
        role,
        DENIED,
      ]);
      expect([role, await outcome(url, 'select count from stat_counter')]).toEqual([role, DENIED]);
    }
    expect(await rows()).toEqual([]);
  });

  test('a row holds a day, a kind, a country, a host and a count, and no other column', async () => {
    const columns = await admin<{ name: string; type: string }>(
      `select column_name as name, data_type as type from information_schema.columns
        where table_schema = 'public' and table_name = 'stat_counter' order by column_name`,
    );

    expect(columns).toEqual([
      { name: 'count', type: 'bigint' },
      { name: 'country', type: 'text' },
      // A date: no row says at what time of the day anyone clicked.
      { name: 'day', type: 'date' },
      { name: 'kind', type: 'text' },
      { name: 'referrer', type: 'text' },
    ]);
  });
});
