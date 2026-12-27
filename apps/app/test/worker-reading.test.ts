/**
 * The materials a device keeps (docs/slices/P1-22.md, 3.13 and repair 16; docs/slices/P2-05.md, choice 8), read from the
 * service worker's own script (src/portal/worker.ts) run in a context of its own, with stand-ins of the Cache Storage,
 * the network and the open pages:
 *
 * - it reads its list as soon as it is active, before a second page is opened, and tells the open pages of each thing kept
 *   and of the end;
 * - what the list does not name is never asked for, and what a failed reading left out is asked for a minute later;
 * - a page may ask for a reading at once, also after "Empty this phone"; two readings are never made together;
 * - a list drawn in another language has its copies read again, also after a reading that stopped half way;
 * - "Empty this phone" and the end of a session hold in the middle of a reading;
 * - where the device has no room the page is told so;
 * - without a connection the list has no row of what the device does not hold, answers a search, and a copy says which of
 *   its files is not there;
 * - a reading under way at a sign-out puts nothing back, and the door with the card of the sign-in empties the caches.
 *
 * Every id and name is invented.
 */
import { describe, expect, test } from 'vitest';

import { IDENTITY_PATHS } from '@platform/core/identity';

import { SYNC_COPY, SYNC_PATH } from '../src/components/sync/paths.ts';
import {
  KEEP_MESSAGE,
  OFFLINE_CACHE,
  READING_CACHE,
  READING_EVERY_MS,
  READING_LIST,
  READING_SOON_MS,
  WRITING_CACHE,
} from '../src/portal/worker.ts';
import { ORIGIN, STAMP, World } from './support/reading-world.ts';

const SONG = '11111111-1111-4111-8111-111111111111';
const LESSON = '22222222-2222-4222-8222-222222222222';
const ASSET = '33333333-3333-4333-8333-333333333333';
const AFAR = String(Date.UTC(9999, 0, 1));

const copyOf = (id: string, version = 1): string =>
  `/portal/resources/${id}/offline?v=${String(version)}`;
const AUDIO = `/portal/resources/${SONG}/audio?v=${ASSET}`;
const FILE = `/portal/resources/${LESSON}/files/en?v=${ASSET}`;
const ALL = [copyOf(SONG), copyOf(LESSON), AUDIO, FILE];

const html = (body: string, lang = 'en', sheet = 'a'): Response =>
  new Response(
    `<html lang="${lang}"><link rel="stylesheet" href="/_astro/${sheet}.css"><div class="pn-page">${body}</div></html>`,
    { headers: { 'content-type': 'text/html' } },
  );
const row = (id: string, name: string): string =>
  `<li class="rd-row" data-name="${name}" data-keeps="${copyOf(id)}"><a href="/materials/${id}">${name}</a></li>`;
const LIST_BODY =
  '<input name="q" type="search" data-asked>' +
  row(SONG, 'cantec de seara') +
  row(LESSON, 'the lost &#38; the found') +
  '<div data-none hidden>nothing matches</div><div data-nothing hidden>nothing saved</div>';
/** The list as the server draws it, naming what a device keeps. */
const listOf = (paths: readonly string[], lang = 'en', sheet = 'a'): Response =>
  html(
    LIST_BODY +
      [READING_LIST, ...paths].map((path) => `<span data-keep="${path}"></span>`).join(''),
    lang,
    sheet,
  );

/** A server that answers the list with `paths`, and everything it names. */
function serving(paths: readonly string[] = ALL): (path: string) => Response {
  return (path) => {
    if (path === READING_LIST) return listOf(paths);
    if (path.startsWith(SYNC_PATH)) return new Response(null, { status: 500 });
    return path.includes('/offline?')
      ? html(`<li data-keeps="${path.includes(SONG) ? AUDIO : FILE}">copy of ${path}</li>`)
      : new Response(`bytes of ${path}`);
  };
}

const offline = (): never => {
  throw new TypeError('no network');
};

