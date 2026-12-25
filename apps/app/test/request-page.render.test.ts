// The page of one request about a person's data (docs/slices/P4-02.md, part 4; hardening review H1,
// P4-02.7), drawn with the container API and a stand-in of its loader: the route's post (which makes the
// export or closes the request) and the export's file ask a recent sign-in with a second factor. For a
// session without one the page draws the way to the step-up, which comes back to the page, in place of the
// download, the export's form and the close form, once; a session with one gets the buttons. A request whose
// work is not done has no button that closes it: the page says what is still to do (docs/slices/P1-22.md,
// repair 5). The sentence of the request and its work stand before what the platform holds.
//
// Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import type { RequestDetail } from '@platform/db/lifecycle/requests';
import { LOCALES, translator } from '@platform/i18n';
import { LOGTO_ACR } from '@robyrew/astro-logto';

import { loadRequestPage, type RequestPage } from '../src/components/lifecycle/load.ts';
import { readmeText } from '../src/components/lifecycle/words.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import RequestPagePage from '../src/pages/admin/requests/[request].astro';
import { loadSettings } from '../src/settings.ts';
import { RECENT_SIGN_IN_MS, STEP_UP_PATH } from '../src/step-up.ts';

vi.mock('../src/components/lifecycle/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadRequestPage: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';

/** Every setting of `app` with invented values. */
const FULL: Readonly<Record<string, string>> = {
  APP_ORIGIN,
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
};

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return { ...actor, secondFactor: true };
}

const ADMIN = persona('system admin');

const REQUEST_ID = '5eed0207-0000-4000-8000-000000000001';
const SUBJECT_ID = '5eed0207-0000-4000-8000-000000000002';
const PATH = `/admin/requests/${REQUEST_ID}`;
const EXPORT_PATH = `${PATH}/export`;

/** A session made by the step-up `age` milliseconds ago, or by an ordinary sign-in. */
function sessionOf(kind: 'step-up' | 'ordinary', age: number): Session {
  return {
    sub: 'user-example',
    signedInAt: Date.now() - age,
    handle: 'example_reader',
    verifiedEmail: undefined,
    authenticatedAt: Date.now() - age,
    acr: kind === 'step-up' ? LOGTO_ACR.mfa : LOGTO_ACR.firstFactor,
    amr: kind === 'step-up' ? ['pwd', 'mfa'] : ['pwd'],
  };
}

const RECENT = sessionOf('step-up', 60_000);
const STALE = sessionOf('step-up', RECENT_SIGN_IN_MS + 60_000);
const ORDINARY = sessionOf('ordinary', 60_000);

function pageOf(kind: RequestDetail['kind']): RequestPage {
  return {
    request: {
      id: REQUEST_ID,
      person: SUBJECT_ID,
      personName: 'Ilvana Trestovar',
      kind,
      state: 'open',
      createdAt: '2026-12-01T10:00:00.000Z',
      closedAt: null,
      closedByName: null,
    },
    own: false,
    subject: { id: SUBJECT_ID, name: 'Ilvana Trestovar', account: true, erasure: null },
    holdings: [{ group: 'person', rows: 1, kept: false }],
    waits: false,
    exports:
      kind === 'export'
        ? [
            {
              id: '5eed0207-0000-4000-8000-000000000003',
              person: SUBJECT_ID,
              request: REQUEST_ID,
              madeByName: 'Odran Velk',
              createdAt: new Date(Date.now() - 3_600_000).toISOString(),
              expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
              size: 2048,
              entries: 3,
            },
          ]
        : [],
    work: null,
    mayErase: true,
  };
}

