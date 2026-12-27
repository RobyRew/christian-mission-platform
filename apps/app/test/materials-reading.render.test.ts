/**
 * Materials as whoever goes reads them (docs/slices/P1-22.md, 3.13 and repair 16; docs/slices/P1-23.md, section 4),
 * drawn with the container API over stand-ins of what the pages read:
 *
 * - `/materials` draws the songs of the season first, in their order, then the rest by kind, with a search and the kinds;
 * - what phones keep is counted by the device alone: the server says no number, and names every address it counts by;
 * - what may not be kept says that it needs a connection;
 * - the addresses of before lead on in one step;
 * - the list a device keeps is the markup the service worker reads (src/portal/worker.ts, `onlySaved`): it is run over the
 *   page the server draws, and not over one written by hand.
 *
 * Every name is invented.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { PortalResource, PortalSeason, PortalSetlistEntry } from '@platform/resources/portal';
import type { Song } from '@platform/resources/song';

import * as load from '../src/components/portal-resources/load.ts';
import type { SavedNames } from '../src/components/portal-resources/saved.ts';
import Materials from '../src/pages/materials/index.astro';
import Material from '../src/pages/materials/[resource].astro';
import ListBefore from '../src/pages/portal/resources/index.astro';
import KeptList from '../src/pages/portal/resources/offline.astro';
import OneBefore from '../src/pages/portal/resources/[resource]/index.astro';
import KeptCopy from '../src/pages/portal/resources/[resource]/offline.astro';
import { READING_CACHE, READING_LIST } from '../src/portal/worker.ts';
import { World } from './support/reading-world.ts';
import { GOER, personOf, shellLocals, type Someone } from './support/shell-world.ts';

const stood: { who: unknown } = vi.hoisted(() => ({ who: undefined }));
vi.mock('../src/portal/person.ts', async (original) => ({
  ...(await original<object>()),
  portalPerson: () => Promise.resolve(stood.who),
}));
vi.mock('../src/components/portal-resources/load.ts', async (original) => ({
  ...(await original<object>()),
  loadResources: vi.fn(),
  loadResource: vi.fn(),
  loadOffline: vi.fn(),
  loadOfflineSetlist: vi.fn(),
}));

const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile';
const DESK = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)';
const TREASURER: Someone = {
  persona: 'treasurer of the organisation',
  given: 'Ilinca',
  family: 'Exemplu',
};

const id = (n: number): string => `5ca1e011-0000-4000-8000-${String(n).padStart(12, '0')}`;
function material(n: number, more: Partial<PortalResource>): PortalResource {
  return {
    id: id(n),
    kind: 'lesson',
    title: { en: `Example ${String(n)}` },
    description: null,
    position: n,
    access: 'missionaries',
    offline: true,
    version: 3,
    items: [],
    song: null,
    ...more,
  };
}
const pdf = (n: number, locale: 'en' | 'ro' = 'en') =>
  ({ locale, type: 'pdf', asset: id(n), bytes: 1_200_000 }) as const;

const LESSON = material(1, { title: { en: 'The Lost & the Found' }, items: [pdf(901)] });
const FAR = material(2, { title: { en: 'Far from home' }, offline: false, items: [pdf(902)] });
const LOOSE = material(3, { kind: 'song', title: { en: 'Old bridge' }, offline: false });
const SEVEN = material(4, {
  kind: 'song',
  title: { en: 'Seven wells', ro: 'Șapte fântâni' },
  song: { lyrics: ['ro', 'en'], audio: id(804) },
});
const MORNING = material(5, {
  kind: 'song',
  title: { en: 'Morning over the orchard' },
  song: { lyrics: ['en'], audio: null },
});
const CALL = material(6, {
  kind: 'planning',
  title: { en: 'Who to call' },
  access: 'leaders',
  items: [{ locale: 'ro', type: 'link', href: 'https://example.org/call' }],
});
const ALL = [LESSON, FAR, LOOSE, SEVEN, MORNING, CALL];
/** The order they are sung in, which is not the order of the list. */
const SETLIST: PortalSetlistEntry[] = [SEVEN, MORNING].map((each, at) => ({
  resource: each.id,
  position: at + 1,
  title: each.title,
}));
const season = (n: number, slug: string, state: PortalSeason['state']): PortalSeason => ({
  id: id(n),
  slug,
  name: { en: `Example Camps ${slug.slice(-4)}` },
  state,
  startsOn: '2027-08-01',
});
const THIS = season(71, 'camps-2027', 'preparation');
const BEFORE = season(70, 'camps-2026', 'archived');

