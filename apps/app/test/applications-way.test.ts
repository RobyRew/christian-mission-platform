/**
 * Where `/applications` leads (docs/slices/P1-19.md, "The flow", 4; design review, form-1): to the application the
 * address names, or to the only one, and to the list when there is a choice. The emails about an application lead
 * here with its season; before, their button led to the season's form, which was an empty one, or the page of a
 * closed season, on a browser that held neither a session nor a pass.
 *
 * `handleApplications` runs with stand-ins of who asks, of the applications read and of the code tried; the
 * integration tests drive the built service. Every value is invented.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { listOwnApplications, type OwnSummary } from '@platform/apply/application';
import { issueFormToken } from '@platform/apply/token';
import { translator } from '@platform/i18n';

import { type ApplicantVisit, applicantVisit, applyServices } from '../src/applicant.ts';
import { PLACE } from '../src/components/apply/account.ts';
import { type EnterAstro, handleApplications } from '../src/components/apply/enter.ts';
import { FORM_STEP } from '../src/components/apply/guards.ts';
import type { EnterDrawn } from '../src/components/apply/one.ts';
import { tryPosted } from '../src/components/apply/proof.ts';
import { loadSettings } from '../src/settings.ts';

vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    applicantVisit: vi.fn(),
    asOwn: (_pool: unknown, _person: string, work: (client: unknown) => unknown) => work({}),
  };
});
vi.mock('@platform/apply/application', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, listOwnApplications: vi.fn() };
});
vi.mock('../src/components/apply/account.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, accountPart: () => Promise.resolve({ state: 'none' }) };
});
vi.mock('../src/components/apply/proof.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, tryPosted: vi.fn() };
});

const ORIGIN = 'https://app.example.org';
const PERSON = '3c9e1f7a-52b4-4d0e-8f61-7a2b9c4d5e61';
const BROWSER = Buffer.alloc(32, 5).toString('base64url');
const secret = (byte: number): string => Buffer.alloc(32, byte).toString('base64');
const SETTINGS = loadSettings({
  APP_ORIGIN: ORIGIN,
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
  APP_FORM_SECRET: secret(1),
  RATE_COUNTER_SECRET: secret(2),
  MAIL_ADDRESS_SECRET: secret(3),
  C3_MASTER_KEY: secret(4),
  C3_MASTER_KEY_ID: 'example-1',
});

/** Who asks: someone with a session, the holder of a pass, or a browser the page does not know. */
const WHO = {
  session: {
    session: { sub: 'example-account', signedInAt: 0, handle: 'ana.example', verifiedEmail: '' },
    person: PERSON,
    pass: undefined,
  },
  pass: { session: undefined, person: PERSON, pass: PERSON },
  nobody: { session: undefined, person: undefined, pass: undefined },
} as const;

function application(slug: string, status: OwnSummary['status'] = 'submitted'): OwnSummary {
  return {
    id: `id-of-${slug}`,
    season: `season-of-${slug}`,
    seasonSlug: slug,
    seasonName: { en: `Example ${slug}` },
    status,
    submittedAt: status === 'draft' ? null : '2027-02-01T10:00:00.000Z',
  };
}

async function ask(
  who: keyof typeof WHO,
  address: string,
  applications: readonly OwnSummary[],
  body?: URLSearchParams,
): Promise<EnterDrawn> {
  vi.mocked(applicantVisit).mockResolvedValue({
    ...WHO[who],
    email: undefined,
    locale: 'en',
    t: translator('en'),
  } as unknown as ApplicantVisit);
  vi.mocked(listOwnApplications).mockResolvedValue([...applications]);
  const url = new URL(address, ORIGIN);
  const request = new Request(url, {
    ...(body === undefined ? {} : { method: 'POST', body: body.toString() }),
    headers: {
      origin: ORIGIN,
      ...(body === undefined
        ? {}
        : {
            'content-type': 'application/x-www-form-urlencoded',
            'content-length': String(body.toString().length),
          }),
    },
  });
  return handleApplications({
    locals: { settings: SETTINGS, requestId: 'example', services: () => ({ pool: {} }) },
    url,
    request,
    cookies: { get: () => ({ value: BROWSER }), set: () => undefined, delete: () => undefined },
    response: { headers: new Headers() },
    clientAddress: '198.51.100.7',
  } as unknown as EnterAstro);
}

/** The address a page leads to, or the seasons of the list it draws. */
function told(drawn: EnterDrawn): string | string[] {
  if (drawn.view === 'away') return drawn.path;
  return drawn.view === 'list' ? drawn.applications.map(({ path }) => path) : [drawn.view];
}

beforeEach(() => {
  vi.mocked(tryPosted).mockReset();
});

describe.each(['session', 'pass'] as const)('someone known by a %s', (who) => {
  const several = [application('summer-2027'), application('winter-2026', 'declined')];

  test('is taken to the application of the season the address names', async () => {
    expect(told(await ask(who, '/applications?season=winter-2026', several))).toBe(
      '/apply/winter-2026',
    );
    expect(told(await ask(who, '/applications?season=summer-2027&lang=ro', several))).toBe(
      '/apply/summer-2027?lang=ro',
    );
  });

  test('is taken to their only application, and is given the list of several', async () => {
    expect(told(await ask(who, '/applications', several.slice(0, 1)))).toBe('/apply/summer-2027');
    expect(told(await ask(who, '/applications', several))).toEqual([
      '/apply/summer-2027',
      '/apply/winter-2026',
    ]);
  });

  test('without an application to that season is given the list of theirs, and never its form', async () => {
    for (const asked of ['spring-2028', '//example.org', 'Not%20A%20Slug']) {
      expect(told(await ask(who, `/applications?season=${asked}`, several)), asked).toEqual([
        '/apply/summer-2027',
        '/apply/winter-2026',
      ]);
    }
    expect(told(await ask(who, '/applications?season=spring-2028', []))).toEqual([]);
  });

  test('is given the list for one that was never sent, whose season may have closed', async () => {
    const draft = [application('summer-2027', 'draft')];
    for (const address of ['/applications', '/applications?season=summer-2027']) {
      expect(told(await ask(who, address, draft)), address).toEqual(['/apply/summer-2027']);
    }
  });
});

describe('someone the browser does not know', () => {
  test('is asked for a code, and the right one leads back to the season asked for', async () => {
    const address = '/applications?season=summer-2027&lang=ro';
    const asked = await ask('nobody', address, []);
    expect(asked.view).toBe('enter');
    vi.mocked(tryPosted).mockResolvedValue({ outcome: 'right', pass: undefined } as never);
    const services = applyServices(SETTINGS, '', BROWSER);
    if (services === undefined) throw new Error('The settings hold no secrets');
    const token = issueFormToken(services.secrets.form, {
      season: PLACE,
      step: FORM_STEP,
      at: Date.now() - 60_000,
      submission: '9f2d6b0e-1c3a-4e57-8b64-0a7d5c2e1f90',
    });
    const entered = await ask(
      'nobody',
      address,
      [],
      new URLSearchParams({ token, action: 'enter', email: 'ana@example.org', code: '123456' }),
    );
    expect(tryPosted).toHaveBeenCalledTimes(1);
    const { pathname, searchParams } = new URL(told(entered) as string, ORIGIN);
    expect(pathname).toBe('/applications');
    expect(Object.fromEntries(searchParams)).toEqual({ season: 'summer-2027', lang: 'ro' });
  });
});
