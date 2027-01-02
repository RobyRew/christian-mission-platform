// An answer that can be taken back (docs/slices/P1-22.md, 3.1 "Undo"): what the pages of an application say after one,
// the next that opens, and the route that takes it back (src/pages/admin/applications/[application]/{status,undo}
// .astro). What may be undone is asked of the database and tested against it in packages/apply/test/staff-undo
// .integration.test.ts and applications-next.integration.test.ts; here it is a stand-in. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import {
  changeStatus,
  UNDO_REFUSALS,
  type Undoable,
  undoable,
  undoStatus,
} from '@platform/apply/staff/decide';
import { StaffError } from '@platform/apply/staff/errors';
import { viewOf } from '@platform/apply/staff/view';
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';

import { changedText, emailText, secondsLeft } from '../src/components/applications/answered.ts';
import Detail from '../src/components/applications/Detail.astro';
import { type DetailScreen, readDetailScreen } from '../src/components/applications/load.ts';
import type { AppServices } from '../src/middleware.ts';
import StatusPage from '../src/pages/admin/applications/[application]/status.astro';
import UndoPage from '../src/pages/admin/applications/[application]/undo.astro';
import { loadSettings } from '../src/settings.ts';

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});
vi.mock('@platform/apply/staff/decide', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, changeStatus: vi.fn(), undoable: vi.fn(), undoStatus: vi.fn() };
});
vi.mock('../src/components/applications/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readDetailScreen: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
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
const t = translator('en');
/** The one just answered, and the one that waits after it. */
const ELENA = '5eed0118-0000-4000-8000-000000000001';
const PAVEL = '5eed0118-0000-4000-8000-000000000002';
const SEASON = '5eed0118-0000-4000-8000-0000000000a1';

function director(): Actor {
  const who = PERSONAS.find((each) => each.name === 'director');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no director');
  return { ...actor, secondFactor: true };
}

/** What the page reads of the application it draws. */
function screenOf(more: { status?: string; decide?: boolean } = {}): DetailScreen {
  return {
    page: {
      detail: {
        id: PAVEL,
        version: 4,
        status: more.status ?? 'submitted',
        season: {
          id: SEASON,
          slug: 'example-summer',
          name: { en: 'Example Summer' },
          startsOn: '2027-07-01',
          answersOn: '2027-06-09',
          state: 'registration_open',
        },
        region: null,
        own: false,
        age: 30,
        minor: false,
        consentMissing: false,
        returning: false,
        email: 'pavel.sample@example.org',
        language: 'ro',
        submittedAt: new Date('2027-01-10T10:00:00Z'),
        updatedAt: new Date('2027-01-10T10:00:00Z'),
        withdrawnAt: null,
        core: { givenName: 'Pavel', familyName: 'Sample' },
        questions: { questions: [] },
        extra: {},
        sensitiveQuestions: { questions: [] },
        dependents: [],
        consents: [],
        guardian: { request: null, consentGiven: false },
        documents: [],
        history: [],
      },
      reason: null,
    },
    rights: {
      decide: more.decide ?? true,
      consent: false,
      files: false,
      ways: { health: 'none', sensitive: 'none', guardian: 'none', pastor: 'none', notes: 'none' },
    },
    groups: {},
    trip: undefined,
  } as unknown as DetailScreen;
}

interface Drawn {
  status: number;
  body: string;
  seeOther: string | undefined;
}

async function post(
  page: Parameters<Awaited<ReturnType<typeof AstroContainer.create>>['renderToResponse']>[0],
  path: string,
  application: string,
  fields: Record<string, string>,
): Promise<Drawn> {
  const text = new URLSearchParams(fields).toString();
  const actor = director();
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: {
      session: {
        sub: 'user-example',
        signedInAt: 1_800_000_000_000,
        handle: 'example_director',
        verifiedEmail: undefined,
      },
      person: actor.person,
      actor,
      decision: undefined,
    },
    services: () => ({ pool: undefined }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(new URL(path, APP_ORIGIN), {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(Buffer.byteLength(text, 'utf8')),
        origin: APP_ORIGIN,
      },
      body: text,
    }),
    params: { application },
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text(), seeOther: locals.seeOther };
}