describe('the materials are kept from the first visit (P1-22, repair 16)', () => {
  test('the worker asks itself for a reading once it is active, and does not hold its activation for it', async () => {
    const world = new World(serving());

    await world.dispatch('activate', {});

    expect(world.toItself).toEqual([{ type: KEEP_MESSAGE }]);
    expect(world.asked).toEqual([]);
  });

  test('a reading keeps the list and what it names, the pages before the files, and tells the open pages', async () => {
    const world = new World(serving([FILE, copyOf(LESSON), AUDIO, copyOf(SONG)]));

    await world.ask();

    expect(world.held()).toEqual([copyOf(LESSON), copyOf(SONG), FILE, AUDIO]);
    expect(world.told).toEqual([
      ...ALL.map(() => ({ type: KEEP_MESSAGE })),
      { type: KEEP_MESSAGE, done: true, full: false },
    ]);
  });

  test('the first reading keeps the pages of the writing too', async () => {
    const world = new World(serving());
    await world.ask();
    expect(world.asked).toContain(`${SYNC_PATH}?${SYNC_COPY}`);
  });

  test('another message is not a request', async () => {
    const world = new World(serving());
    await world.dispatch('message', { data: { type: 'another' } });
    await world.dispatch('message', { data: null });
    expect(world.asked).toEqual([]);
  });

  test('two readings are not made together: a page that asks meanwhile waits for the one under way', async () => {
    const world = new World(serving());
    await Promise.all([world.ask(), world.ask(), world.open('/home')]);
    expect(world.asked.filter((path) => path === READING_LIST)).toHaveLength(1);
  });
});

describe('what may not be kept is not kept', () => {
  test('an address that is no copy, no file and no recording is not asked for, though the list names it', async () => {
    const others = ['/me', '/materials', `/portal/resources/${SONG}`, 'https://elsewhere.example'];
    const world = new World(serving([...others, copyOf(SONG)]));

    await world.ask();

    expect(world.held()).toEqual([copyOf(SONG)]);
    for (const path of others) expect(world.asked).not.toContain(path);
  });

  test('what the list no longer names is let go', async () => {
    let named: readonly string[] = ALL;
    const world = new World((path) => serving(named)(path));
    await world.ask();
    named = [copyOf(SONG), AUDIO];
    await world.ask(true);
    expect(world.held()).toEqual([copyOf(SONG), AUDIO]);
  });
});

describe('what is missing', () => {
  test('is asked for a minute later, not a quarter of an hour', async () => {
    let answers = false;
    const world = new World((path) =>
      path === AUDIO && !answers ? new Response(null, { status: 503 }) : serving()(path),
    );
    await world.ask();
    expect(world.held()).not.toContain(AUDIO);
    // The reading counts as made so long ago that the next is a minute away.
    const age = await world.age();
    expect(age).toBeGreaterThanOrEqual(READING_EVERY_MS - READING_SOON_MS);
    expect(age).toBeLessThan(READING_EVERY_MS);

    answers = true;
    await world.ask(true);
    expect(world.held()).toContain(AUDIO);
    expect(await world.age()).toBeLessThan(READING_SOON_MS);
  });

  test('an older version stays until the new one is in, and goes then', async () => {
    let version = 1;
    let answers = true;
    const world = new World((path) => {
      if (path === READING_LIST) return listOf([copyOf(SONG, version)]);
      return answers ? serving()(path) : new Response(null, { status: 503 });
    });
    await world.ask();
    version = 2;
    answers = false;
    await world.ask(true);
    expect(world.held()).toEqual([copyOf(SONG, 1)]);
    answers = true;
    await world.ask(true);
    expect(world.held()).toEqual([copyOf(SONG, 2)]);
  });

  test('where the device has no room the reading ends there, and the pages are told', async () => {
    const world = new World(serving());
    world.cache(READING_CACHE).refuses = (path) => path === AUDIO;

    await world.ask();

    expect(world.held()).toEqual([copyOf(SONG), copyOf(LESSON)]);
    expect(world.told.at(-1)).toEqual({ type: KEEP_MESSAGE, done: true, full: true });
  });

  test('a lost connection is not a full device', async () => {
    const world = new World((path) => (path === AUDIO ? offline() : serving()(path)));
    await world.ask();
    expect(world.told.at(-1)).toEqual({ type: KEEP_MESSAGE, done: true, full: false });
  });
});

