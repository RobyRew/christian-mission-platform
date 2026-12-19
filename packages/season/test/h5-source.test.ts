// Hardening review H5, P3-03.3 and P3-03.5 (docs/slices/P3-03.md, choice 7):
//
// - P3-03.3: the rates job followed a redirect of the configured host to any other host, plain http off the
//   machine included, and stored its answer as the bank's. A redirect is now an error. The test runs two
//   servers on the machine itself: the configured one answers 302 to the other, which answers a list.
// - P3-03.5: a list stating a day the calendar does not have (`31.02.2026`) was read with the day
//   `2026-02-31`. It is now refused as out of form.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, test } from 'vitest';

import {
  dailyRatesXml,
  fetchDailyRates,
  parseDailyRates,
  RateSourceError,
} from '../src/finance/source.ts';

const servers: Server[] = [];

async function serve(answer: Parameters<typeof createServer>[1]): Promise<string> {
  const server = createServer(answer);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => {
            resolve();
          });
        }),
    ),
  );
});

describe('fetchDailyRates', () => {
  test('refuses an answer that redirects, and does not ask where it points', async () => {
    let elsewhereAsked = 0;
    const elsewhere = await serve((_request, response) => {
      elsewhereAsked += 1;
      response.writeHead(200, { 'content-type': 'application/xml' });
      response.end(dailyRatesXml('2026-02-02', { EUR: '19.5' }));
    });
    const configured = await serve((_request, response) => {
      response.writeHead(302, { location: `${elsewhere}/list` });
      response.end();
    });

    const reading = fetchDailyRates({ address: `${configured}/rates?date={date}` }, '2026-02-02');
    await expect(reading).rejects.toBeInstanceOf(RateSourceError);
    await expect(reading).rejects.toMatchObject({ reason: 'network' });
    expect(elsewhereAsked).toBe(0);
  });

  test('reads the list the configured address answers itself', async () => {
    const configured = await serve((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/xml' });
      response.end(dailyRatesXml('2026-02-02', { EUR: '19.5' }));
    });
    await expect(
      fetchDailyRates({ address: `${configured}/rates?date={date}` }, '2026-02-02'),
    ).resolves.toEqual({ day: '2026-02-02', rates: [{ currency: 'EUR', mdlPerUnit: '19.5' }] });
  });
});

describe('parseDailyRates', () => {
  test('refuses a list that states a day the calendar does not have', () => {
    const list = dailyRatesXml('2026-02-31', { EUR: '19.5' });
    expect(() => parseDailyRates(list)).toThrow(RateSourceError);
    expect(() => parseDailyRates(list)).toThrow(expect.objectContaining({ reason: 'form' }));
  });

  test('reads a list that states a real day', () => {
    expect(parseDailyRates(dailyRatesXml('2028-02-29', { USD: '17.25' }))).toEqual({
      day: '2028-02-29',
      rates: [{ currency: 'USD', mdlPerUnit: '17.25' }],
    });
  });

  test('reads a list with no day in form as stating none', () => {
    const list = dailyRatesXml('2026-02-02', { RON: '3.9' }).replace(
      'Date="02.02.2026"',
      'Date="2026-02-02"',
    );
    expect(parseDailyRates(list)).toEqual({
      day: null,
      rates: [{ currency: 'RON', mdlPerUnit: '3.9' }],
    });
  });
});
