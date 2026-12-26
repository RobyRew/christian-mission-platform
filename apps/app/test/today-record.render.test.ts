// An application opened from Today (`?from=today`; src/components/today/RecordBeside.astro; docs/slices/P1-22.md, 3.1
// and 3.3): what waits stands beside it with the open one marked, its forms, the ones before and after it and the way
// back stay there, a refused answer is drawn beside it too, no private part is opened by the way to it, and a list whose
// reading could not be recorded names nobody. The readings are given: queue.test.ts and queue.integration.test.ts hold
// their rules. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { changeStatus, undoable } from '@platform/apply/staff/decide';
import { StaffError } from '@platform/apply/staff/errors';
import { viewOf } from '@platform/apply/staff/view';

import Detail from '../src/components/applications/Detail.astro';
import { type DetailScreen, readDetailScreen } from '../src/components/applications/load.ts';
import StatusPage from '../src/pages/admin/applications/[application]/status.astro';
import type { Queue } from '../src/panel/queue/queue.ts';
import type * as PeopleBesideOf from '../src/components/people/beside.ts';
import { readPeopleBeside } from '../src/components/people/beside.ts';
import type * as TodayOf from '../src/panel/queue/today.ts';
import { readBeside } from '../src/panel/queue/today.ts';
import type * as PersonOf from '../src/portal/person.ts';
import { APPLICATIONS, elementOf, linksOf, QUEUE, SEASON, wordsOf } from './support/queue-world.ts';
import { besideList } from './support/record-world.ts';
import { DIRECTOR, personOf, shellLocals } from './support/shell-world.ts';

const world = vi.hoisted((): { beside: unknown } => ({ beside: undefined }));

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PersonOf>();
  return { ...actual, portalPerson: () => Promise.resolve(personOf(DIRECTOR)) };
});
vi.mock('../src/panel/queue/today.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof TodayOf>();
  return { ...actual, readBeside: vi.fn() };
});
vi.mock('../src/components/people/beside.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PeopleBesideOf>();
  return { ...actual, readPeopleBeside: vi.fn() };
});
vi.mock('@platform/apply/staff/decide', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, changeStatus: vi.fn(), undoable: vi.fn() };
});
vi.mock('../src/components/applications/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readDetailScreen: vi.fn() };
});

const [DARIA, PAVEL, RUT] = APPLICATIONS.map(({ id }) => id) as [string, string, string];
const LIST = `season=${SEASON}&status=submitted&status=in_review&sort=submitted`;
const RECORD = '/people/[application]';
const POSTS = '/admin/applications/[application]';

