// The page of the list at `/people` (src/pages/people/index.astro; docs/slices/P1-23.md, section 4): whom the sheet of
// the export is drawn for, by the reader and by what the address names, and what stands there when nothing was read. What
// the page reads is a stand-in (support/people-world.ts). Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, expect, test, vi } from 'vitest';

import { PLACES } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';

import { readExport, readScreen, type Screen } from '../src/components/applications/screen.ts';
import Posted from '../src/pages/admin/applications/index.astro';
import People from '../src/pages/people/index.astro';
import type * as PersonOf from '../src/portal/person.ts';
import type * as ScreenOf from '../src/components/applications/screen.ts';
import { applicationOf, peoplePage } from './support/people-world.ts';
import { DIRECTOR, personOf, shellLocals, type Someone, THIS_YEAR } from './support/shell-world.ts';

const stand = vi.hoisted((): { who: Someone | undefined } => ({ who: undefined }));

vi.mock('../src/portal/person.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof PersonOf>()),
  portalPerson: () => Promise.resolve(personOf(stand.who ?? DIRECTOR)),
}));
vi.mock('../src/components/applications/screen.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof ScreenOf>()),
  readScreen: vi.fn(),
  readExport: vi.fn(),
}));

const t = translator('en');
const [ONE, TWO] = [applicationOf(1), applicationOf(2)];
/** Reads the applications of a team, and may export nobody's. */
const READER: Someone = { ...DIRECTOR, persona: 'team leader of team A' };

const screenOf = (url: URL): Screen => ({
  page: peoplePage(),
  rights: { decide: true, export: true, remind: true, move: false },
  season: { ...THIS_YEAR, days: THIS_YEAR } as unknown as Screen['season'],
  seasons: [],
  before: [],
  widened: false,
  whole: true,
  url,
  locale: 'en',
});

async function open(search: string, who: Someone = DIRECTOR): Promise<Response> {
  stand.who = who;
  const url = new URL(`/people?season=${PLACES.seasonA}${search}`, 'https://app.example.org');
  vi.mocked(readScreen).mockImplementation(({ url: at }) => Promise.resolve(screenOf(at)));
  vi.mocked(readExport).mockImplementation((_, view, ids) =>
    Promise.resolve({
      view,
      ids,
      count: ids?.length ?? 58,
      columns: [{ key: 'name', header: 'Name', type: 'text' }],
      choices: peoplePage().choices,
    }),
  );
  const container = await AstroContainer.create();
  return container.renderToResponse(People, {
    request: new Request(url),
    routePattern: '/people',
    locals: shellLocals(who, {}),
    partial: false,
  } as never);
}

const SHEET = /<dialog\b[^>]*\sid="ap-export-sheet"[^>]*\sopen\b/;

beforeEach(() => {
  vi.resetAllMocks();
});

test('is stored by nobody, and opens no sheet unasked', async () => {
  const answer = await open('');
  expect(answer.headers.get('Cache-Control')).toBe('no-store');
  expect(await answer.text()).not.toMatch(SHEET);
  expect(readExport).not.toHaveBeenCalled();
});

test('opens the sheet of the export for the whole list, or for the ticked people its address names', async () => {
  const all = await (await open('&export=1')).text();
  expect(all).toMatch(SHEET);
  expect(all).toContain('58 people');
  expect(vi.mocked(readExport).mock.calls[0]?.[2]).toBeUndefined();
  const some = await (await open(`&export=1&tick=${ONE}&tick=${TWO}`)).text();
  expect(vi.mocked(readExport).mock.calls[1]?.[2]).toEqual([ONE, TWO]);
  expect(some).toContain('2 people');
});

test('opens none for ticked people out of form, which would be read as everybody', async () => {
  expect(await (await open('&export=1&tick=everybody')).text()).not.toMatch(SHEET);
  expect(readExport).not.toHaveBeenCalled();
});

test('opens none for whoever may not export, whatever the address asks', async () => {
  expect(await (await open('&export=1', READER)).text()).not.toMatch(SHEET);
  expect(readExport).not.toHaveBeenCalled();
});

/** The answer of the one form of the search and the filters. */
async function post(fields: [string, string][]): Promise<{ answer: Response; leads: unknown }> {
  stand.who = DIRECTOR;
  const url = new URL(
    `/admin/applications?season=${PLACES.seasonA}&show=decide`,
    'https://app.example.org',
  );
  const body = new URLSearchParams(fields).toString();
  const locals = shellLocals(DIRECTOR, {});
  const container = await AstroContainer.create();
  const answer = await container.renderToResponse(Posted, {
    request: new Request(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(body.length),
      },
      body,
    }),
    routePattern: '/admin/applications',
    locals,
    partial: false,
  } as never);
  return { answer, leads: locals.seeOther };
}

const FILTERS: [string, string][] = [
  ['filters', 'yes'],
  ['season', PLACES.seasonA],
  ['status', 'accepted'],
];

test('the filters posted without a word lead to the address of the list they make', async () => {
  expect((await post([...FILTERS, ['text', '  ']])).leads).toBe(
    `/people?season=${PLACES.seasonA}&status=accepted`,
  );
  expect(readScreen).not.toHaveBeenCalled();
});

test('a word is looked for and stands in no address of the answer', async () => {
  const page = peoplePage({ search: { text: 'Mara Secretă', total: 1 }, groups: null });
  vi.mocked(readScreen).mockImplementation(({ url }) =>
    Promise.resolve({ ...screenOf(new URL(`/people?season=${PLACES.seasonA}`, url)), page }),
  );
  const { answer, leads } = await post([...FILTERS, ['text', 'Mara Secretă']]);
  expect([answer.status, leads]).toEqual([200, undefined]);
  expect(answer.headers.get('Cache-Control')).toBe('no-store');
  const asked = vi.mocked(readScreen).mock.calls[0]?.[0];
  expect([asked?.search, asked?.query?.get('status')]).toEqual(['Mara Secretă', 'accepted']);
  const markup = await answer.text();
  // The control: the word is on the page, in the field it was typed in.
  expect(markup).toMatch(/<input\b[^>]*\sname="text"[^>]*\svalue="Mara Secret/);
  for (const [, address] of markup.matchAll(/\s(?:href|action|formaction)="([^"]*)"/g)) {
    expect(address).not.toMatch(/Mara|Secret/);
  }
});

test('says that the list was not read, with its status and nobody in it', async () => {
  stand.who = DIRECTOR;
  const container = await AstroContainer.create();
  vi.mocked(readScreen).mockRejectedValue(new Error('no database'));
  const answer = await container.renderToResponse(People, {
    request: new Request('https://app.example.org/people?export=1'),
    routePattern: '/people',
    locals: shellLocals(DIRECTOR, {}),
    partial: false,
  } as never);
  expect(answer.status).toBe(500);
  const markup = await answer.text();
  expect(markup).toContain(t('error.server.text'));
  expect(markup).not.toContain('Carmen');
});
