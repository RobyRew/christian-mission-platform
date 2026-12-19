// Hardening review H5, P3-03.5 (docs/slices/P3-03.md, choice 7): a day of the `fx-rates` round that fails or
// is out of form does not cost the other days of the round their rates.
//
// The round's rates were stored in one transaction, so one day the database refused rolled back every other
// day with it; and a list that stated `31.02.2026` was filed under `2026-02-31`, which the database refused.
// The transactions and the reads and writes of the rates are stand-ins here: each `withContext` runs its work
// at once, and `storeBankRates` answers as each test says.
import { createLogger } from '@platform/core/log';
import { withContext } from '@platform/db/context';
import { daysWithoutRate, storeBankRates } from '@platform/season/finance/rates';
import { dailyRatesXml, type RateFetcher } from '@platform/season/finance/source';
import type { PoolClient } from 'pg';
import { beforeEach, expect, test, vi } from 'vitest';

import { fxRatesHandler } from './rates.ts';

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});
vi.mock('@platform/season/finance/rates', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, daysWithoutRate: vi.fn(), storeBankRates: vi.fn() };
});

const CLIENT = { name: 'stand-in client' } as unknown as PoolClient;
const SETTINGS = { address: 'https://rates.example.test/list?date={date}' };
const NOW = (): Date => new Date('2026-03-05T11:00:00Z');

/** Answers each day with the list `lists` gives it, written as the bank writes it. */
function fetcherOf(lists: Record<string, string>): RateFetcher {
  return (address) => {
    const match = /([0-9]{2})\.([0-9]{2})\.([0-9]{4})/.exec(address);
    const day = match === null ? '' : `${match[3] ?? ''}-${match[2] ?? ''}-${match[1] ?? ''}`;
    const text = lists[day];
    return Promise.resolve({
      ok: text !== undefined,
      status: text === undefined ? 404 : 200,
      text: () => Promise.resolve(text ?? ''),
    });
  };
}

async function round(fetcher: RateFetcher): Promise<Record<string, unknown>[]> {
  const lines: string[] = [];
  const log = createLogger({ service: 'worker', write: (line) => lines.push(line) });
  await fxRatesHandler(SETTINGS, { fetcher, now: NOW }).handle(
    { id: '5eed0399-0000-4000-8000-000000000001', payload: {}, attempt: 1 },
    { client: CLIENT, context: { system: 'fx-rates' }, log },
  );
  return lines.map((line) => JSON.parse(line) as Record<string, unknown>);
}

beforeEach(() => {
  vi.mocked(withContext).mockReset();
  vi.mocked(withContext).mockImplementation(((
    client: unknown,
    _context: unknown,
    work: (inner: unknown) => Promise<unknown>,
  ) => work(client)) as unknown as typeof withContext);
  vi.mocked(daysWithoutRate).mockReset();
  vi.mocked(daysWithoutRate).mockResolvedValue(['2026-03-03', '2026-03-04']);
  vi.mocked(storeBankRates).mockReset();
});

test('a day whose rates the database refuses does not cost the next day its rates', async () => {
  vi.mocked(storeBankRates).mockImplementation((_client, day) =>
    day === '2026-03-03' ? Promise.reject(new Error('refused')) : Promise.resolve(1),
  );
  const lines = await round(
    fetcherOf({
      '2026-03-03': dailyRatesXml('2026-03-03', { EUR: '19.5' }),
      '2026-03-04': dailyRatesXml('2026-03-04', { EUR: '19.6' }),
    }),
  );
  expect(storeBankRates).toHaveBeenCalledWith(CLIENT, '2026-03-04', [
    { currency: 'EUR', mdlPerUnit: '19.6' },
  ]);
  expect(lines.find((line) => line['msg'] === 'rates fetched')).toMatchObject({
    asked: 2,
    stored: 1,
    failed: 1,
  });
});

test('a list that states a day the calendar does not have is failed, and stores nothing', async () => {
  vi.mocked(storeBankRates).mockResolvedValue(1);
  const lines = await round(
    fetcherOf({
      '2026-03-03': dailyRatesXml('2026-02-31', { EUR: '19.5' }),
      '2026-03-04': dailyRatesXml('2026-03-04', { EUR: '19.6' }),
    }),
  );
  expect(vi.mocked(storeBankRates).mock.calls.map(([, day]) => day)).toEqual(['2026-03-04']);
  expect(lines.find((line) => line['msg'] === 'rates fetched')).toMatchObject({
    asked: 2,
    stored: 1,
    failed: 1,
  });
});