const SCREEN = {
  page: {
    detail: {
      id: PAVEL,
      version: 4,
      status: 'submitted',
      season: {
        id: SEASON,
        slug: 'example-2027',
        name: { en: 'Example Camps 2027' },
        startsOn: '2027-08-02',
        answersOn: '2027-06-09',
        state: 'registration_open',
      },
      region: null,
      own: false,
      age: 20,
      minor: false,
      consentMissing: false,
      returning: true,
      email: 'pavel.sample@example.org',
      language: 'ro',
      submittedAt: new Date('2027-01-10T10:00:00Z'),
      updatedAt: new Date('2027-01-10T10:00:00Z'),
      withdrawnAt: null,
      core: { givenName: 'Pavel', familyName: 'Exemplu', phone: '+447700900101' },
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
    decide: true,
    consent: false,
    files: false,
    ways: { health: 'none', sensitive: 'none', guardian: 'none', pastor: 'none', notes: 'none' },
  },
  groups: {},
  trip: undefined,
} as unknown as DetailScreen;

async function drawn(query: string, page = SCREEN.page): Promise<string> {
  const url = new URL(`/people/${PAVEL}?${query}`, 'https://app.example.org');
  const container = await AstroContainer.create();
  return container.renderToString(Detail, {
    request: new Request(url),
    routePattern: RECORD,
    params: { application: PAVEL },
    locals: shellLocals(DIRECTOR),
    props: {
      ...SCREEN,
      page,
      view: viewOf(url.searchParams),
      neighbours: { previous: DARIA, next: RUT, place: 2, total: 7 },
      url,
      locale: 'en',
    },
  } as never);
}

/** The answer `to` posted from the record at `query`, with the address of the page that opens then. */
async function answered(query: string, to: string): Promise<{ body: string; opens?: string }> {
  const text = new URLSearchParams({ to, expected: '4' }).toString();
  const locals = shellLocals(DIRECTOR);
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(
    StatusPage as never,
    {
      request: new Request(`https://app.example.org/admin/applications/${PAVEL}/status?${query}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'content-length': String(Buffer.byteLength(text, 'utf8')),
          origin: 'https://app.example.org',
        },
        body: text,
      }),
      routePattern: `${POSTS}/status`,
      params: { application: PAVEL },
      locals,
      partial: false,
    } as never,
  );
  return {
    body: await response.text(),
    ...(locals.seeOther === undefined ? {} : { opens: locals.seeOther }),
  };
}

const list = (body: string): string => elementOf(body, 'section', 'class="pk-beside-list"');
const queryOf = (address: string): URLSearchParams =>
  new URL(address, 'https://app.example.org').searchParams;

beforeEach(() => {
  vi.resetAllMocks();
  world.beside = QUEUE;
  vi.mocked(readBeside).mockImplementation(() => Promise.resolve(world.beside as Queue));
  vi.mocked(readPeopleBeside).mockResolvedValue(besideList());
  vi.mocked(changeStatus).mockResolvedValue(undefined);
  vi.mocked(undoable).mockResolvedValue(undefined);
  vi.mocked(readDetailScreen).mockResolvedValue(SCREEN);
});

describe('an application opened from Today', () => {
  test('lies beside what waits, with its own row marked', async () => {
    const body = await drawn(`${LIST}&from=today`);
    expect(wordsOf(list(body))).toContain('Mihai Exemplu Asked for a copy of their data');
    const current = [...list(body).matchAll(/<a\b[^>]*aria-current="page"[^>]*>/g)];
    expect(current).toHaveLength(1);
    expect(current[0]?.[0]).toContain(PAVEL);
    expect(wordsOf(elementOf(body, 'h1', 'class="pn-title'))).toBe('Today');
    expect(wordsOf(elementOf(body, 'h2', 'class="pk-record-name'))).toBe('Pavel Exemplu');
    // Today is the place marked in the menu, not People.
    const side = elementOf(body, 'aside', 'class="pn-side"');
    expect(wordsOf(elementOf(side, 'a', 'aria-current="page"'))).toBe('Today');
    expect(readPeopleBeside).not.toHaveBeenCalled();
    // The control: opened from the people it lies beside them, and what waits is not read for it.
    vi.mocked(readBeside).mockClear();
    const listed = await drawn(LIST);
    expect(wordsOf(list(listed))).toContain('To decide 5');
    expect(listed).not.toContain('Mihai Exemplu');
    expect(readBeside).not.toHaveBeenCalled();
  });

  test('keeps the place in every form and every step, and leads back to Today', async () => {
    const body = await drawn(`${LIST}&from=today&open=health`);
    const posts = [...body.matchAll(/<form\b[^>]*\baction="([^"]*)"/g)]
      .map((found) => (found[1] ?? '').replace(/&amp;/g, '&'))
      .filter((action) => action.startsWith(`/admin/applications/${PAVEL}/`));
    expect(posts.length).toBeGreaterThan(0);
    for (const action of posts) expect(queryOf(action).get('from'), action).toBe('today');
    const others = linksOf(body).filter((href) =>
      [DARIA, RUT].some((id) => href.startsWith(`/people/${id}`)),
    );
    expect(others.length).toBeGreaterThanOrEqual(4);
    for (const href of others) {
      expect(queryOf(href).get('from'), href).toBe('today');
      // A private part opened on this record is not opened on the next one.
      expect(queryOf(href).has('open'), href).toBe(false);
    }
    const back = elementOf(body, 'a', 'class="[^"]*pk-record-back');
    expect(linksOf(back)[0]).toMatch(/^\/(\?|$)/);
  });

  test('has the person’s telephone and address at hand', async () => {
    const tools = await drawn(`${LIST}&from=today`);
    expect(tools).toContain('href="tel:+447700900101"');
    expect(tools).toContain('href="mailto:pavel.sample@example.org"');
    expect(tools).toMatch(/Call Pavel Exemplu/);
  });

  test('is asked for in the list by its own id, so that it stands there past the first three', async () => {
    await drawn(`${LIST}&from=today`);
    expect(vi.mocked(readBeside).mock.calls.map((call) => call.at(-1))).toEqual([PAVEL]);
  });

  test('that is not there leads back to where it was pressed', async () => {
    /** Where the way back before the title leads, and the button under the sentence. */
    const ways = async (query: string): Promise<(string | undefined)[]> => {
      const main = elementOf(await drawn(query, null), 'main', '');
      expect(main).toContain('This application is not there');
      return ['pn-back', 'pk-button'].map(
        (mark) => linksOf(elementOf(main, 'a', `class="[^"]*${mark}`))[0],
      );
    };
    const today = `/?season=${SEASON}`;
    expect(await ways(`${LIST}&from=today`)).toEqual([today, today]);
    const table = `/people?${LIST}`;
    expect(await ways(LIST)).toEqual([table, table]);
  });

  test('is drawn without a name beside it when the reading of the list was not recorded', async () => {
    world.beside = undefined;
    const body = await drawn(`${LIST}&from=today`);
    expect(wordsOf(list(body))).toBe('What waits could not be read just now.');
    expect(wordsOf(elementOf(body, 'h2', 'class="pk-record-name'))).toBe('Pavel Exemplu');
  });
});

describe('an answer given beside what waits', () => {
  test('leads to a page that stands there too', async () => {
    const { opens = '' } = await answered(`${LIST}&from=today`, 'accepted');
    expect(queryOf(opens).get('from')).toBe('today');
    expect(queryOf(opens).get('changed')).toBe(PAVEL);
    const { opens: listed = '' } = await answered(LIST, 'accepted');
    expect(queryOf(listed).has('from')).toBe(false);
  });

  test('that is refused is said on the record, beside the list', async () => {
    vi.mocked(changeStatus).mockRejectedValue(new StaffError('stale'));
    const { body, opens } = await answered(`${LIST}&from=today`, 'accepted');
    expect(opens).toBeUndefined();
    expect(wordsOf(list(body))).toContain('Mihai Exemplu');
    expect(wordsOf(elementOf(body, 'h2', 'class="pk-record-name'))).toBe('Pavel Exemplu');
    expect(body).toContain('role="alert"');
  });
});
