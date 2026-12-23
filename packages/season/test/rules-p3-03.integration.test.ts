/**
 * The rules of P3-03 that live in the season package's finance files (docs/hardening.md, "The rules their
 * builders named", P3-03): the reading of a typed rate and of the rate form, the ask of an address, the bank's
 * list and where it is asked, the days the job asks for, the storing of the bank's rates, the refusals the
 * database's guards turn into, and the sums that count base amounts. Each is written from its sentence,
 * beside the same input that should go through. The calls that read the database run on a migrated database
 * of their own, with rows written as the superuser and each call made as the service makes it. Names are
 * invented.
 */
import { SettingsError } from '@platform/core/settings';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { FinanceError } from '../src/finance/errors.ts';
import type { ExpenseState } from '../src/finance/expenses.ts';
import {
  conversionAskOf,
  daysWithoutRate,
  enterRate,
  readRateInput,
  readRateValue,
  storeBankRates,
} from '../src/finance/rates.ts';
import {
  fetchDailyRates,
  parseDailyRates,
  type RateFetcher,
  readRateSourceSettings,
  RateSourceError,
} from '../src/finance/source.ts';
import { type Figures, leftOf, spentIn, unratedOf } from '../src/finance/summary.ts';

const LONG_TIMEOUT = 90_000;
const ID = '5eed0399-0000-4000-8000-000000000001';

/** The refusal a call ends in, or null when it went through. */
async function failureOf(work: () => unknown): Promise<unknown> {
  try {
    await work();
    return null;
  } catch (error) {
    return error;
  }
}

describe('readRateValue refuses zero, more than 6 decimals and 100000 or above', () => {
  test('refuses each, and reads the values beside them', () => {
    for (const bad of [
      '0',
      '0.0',
      '0,000000',
      '1.1234567',
      '100000',
      '100000.5',
      '',
      'abc',
      '-1',
    ]) {
      expect(() => readRateValue(bad)).toThrow(
        expect.objectContaining({ code: 'invalid', fields: ['rate'] }),
      );
    }
    expect(() => readRateValue('0', 'amount')).toThrow(
      expect.objectContaining({ fields: ['amount'] }),
    );
    expect(readRateValue('0,000001')).toBe('0.000001');
    expect(readRateValue('1.123456')).toBe('1.123456');
    expect(readRateValue('99999.999999')).toBe('99999.999999');
    expect(readRateValue(' 19,5000 ')).toBe('19.5');
  });
});

describe('readRateInput needs a note and a valid uuid in replaces', () => {
  const form = {
    day: '2026-03-02',
    currency: 'eur',
    rate: '19,5',
    note: 'Example: bank site',
    replaces: '',
  };

  test('reads a form with a note and no correction, and one naming a rate', () => {
    expect(readRateInput(form)).toEqual({
      day: '2026-03-02',
      currency: 'EUR',
      rate: '19.5',
      note: 'Example: bank site',
      replaces: null,
    });
    expect(readRateInput({ ...form, replaces: ID.toUpperCase() }).replaces).toBe(ID);
  });

  test('names the note when it is missing or blank, and replaces when it is no uuid', () => {
    for (const note of ['', '   ', undefined, null]) {
      expect(() => readRateInput({ ...form, note })).toThrow(
        expect.objectContaining({ code: 'invalid', fields: ['note'] }),
      );
    }
    for (const replaces of ['not-a-uuid', '5eed0399', '5eed0399-0000-4000-8000-00000000000z']) {
      expect(() => readRateInput({ ...form, replaces })).toThrow(
        expect.objectContaining({ code: 'invalid', fields: ['replaces'] }),
      );
    }
  });
});

describe('conversionAskOf ignores an unknown currency and a day after tomorrow', () => {
  const ask = (query: string) => conversionAskOf(new URLSearchParams(query), '2026-03-05');

  test('keeps a known currency and a day up to tomorrow', () => {
    expect(ask('in=eur&at=2026-03-06')).toEqual({ in: 'EUR', at: '2026-03-06' });
    expect(ask('in=MDL&at=2026-01-01')).toEqual({ in: 'MDL', at: '2026-01-01' });
  });

  test('drops an unknown currency, a day after tomorrow and a day the calendar does not have', () => {
    expect(ask('in=GBP&at=2026-03-07')).toEqual({ in: undefined, at: undefined });
    expect(ask('in=&at=2026-02-31')).toEqual({ in: undefined, at: undefined });
    expect(ask('')).toEqual({ in: undefined, at: undefined });
  });
});