const decoded = (text: string): string =>
  text
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
const wordsOf = (markup: string): string =>
  decoded(markup.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

/** What the list's query answers: the next application that waits, or none. */
let next: { id: string }[] = [];

const change = (more: Partial<Undoable> = {}): Undoable => ({
  givenName: 'Elena',
  from: 'submitted',
  to: 'accepted',
  mailed: true,
  version: 5,
  until: new Date(Date.now() + 30_000),
  ...more,
});

beforeEach(() => {
  vi.resetAllMocks();
  next = [];
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    _context: unknown,
    work: (client: unknown) => unknown,
  ) =>
    Promise.resolve(
      work({ query: () => Promise.resolve({ rows: next, rowCount: next.length }) }),
    )) as never);
  vi.mocked(changeStatus).mockResolvedValue(undefined);
  vi.mocked(undoable).mockResolvedValue(undefined);
  vi.mocked(readDetailScreen).mockResolvedValue(screenOf());
});

describe('the page that opens after an answer', () => {
  const PATH = `/admin/applications/${ELENA}/status?status=submitted`;
  const fields = (to: string): Record<string, string> => ({ to, expected: '4', email: 'on' });

  test('is that of the next application that waits, and its address names the one answered', async () => {
    next = [{ id: PAVEL }];
    const done = await post(StatusPage, PATH, ELENA, fields('accepted'));
    expect(done.seeOther).toBe(`/people/${PAVEL}?status=submitted&changed=${ELENA}`);
  });

  test('is the application itself when nothing else waits, and says so', async () => {
    const done = await post(StatusPage, PATH, ELENA, fields('waitlisted'));
    expect(done.seeOther).toBe(`/people/${ELENA}?status=submitted&changed=${ELENA}&done=last`);
  });

  test('is the application itself after a change that is no answer', async () => {
    next = [{ id: PAVEL }];
    const done = await post(StatusPage, PATH, ELENA, fields('in_review'));
    expect(done.seeOther).toBe(`/people/${ELENA}?status=submitted&changed=${ELENA}`);
  });

  test('which one is next is read before the answer, while the answered one stands in the list', async () => {
    const order: string[] = [];
    vi.mocked(withContext).mockImplementation(((
      _pool: unknown,
      _context: unknown,
      work: (client: unknown) => unknown,
    ) =>
      Promise.resolve(
        work({
          query: () => {
            order.push('read');
            return Promise.resolve({ rows: [], rowCount: 0 });
          },
        }),
      )) as never);
    vi.mocked(changeStatus).mockImplementation(() => {
      order.push('changed');
      return Promise.resolve();
    });
    await post(StatusPage, PATH, ELENA, fields('accepted'));
    expect(order).toEqual(['read', 'changed']);
  });

  test('a list that cannot be read keeps the answer, and the page says nothing of what is left', async () => {
    vi.mocked(withContext)
      .mockRejectedValueOnce(new Error('Example of a failed read'))
      .mockImplementation(((
        _pool: unknown,
        _context: unknown,
        work: (client: unknown) => unknown,
      ) => Promise.resolve(work({}))) as never);
    const done = await post(StatusPage, PATH, ELENA, fields('accepted'));
    expect(changeStatus).toHaveBeenCalledTimes(1);
    expect(done.seeOther).toBe(`/people/${ELENA}?status=submitted&changed=${ELENA}`);
  });

  test('is the same for the second of two quick presses, which the database refuses as stale', async () => {
    next = [{ id: PAVEL }];
    vi.mocked(changeStatus).mockRejectedValue(new StaffError('stale'));
    vi.mocked(undoable).mockResolvedValue(change({ to: 'accepted', version: 5 }));
    const done = await post(StatusPage, PATH, ELENA, fields('accepted'));
    expect(done.seeOther).toBe(`/people/${PAVEL}?status=submitted&changed=${ELENA}`);
  });

  test.each([
    ['another answer of the reader', change({ to: 'declined', version: 5 })],
    ['the same answer from another version', change({ to: 'accepted', version: 7 })],
    ['a change of somebody else', undefined],
  ])('is a refusal when the page is stale by %s', async (_by, made) => {
    next = [{ id: PAVEL }];
    vi.mocked(changeStatus).mockRejectedValue(new StaffError('stale'));
    vi.mocked(undoable).mockResolvedValue(made);
    const refused = await post(StatusPage, PATH, ELENA, fields('accepted'));
    expect(refused.seeOther).toBeUndefined();
    expect(refused.status).toBe(409);
  });

  test('is a refusal for any other reason, whatever the reader changed before', async () => {
    vi.mocked(changeStatus).mockRejectedValue(new StaffError('consent'));
    vi.mocked(undoable).mockResolvedValue(change({ to: 'accepted', version: 5 }));
    const refused = await post(StatusPage, PATH, ELENA, fields('accepted'));
    expect(refused.seeOther).toBeUndefined();
    expect(refused.status).toBeGreaterThanOrEqual(400);
  });
});

