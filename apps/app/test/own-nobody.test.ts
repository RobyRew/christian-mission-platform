// A post on what was sent, made by a browser nobody is known in any more: the session was ended or the pass of a day ran
// out while the page stood open (docs/slices/P1-23.md, step B, parcel B7). It is led to the way in, with one answer for
// everybody, whether the season holds an application or not. The database is a stand-in; every value is invented.
import { parseTrustedProxies } from '@platform/core/http/client-address';
import { TokenBucket } from '@platform/core/http/rate-limit';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { applicantVisit } from '../src/applicant.ts';
import type { ApplyAstro } from '../src/components/apply/handle.ts';
import { handleApply } from '../src/components/apply/handle.ts';
import { loadOwn, loadQuestions, loadRow } from '../src/components/apply/load.ts';
import { seasonBySlug } from '../src/components/apply/season.ts';

import { aContext, aSeason, PERSON } from './support/own-status.ts';

vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    applicantVisit: vi.fn(),
    applyServices: () => ({
      secrets: { form: Buffer.alloc(32, 1) },
      ring: { ring: () => Promise.resolve({}) },
    }),
  };
});
vi.mock('../src/pass.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, keepBrowser: () => 'example-browser' };
});
vi.mock('../src/components/apply/season.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, seasonBySlug: vi.fn() };
});
vi.mock('../src/components/apply/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadOwn: vi.fn(), loadRow: vi.fn(), loadQuestions: vi.fn() };
});

const bucket = (): TokenBucket =>
  new TokenBucket({ capacity: 10, refillPerSecond: 1, maxKeys: 10 });
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };
const log = { ...quiet, child: () => log } as unknown as NonNullable<
  NonNullable<Parameters<typeof handleApply>[1]>['log']
>;

function visit(person: string | undefined): void {
  const { request } = aContext();
  vi.mocked(applicantVisit).mockResolvedValue({
    ...request,
    person,
    pass: person,
    session: undefined,
  });
}

function answer(body: Record<string, string>, address = '/apply/summer-camps-2027?lang=ro') {
  const url = new URL(address, 'https://app.example.org');
  const text = new URLSearchParams(body).toString();
  return handleApply(
    {
      url,
      params: { season: 'summer-camps-2027' },
      clientAddress: '192.0.2.10',
      cookies: { get: () => undefined, set: () => undefined },
      request: new Request(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'content-length': String(Buffer.byteLength(text)),
        },
        body: text,
      }),
      locals: {
        requestId: 'example-request',
        settings: { trustedProxies: parseTrustedProxies('') },
        services: () => ({ pool: {} }),
      },
    } as unknown as ApplyAstro,
    { bucket: bucket(), log },
  );
}

beforeEach(() => {
  vi.mocked(seasonBySlug).mockResolvedValue(aSeason());
  vi.mocked(loadOwn).mockReset();
  vi.mocked(loadRow).mockReset();
  vi.mocked(loadQuestions).mockReset();
});

describe('a post on what was sent without a session or a pass', () => {
  test.each(['withdraw', 'ask', 'travel'])(
    '%s leads to the way in, for this season and in this language',
    async (action) => {
      visit(undefined);
      expect(await answer({ action, token: 'x', expected: '3', confirm: 'yes' })).toEqual({
        view: 'away',
        path: '/applications?season=summer-camps-2027&lang=ro',
      });
      // Nothing of an application is read for it, so neither the answer nor its time tells of one.
      expect(loadOwn).not.toHaveBeenCalled();
      expect(loadRow).not.toHaveBeenCalled();
    },
  );

  test('somebody known without an application here is told that there is none', async () => {
    visit(PERSON);
    vi.mocked(loadOwn).mockResolvedValue(undefined);
    expect(await answer({ action: 'withdraw', token: 'x', expected: '3' })).toMatchObject({
      view: 'missing',
      status: 404,
    });
  });
});