describe('parseDailyRates', () => {
  const valute = (code: string, nominal: string, value: string) =>
    `<Valute ID="1"><NumCode>1</NumCode><CharCode>${code}</CharCode><Nominal>${nominal}</Nominal><Name>x</Name><Value>${value}</Value></Valute>`;
  const list = (body: string, date = '02.03.2026') =>
    `<ValCurs Date="${date}" name="x">${body}</ValCurs>`;

  test('reads comma decimals, divides by Nominal, keeps only EUR, USD and RON and the first of a duplicate', () => {
    const read = parseDailyRates(
      list(
        valute('EUR', '1', '19,6543') +
          valute('GBP', '1', '23,1000') +
          valute('RON', '10', '39,4610') +
          valute('USD', '1', '17.0388') +
          valute('EUR', '1', '20,0000'),
      ),
    );
    expect(read.day).toBe('2026-03-02');
    expect(read.rates).toEqual([
      { currency: 'EUR', mdlPerUnit: '19.6543' },
      { currency: 'RON', mdlPerUnit: '3.946100' },
      { currency: 'USD', mdlPerUnit: '17.0388' },
    ]);
  });

  test('leaves out a currency whose value or nominal is out of form', () => {
    const read = parseDailyRates(
      list(
        valute('EUR', '0', '19,6') +
          valute('USD', '1', '0') +
          valute('RON', '1', 'abc') +
          valute('EUR', '1', '19,5'),
      ),
    );
    expect(read.rates).toEqual([{ currency: 'EUR', mdlPerUnit: '19.5' }]);
  });
});

describe('readRateSourceSettings', () => {
  test('is off when unset or blank', () => {
    expect(readRateSourceSettings({})).toBeUndefined();
    expect(readRateSourceSettings({ FX_RATES_URL: '   ' })).toBeUndefined();
  });

  test('takes https, and http on the machine itself, holding {date}', () => {
    expect(
      readRateSourceSettings({ FX_RATES_URL: 'https://rates.example.org/list?date={date}' }),
    ).toEqual({
      address: 'https://rates.example.org/list?date={date}',
    });
    expect(readRateSourceSettings({ FX_RATES_URL: 'http://127.0.0.1:8080/{date}' })).toEqual({
      address: 'http://127.0.0.1:8080/{date}',
    });
    expect(readRateSourceSettings({ FX_RATES_URL: 'http://localhost/{date}' })?.address).toBe(
      'http://localhost/{date}',
    );
  });

  test('names FX_RATES_URL for an address without {date}, plain http off the machine, or with user info', () => {
    for (const value of [
      'https://rates.example.org/list',
      'http://rates.example.org/{date}',
      'https://user:secret@rates.example.org/{date}',
      'https://user@rates.example.org/{date}',
      'ftp://rates.example.org/{date}',
      'not an address {date}',
    ]) {
      const error = (() => {
        try {
          readRateSourceSettings({ FX_RATES_URL: value });
          return null;
        } catch (thrown) {
          return thrown;
        }
      })();
      expect(error).toBeInstanceOf(SettingsError);
      expect(error).toMatchObject({ settings: ['FX_RATES_URL'] });
    }
  });
});

describe('fetchDailyRates gives RateSourceError status, network and size', () => {
  const settings = { address: 'https://rates.example.org/list?date={date}' };
  const answering =
    (answer: { ok: boolean; status: number; text(): Promise<string> }): RateFetcher =>
    () =>
      Promise.resolve(answer);
  const xml =
    '<ValCurs Date="02.03.2026"><Valute><CharCode>EUR</CharCode><Nominal>1</Nominal><Value>19,5</Value></Valute></ValCurs>';

  test('reads an answer that is 2xx and small', async () => {
    const read = await fetchDailyRates(
      settings,
      '2026-03-02',
      answering({ ok: true, status: 200, text: () => Promise.resolve(xml) }),
    );
    expect(read.rates).toEqual([{ currency: 'EUR', mdlPerUnit: '19.5' }]);
  });

  test('status for an answer that is not 2xx', async () => {
    const error = await failureOf(() =>
      fetchDailyRates(
        settings,
        '2026-03-02',
        answering({ ok: false, status: 503, text: () => Promise.resolve('') }),
      ),
    );
    expect(error).toBeInstanceOf(RateSourceError);
    expect(error).toMatchObject({ reason: 'status' });
  });

  test('network for a request that fails and for a body that cannot be read', async () => {
    const failing: RateFetcher = () => Promise.reject(new Error('refused'));
    expect(await failureOf(() => fetchDailyRates(settings, '2026-03-02', failing))).toMatchObject({
      reason: 'network',
    });
    const broken = answering({
      ok: true,
      status: 200,
      text: () => Promise.reject(new Error('cut')),
    });
    expect(await failureOf(() => fetchDailyRates(settings, '2026-03-02', broken))).toMatchObject({
      reason: 'network',
    });
  });

  test('size for an answer of more than a million characters', async () => {
    const long = answering({
      ok: true,
      status: 200,
      text: () => Promise.resolve(' '.repeat(1_000_001)),
    });
    expect(await failureOf(() => fetchDailyRates(settings, '2026-03-02', long))).toMatchObject({
      reason: 'size',
    });
    const edge = answering({
      ok: true,
      status: 200,
      text: () => Promise.resolve(xml + ' '.repeat(999_000)),
    });
    expect((await fetchDailyRates(settings, '2026-03-02', edge)).rates).toHaveLength(1);
  });
});

