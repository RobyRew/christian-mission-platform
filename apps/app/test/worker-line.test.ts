// The mark the service worker writes under a page's title (src/portal/worker.ts; docs/slices/P1-22.md, 3.1): offline,
// that there is no signal and how much waits; online, that a write was held; nothing otherwise, and never into what is
// kept. And the kept tasks and the kept copy of My trip drawn with what waits. The script runs in a context of its own with stand-ins of what a browser gives a worker.
import { runInNewContext } from 'node:vm';

import { type Appearance, APPEARANCES } from '@platform/ui/appearance';
import { themeColours } from '@platform/ui/theme-colour';
import { describe, expect, test } from 'vitest';

import { serviceWorkerScript, WRITING_CACHE } from '../src/portal/worker.ts';

const ORIGIN = 'https://portal.example.org';
const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const TASK = '55555555-5555-4555-8555-555555555555';
const ITEM = '66666666-6666-4666-8666-666666666666';

const page = (body: string, lang = 'en'): string =>
  `<html lang="${lang}"><body><div class="pn-page">${body}</div></body></html>`;

interface Write {
  id: string;
  owner: string;
  state: 'waiting' | 'held';
  at: number;
  label: string;
  path: string;
  fields: [string, string][];
}

function write(id: string, more: Partial<Write> = {}): Write {
  return {
    id,
    owner: ME,
    state: 'waiting',
    at: 1,
    label: id,
    path: '/portal/tasks',
    fields: [],
    ...more,
  };
}

/** Opens `path` with the worker running, over the kept pages and the queue given. */
async function open(
  path: string,
  options: { kept?: Record<string, string>; writes?: Write[]; network?: Response },
): Promise<{ text: string; kept: string | undefined }> {
  const cache = new Map<string, Response>([[`${ORIGIN}/portal/sync/owner`, new Response(ME)]]);
  // A stamp of now, so that the worker reads no list again.
  cache.set(`${ORIGIN}/portal/sync/read-at`, new Response(String(Date.now())));
  cache.set(`${ORIGIN}/portal/resources/offline/read-at`, new Response(String(Date.now())));
  for (const [address, body] of Object.entries(options.kept ?? {})) {
    cache.set(`${ORIGIN}${address}`, new Response(body));
  }
  const store = {
    match: (asked: string | Request) => {
      const key = new URL(typeof asked === 'string' ? asked : asked.url, ORIGIN);
      const found = cache.get(key.href) ?? cache.get(`${ORIGIN}${key.pathname}`);
      return Promise.resolve(found?.clone());
    },
    keys: () => Promise.resolve([]),
  };
  const rows = { getAll: () => ({ result: options.writes ?? [] }) };
  const db = {
    transaction: () => {
      const tx: { objectStore: () => typeof rows; oncomplete?: () => void } = {
        objectStore: () => rows,
      };
      setTimeout(() => tx.oncomplete?.(), 0);
      return tx;
    },
    close: () => undefined,
  };
  let handler: ((event: unknown) => void) | undefined;
  runInNewContext(serviceWorkerScript(), {
    self: {
      location: { origin: ORIGIN, host: new URL(ORIGIN).host },
      addEventListener: (type: string, given: (event: unknown) => void) => {
        if (type === 'fetch') handler = given;
      },
      registration: {},
    },
    caches: { open: () => Promise.resolve(store), match: store.match },
    indexedDB: {
      open: () => {
        const opening: { result: unknown; onsuccess?: () => void } = { result: db };
        setTimeout(() => opening.onsuccess?.(), 0);
        return opening;
      },
    },
    fetch: () =>
      options.network === undefined
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve(options.network.clone()),
    Response,
    Request,
    Headers,
    URL,
    URLSearchParams,
    FormData,
    Intl,
    setTimeout,
  });
  const request = new Request(new URL(path, ORIGIN));
  Object.defineProperty(request, 'mode', { value: 'navigate' });
  let answered: Promise<Response> | undefined;
  handler?.({
    request,
    waitUntil: () => undefined,
    respondWith: (answer: Promise<Response>) => {
      answered = answer;
    },
  });
  const answer = await answered;
  return {
    text: (await answer?.text()) ?? '',
    kept: await cache.get(`${ORIGIN}/portal/tasks/offline`)?.text(),
  };
}

const html = (body: string): Response =>
  new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });

