// What is counted as a visit of a page, and what is kept of it (docs/slices/P1-22.md, repair 40; src/page-visits.ts):
// the page's name alone is handed to the database. What the database does with it is held by
// packages/db/test/page-visits.integration.test.ts.
import { TokenBucket } from '@platform/core/http/rate-limit';
import type { Logger } from '@platform/core/log';
import { describe, expect, test, vi } from 'vitest';

import { countVisit, VISIT_LIMIT, visitOf, type VisitContext } from '../src/page-visits.ts';
import { PAGE_PATHS } from '../src/routes.ts';

const BROWSER =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';

const request = (headers: Record<string, string> = {}, method = 'GET'): Request =>
  new Request('https://www.example.org/about?name=Example', {
    method,
    headers: { 'user-agent': BROWSER, ...headers },
  });
const answer = (status = 200, type = 'text/html; charset=utf-8'): Response =>
  new Response(null, { status, headers: { 'content-type': type } });

const context = (over: Partial<VisitContext> = {}, preview = false): VisitContext => ({
  routePattern: '/about',
  request: request(),
  clientAddress: '192.0.2.7',
  locals: { settings: { preview, trustedProxies: undefined }, requestId: 'example-request' },
  ...over,
});

/** A database that keeps what it is asked. */
function database(fails?: Error): {
  asked: { text: unknown; values: unknown }[];
  query: (text: unknown, values?: unknown) => Promise<{ rows: [] }>;
} {
  const asked: { text: unknown; values: unknown }[] = [];
  return {
    asked,
    query: (text, values) => {
      asked.push({ text, values });
      return fails === undefined ? Promise.resolve({ rows: [] }) : Promise.reject(fails);
    },
  };
}
const bucket = (): TokenBucket => new TokenBucket({ ...VISIT_LIMIT });

describe('a visit', () => {
  test('is a page of the site a browser was answered with', () => {
    expect(visitOf(request(), '/', answer())).toBe('home');
    expect(visitOf(request(), '/about', answer())).toBe('about');
    expect(visitOf(request(), '/get-involved', answer())).toBe('get-involved');
  });

  test('each address counted is an address of the site', () => {
    for (const path of ['/', '/rules', '/about', '/get-involved', '/privacy', '/terms']) {
      expect(PAGE_PATHS, path).toContain(path);
      expect(visitOf(request(), path, answer()), path).toBeDefined();
    }
  });

  test('is no file, no other address, no post and no answer that is not the page', () => {
    for (const pattern of ['/media/[...path]', '/donate', '/robots.txt', '/healthz', '/404'])
      expect(visitOf(request(), pattern, answer()), pattern).toBeUndefined();
    for (const status of [301, 303, 304, 404, 500])
      expect(visitOf(request(), '/about', answer(status)), String(status)).toBeUndefined();
    for (const method of ['HEAD', 'POST'])
      expect(visitOf(request({}, method), '/about', answer()), method).toBeUndefined();
    expect(visitOf(request(), '/about', answer(200, 'application/json'))).toBeUndefined();
  });

  test('is no page a browser fetched before anybody asked for it', () => {
    for (const headers of [
      { 'sec-purpose': 'prefetch' },
      { 'sec-purpose': 'prefetch;prerender' },
      { purpose: 'prefetch' },
    ])
      expect(visitOf(request(headers), '/about', answer())).toBeUndefined();
  });

  test('is no program that says it is one, nor one that says nothing', () => {
    for (const agent of [
      'ExampleBot/2.1 (+https://crawler.example/)',
      'example-crawler',
      'curl/8.7.1',
      'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/140.0',
      '',
    ])
      expect(visitOf(request({ 'user-agent': agent }), '/about', answer()), agent).toBeUndefined();
  });
});

describe('what is kept of a visit', () => {
  test('the page’s name alone is handed to the database', async () => {
    const kept = database();
    const visit = request({
      cookie: 'example=1',
      referer: 'https://search.example/?q=camp',
      'x-forwarded-for': '198.51.100.4',
    });
    await countVisit(context({ request: visit }), answer(), { database: kept, bucket: bucket() });
    expect(kept.asked).toEqual([{ text: 'select public.count_page_visit($1)', values: ['about'] }]);
  });

  test('nothing of a test address is counted', async () => {
    const kept = database();
    await countVisit(context({}, true), answer(), { database: kept, bucket: bucket() });
    expect(kept.asked).toEqual([]);
  });

  test('one address counts so many at once, and another is counted beside it', async () => {
    const kept = database();
    const limited = bucket();
    for (let visit = 0; visit < VISIT_LIMIT.capacity + 5; visit += 1)
      await countVisit(context(), answer(), { database: kept, bucket: limited });
    expect(kept.asked).toHaveLength(VISIT_LIMIT.capacity);
    await countVisit(context({ clientAddress: '192.0.2.8' }), answer(), {
      database: kept,
      bucket: limited,
    });
    expect(kept.asked).toHaveLength(VISIT_LIMIT.capacity + 1);
  });

  test('a count that fails is one line of the log, without the address of the visitor, and no rejection', async () => {
    const error = vi.fn();
    await expect(
      countVisit(context(), answer(), {
        database: database(Object.assign(new Error('no connection'), { code: '08006' })),
        bucket: bucket(),
        log: { error } as unknown as Logger,
      }),
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]?.[0]).toBe('page visit count failed');
    const written = JSON.stringify(error.mock.calls[0]);
    expect(written).toContain('08006');
    for (const secret of ['192.0.2.7', BROWSER, 'name=Example'])
      expect(written).not.toContain(secret);
  });
});