async function draw(session: Session): Promise<{ status: number; body: string }> {
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: { session, person: ADMIN.person, actor: ADMIN, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(RequestPagePage, {
    request: new Request(new URL(PATH, APP_ORIGIN), {
      headers: new Headers({ 'accept-language': 'en' }),
    }),
    params: { request: REQUEST_ID },
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text() };
}

/** Every address the page draws: each `href` and each form's `action`, decoded. */
function addressesOf(markup: string): string[] {
  return [...markup.matchAll(/\b(?:href|action)="([^"]*)"/g)].map((found) =>
    decodeURIComponent((found[1] ?? '').replace(/&amp;/g, '&')),
  );
}

/** The forms that post to the request's own route (the layout's sign-out form is not one). */
function postsOf(markup: string): string[] {
  return [...markup.matchAll(/<form\b[^>]*method="post"[^>]*>/g)]
    .map((found) => found[0])
    .filter((form) => form.includes(`action="${PATH}`));
}

const t = translator('en');
const STEP_UP = `${STEP_UP_PATH}?returnTo=${PATH}`;

beforeEach(() => {
  vi.mocked(loadRequestPage).mockReset();
});

describe('one request, for a session that signed in recently with a second factor', () => {
  test('draws the download, the export’s form and the close form, and no way to the step-up', async () => {
    vi.mocked(loadRequestPage).mockResolvedValue(pageOf('export'));
    const drawn = await draw(RECENT);
    expect(drawn.status).toBe(200);
    expect(addressesOf(drawn.body)).toContain(EXPORT_PATH);
    expect(drawn.body).toContain('name="action" value="export"');
    expect(drawn.body).toContain('name="action" value="close"');
    expect(postsOf(drawn.body)).toHaveLength(2);
    expect(addressesOf(drawn.body)).not.toContain(STEP_UP);
    expect(drawn.body).not.toContain(t('lifecycle.request.stepUp'));
  });
});

describe('one request whose work is not done', () => {
  for (const [work, kind, sentence] of [
    ['copy', 'export', 'requests.work.copy'],
    ['erase', 'erasure', 'requests.work.erase'],
    ['erasing', 'erasure', 'requests.work.erasing'],
  ] as const) {
    test(`${work}: says what is still to do, and draws no button that closes it`, async () => {
      vi.mocked(loadRequestPage).mockResolvedValue({ ...pageOf(kind), exports: [], work });
      for (const session of [RECENT, STALE]) {
        const drawn = await draw(session);
        expect(drawn.status).toBe(200);
        expect(drawn.body).toContain(t(sentence));
        expect(drawn.body).not.toContain('name="action" value="close"');
        expect(drawn.body).not.toContain(t('requests.close'));
      }
    });
  }
});

describe('a copy whose team is still a secret (docs/slices/P1-24.md, section 2)', () => {
  test('is told to the office on its own page, before the copy is made', async () => {
    vi.mocked(loadRequestPage).mockResolvedValue({ ...pageOf('export'), waits: true });
    expect((await draw(RECENT)).body).toContain(t('lifecycle.export.waits'));
    vi.mocked(loadRequestPage).mockResolvedValue(pageOf('export'));
    expect((await draw(RECENT)).body).not.toContain(t('lifecycle.export.waits'));
  });

  test.each(LOCALES)('has the same line for everybody in its README, in %s', (locale) => {
    expect(readmeText(locale, 'Example Mission')).toContain(
      translator(locale)('lifecycle.readme.team'),
    );
  });
});

describe('what the page of a request says', () => {
  const ERASED = {
    id: SUBJECT_ID,
    name: 'Ilvana Trestovar',
    account: false,
    erasure: {
      id: '5eed0207-0000-4000-8000-000000000004',
      state: 'done',
      decidedAt: '2026-12-02T10:00:00.000Z',
      doneAt: '2026-12-02T10:01:00.000Z',
    },
  } as unknown as RequestPage['subject'];

  test('starts with what was asked and what is to do, then the work, then what is held, closed', async () => {
    vi.mocked(loadRequestPage).mockResolvedValue({
      ...pageOf('export'),
      exports: [],
      work: 'copy',
    });
    const { body } = await draw(RECENT);
    const at = [
      `Asked on 1 December for a copy of their data. ${t('requests.work.copy')}`,
      'id="request-export"',
      'id="request-holdings"',
    ].map((part) => body.indexOf(part));
    expect(at).not.toContain(-1);
    expect(at).toEqual(at.toSorted((one, other) => one - other));
    // The words of the portal are the person's own.
    expect(body).not.toContain(t('portal.data.kind.export'));
    expect(body).toMatch(/<details class="pp-fold"[^>]*aria-labelledby="request-holdings"/);
    expect(body).not.toMatch(/<details[^>]*\sopen/);
  });

  test('of a person erased since is that the data is erased, with no copy to make and the way to close it', async () => {
    vi.mocked(loadRequestPage).mockResolvedValue({
      ...pageOf('export'),
      exports: [],
      subject: ERASED,
    });
    const { body } = await draw(RECENT);
    expect(body).toContain(t('requests.ready.erasure'));
    expect(body).not.toContain(t('requests.ready.export'));
    expect(body).not.toContain('name="action" value="export"');
    expect(body).toContain('name="action" value="close"');
    expect((await draw(STALE)).body).toContain(t('lifecycle.request.stepUp'));
  });

  test('of one closed is who closed it, with nothing left to press', async () => {
    const closed = pageOf('erasure');
    vi.mocked(loadRequestPage).mockResolvedValue({
      ...closed,
      request: {
        ...closed.request,
        state: 'withdrawn',
        closedAt: '2026-12-03T10:00:00.000Z',
        closedByName: 'Ilvana Trestovar',
      },
    });
    for (const session of [RECENT, STALE]) {
      const { body } = await draw(session);
      expect(body).toContain('Withdrawn on 3 December 2026.');
      expect(postsOf(body)).toEqual([]);
      expect(addressesOf(body)).not.toContain(STEP_UP);
      expect(body).not.toContain(t('lifecycle.erase.open'));
      expect(body).not.toContain(t('lifecycle.erase.notYours'));
    }
  });
});

describe('one request, for a session whose sign-in is not recent', () => {
  for (const [name, session] of [
    ['a step-up older than the recent window', STALE],
    ['an ordinary sign-in without a second factor', ORDINARY],
  ] as const) {
    test(`an export request (${name}): the way to the step-up in place of the buttons`, async () => {
      vi.mocked(loadRequestPage).mockResolvedValue(pageOf('export'));
      const drawn = await draw(session);
      expect(drawn.status).toBe(200);
      expect(postsOf(drawn.body)).toEqual([]);
      expect(drawn.body).not.toContain('name="action"');
      expect(addressesOf(drawn.body)).not.toContain(EXPORT_PATH);
      expect(addressesOf(drawn.body)).toContain(STEP_UP);
      expect(drawn.body.split(t('lifecycle.request.stepUp'))).toHaveLength(2);
      expect(drawn.body).toContain(t('roles.stepUp.link'));
    });
  }

  test('an erasure request: the step-up in place of the close form; the erasure’s page stays open', async () => {
    vi.mocked(loadRequestPage).mockResolvedValue(pageOf('erasure'));
    const drawn = await draw(STALE);
    expect(drawn.status).toBe(200);
    expect(postsOf(drawn.body)).toEqual([]);
    expect(addressesOf(drawn.body)).toContain(STEP_UP);
    // The erasure's page is read under its own guard and draws its own way to the step-up.
    expect(
      addressesOf(drawn.body).some((address) =>
        address.startsWith(`/admin/people/${SUBJECT_ID}/erase?request=${REQUEST_ID}`),
      ),
    ).toBe(true);
  });
});