describe('a list that breaks off as it comes in', () => {
  const broken = (): Response =>
    new Response(
      new ReadableStream({
        pull: (stream) => {
          stream.error(new TypeError('the connection went'));
        },
      }),
      { headers: { 'content-type': 'text/html' } },
    );

  test('leaves what is kept, and the pages are told of the end all the same', async () => {
    let answer = serving();
    const world = new World((path) => answer(path));
    await world.ask();
    const before = world.held();
    world.told.length = 0;
    answer = (path) => (path === READING_LIST ? broken() : serving()(path));
    // A press on "Save the rest" waits for the word of the end, and its button with it.
    await world.ask(true);
    expect(world.told.at(-1)).toEqual({ type: KEEP_MESSAGE, done: true, full: false });
    expect(world.held()).toEqual(before);
  });
});

describe('"Save the rest"', () => {
  test('reads the list at once, though it was read a moment ago', async () => {
    const world = new World(serving());
    await world.ask();
    const reads = (): number => world.asked.filter((path) => path === READING_LIST).length;
    await world.ask();
    expect(reads()).toBe(1);
    await world.ask(true);
    expect(reads()).toBe(2);
  });

  test('takes back "Empty this phone", for the pages that write too; no page does by itself', async () => {
    const world = new World(serving());
    await world.cache(READING_CACHE).put(STAMP, new Response(AFAR));
    await world.cache(WRITING_CACHE).put(`${SYNC_PATH}/read-at`, new Response(AFAR));

    await world.ask();
    await world.open('/home');
    expect(world.held()).toEqual([]);

    await world.ask(true);
    expect(world.held()).toEqual(ALL);
    expect(await world.cache(WRITING_CACHE).match(`${SYNC_PATH}/read-at`)).toBeUndefined();
  });
});

describe('a list drawn in another way', () => {
  test('has its copies read again and not its files, and the sheets nothing names are let go', async () => {
    let lang = 'en';
    const world = new World((path) => {
      const sheet = lang === 'en' ? 'a' : 'b';
      if (path === READING_LIST) return listOf(ALL, lang, sheet);
      return path.includes('/offline?') ? html('a copy', lang, sheet) : serving()(path);
    });
    await world.ask();
    world.asked.length = 0;
    lang = 'ro';
    await world.ask(true);

    expect(world.asked).toEqual(expect.arrayContaining([copyOf(SONG), copyOf(LESSON)]));
    expect(world.asked).not.toContain(AUDIO);
    expect(world.asked).not.toContain(FILE);
    const copy = (await world.cache(READING_CACHE).match(copyOf(SONG))) as Response;
    expect(await copy.text()).toContain('lang="ro"');
    const sheets = [...world.cache(READING_CACHE).entries.keys()].filter((each) =>
      each.includes('/_astro/'),
    );
    expect(sheets).toEqual([`${ORIGIN}/_astro/b.css`]);
  });
});

