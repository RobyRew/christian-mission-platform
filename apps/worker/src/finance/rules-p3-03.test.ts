// The rules of P3-03 that live in the worker's `fx-rates` job (docs/hardening.md, "The rules their builders
// named", P3-03): under which day a list is stored, what happens to a day that failed, and when the job writes
// its log line. Each is written from its sentence, beside the same round that should go through. The reads and
// writes of the rates and the transactions are stand-ins, as in h5-rates.test.ts: each
// `withContext` runs its work at once, and `daysWithoutRate` and `storeBankRates` answer as each test says.
import { createLogger } from '@platform/core/log';
import { withContext } from '@platform/db/context';
import { daysWithoutRate, storeBankRates } from '@platform/season/finance/rates';
import { dailyRatesXml, type RateFetcher } from '@platform/season/finance/source';
import type { PoolClient } from 'pg';
import { beforeEach, describe, expect, test, vi } from 'vitest';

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

/** Answers each day with the list `lists` gives it, and any other day with 404. */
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

const storedDays = (): unknown[] => vi.mocked(storeBankRates).mock.calls.map(([, day]) => day);

beforeEach(() => {
  vi.mocked(withContext).mockReset();
  vi.mocked(withContext).mockImplementation(((
    client: unknown,
    _context: unknown,
    work: (inner: unknown) => Promise<unknown>,
  ) => work(client)) as unknown as typeof withContext);
  vi.mocked(daysWithoutRate).mockReset();
  vi.mocked(daysWithoutRate).mockResolvedValue(['2026-03-03']);
  vi.mocked(storeBankRates).mockReset();
  vi.mocked(storeBankRates).mockResolvedValue(1);
});

describe('the job stores under the stated day when it is today or earlier, else the asked day', () => {
  test('a list stating an earlier day, or today, is stored under it', async () => {
    await round(fetcherOf({ '2026-03-03': dailyRatesXml('2026-03-02', { EUR: '19.5' }) }));
    await round(fetcherOf({ '2026-03-03': dailyRatesXml('2026-03-05', { EUR: '19.5' }) }));
    expect(storedDays()).toEqual(['2026-03-02', '2026-03-05']);
  });

  test('a list stating a day after today is stored under the day asked; so is one that states the day asked', async () => {
    await round(fetcherOf({ '2026-03-03': dailyRatesXml('2026-03-06', { EUR: '19.5' }) }));
    await round(fetcherOf({ '2026-03-03': dailyRatesXml('2026-03-03', { EUR: '19.5' }) }));
    expect(storedDays()).toEqual(['2026-03-03', '2026-03-03']);
  });
});

describe('a failed day is retried at the next slot', () => {
  test('a day the source did not answer is stored by the round that finds an answer', async () => {
    vi.mocked(daysWithoutRate).mockResolvedValue(['2026-03-03', '2026-03-04']);
    const first = await round(
      fetcherOf({ '2026-03-03': dailyRatesXml('2026-03-03', { EUR: '19.5' }) }),
    );
    expect(first.find((line) => line['msg'] === 'rates fetched')).toMatchObject({
      asked: 2,
      stored: 1,
      failed: 1,
    });
    expect(storedDays()).toEqual(['2026-03-03']);

    vi.mocked(storeBankRates).mockClear();
    const next = await round(
      fetcherOf({
        '2026-03-03': dailyRatesXml('2026-03-03', { EUR: '19.5' }),
        '2026-03-04': dailyRatesXml('2026-03-04', { EUR: '19.6' }),
      }),
    );
    expect(storedDays()).toEqual(['2026-03-03', '2026-03-04']);
    expect(next.find((line) => line['msg'] === 'rates fetched')).toMatchObject({
      asked: 2,
      stored: 2,
      failed: 0,
    });
  });
});

describe('the job writes one log line only when days were asked', () => {
  test('a round with nothing to ask writes no line and asks nobody', async () => {
    vi.mocked(daysWithoutRate).mockResolvedValue([]);
    const asked = vi.fn<RateFetcher>();
    const lines = await round(asked);
    expect(lines).toEqual([]);
    expect(asked).not.toHaveBeenCalled();
    expect(storeBankRates).not.toHaveBeenCalled();
  });

  test('a round that asked days writes one line with the days asked, the rates stored and the days failed', async () => {
    const lines = await round(
      fetcherOf({ '2026-03-03': dailyRatesXml('2026-03-03', { EUR: '19.5' }) }),
    );
    expect(lines.filter((line) => line['msg'] === 'rates fetched')).toHaveLength(1);
    expect(lines.find((line) => line['msg'] === 'rates fetched')).toMatchObject({
      asked: 1,
      stored: 1,
      failed: 0,
    });
  });
});
