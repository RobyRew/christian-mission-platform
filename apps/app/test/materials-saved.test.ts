/**
 * "Saved on this phone: 5 of 6" (docs/slices/P1-22.md, 3.13 and repair 16): what the script of the page
 * (src/components/portal-resources/saved.ts) says of the device's own count, with stand-ins of the page, of the cache and
 * of the service worker.
 *
 * - a material counts when everything that belongs to it is there, and not before;
 * - nothing is said before the count, and nothing at all where there is no service worker;
 * - "Not saved yet" and "Save the rest" are drawn once the worker is at the end, and not while it still keeps things;
 * - what comes in while the device is counted is counted once after it, and the end is never lost;
 * - a press asks at once, once, and says out loud how it ended.
 */
import { afterEach, describe, expect, test, vi } from 'vitest';

import { keptAddresses } from '../src/components/portal-resources/kept.ts';
import {
  notSaved,
  type SavedNames,
  savedWords,
  startSaved,
} from '../src/components/portal-resources/saved.ts';
import { KEEP_MESSAGE, READING_CACHE } from '../src/portal/worker.ts';

const names: SavedNames = {
  cache: READING_CACHE,
  message: KEEP_MESSAGE,
  materials: { song: ['/song', '/song/audio'], lesson: ['/lesson'] },
  words: 'Saved on this phone: {count} of {total}',
};

/** How often the device was counted. */
let counts = 0;

/** A cache that holds `paths`, or none that was made yet. */
function cachesOf(held: Set<string> | undefined): CacheStorage {
  return {
    has: (name: string) => Promise.resolve(held !== undefined && name === READING_CACHE),
    open: () => {
      counts += 1;
      return Promise.resolve({
        keys: () =>
          Promise.resolve(
            [...(held ?? [])].map((path) => new Request(new URL(path, 'https://app.example.org'))),
          ),
      });
    },
  } as unknown as CacheStorage;
}

describe('what is kept of a material', () => {
  const resource = {
    id: 'a',
    version: 4,
    offline: true,
    song: { lyrics: [], audio: 'sound' },
    items: [
      { locale: 'en', type: 'pdf', asset: 'file', bytes: 1 },
      { locale: 'ro', type: 'link', href: 'https://example.org' },
    ],
  } as const;

  test('is its page, its recording and its PDFs, never a link', () => {
    expect(keptAddresses({ ...resource, items: [...resource.items] } as never)).toEqual([
      '/portal/resources/a/offline?v=4',
      '/portal/resources/a/audio?v=sound',
      '/portal/resources/a/files/en?v=file',
    ]);
  });

  test('is nothing of one the office did not mark for phones', () => {
    expect(keptAddresses({ ...resource, offline: false } as never)).toEqual([]);
  });
});

describe('the count', () => {
  test('holds a material for saved when everything of it is there', async () => {
    expect(await notSaved(cachesOf(new Set(['/song', '/lesson'])), names)).toEqual(
      new Set(['song']),
    );
    expect(await notSaved(cachesOf(new Set(['/song', '/song/audio', '/lesson'])), names)).toEqual(
      new Set(),
    );
  });

  test('is none before the worker made its cache', async () => {
    expect(await notSaved(cachesOf(undefined), names)).toEqual(new Set(['song', 'lesson']));
  });

  test('is said in the numbers of the language, and in words of its own for one that is not there', () => {
    expect(savedWords(names, 5, 1234, 'es')).toBe('Saved on this phone: 5 of 1234');
    expect(savedWords(names, 5, 12_345, 'es')).toBe('Saved on this phone: 5 of 12.345');
    const one = { ...names, words: 'Saved on this phone', none: 'Not saved yet' };
    expect(savedWords(one, 0, 1, 'en')).toBe('Not saved yet');
    expect(savedWords(one, 1, 1, 'en')).toBe('Saved on this phone');
  });
});

