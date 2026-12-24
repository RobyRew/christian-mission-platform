// The list of the requests about personal data (docs/slices/P1-22.md, section 3.9 and repair 5), drawn with the
// container API and a stand-in of its reader and its post: a request whose work is not done has the way to that work
// and no button that marks it done; one whose work is done has that button for a session that signed in recently with
// a second factor, and the way to the step-up for any other; a post the rules refuse says what is still to do.
//
// Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { RequestUndone } from '@platform/apply/portal/errors';
import type { StaffRequest } from '@platform/apply/portal/requests';
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { type Locale, translator } from '@platform/i18n';
import { LOGTO_ACR } from '@robyrew/astro-logto';

import { closeStaffRequest } from '../src/components/portal/actions.ts';
import { loadStaffRequests } from '../src/components/portal/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import RequestsPage from '../src/pages/admin/requests.astro';
import { loadSettings } from '../src/settings.ts';
import { RECENT_SIGN_IN_MS, STEP_UP_PATH } from '../src/step-up.ts';

vi.mock('../src/staff.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, asStaff: (...given: unknown[]) => (given[3] as () => unknown)() };
});
vi.mock('../src/components/portal/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadStaffRequests: vi.fn() };
});
vi.mock('../src/components/portal/actions.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, closeStaffRequest: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const PATH = '/admin/requests';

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

/** The same person with every permission but the one that decides an erasure. */
const NO_ERASER: Actor = {
  ...ADMIN,
  assignments: ADMIN.assignments.map((assignment) => ({
    ...assignment,
    grants: assignment.grants.filter((grant) => grant.permission !== 'seasons.delete_data'),
  })),
};

function sessionOf(age: number): Session {
  return {
    sub: 'user-example',
    signedInAt: Date.now() - age,
    handle: 'example_reader',
    verifiedEmail: undefined,
    authenticatedAt: Date.now() - age,
    acr: LOGTO_ACR.mfa,
    amr: ['pwd', 'mfa'],
  };
}

const RECENT = sessionOf(60_000);
const STALE = sessionOf(RECENT_SIGN_IN_MS + 60_000);

const id = (n: number) => `5eed0209-0000-4000-8000-00000000000${String(n)}`;
const person = (n: number) => `5eed0209-0001-4000-8000-00000000000${String(n)}`;

function request(n: number, given: Partial<StaffRequest>): StaffRequest {
  return {
    id: id(n),
    person: person(n),
    personName: `Person ${String(n)}`,
    kind: 'export',
    state: 'open',
    createdAt: '2026-12-01T10:00:00.000Z',
    closedAt: null,
    closedByName: null,
    work: null,
    erased: false,
    ...given,
  };
}

async function draw(
  given: {
    session?: Session;
    actor?: Actor;
    locale?: Locale;
    post?: Record<string, string>;
  } = {},
): Promise<{ status: number; body: string; seeOther: string | undefined }> {
  const { session = RECENT, actor = ADMIN, locale = 'en', post } = given;
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: { session, person: actor.person, actor, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const body = post === undefined ? undefined : new URLSearchParams(post).toString();
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(RequestsPage, {
    request: new Request(new URL(PATH, APP_ORIGIN), {
      ...(body === undefined ? {} : { method: 'POST', body }),
      headers: {
        'accept-language': locale,
        ...(body === undefined
          ? {}
          : {
              'content-type': 'application/x-www-form-urlencoded',
              'content-length': String(body.length),
            }),
      },
    }),
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text(), seeOther: locals.seeOther };
}

/** The markup of the row of a person. */
function rowOf(markup: string, name: string): string {
  const row = markup.split('<li').find((part) => part.includes(`>${name}`) || part.includes(name));
  if (row === undefined) throw new Error(`No row of ${name}`);
  return row.slice(0, row.indexOf('</li>'));
}

const t = translator('en');

beforeEach(() => {
  vi.mocked(loadStaffRequests).mockReset().mockResolvedValue([]);
  vi.mocked(closeStaffRequest).mockReset();
});

describe('the list of the requests about personal data', () => {
  test('a request whose work is not done leads to the work, and has no button that marks it done', async () => {
    vi.mocked(loadStaffRequests).mockResolvedValue([
      request(1, { work: 'copy' }),
      request(2, { kind: 'erasure', work: 'erase' }),
      request(3, { kind: 'erasure', work: 'erasing' }),
    ]);
    const { status, body } = await draw();
    expect(status).toBe(200);
    expect(body).not.toContain('name="action" value="close"');
    const copy = rowOf(body, 'Person 1');
    expect(copy).toContain(t('requests.work.copy'));
    expect(copy).toContain(`href="${PATH}/${id(1)}#request-export"`);
    const erase = rowOf(body, 'Person 2');
    expect(erase).toContain(t('requests.work.erase'));
    expect(erase).toContain(`href="/admin/people/${person(2)}/erase?request=${id(2)}"`);
    const erasing = rowOf(body, 'Person 3');
    expect(erasing).toContain(t('requests.work.erasing'));
    expect(erasing).not.toContain('se-button');
  });

  test('one whose work is done has the button for a recent sign-in, and the way to the step-up for any other', async () => {
    vi.mocked(loadStaffRequests).mockResolvedValue([request(1, {})]);
    const recent = await draw({ session: RECENT });
    expect(recent.body).toContain('name="action" value="close"');
    expect(recent.body).toContain(`name="id" value="${id(1)}"`);
    expect(recent.body).not.toContain(STEP_UP_PATH);
    const stale = await draw({ session: STALE });
    expect(stale.body).not.toContain('name="action" value="close"');
    expect(stale.body).toContain(`${STEP_UP_PATH}?returnTo=${encodeURIComponent(PATH)}`);
    expect(stale.body).toContain(t('requests.ready.confirm'));
  });

  test('the reader’s own request has nothing to press', async () => {
    vi.mocked(loadStaffRequests).mockResolvedValue([
      request(1, { person: ADMIN.person, work: 'copy' }),
    ]);
    const { body } = await draw();
    const own = rowOf(body, 'Person 1');
    expect(own).toContain(t('portal.data.error.own'));
    expect(own).not.toContain('se-button');
  });

  test('whoever may not decide an erasure has no way to it, and is told who does', async () => {
    vi.mocked(loadStaffRequests).mockResolvedValue([
      request(1, { kind: 'erasure', work: 'erase' }),
    ]);
    const { body } = await draw({ actor: NO_ERASER });
    expect(rowOf(body, 'Person 1')).toContain(t('requests.work.erase'));
    expect(rowOf(body, 'Person 1')).toContain(t('lifecycle.erase.notYours'));
    expect(body).not.toContain('/erase');
    expect((await draw()).body).not.toContain(t('lifecycle.erase.notYours'));
  });

  test('a copy asked for by a person erased since is not said to be ready', async () => {
    vi.mocked(loadStaffRequests).mockResolvedValue([request(1, { erased: true }), request(2, {})]);
    const { body } = await draw();
    expect(rowOf(body, 'Person 1')).toContain(t('requests.ready.erasure'));
    expect(rowOf(body, 'Person 1')).not.toContain(t('requests.ready.export'));
    expect(rowOf(body, 'Person 2')).toContain(t('requests.ready.export'));
  });

  test('its days are the organisation’s, as on the page of the request', async () => {
    // An hour and a half before midnight in Greenwich is the next day in the organisation's zone.
    vi.mocked(loadStaffRequests).mockResolvedValue([
      request(1, { work: 'copy', createdAt: '2026-12-01T22:30:00.000Z' }),
      request(2, {
        state: 'done',
        createdAt: '2026-11-30T22:30:00.000Z',
        closedAt: '2026-12-03T22:30:00.000Z',
        closedByName: 'Odran Velk',
      }),
    ]);
    const { body } = await draw();
    expect(rowOf(body, 'Person 1')).toContain('Asked on 2 December for');
    expect(rowOf(body, 'Person 2')).toContain('Asked on 1 December 2026 for');
    expect(rowOf(body, 'Person 2')).toContain('on 4 December 2026.');
  });

  test('closed ones stand under their own name, with who closed them and when', async () => {
    vi.mocked(loadStaffRequests).mockResolvedValue([
      request(1, {
        state: 'done',
        closedAt: '2026-12-03T10:00:00.000Z',
        closedByName: 'Odran Velk',
      }),
      request(2, {
        state: 'withdrawn',
        closedAt: '2026-12-04T10:00:00.000Z',
        closedByName: 'Person 2',
      }),
    ]);
    const { body } = await draw();
    expect(body).toContain(t('requests.empty'));
    expect(rowOf(body, 'Person 1')).toContain('Closed by Odran Velk on 3 December 2026.');
    expect(rowOf(body, 'Person 2')).toContain('Withdrawn on 4 December 2026.');
  });

  test('a post the rules refuse is drawn again with 409 and what is still to do, in each language', async () => {
    vi.mocked(loadStaffRequests).mockResolvedValue([request(1, { work: 'copy' })]);
    vi.mocked(closeStaffRequest).mockRejectedValue(new RequestUndone('copy'));
    for (const locale of ['en', 'ro', 'es'] as const) {
      const words = translator(locale);
      const drawn = await draw({ locale, post: { action: 'close', id: id(1) } });
      expect(drawn.status).toBe(409);
      expect(drawn.seeOther).toBeUndefined();
      expect(drawn.body).toContain(
        `${words('requests.undone')} ${words('requests.work.copy')}</p>`,
      );
    }
  });

  test('a post that closes one comes back to the list', async () => {
    vi.mocked(closeStaffRequest).mockResolvedValue(request(1, { state: 'done' }));
    const drawn = await draw({ post: { action: 'close', id: id(1) } });
    expect(drawn.seeOther).toBe(`${PATH}?done=closed`);
  });
});