describe('the line of what was just done', () => {
  /** The record of the one that waits, drawn at an address with `query`. */
  async function drawnAt(query: string): Promise<string> {
    const container = await AstroContainer.create();
    const screen = await readDetailScreen(undefined as never, director(), {} as never);
    const url = new URL(`/people/${PAVEL}?${query}`, APP_ORIGIN);
    const actor = director();
    return container.renderToString(Detail, {
      request: new Request(url),
      params: { application: PAVEL },
      locals: {
        settings: loadSettings(FULL),
        requestId: 'example-request-id',
        access: {
          session: {
            sub: 'user-example',
            signedInAt: 1_800_000_000_000,
            handle: 'example_director',
            verifiedEmail: undefined,
          },
          person: actor.person,
          actor,
          decision: undefined,
        },
        services: () => ({ pool: undefined }) as unknown as AppServices,
      } as unknown as App.Locals,
      props: {
        page: screen.page,
        rights: screen.rights,
        groups: screen.groups,
        trip: screen.trip,
        view: viewOf(url.searchParams),
        url,
        locale: 'en',
      },
    });
  }
  /** Each line of what was done, with its words and its form. */
  const linesIn = (markup: string): string[] =>
    [
      ...markup.matchAll(/<div class="pk-done [\s\S]*?(?=<form class="pk-strip"|<\/form><\/div>)/g),
    ].map((found) => found[0]);

  test('stands once, over the strip, and posts Undo with the version it was made with', async () => {
    vi.mocked(undoable).mockResolvedValue(change());
    const markup = await drawnAt(`status=submitted&changed=${ELENA}`);
    expect(markup.match(/\bclass="pk-done /g)).toHaveLength(1);
    const place = markup.indexOf('class="pk-done ');
    expect(place).toBeGreaterThan(markup.indexOf('class="pk-foot'));
    expect(place).toBeLessThan(markup.indexOf('id="ap-answer"'));
    const line = markup.slice(place, markup.indexOf('id="ap-answer"'));
    expect(wordsOf(line)).toContain('Elena is accepted.');
    expect(wordsOf(line)).toContain('The email leaves in 30 seconds.');
    expect(decoded(line)).toContain(`action="/admin/applications/${ELENA}/undo?status=submitted"`);
    expect(line).toMatch(/<input type="hidden" name="expected" value="5"/);
  });

  test('a screen reader says whose record this is and then the line: the name takes the focus', async () => {
    vi.mocked(undoable).mockResolvedValue(change());
    const markup = await drawnAt(`status=submitted&changed=${ELENA}`);
    const name = /<h2[^>]*class="pk-record-name"[^>]*>[^<]*/.exec(markup)?.[0] ?? '';
    expect(name).toMatch(/\sautofocus/);
    expect(name).toMatch(/tabindex="-1"/);
    expect(name).toContain('Pavel Sample');
    const described = /aria-describedby="([^"]+)"/.exec(name)?.[1] ?? 'none';
    const line = new RegExp(`<p[^>]*id="${described}"[^>]*>[\\s\\S]*?</p>`).exec(markup)?.[0] ?? '';
    expect(wordsOf(line)).toContain('Elena is accepted.');
    // Nothing else of the record asks for the focus; what the closed search has is for when it opens.
    const record = markup.slice(markup.indexOf('pk-record-head'), markup.indexOf('</main>'));
    expect(record.match(/\sautofocus/g)).toHaveLength(1);
  });

  test('a page opened again keeps Undo for the seconds that are left, as its sentence says', async () => {
    vi.mocked(undoable).mockResolvedValue(change({ until: new Date(Date.now() + 9_000) }));
    const markup = await drawnAt(`status=submitted&changed=${ELENA}`);
    expect(markup).toMatch(/class="pk-done [^"]*pk-done--undo[^"]*"[^>]*data-left="10"/);
    expect(wordsOf(markup)).toContain('The email leaves in 10 seconds.');
  });

  test('stands under the head where nothing waits for an answer', async () => {
    vi.mocked(readDetailScreen).mockResolvedValue(screenOf({ status: 'accepted' }));
    vi.mocked(undoable).mockResolvedValue(change());
    const markup = await drawnAt(`changed=${PAVEL}&done=last`);
    expect(markup).not.toContain('id="ap-answer"');
    expect(markup.match(/\bclass="pk-done /g)).toHaveLength(1);
    expect(markup.indexOf('class="pk-done ')).toBeGreaterThan(markup.indexOf('pk-record-name'));
    expect(markup).not.toContain('class="pk-foot');
    expect(wordsOf(markup)).toContain(t('applications.changed.last'));
  });

  test('says nothing of a change that is not the reader’s, or that can no longer be taken back', async () => {
    const markup = await drawnAt(`changed=${ELENA}`);
    expect(undoable).toHaveBeenCalledTimes(1);
    expect(markup).not.toContain('class="pk-done ');
    expect(markup).not.toContain('/undo');
  });

  test('asks the database of an id alone', async () => {
    await drawnAt('changed=somebody');
    await drawnAt('status=submitted');
    expect(undoable).not.toHaveBeenCalled();
  });

  test('says that an answer was taken back, and offers no Undo of that', async () => {
    const markup = await drawnAt('done=undone');
    expect(wordsOf(markup)).toContain(t('applications.undo.done'));
    expect(markup).not.toContain('/undo');
    expect(linesIn(markup)).toHaveLength(1);
  });

  test('without the permission to decide there is neither a strip nor what is behind the dots', async () => {
    vi.mocked(readDetailScreen).mockResolvedValue(screenOf({ decide: false }));
    const markup = await drawnAt('status=submitted');
    expect(markup).not.toContain('id="ap-answer"');
    expect(markup).not.toContain('id="ap-rare"');
    expect(markup).not.toMatch(/\bname="to"/);
  });
});

describe('Undo', () => {
  const PATH = `/admin/applications/${ELENA}/undo?status=submitted`;

  test('undone, it leads back to the application that was answered, in the same view', async () => {
    vi.mocked(undoStatus).mockResolvedValue('undone');
    const done = await post(UndoPage, PATH, ELENA, { expected: '5' });
    expect(done.seeOther).toBe(`/people/${ELENA}?status=submitted&done=undone`);
    expect(undoStatus).toHaveBeenCalledTimes(1);
    expect(vi.mocked(undoStatus).mock.calls[0]?.[1]).toEqual({ application: ELENA, expected: 5 });
    expect(vi.mocked(withContext).mock.calls[0]?.[1]).toMatchObject({
      actor: { permissions: ['applications.decide'] },
    });
  });

  test.each(UNDO_REFUSALS)(
    'refused (%s), the record is drawn as it is with the reason, 409',
    async (why) => {
      vi.mocked(undoStatus).mockResolvedValue(why);
      const refused = await post(UndoPage, PATH, ELENA, { expected: '5' });
      expect(refused.seeOther).toBeUndefined();
      expect(refused.status).toBe(409);
      const notice = /<[a-z]+[^>]*role="alert"[^>]*>[\s\S]*?<\/p>/.exec(refused.body)?.[0] ?? '';
      expect(wordsOf(notice)).toBe(t(`applications.undo.refused.${why}`));
    },
  );

  test.each([{}, { expected: 'five' }, { expected: '-1' }] as const)(
    'a form without the version (%o) changes nothing',
    async (fields) => {
      const refused = await post(UndoPage, PATH, ELENA, fields);
      expect(refused.seeOther).toBeUndefined();
      expect(refused.status).toBeGreaterThanOrEqual(400);
      expect(undoStatus).not.toHaveBeenCalled();
    },
  );
});

describe('the sentences of the line', () => {
  const NOW = new Date('2027-01-10T10:00:00Z');
  const left = (milliseconds: number): string =>
    emailText(t, 'en', change({ until: new Date(NOW.getTime() + milliseconds) }), NOW);

  test('name the person and the change', () => {
    const said = (to: Undoable['to']): string => changedText(t, change({ to }));
    expect(said('accepted')).toBe('Elena is accepted.');
    expect(
      new Set((['accepted', 'waitlisted', 'declined', 'withdrawn', 'in_review'] as const).map(said))
        .size,
    ).toBe(5);
  });

  test('round the seconds up to fives, thirty at the start and never none', () => {
    expect(left(30_000)).toContain('30');
    expect(left(29_400)).toContain('30');
    expect(left(24_900)).toContain('25');
    expect(left(200)).toContain('5');
    expect(left(-3000)).toContain('5');
    const until = new Date(NOW.getTime() + 12_000);
    expect(secondsLeft(change({ until }), NOW)).toBe(15);
  });

  // docs/slices/P1-24.md, 2.3, rule 10: an answer without an email is told all the same, by the page.
  test('say that no email leaves when none was asked for, and that the person reads the answer on their page', () => {
    const said = (to: Undoable['to']): string =>
      emailText(t, 'en', change({ mailed: false, to }), NOW);
    for (const to of ['accepted', 'waitlisted', 'declined', 'withdrawn'] as const) {
      expect(said(to)).toBe('No email is sent. Elena reads it on their page.');
    }
    // That it is being read is told to nobody.
    expect(said('in_review')).toBe('No email is sent.');
  });
});