describe('the mark under the title of a page', () => {
  const kept = { '/portal/tasks/offline': page('<p>tasks</p>') };

  test('offline, a kept page says so, and how many writes wait, in the language of the page', async () => {
    // Nothing else is kept: the mark is a word, and leads nowhere.
    const alone = (await open('/team/tasks', { kept })).text;
    expect(alone).toMatch(
      /<p class="pt-mark" role="status"><span class="pt-pill">.*<span>Offline<\/span><\/span><\/p>/,
    );
    expect(alone).not.toContain('href="/portal/sync');
    const one = await open('/team/tasks', { kept, writes: [write('a')] });
    expect(one.text).toContain('<span>Offline, 1 to send</span>');
    expect(one.text).toContain('<a class="pt-pill" href="/portal/sync#sync-device">');
    const romanian = { '/portal/tasks/offline': page('<p>sarcini</p>', 'ro') };
    const many = Array.from({ length: 3 }, (_, index) => write(String(index)));
    expect((await open('/team/tasks', { kept: romanian, writes: many })).text).toContain(
      '<span>Fără semnal, 3 de trimis</span>',
    );
  });

  test('it stands before all the page holds and is not written into the kept copy', async () => {
    const opened = await open('/team/tasks', { kept, writes: [write('a')] });
    expect(opened.text.indexOf('Offline')).toBeLessThan(opened.text.indexOf('<p>tasks</p>'));
    expect(opened.kept).toBe(kept['/portal/tasks/offline']);
  });

  test('the writes of another person are not counted', async () => {
    const opened = await open('/team/tasks', { kept, writes: [write('a', { owner: OTHER })] });
    expect(opened.text).toContain('<span>Offline</span>');
  });

  test('with nothing waiting it leads to the pages the device holds', async () => {
    const both = {
      ...kept,
      '/portal/sync': page(
        '<template data-kept-row="/portal/tasks/offline"><li>My tasks</li></template>',
      ),
    };
    const opened = await open('/team/tasks', { kept: both });
    expect(opened.text).toContain('<a class="pt-pill" href="/portal/sync#sync-kept">');
    // What the press opens is read out and not drawn.
    expect(opened.text).toContain(
      '<span>Offline<span class="pn-hidden">. What works now</span></span>',
    );
  });

  test('online, a page says nothing of what waits, and names what was held', async () => {
    const network = html(page('<p>home</p>'));
    expect((await open('/home', { network })).text).toBe(page('<p>home</p>'));
    expect((await open('/home', { network, writes: [write('a')] })).text).toBe(page('<p>home</p>'));
    const held = await open('/home', { network, writes: [write('a', { state: 'held' })] });
    expect(held.text).toContain(
      '<a class="pt-pill pt-pill--held" href="/portal/sync#sync-device">',
    );
    expect(held.text).toContain('1 not sent');
  });

  test('an answer that is no page is left as it is', async () => {
    const network = new Response(page('x'), { headers: { 'content-type': 'text/calendar' } });
    const answer = await open('/calendar', { network, writes: [write('a', { state: 'held' })] });
    expect(answer.text).toBe(page('x'));
  });
});

test('a kept task is drawn with what waits, and takes no second move', async () => {
  const kept = {
    '/portal/tasks/offline': page(
      `<form data-write="task:${TASK}"></form><form data-write="item:${ITEM}"></form>` +
        `<form data-back="item:${ITEM}"><input name="entry" value="entry:item:${ITEM}"></form>`,
    ),
  };
  const fields = (action: string, more: [string, string][]): [string, string][] => [
    ['action', action],
    ...more,
  ];
  const opened = await open('/team/tasks', {
    kept,
    writes: [
      write('a', {
        fields: fields('task.state', [
          ['task', TASK],
          ['state', 'done'],
        ]),
      }),
      write('b', {
        fields: fields('task.item', [
          ['item', ITEM],
          ['done', 'yes'],
        ]),
      }),
      // A write whose values are none of the page's own is not written into it.
      write('c', {
        fields: fields('task.state', [
          ['task', TASK],
          ['state', '"><script>'],
        ]),
        at: 0,
      }),
    ],
  });
  expect(opened.text).toContain(`data-write="task:${TASK}" data-waits="done" inert`);
  expect(opened.text).toContain(`data-write="item:${ITEM}" data-waits="yes">`);
  expect(opened.text).not.toContain('<script>');
  // The form that takes the tick back is given the key of its write.
  expect(opened.text).toContain(
    `<form data-back="item:${ITEM}" data-waits="yes"><input name="entry" value="b"></form>`,
  );
});