const SONG: Song = {
  audio: { asset: id(804), contentType: 'audio/mpeg', byteSize: 10, state: 'ready' },
  video: 'https://video.example.org/seven',
  lyrics: [
    { locale: 'en', lyrics: 'Seven wells along the road', chords: null },
    { locale: 'ro', lyrics: 'Șapte fântâni la drum', chords: null },
  ],
};

interface Asked {
  who?: Someone;
  agent?: string;
  params?: Record<string, string>;
}

async function answer(page: typeof Materials, path: string, asked: Asked = {}) {
  const { who = GOER, agent = PHONE, params = {} } = asked;
  stood.who = personOf(who);
  const locals = shellLocals(who);
  const url = new URL(path, 'https://app.example.org');
  if (!url.searchParams.has('lang')) url.searchParams.set('lang', 'en');
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(url, { headers: { 'user-agent': agent } }),
    params,
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text(), leads: locals.seeOther };
}

const mainOf = (body: string): string => /<main[\s\S]*<\/main>/.exec(body)?.[0] ?? '';
const textOf = (markup: string): string =>
  markup
    .replace(/<(script|svg|style)[\s\S]*?<\/\1>/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const rowsOf = (body: string): string[] =>
  [...body.matchAll(/<li class="rd-row"[\s\S]*?<\/li>/g)].map(([row]) => row);
const rowOf = (body: string, title: string): string =>
  rowsOf(body).find((row) => textOf(row).includes(title)) ?? '';
const isHidden = (row: string): boolean => /^<li [^>]*\shidden/.test(row);
const inSight = (body: string): string[] =>
  rowsOf(body)
    .filter((row) => !isHidden(row))
    .map((row) => textOf(/rd-name"[^>]*>([\s\S]*?)<\/span>/.exec(row)?.[1] ?? ''));
const headingsOf = (body: string): string[] =>
  [...mainOf(body).matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map(([, text]) => textOf(text ?? ''));
const chipsOf = (body: string): string[] =>
  [...mainOf(body).matchAll(/<a class="mp-chip"[^>]*>([\s\S]*?)<\/a>/g)].map(([, text]) =>
    textOf(text ?? ''),
  );
/** What the page tells the device's own count. */
function savedOf(body: string): SavedNames | undefined {
  const written = /data-saved="([^"]*)"/.exec(body)?.[1];
  return written === undefined
    ? undefined
    : (JSON.parse(
        written.replaceAll(/&(quot|#34);/g, '"').replaceAll(/&(amp|#38);/g, '&'),
      ) as SavedNames);
}

beforeEach(() => {
  vi.mocked(load.loadResources).mockResolvedValue({
    seasons: [THIS],
    season: THIS,
    resources: ALL,
    setlist: SETLIST,
  });
  vi.mocked(load.loadResource).mockImplementation((_pool, _actor, asked) =>
    Promise.resolve(
      ALL.filter((each) => each.id === asked).map((resource) => ({
        resource,
        song: resource === SEVEN ? SONG : null,
      }))[0] ?? null,
    ),
  );
  vi.mocked(load.loadOffline).mockResolvedValue(ALL.filter((each) => each.offline));
  vi.mocked(load.loadOfflineSetlist).mockResolvedValue(SETLIST);
});

describe('/materials for whoever goes', () => {
  test('has the songs of the season first, in their order, then the rest by kind, no song twice', async () => {
    const { status, body } = await answer(Materials, '/materials');
    expect(status).toBe(200);
    // In the names the office's list of the same place has for its kinds.
    expect(headingsOf(body)).toEqual(['Songs of this season', 'Lessons', 'Songs', 'Documents']);
    expect(chipsOf(body)).toEqual(['All', 'Lessons', 'Songs', 'Documents']);
    expect(inSight(body)).toEqual([
      'Seven wells',
      'Morning over the orchard',
      'The Lost &amp; the Found',
      'Far from home',
      'Old bridge',
      'Who to call',
    ]);
    expect(textOf(rowOf(body, 'Seven wells'))).toMatch(/^1 Seven wells/);
  });

  test('has no button of the office and says no word of who may read', async () => {
    const main = mainOf((await answer(Materials, '/materials')).body);
    expect(main).not.toContain('/admin/');
    expect(main).not.toContain('For missionaries');
    // The control: one for leaders says so to the leader who reads it.
    expect(textOf(main)).toContain('For leaders');
  });

  test('a row says what is in it, in the reader’s order of the languages', async () => {
    const { body } = await answer(Materials, '/materials');
    expect(textOf(rowOf(body, 'Seven wells'))).toContain(
      'English and Romanian, with the recording',
    );
    expect(textOf(rowOf(body, 'the Found'))).toContain('PDF, 1.2 MB');
    expect(textOf(rowOf(body, 'Who to call'))).toContain('For leaders, link in Romanian');
    const romanian = await answer(Materials, '/materials?lang=ro');
    expect(textOf(rowOf(romanian.body, 'Șapte fântâni'))).toContain(
      'Română și engleză, cu înregistrarea',
    );
    expect(textOf(rowOf(romanian.body, 'the Found'))).toContain('PDF în engleză, 1,2 MB');
  });

  test('a kind leaves its own rows, a search the names that hold every word, without accents and in either case', async () => {
    const songs = await answer(Materials, '/materials?kind=song');
    expect(inSight(songs.body)).toEqual(['Seven wells', 'Morning over the orchard', 'Old bridge']);
    const found = await answer(Materials, '/materials?q=WELLS+sev');
    expect(inSight(found.body)).toEqual(['Seven wells']);
    const romanian = await answer(Materials, '/materials?q=sapte&lang=ro');
    expect(inSight(romanian.body)).toEqual(['Șapte fântâni']);
    expect(romanian.body).toMatch(/<input[^>]*name="q"[^>]*value="sapte"/);
  });

  test('a search that finds nothing says so, with the way back to everything', async () => {
    const { body } = await answer(Materials, '/materials?q=zebra&kind=song');
    expect(inSight(body)).toEqual([]);
    const none = /<div data-none>[\s\S]*/.exec(body)?.[0] ?? '';
    expect(textOf(none)).toMatch(/^Nothing matches your search\. Show everything/);
    expect(none).toContain('href="/materials?lang=en"');
    // The control: with something in sight the same words are held back.
    expect((await answer(Materials, '/materials')).body).toMatch(/<div data-none hidden/);
  });

  test('the season stays in the links and in the search, and is chosen only by whoever has several', async () => {
    const one = await answer(Materials, '/materials');
    expect(mainOf(one.body)).not.toContain('season=');
    vi.mocked(load.loadResources).mockResolvedValue({
      seasons: [THIS, BEFORE],
      season: BEFORE,
      resources: ALL,
      setlist: SETLIST,
    });
    const { body } = await answer(Materials, '/materials?season=camps-2026');
    const main = mainOf(body).replaceAll('&amp;', '&').replaceAll('&#38;', '&');
    expect(main).toContain(`href="/materials/${SEVEN.id}?season=camps-2026&lang=en"`);
    expect(main).toContain('href="/materials?season=camps-2026&kind=song&lang=en"');
    expect(main).toMatch(/<input type="hidden" name="season" value="camps-2026"/);
    expect(body).toContain('/materials?season=camps-2027');
  });

  test('says in its own words that nothing is there, that there is no season, and that it could not be read', async () => {
    const page = { seasons: [THIS], season: THIS, resources: [], setlist: [] };
    vi.mocked(load.loadResources).mockResolvedValue(page);
    const empty = mainOf((await answer(Materials, '/materials')).body);
    expect(textOf(empty)).toContain('Nothing has been shared for this season yet.');
    expect(empty).not.toContain('role="search"');
    vi.mocked(load.loadResources).mockResolvedValue({ ...page, seasons: [], season: undefined });
    const none = mainOf((await answer(Materials, '/materials')).body);
    expect(textOf(none)).toContain('There is no season for you to read yet.');
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    vi.mocked(load.loadResources).mockRejectedValue(new Error('no database'));
    expect((await answer(Materials, '/materials')).status).toBe(500);
    quiet.mockRestore();
    vi.restoreAllMocks();
  });

  test('whoever of the office reads and does not change them has the same page, without the buttons to change', async () => {
    const { status, body } = await answer(Materials, '/materials', { who: TREASURER, agent: DESK });
    expect(status).toBe(200);
    expect(headingsOf(body)[0]).toBe('Songs of this season');
    expect(mainOf(body)).not.toContain('/admin/resources');
  });
});

describe('repair 16. how many this phone holds', () => {
  test('is not said by the server: the line waits for the device, with every address it counts by', async () => {
    const { body } = await answer(Materials, '/materials');
    expect(body).toMatch(/<div class="rd-saved"[^>]*hidden/);
    expect(textOf(mainOf(body))).not.toMatch(/Saved on this phone/);
    const names = savedOf(body);
    expect(names?.cache).toBe(READING_CACHE);
    expect(names?.words.replaceAll('\u00a0', ' ')).toBe('Saved on this phone: {count} of {total}');
    expect(names?.materials).toEqual({
      [LESSON.id]: [
        `/portal/resources/${LESSON.id}/offline?v=3`,
        `/portal/resources/${LESSON.id}/files/en?v=${id(901)}`,
      ],
      [SEVEN.id]: [
        `/portal/resources/${SEVEN.id}/offline?v=3`,
        `/portal/resources/${SEVEN.id}/audio?v=${id(804)}`,
      ],
      [MORNING.id]: [`/portal/resources/${MORNING.id}/offline?v=3`],
      // A link is not kept, and its page is.
      [CALL.id]: [`/portal/resources/${CALL.id}/offline?v=3`],
    });
  });

  test('names a computer a computer', async () => {
    const { body } = await answer(Materials, '/materials', { agent: DESK });
    expect(savedOf(body)?.words).toContain('Saved on this computer');
  });

  test('a row the office did not mark says that it needs a connection; a marked one says nothing before the device has', async () => {
    const { body } = await answer(Materials, '/materials');
    expect(rowOf(body, 'Far from home')).toMatch(
      /<span class="rd-state">\s*Needs a connection\s*<\/span>/,
    );
    expect(rowOf(body, 'Seven wells')).toMatch(
      new RegExp(
        `<span class="rd-state" data-not-saved="${SEVEN.id}" hidden[^>]*>\\s*Not saved yet`,
      ),
    );
  });

  test('where nothing is marked, nothing is said of phones', async () => {
    vi.mocked(load.loadResources).mockResolvedValue({
      seasons: [THIS],
      season: THIS,
      resources: [FAR, LOOSE],
      setlist: [],
    });
    const { body } = await answer(Materials, '/materials');
    expect(savedOf(body)).toBeUndefined();
    expect(textOf(mainOf(body))).not.toContain('Needs a connection');
  });
});

describe('/materials/<id> for whoever goes', () => {
  const open = (which: PortalResource, asked: Asked = {}) =>
    answer(Material, `/materials/${which.id}`, { ...asked, params: { resource: which.id } });

  test('a song has its recording, its video and its words, and says by the device whether it is saved', async () => {
    const { status, body } = await open(SEVEN);
    expect(status).toBe(200);
    expect(body).toMatch(/<h1[^>]*>\s*Seven wells/);
    expect(body).toContain(`src="/portal/resources/${SEVEN.id}/audio?v=${id(804)}"`);
    expect(body).toContain('href="https://video.example.org/seven"');
    expect(textOf(body)).toContain('Seven wells along the road');
    expect(savedOf(body)).toMatchObject({
      words: 'Saved on this phone',
      none: 'Not saved yet',
      materials: { [SEVEN.id]: [expect.any(String), expect.any(String)] },
    });
    expect(body).toMatch(/class="[^"]*pn-back[^"]*"[^>]*href="\/materials\?lang=en"/);
  });

  test('the file in the reader’s own language comes first', async () => {
    const both = { ...LESSON, items: [pdf(901), pdf(911, 'ro')] };
    vi.mocked(load.loadResource).mockResolvedValue({ resource: both, song: null });
    const filesOf = async (lang: string): Promise<string[]> => {
      const { body } = await answer(Material, `/materials/${LESSON.id}?lang=${lang}`, {
        params: { resource: LESSON.id },
      });
      return rowsOf(body).map((row) => /href="([^"?]*)/.exec(row)?.[1]?.slice(-2) ?? '');
    };
    expect(await filesOf('ro')).toEqual(['ro', 'en']);
    expect(await filesOf('en')).toEqual(['en', 'ro']);
  });

  test('one that is not for phones says nothing of the phone', async () => {
    expect(savedOf((await open(FAR)).body)).toBeUndefined();
  });

  test('one the reader does not open, and an id out of form, are 404 in the same words', async () => {
    const gone = await answer(Material, `/materials/${id(99)}`, { params: { resource: id(99) } });
    const wrong = await answer(Material, '/materials/zebra', { params: { resource: 'zebra' } });
    for (const { status, body } of [gone, wrong]) {
      expect(status).toBe(404);
      expect(body).toMatch(/<h1[^>]*>\s*This material is not here/);
      expect(textOf(mainOf(body))).toContain('There is no such material, or it is not shared with');
    }
  });
});

describe('the addresses of before lead on in one step', () => {
  test('the list, with its season, its kind and its search, and nothing else', async () => {
    const { leads } = await answer(
      ListBefore,
      '/portal/resources?season=camps-2026&kind=song&q=wells&other=1',
    );
    expect(leads).toBe('/materials?season=camps-2026&kind=song&q=wells&lang=en');
    expect((await answer(ListBefore, '/portal/resources')).leads).toBe('/materials?lang=en');
  });

  test('one of them, whose name is written as part of a path', async () => {
    const lead = async (resource: string) =>
      (await answer(OneBefore, `/portal/resources/x`, { params: { resource } })).leads;
    expect(await lead(SEVEN.id)).toBe(`/materials/${SEVEN.id}?lang=en`);
    expect(await lead('../me')).toBe('/materials/..%2Fme?lang=en');
  });
});

describe('what a device keeps is what the service worker reads', () => {
  const nameOf = (path: string): string => path.split('?')[0] ?? '';

  /** A device that kept the pages the server draws, but for what is named, and has lost its connection. */
  async function device(...missing: string[]): Promise<World> {
    const pages = new Map<string, string>([
      [READING_LIST, (await answer(KeptList, READING_LIST)).body],
    ]);
    for (const each of ALL.filter(({ offline }) => offline)) {
      const path = `/portal/resources/${each.id}/offline`;
      pages.set(path, (await answer(KeptCopy, path, { params: { resource: each.id } })).body);
    }
    let connected = true;
    const world = new World((path) => {
      if (!connected) throw new TypeError('no network');
      const page = pages.get(nameOf(path));
      return page === undefined
        ? new Response('bytes', { status: /\/(files|audio)/.test(path) ? 200 : 404 })
        : new Response(page, { headers: { 'content-type': 'text/html' } });
    });
    await world.ask();
    for (const path of missing) await world.cache(READING_CACHE).delete(path);
    connected = false;
    return world;
  }
  const copy = (each: PortalResource): string => `/portal/resources/${each.id}/offline?v=3`;

  test('the list names all of what is marked and nothing of what is not', async () => {
    const world = await device();
    expect(world.held().sort()).toEqual(
      [
        copy(LESSON),
        copy(SEVEN),
        copy(MORNING),
        copy(CALL),
        `/portal/resources/${LESSON.id}/files/en?v=${id(901)}`,
        `/portal/resources/${SEVEN.id}/audio?v=${id(804)}`,
      ].sort(),
    );
    const list = (await answer(KeptList, READING_LIST)).body;
    for (const other of [FAR, LOOSE]) expect(list).not.toContain(other.id);
  });

  test('offline, Materials is the place with its search, the songs first, and names nobody', async () => {
    const page = await (await device()).open('/materials');
    expect(headingsOf(page)).toEqual(['Songs of this season', 'Lessons', 'Documents']);
    expect(inSight(page)).toHaveLength(4);
    expect(page).toContain('role="search"');
    expect(page).toContain(`href="/materials/${SEVEN.id}?lang=en"`);
    for (const name of [GOER.given, GOER.family, 'Example Village', 'Example Camps']) {
      expect(page).not.toContain(name);
    }
    expect(savedOf(page)).toBeUndefined();
  });

  test('a row whose page the device does not hold is marked in the page the server drew', async () => {
    const page = await (await device(copy(MORNING))).open('/materials');
    expect(rowOf(page, 'Morning over the orchard')).toMatch(/^<li [^>]*data-unsaved/);
    expect(rowOf(page, 'Seven wells')).not.toMatch(/^<li [^>]*data-unsaved/);
  });

  test('a search is answered over the names as the page writes them, and one for nothing says so', async () => {
    const world = await device();
    const found = await world.open('/materials?q=Lost+%26');
    expect(inSight(found)).toEqual(['The Lost &amp; the Found']);
    expect(found).toContain('value="Lost &amp;" data-asked');
    expect(found).toMatch(/<div data-none hidden/);
    // How the page writes the ampersand is not part of the name.
    expect(inSight(await world.open('/materials?q=amp'))).toEqual([]);
    const none = await world.open('/materials?q=zebra');
    expect(inSight(none)).toEqual([]);
    expect(none).toMatch(/<div data-none>/);
  });

  test('a device that holds none says that nothing is saved', async () => {
    const world = await device(...[LESSON, SEVEN, MORNING, CALL].map(copy));
    expect(await world.open('/materials')).toMatch(/<div class="rd-none" data-nothing>/);
  });

  test('a copy says that its recording is not there, and that the video needs a connection', async () => {
    const audio = `/portal/resources/${SEVEN.id}/audio?v=${id(804)}`;
    const page = await (await device(audio)).open(`/materials/${SEVEN.id}`);
    expect(page).toMatch(/<div class="rd-recording" data-keeps="[^"]*" data-unsaved/);
    expect(textOf(page)).toContain('Recording: not saved yet');
    expect(textOf(page)).toContain('Needs a connection');
    expect(textOf(page)).toContain('Seven wells along the road');
    // The control: with the recording there it is not marked.
    const whole = await (await device()).open(`/materials/${SEVEN.id}`);
    expect(whole).not.toContain('data-unsaved');
  });
});