describe('spentIn, leftOf and unratedOf', () => {
  const part = (
    state: ExpenseState,
    base: { currency: 'MDL' | 'EUR' | 'USD' | 'RON'; amountMinor: number },
    unrated = 0,
    count = 1,
  ): Figures['spending'][number] => ({
    state,
    money: { amountMinor: 1, currency: 'MDL' },
    count,
    base,
    unrated,
  });
  const figures = (spending: Figures['spending']): Figures => ({
    team: null,
    allocationMinor: 10_000,
    advances: [],
    unconfirmed: 0,
    spending,
    flagged: 0,
  });

  test('spentIn and leftOf count the base amounts of the currency asked, accepted and waiting', () => {
    const total = figures([
      part('accepted', { currency: 'USD', amountMinor: 300 }),
      part('submitted', { currency: 'USD', amountMinor: 20 }),
      part('queried', { currency: 'USD', amountMinor: 5 }),
      part('draft', { currency: 'USD', amountMinor: 9_000 }),
      part('accepted', { currency: 'EUR', amountMinor: 700 }),
    ]);
    expect(spentIn(total, 'USD')).toEqual({ accepted: 300, waiting: 25 });
    expect(spentIn(total, 'EUR')).toEqual({ accepted: 700, waiting: 0 });
    expect(leftOf(total, 'USD')).toBe(10_000 - 325);
  });

  test('unratedOf counts the expenses without a rate that are not rejected', () => {
    const total = figures([
      part('accepted', { currency: 'USD', amountMinor: 0 }, 2, 3),
      part('draft', { currency: 'USD', amountMinor: 0 }, 1, 1),
      part('rejected', { currency: 'USD', amountMinor: 0 }, 4, 4),
      part('submitted', { currency: 'USD', amountMinor: 10 }, 0, 1),
    ]);
    expect(unratedOf(total)).toBe(3);
    expect(unratedOf(figures([]))).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Over a database
// ---------------------------------------------------------------------------------------------------------

let database: MigratedDatabase;

async function admin<T = unknown>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

/** Runs `work` as `app_rw` in `context`. */
function asApp<T>(context: Context, work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client: Client) => withContext(client, context, work));
}

/** Runs `work` as the worker in the context of the rates job. */
function asJob<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.worker, (client: Client) =>
    withContext(client, { system: 'fx-rates' }, work),
  );
}

async function addPerson(givenName: string): Promise<string> {
  const [row] = await admin<{ id: string }>(
    `insert into person (given_name, family_name, source, locale)
     values ($1, 'Example', 'staff', 'en') returning id::text as id`,
    [givenName],
  );
  if (row === undefined) throw new Error('No person written');
  return row.id;
}

const reviewing = (person: string, conditions: string[] = []): Context => ({
  actor: {
    person,
    purpose: 'expenses.review',
    permissions: ['expenses.review'],
    regions: [],
    seasons: [],
    teams: [],
    conditions,
  },
});

describe('daysWithoutRate lists the last 7 days lacking any of EUR, USD or RON, oldest first', () => {
  test('a day with all three is left out, a day with two is listed, and a day outside the week does not matter', async () => {
    for (const currency of ['EUR', 'USD', 'RON']) {
      await admin(
        `insert into fx_rate (rate_on, currency, mdl_per_unit, source) values ('2022-01-05', $1, 10, 'bnm')`,
        [currency],
      );
    }
    for (const currency of ['EUR', 'USD']) {
      await admin(
        `insert into fx_rate (rate_on, currency, mdl_per_unit, source) values ('2022-01-07', $1, 10, 'bnm')`,
        [currency],
      );
    }
    await admin(
      `insert into fx_rate (rate_on, currency, mdl_per_unit, source) values ('2022-01-03', 'EUR', 10, 'bnm')`,
    );
    const days = await asJob((client) => daysWithoutRate(client, '2022-01-10'));
    expect(days).toEqual([
      '2022-01-04',
      '2022-01-06',
      '2022-01-07',
      '2022-01-08',
      '2022-01-09',
      '2022-01-10',
    ]);
    expect(await asJob((client) => daysWithoutRate(client, '2022-01-10', 2))).toEqual([
      '2022-01-09',
      '2022-01-10',
    ]);
  });
});