describe('the kept copy of My trip', () => {
  const LIST = '88888888-8888-4888-8888-888888888888';
  const ITEM = 'iexamplebr1';
  const OTHER_ITEM = 'iexamplebr2';
  const row = (item: string, done: boolean): string =>
    `<li data-tick="${LIST}:${item}"><form><input name="done" value="${done ? '0' : '1'}"` +
    ` data-tick-next="${LIST}:${item}"><button aria-pressed="${String(done)}"` +
    ` data-tick-press="${LIST}:${item}"></button></form></li>`;
  const kept = {
    '/portal/sync': page(`<span data-keep="/checklists/${LIST}"></span>`),
    [`/checklists/${LIST}`]: page(
      `<div data-kept-trip="summer-2027">${row(ITEM, false)}${row(OTHER_ITEM, true)}</div>`,
    ),
  };
  const ticked = (id: string, item: string, done: string, at = 1) =>
    write(id, {
      at,
      path: `/checklists/${LIST}?lang=en`,
      fields: [
        ['action', 'item'],
        ['item', item],
        ['done', done],
      ],
    });
  const trip = async (writes: Write[]) =>
    (await open('/trip/summer-2027', { kept, writes })).text.match(/<li data-tick[\s\S]*?<\/li>/g);

  test('shows an item as the tick that waits left it, and its next press as the opposite', async () => {
    const [first, second] = (await trip([ticked('a', ITEM, '1')])) ?? [];
    expect(first).toContain(`data-tick="${LIST}:${ITEM}" data-waits="1"`);
    expect(first).toContain('value="0" data-tick-next');
    expect(first).toContain('aria-pressed="true"');
    expect(second).toBe(row(OTHER_ITEM, true));
  });

  test('of two presses the last counts, and nothing changes with nothing waiting', async () => {
    const [first] = (await trip([ticked('a', ITEM, '1'), ticked('b', ITEM, '0', 2)])) ?? [];
    expect(first).toContain('data-waits="0"');
    expect(first).toContain('value="1" data-tick-next');
    expect(first).toContain('aria-pressed="false"');
    expect((await trip([]))?.join('')).toBe(row(ITEM, false) + row(OTHER_ITEM, true));
  });

  test('a write whose values are none of the page’s own is not written into it', async () => {
    const rows = await trip([
      ticked('a', ITEM, '"><script>'),
      ticked('b', '"><script>', '1'),
      write('c', { ...ticked('c', ITEM, '1'), path: '/portal/money' }),
    ]);
    expect(rows?.join('')).toBe(row(ITEM, false) + row(OTHER_ITEM, true));
  });
});

test('the tasks of the team, one of them, and the addresses they had are answered with the kept tasks', async () => {
  const kept = { '/portal/tasks/offline': page('<p>tasks</p>') };
  for (const path of [
    '/team/tasks',
    '/team/tasks?show=all',
    `/team/tasks/${TASK}`,
    '/portal/tasks',
    `/portal/team/tasks/${TASK}`,
  ]) {
    expect((await open(path, { kept })).text, path).toContain('<p>tasks</p>');
  }
  // The control: the page of the team itself is not kept, and neither is a page of changes.
  for (const path of ['/team', `/team/tasks/${TASK}/edit`]) {
    expect((await open(path, { kept })).text, path).not.toContain('<p>tasks</p>');
  }
});

