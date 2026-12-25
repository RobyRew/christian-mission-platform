// The way of a receipt's photograph from Today to the page of the new expense (apps/app/src/components/finance/
// photo-shelf.ts; docs/slices/P1-22.md, 3.11): one photograph, for one page, for ten minutes, and nothing of it left
// on the device once a page has looked. The browser's store is a stand-in. Every name is invented.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { putPhoto, SHELF, SHELF_FOR, takePhoto } from '../src/components/finance/photo-shelf.ts';

const TO = '/portal/money/team-a/new';
const AT = 1_800_000_000_000;

/** The store of a browser, as much of it as the shelf uses. */
function stores() {
  const kept = new Map<string, Map<string, Response>>();
  return {
    kept,
    open: (name: string) => {
      const store = kept.get(name) ?? new Map<string, Response>();
      kept.set(name, store);
      return Promise.resolve({
        put: (key: string, response: Response) => Promise.resolve(void store.set(key, response)),
        match: (key: string) => Promise.resolve(store.get(key)?.clone()),
      });
    },
    has: (name: string) => Promise.resolve(kept.has(name)),
    delete: (name: string) => Promise.resolve(kept.delete(name)),
  };
}

const photo = () => new File(['light on paper'], 'bon 12 ț.jpg', { type: 'image/jpeg' });
let browser: ReturnType<typeof stores>;

beforeEach(() => {
  browser = stores();
  vi.stubGlobal('caches', browser);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the shelf of a photograph', () => {
  test('the page it was put there for takes it, with its name and its type, once', async () => {
    expect(await putPhoto(photo(), TO, AT)).toBe(true);
    const taken = await takePhoto(TO, AT + 1000);
    expect(taken).toMatchObject({ name: 'bon 12 ț.jpg', type: 'image/jpeg' });
    expect(await taken?.text()).toBe('light on paper');
    expect(await takePhoto(TO, AT + 2000)).toBeUndefined();
    expect(browser.kept.has(SHELF)).toBe(false);
  });

  test('another page does not get it, and leaves nothing of it', async () => {
    await putPhoto(photo(), TO, AT);
    expect(await takePhoto('/portal/money/team-b/new', AT)).toBeUndefined();
    expect(browser.kept.has(SHELF)).toBe(false);
    expect(await takePhoto(TO, AT)).toBeUndefined();
  });

  test('a photograph of long ago is thrown away', async () => {
    await putPhoto(photo(), TO, AT);
    expect(await takePhoto(TO, AT + SHELF_FOR + 1)).toBeUndefined();
    expect(browser.kept.has(SHELF)).toBe(false);
    await putPhoto(photo(), TO, AT);
    expect(await takePhoto(TO, AT + SHELF_FOR)).toBeDefined();
  });

  test('a second photograph takes the place of the first', async () => {
    await putPhoto(photo(), TO, AT);
    await putPhoto(new File(['another'], 'second.png', { type: 'image/png' }), TO, AT);
    expect((await takePhoto(TO, AT))?.name).toBe('second.png');
  });

  test('a browser without a store, or without room, says so, so that the form is sent as it is', async () => {
    vi.stubGlobal('caches', { ...browser, open: () => Promise.reject(new Error('No room')) });
    expect(await putPhoto(photo(), TO, AT)).toBe(false);
    vi.stubGlobal('caches', undefined);
    expect(await putPhoto(photo(), TO, AT)).toBe(false);
    expect(await takePhoto(TO, AT)).toBeUndefined();
  });

  test('a page that finds no shelf makes none', async () => {
    expect(await takePhoto(TO, AT)).toBeUndefined();
    expect(browser.kept.size).toBe(0);
  });
});