describe('a reading that is stopped before its end', () => {
  const drawn = (lang: string) => (path: string) => {
    if (path === READING_LIST) return listOf(ALL, lang, lang);
    return path.includes('/offline?') ? html('a copy', lang, lang) : serving()(path);
  };
  const languageOf = async (world: World, path: string): Promise<string | undefined> => {
    const copy = (await world.cache(READING_CACHE).match(path)) as Response | undefined;
    return /lang="(..)"/.exec((await copy?.text()) ?? '')?.[1];
  };

  test('leaves no copy in the language of before for good', async () => {
    let answer = drawn('en');
    const world = new World((path) => answer(path));
    await world.ask();
    answer = (path) =>
      path === copyOf(LESSON) ? new Response(null, { status: 503 }) : drawn('ro')(path);
    await world.ask(true);
    // The copy of before stays until the new one is in, with the sheet it is drawn with.
    expect(await languageOf(world, copyOf(LESSON))).toBe('en');
    expect([...world.cache(READING_CACHE).entries.keys()]).toContain(`${ORIGIN}/_astro/en.css`);

    answer = drawn('ro');
    await world.ask(true);
    expect(await languageOf(world, copyOf(SONG))).toBe('ro');
    expect(await languageOf(world, copyOf(LESSON))).toBe('ro');
    expect([...world.cache(READING_CACHE).entries.keys()]).not.toContain(`${ORIGIN}/_astro/en.css`);
  });

  test('a copy whose style sheet could not be kept is not held, and is asked for again', async () => {
    const world = new World((path) => {
      if (path === READING_LIST) return listOf(ALL);
      return path === copyOf(LESSON) ? html('a copy', 'en', 'own') : serving()(path);
    });
    world.cache(READING_CACHE).lacks = (path) => path === '/_astro/own.css';
    await world.ask();
    expect(world.held()).toEqual([copyOf(SONG), AUDIO, FILE]);
    expect(await world.age()).toBeGreaterThanOrEqual(READING_EVERY_MS - READING_SOON_MS);

    world.cache(READING_CACHE).lacks = () => false;
    await world.ask(true);
    expect(world.held()).toContain(copyOf(LESSON));
  });

  test('"Empty this phone" in the middle of one stays: nothing is put back, nor the moment', async () => {
    let answer: (response: Response) => void = () => undefined;
    const world = new World((path) =>
      path === AUDIO
        ? new Promise<Response>((resolve) => {
            answer = resolve;
          })
        : serving()(path),
    );
    const reading = world.ask();
    await expect.poll(() => world.asked.includes(AUDIO)).toBe(true);
    const cache = world.cache(READING_CACHE);
    // As components/you/device.ts does it, in the page.
    for (const request of await cache.keys()) await cache.delete(request);
    await cache.put(STAMP, new Response(AFAR));
    answer(new Response('a recording'));
    await reading;

    expect(world.held()).toEqual([]);
    expect(await world.age()).toBeLessThan(0);
  });

  test('and so it does for the pages that write', async () => {
    let answer: (response: Response) => void = () => undefined;
    const list = `${SYNC_PATH}?${SYNC_COPY}`;
    const world = new World((path) =>
      path === list
        ? new Promise<Response>((resolve) => {
            answer = resolve;
          })
        : serving([])(path),
    );
    const reading = world.ask();
    await expect.poll(() => world.asked.includes(list)).toBe(true);
    const cache = world.cache(WRITING_CACHE);
    await cache.put(`${SYNC_PATH}/read-at`, new Response(AFAR));
    answer(html('<span data-keep="/portal/tasks/offline"></span>'));
    await reading;

    expect([...cache.entries.keys()]).toEqual([`${ORIGIN}${SYNC_PATH}/read-at`]);
    const moment = (await cache.match(`${SYNC_PATH}/read-at`)) as Response;
    expect(await moment.text()).toBe(AFAR);
  });

  test('a session that ended in the middle of one empties the phone', async () => {
    const world = new World((path) =>
      path === AUDIO ? new Response(null, { status: 401 }) : serving()(path),
    );
    await world.cache(WRITING_CACHE).put(SYNC_PATH, html('a list'));
    await world.ask();
    expect([...world.caches.keys()]).not.toContain(READING_CACHE);
    expect(world.asked).not.toContain(FILE);
  });
});