describe('without a connection the pages the device holds are found', () => {
  const LIST = '77777777-7777-4777-8777-777777777777';
  const row = (path: string, name: string): string =>
    `<template data-kept-row="${path}"><li>${name}</li></template>`;
  const sync = page(
    '<template data-kept-list><ul>@@rows@@</ul></template>' +
      `<span data-keep="/checklists/${LIST}"></span>` +
      row('/portal/tasks/offline', 'Sarcinile mele') +
      row(`/checklists/${LIST}`, 'Listă de verificare') +
      row('/portal/money/x/offline', 'Cheltuială nouă'),
    'ro',
  );
  const kept = {
    '/portal/sync': sync,
    '/portal/tasks/offline': page('<p>sarcini</p>', 'ro'),
    [`/checklists/${LIST}`]: page('<p>puncte</p>', 'ro'),
    '/offline?lang=ro':
      '<html lang="ro"><template data-kept-list><ul>@@rows@@</ul></template></html>',
    '/offline': '<html lang="en">You are offline</html>',
  };

  test('My trip and the addresses its parts had are answered with the copy of the season kept first', async () => {
    for (const path of ['/trip', '/calendar', '/travel', '/checklists', '/checklists/rules']) {
      expect((await open(path, { kept })).text, path).toContain('<p>puncte</p>');
    }
  });

  test('the address of a season is answered with its own copy, and with none of another season', async () => {
    const other = LIST.replaceAll('7', '8');
    const trip = (slug: string) => page(`<div data-kept-trip="${slug}">${slug}</div>`, 'ro');
    const two = {
      ...kept,
      '/portal/sync': sync.replace(
        '<span data-keep',
        `<span data-keep="/checklists/${other}"></span><span data-keep`,
      ),
      [`/checklists/${other}`]: trip('summer-2026'),
      [`/checklists/${LIST}`]: trip('summer-2027'),
    };
    for (const slug of ['summer-2026', 'summer-2027']) {
      expect((await open(`/trip/${slug}`, { kept: two })).text).toContain(`>${slug}</div>`);
    }
    const none = (await open('/trip/summer-2025', { kept: two })).text;
    expect(none).not.toContain('data-kept-trip');
    // A name that is no address is asked for like any other, and breaks nothing.
    expect((await open('/trip/%E0%A4%A', { kept: two })).text).not.toContain('data-kept-trip');
  });

  test('any other page with the offline page of the person’s language and the rows of what is kept', async () => {
    const { text } = await open('/more', { kept });
    expect(text).toContain('<html lang="ro">');
    expect(text).toContain('<ul><li>Sarcinile mele</li><li>Listă de verificare</li></ul>');
    // A page named but not kept has no row.
    expect(text).not.toContain('Cheltuială nouă');
  });

  // docs/slices/P1-23.md, section 6. The page is kept at the install without a cookie, so it follows the device.
  describe('the offline page is drawn in the light or dark the person chose', () => {
    /** The colours of the browser's bars, written as the layouts write them (appearance.render.test.ts holds the form). */
    const colours = (appearance?: Appearance): string =>
      themeColours(appearance)
        .map(({ colour, media }) =>
          media === undefined
            ? `<meta name="theme-color" content="${colour}">`
            : `<meta name="theme-color" content="${colour}" media="${media}">`,
        )
        .join('');
    const offline = async (own: string): Promise<string> =>
      (
        await open('/more', {
          kept: {
            '/portal/sync': own,
            '/offline?lang=ro': `<html lang="ro"><head>${colours()}</head>Fără semnal</html>`,
          },
        })
      ).text;

    test.each(APPEARANCES)('%s, with its one colour for the browser’s bars', async (chosen) => {
      const own = sync.replace('<html lang="ro">', `<html lang="ro" data-theme="${chosen}">`);
      expect(await offline(own)).toBe(
        `<html data-theme="${chosen}" lang="ro"><head>${colours(chosen)}</head>Fără semnal</html>`,
      );
    });

    test('and as the device asks when they chose nothing, or their page names no such choice', async () => {
      const kept = `<html lang="ro"><head>${colours()}</head>Fără semnal</html>`;
      const other = sync.replace('<html lang="ro">', '<html lang="ro" data-theme="blue">');
      expect(await offline(sync)).toBe(kept);
      expect(await offline(other)).toBe(kept);
    });
  });

  test('/portal/sync lists them once', async () => {
    const { text } = await open('/portal/sync', { kept });
    expect(text).toContain('<ul><li>Sarcinile mele</li><li>Listă de verificare</li></ul>');
  });

  test('/portal/sync has the mark without a way to itself', async () => {
    const { text } = await open('/portal/sync', { kept });
    expect(text).toContain('<span class="pt-pill">');
    expect(text).toContain('<span>Fără semnal</span>');
    expect(text).not.toContain('<a class="pt-pill"');
  });
});

test('the caches keep their names: a new version would let go of what a device holds', () => {
  expect(WRITING_CACHE).toBe('portal-writing-1');
});