describe('storeBankRates never replaces a rate already stored for the day and currency, and audits each stored row', () => {
  test('keeps the rate there and stores the others, one audit line for each stored row', async () => {
    await admin(
      `insert into fx_rate (rate_on, currency, mdl_per_unit, source) values ('2022-02-02', 'EUR', 19, 'bnm')`,
    );
    const stored = await asJob((client) =>
      storeBankRates(client, '2022-02-02', [
        { currency: 'EUR', mdlPerUnit: '20' },
        { currency: 'RON', mdlPerUnit: '4' },
      ]),
    );
    expect(stored).toBe(1);
    const rows = await admin<{ currency: string; mdl_per_unit: string; source: string }>(
      `select currency, mdl_per_unit::text, source from fx_rate where rate_on = '2022-02-02' order by currency`,
    );
    expect(rows).toEqual([
      { currency: 'EUR', mdl_per_unit: '19.000000', source: 'bnm' },
      { currency: 'RON', mdl_per_unit: '4.000000', source: 'bnm' },
    ]);
    expect(
      await asJob((client) =>
        storeBankRates(client, '2022-02-02', [{ currency: 'RON', mdlPerUnit: '5' }]),
      ),
    ).toBe(0);

    const audited = await admin<{ entity_id: string; actor_system: string }>(
      `select a.entity_id::text, a.actor_system from audit_event a
        join fx_rate r on r.id::text = a.entity_id
       where a.action = 'fx_rate.fetch' and r.rate_on = '2022-02-02'`,
    );
    expect(audited).toHaveLength(1);
    expect(audited[0]?.actor_system).toBe('fx-rates');
    expect(
      await admin(
        `select 1 from audit_event where action = 'fx_rate.fetch' and entity = 'fx_rate'`,
      ),
    ).toHaveLength(1);
  });
});

describe('enterRate is refused as the database refuses it', () => {
  const input = (day: string, currency: 'EUR' | 'USD' | 'RON', replaces: string | null = null) => ({
    day,
    currency,
    rate: '19.5',
    note: 'Example: written by hand',
    replaces,
  });

  test('a way held under entered_by_treasurer is not_found; the plain way enters the rate and records it', async () => {
    const person = await addPerson('Tudor');
    const refused = await failureOf(() =>
      asApp(reviewing(person, ['entered_by_treasurer']), (client) =>
        enterRate(client, input('2022-03-01', 'EUR')),
      ),
    );
    expect(refused).toBeInstanceOf(FinanceError);
    expect(refused).toMatchObject({ code: 'not_found' });
    expect(await admin(`select 1 from fx_rate where rate_on = '2022-03-01'`)).toHaveLength(0);

    const id = await asApp(reviewing(person), (client) =>
      enterRate(client, input('2022-03-01', 'EUR')),
    );
    const audited = await admin<{ action: string }>(
      `select action from audit_event where entity = 'fx_rate' and entity_id = $1`,
      [id],
    );
    expect(audited).toEqual([{ action: 'fx_rate.enter' }]);
  });

  test('a second first rate of a day is taken on day; a correction of one replaced is stale; a day after tomorrow is invalid on day', async () => {
    const person = await addPerson('Vera');
    const first = await asApp(reviewing(person), (client) =>
      enterRate(client, input('2022-03-02', 'USD')),
    );
    expect(
      await failureOf(() =>
        asApp(reviewing(person), (client) => enterRate(client, input('2022-03-02', 'USD'))),
      ),
    ).toMatchObject({
      code: 'taken',
      fields: ['day'],
    });
    await asApp(reviewing(person), (client) =>
      enterRate(client, input('2022-03-02', 'USD', first)),
    );
    expect(
      await failureOf(() =>
        asApp(reviewing(person), (client) => enterRate(client, input('2022-03-02', 'USD', first))),
      ),
    ).toMatchObject({
      code: 'stale',
    });
    const [days] = await admin<{ later: string }>(`select (current_date + 2)::text as later`);
    expect(
      await failureOf(() =>
        asApp(reviewing(person), (client) => enterRate(client, input(days?.later ?? '', 'USD'))),
      ),
    ).toMatchObject({
      code: 'invalid',
      fields: ['day'],
    });
  });
});