describe('Materials without a connection', () => {
  /** A device that holds all but what is named, and has lost its connection. */
  async function without(...missing: string[]): Promise<World> {
    let connected = true;
    const world = new World((path) => (connected ? serving()(path) : offline()));
    await world.ask();
    for (const path of missing) await world.cache(READING_CACHE).delete(path);
    connected = false;
    return world;
  }

  test('is the kept list, at its address and at the one it had', async () => {
    const world = await without();
    for (const path of ['/materials', '/portal/resources', READING_LIST]) {
      const page = await world.open(path);
      expect(page).toContain('the lost');
      expect(page).not.toContain('data-unsaved');
      expect(page).toContain('data-none hidden');
      expect(page).toContain('data-nothing hidden');
    }
  });

  test('marks the row whose page the device does not hold', async () => {
    const page = await (await without(copyOf(LESSON))).open('/materials');
    expect(page).toContain(`data-keeps="${copyOf(LESSON)}" data-unsaved`);
    expect(page).not.toContain(`data-keeps="${copyOf(SONG)}" data-unsaved`);
  });

  test('says so when it holds none', async () => {
    const page = await (await without(...ALL)).open('/materials');
    expect(page).toContain('<div data-nothing>');
    expect(page).toContain('<div data-none hidden>');
  });

  test('answers a search, in either case and without accents, and writes it into the field', async () => {
    const world = await without();
    const page = await world.open('/materials?q=C%C3%82ntec');
    expect(page).toContain('value="CÂntec" data-asked');
    expect(page).toMatch(new RegExp(`data-name="the lost [^>]*hidden>`));
    expect(page).not.toMatch(new RegExp(`data-name="cantec [^>]*hidden>`));
    expect(await world.open('/materials?q=lost%20%26')).not.toMatch(
      /data-name="the lost [^>]*hidden>/,
    );
    expect(await world.open('/materials?q=zebra')).toContain('<div data-none>');
    // How the ampersand of a name is written is not part of the name.
    expect(await world.open('/materials?q=38')).toContain('<div data-none>');
  });

  test('what is searched is written as text', async () => {
    const page = await (await without()).open('/materials?q=%22%3E%3Cscript%3E');
    expect(page).not.toContain('<script>');
    expect(page).toContain('value="&quot;&gt;&lt;script&gt;"');
    // Signs that a replacement reads as "what was found" and "all that stands before it" are text as well.
    for (const [address, value] of [
      ['%24%26', '$&amp;'],
      ['%24%60', '$`'],
      ['%24%24', '$$'],
    ] as const) {
      expect(await (await without()).open(`/materials?q=${address}`)).toContain(
        ` value="${value}" data-asked`,
      );
    }
  });

  test('a search that reads like the marks of the page changes none of them', async () => {
    const page = await (
      await without()
    ).open(`/materials?q=${encodeURIComponent('x data-none hidden')}`);
    expect(page).toContain('value="x data-none hidden" data-asked');
    expect(page).toContain('<div data-none>');
    const nothing = await (
      await without(...ALL)
    ).open(`/materials?q=${encodeURIComponent('x data-nothing hidden')}`);
    expect(nothing).toContain('value="x data-nothing hidden" data-asked');
    expect(nothing).toContain('<div data-nothing>');
  });

  test('a copy says which of its files the device does not hold', async () => {
    const world = await without(AUDIO);
    expect(await world.open(`/materials/${SONG}`)).toContain(`data-keeps="${AUDIO}" data-unsaved`);
    expect(await world.open(`/materials/${LESSON}`)).not.toContain('data-unsaved');
  });

  test('a material the device does not hold is answered with the page of what works now', async () => {
    const world = await without(copyOf(LESSON));
    await world.cache(OFFLINE_CACHE).put('/offline?lang=en', new Response('what works now'));
    expect(await world.open(`/materials/${LESSON}`)).toBe('what works now');
  });
});

describe('signing out empties the phone', () => {
  const signOut = (): object => ({
    request: new Request(new URL(IDENTITY_PATHS.signOut, ORIGIN), { method: 'POST' }),
  });

  test('a reading under way puts nothing back', async () => {
    let answer: (response: Response) => void = () => undefined;
    const world = new World((path) =>
      path === AUDIO
        ? new Promise<Response>((resolve) => {
            answer = resolve;
          })
        : serving()(path),
    );
    const reading = world.ask();
    await expect.poll(() => world.asked.includes(AUDIO)).toBe(true);
    await world.dispatch('fetch', signOut());
    answer(new Response('a recording'));
    await reading;

    expect(world.held()).toEqual([]);
    // Nothing more was asked for in the name of whoever signed out.
    expect(world.asked).not.toContain(FILE);
  });

  test('the door with the card of the sign-in lets go of what a sign-out elsewhere left', async () => {
    const world = new World((path) =>
      path === '/' ? html(`<a href="${IDENTITY_PATHS.signIn}?return=/">Sign in</a>`) : offline(),
    );
    await world.cache(READING_CACHE).put(copyOf(SONG), html('a copy'));
    await world.cache(READING_CACHE).put(STAMP, new Response(String(Date.now())));
    await world.cache(WRITING_CACHE).put(SYNC_PATH, html('a list'));

    expect(await world.open('/')).toContain('Sign in');

    expect([...world.caches.keys()]).not.toContain(READING_CACHE);
    expect([...world.caches.keys()]).not.toContain(WRITING_CACHE);
  });

  test('Today at the same address keeps it (the control)', async () => {
    const world = new World((path) => (path === '/' ? html('Today') : offline()));
    await world.cache(READING_CACHE).put(copyOf(SONG), html('a copy'));
    await world.cache(READING_CACHE).put(STAMP, new Response(String(Date.now())));
    await world.open('/');
    expect(world.held()).toEqual([copyOf(SONG)]);
  });
});