/** As much of an element as the script touches. */
class Part {
  hidden: boolean;
  textContent = '';
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  focused = false;
  /** The parts under it, by the selector the script asks with. */
  inside: Readonly<Record<string, Part>> = {};
  private pressed: (() => void) | undefined;
  constructor(hidden: boolean, text = '') {
    this.hidden = hidden;
    this.textContent = text;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  addEventListener(_type: string, act: () => void): void {
    this.pressed = act;
  }
  press(): void {
    this.pressed?.();
  }
  focus(): void {
    this.focused = true;
  }
  querySelector(selector: string): Part | null {
    return this.inside[selector] ?? null;
  }
}

interface Asked {
  type: string;
  now: boolean;
}

/** A page of two materials on a device that holds `held`, with a worker that says what the test says. */
function pageOf(held: Set<string>, { worker = true } = {}) {
  const line = new Part(false);
  const rest = new Part(true);
  const full = new Part(true, 'There is no room for the rest.');
  const said = new Part(false);
  const root = new Part(true);
  root.dataset['saved'] = JSON.stringify(names);
  root.inside = {
    '[data-saved-words]': line,
    '[data-saved-rest]': rest,
    '[data-saved-full]': full,
    '[data-saved-said]': said,
  };
  const rows = Object.keys(names.materials).map((id) => {
    const row = new Part(true);
    row.dataset['notSaved'] = id;
    return row;
  });
  const asked: Asked[] = [];
  let hears: (event: { data: unknown }) => void = () => undefined;
  const caches = cachesOf(held);
  vi.stubGlobal('caches', caches);
  vi.stubGlobal('window', { caches });
  const serviceWorker = {
    ready: Promise.resolve({
      active: { postMessage: (message: Asked) => asked.push(message) },
    }),
    addEventListener: (_type: string, act: typeof hears) => {
      hears = act;
    },
  };
  vi.stubGlobal('navigator', worker ? { serviceWorker } : {});
  startSaved({
    documentElement: { lang: 'en' },
    querySelector: () => root,
    querySelectorAll: () => rows,
  } as never);
  return {
    root,
    line,
    rest,
    full,
    said,
    rows,
    asked,
    tell: (data: object | null) => {
      hears({ data });
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the line on the page', () => {
  test('is drawn once the device was counted, and asks the worker for a reading', async () => {
    const page = pageOf(new Set(['/lesson']));
    expect(page.root.hidden).toBe(true);
    await expect.poll(() => page.asked).toEqual([{ type: KEEP_MESSAGE, now: false }]);
    expect(page.root.hidden).toBe(false);
    expect(page.line.textContent).toBe('Saved on this phone: 1 of 2');
  });

  test('is not drawn at all without a service worker', async () => {
    const page = pageOf(new Set(['/lesson']), { worker: false });
    await Promise.resolve();
    expect(page.root.hidden).toBe(true);
    expect(page.root.dataset['never']).toBe('');
    expect(page.line.textContent).toBe('');
  });

  test('counts up while things are put in, and names what is missing only at the end', async () => {
    const held = new Set<string>();
    const page = pageOf(held);
    await expect.poll(() => page.asked).toHaveLength(1);
    held.add('/song');
    held.add('/song/audio');
    page.tell({ type: KEEP_MESSAGE });
    await expect.poll(() => page.line.textContent).toBe('Saved on this phone: 1 of 2');
    expect(page.rows.map((row) => row.hidden)).toEqual([true, true]);
    expect(page.rest.hidden).toBe(true);

    page.tell({ type: KEEP_MESSAGE, done: true, full: false });
    await expect.poll(() => page.rest.hidden).toBe(false);
    expect(page.rows.map((row) => row.hidden)).toEqual([true, false]);
    expect(page.full.hidden).toBe(true);
  });

  test('is counted once for all that came in while it was counted', async () => {
    const held = new Set<string>();
    const page = pageOf(held);
    await expect.poll(() => page.asked).toHaveLength(1);
    counts = 0;
    for (const path of ['/song', '/song/audio', '/lesson']) {
      held.add(path);
      for (let times = 0; times < 50; times += 1) page.tell({ type: KEEP_MESSAGE });
    }
    page.tell({ type: KEEP_MESSAGE, done: true, full: false });
    await expect.poll(() => page.line.textContent).toBe('Saved on this phone: 2 of 2');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(counts).toBeLessThanOrEqual(2);
    expect(page.rest.hidden).toBe(true);
  });

  test('the end is not lost when more comes in after it', async () => {
    const page = pageOf(new Set(['/lesson']));
    await expect.poll(() => page.asked).toHaveLength(1);
    page.tell({ type: KEEP_MESSAGE });
    page.tell({ type: KEEP_MESSAGE, done: true, full: true });
    page.tell({ type: KEEP_MESSAGE });
    await expect.poll(() => page.full.hidden).toBe(false);
    expect(page.rows.map((row) => row.hidden)).toEqual([false, true]);
  });

  test('says that there is no room, and only then', async () => {
    const page = pageOf(new Set(['/lesson']));
    await expect.poll(() => page.asked).toHaveLength(1);
    page.tell({ type: KEEP_MESSAGE, done: true, full: true });
    await expect.poll(() => page.full.hidden).toBe(false);
  });

  test('listens to no other message', async () => {
    const page = pageOf(new Set());
    await expect.poll(() => page.asked).toHaveLength(1);
    page.tell(null);
    page.tell({ type: 'another', done: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(page.rest.hidden).toBe(true);
  });

  test('a press asks at once, once, and the end is said, with the focus kept when the button goes', async () => {
    const held = new Set(['/lesson']);
    const page = pageOf(held);
    await expect.poll(() => page.asked).toHaveLength(1);
    page.tell({ type: KEEP_MESSAGE, done: true, full: false });
    await expect.poll(() => page.rest.hidden).toBe(false);

    page.rest.press();
    page.rest.press();
    await expect.poll(() => page.asked).toHaveLength(2);
    expect(page.asked[1]).toEqual({ type: KEEP_MESSAGE, now: true });
    expect(page.rest.attributes.get('aria-disabled')).toBe('true');

    held.add('/song');
    held.add('/song/audio');
    page.tell({ type: KEEP_MESSAGE, done: true, full: false });
    await expect.poll(() => page.rest.hidden).toBe(true);
    expect(page.said.textContent.trim()).toBe('Saved on this phone: 2 of 2');
    expect(page.line.focused).toBe(true);
    expect(page.rest.attributes.has('aria-disabled')).toBe(false);
  });
});
