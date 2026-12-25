/**
 * What this device keeps and what waits on it (Device.astro), counted where it is: the pages and files the service
 * worker keeps to read and to write without a connection (src/portal/worker.ts, whose names of the caches and of the
 * queue these are), and the writes of its queue.
 *
 * "Empty this phone" lets go of what is kept, never of what waits: that is somebody's work and is removed one by one on
 * the page that names it. The mark of whose device it is stays, by which the queue tells the person's writes from
 * another's. The worker reads its lists again when the moment it last did is a quarter of an hour old, so the two moments
 * are set far ahead: nothing comes back with the next page, until the person asks for it again or signs out.
 */

/** What the worker calls what it keeps, as the server writes it on the section (Device.astro). */
export interface KeptNames {
  /** Each cache with the address under which it holds the moment its list was last read. */
  caches: readonly (readonly [cache: string, moment: string])[];
  /** The address that holds whose device it is, in the cache of the writing. */
  owner: string;
  queue: { database: string; store: string };
}

const LATER = Date.UTC(9999, 0, 1);

/** How many bytes the pages and files kept take, without the marks of the worker. */
export async function keptBytes(store: CacheStorage, names: KeptNames): Promise<number> {
  let bytes = 0;
  for (const [name, moment] of names.caches) {
    if (!(await store.has(name))) continue;
    const cache = await store.open(name);
    for (const request of await cache.keys()) {
      if ([moment, names.owner].includes(new URL(request.url).pathname)) continue;
      const answer = await cache.match(request);
      bytes += (await answer?.blob())?.size ?? 0;
    }
  }
  return bytes;
}

/** Whether the person emptied this device: the moment of a list is one that has not come. */
export async function isEmptied(store: CacheStorage, names: KeptNames): Promise<boolean> {
  for (const [name, moment] of names.caches) {
    if (!(await store.has(name))) continue;
    const mark = await (await store.open(name)).match(moment);
    if (mark !== undefined && Number(await mark.text()) >= LATER) return true;
  }
  return false;
}

export async function emptyDevice(store: CacheStorage, names: KeptNames): Promise<void> {
  for (const [name, moment] of names.caches) {
    const cache = await store.open(name);
    for (const request of await cache.keys()) {
      if (new URL(request.url).pathname !== names.owner) await cache.delete(request);
    }
    await cache.put(moment, new Response(String(LATER)));
  }
}

/** Lets the worker read its lists at the next page, as before. */
export async function keepAgain(store: CacheStorage, names: KeptNames): Promise<void> {
  for (const [name, moment] of names.caches) await (await store.open(name)).delete(moment);
}

/** How many writes wait on this device, or were sent back to it, of whoever is signed in. */
export async function waiting(
  store: CacheStorage,
  databases: IDBFactory,
  names: KeptNames,
): Promise<number> {
  const { database: queue, store: writes } = names.queue;
  const mark = await store.match(names.owner);
  const owner = mark === undefined ? '' : await mark.text();
  if (owner === '') return 0;
  const known = await databases.databases();
  if (!known.some((one) => one.name === queue)) return 0;
  const entries = await new Promise<{ owner?: string }[]>((resolve, reject) => {
    const opening = databases.open(queue);
    opening.onerror = () => {
      reject(opening.error ?? new Error('The queue could not be opened'));
    };
    opening.onsuccess = () => {
      const database = opening.result;
      if (!database.objectStoreNames.contains(writes)) {
        database.close();
        resolve([]);
        return;
      }
      const reading = database.transaction(writes).objectStore(writes).getAll();
      reading.onerror = () => {
        database.close();
        reject(reading.error ?? new Error('The queue could not be read'));
      };
      reading.onsuccess = () => {
        database.close();
        resolve(reading.result as { owner?: string }[]);
      };
    };
  });
  return entries.filter((entry) => entry.owner === owner).length;
}

/** A size as the page's language writes it, in whole megabytes: what is less than one is one. */
export function sizeIn(bytes: number, language: string): string {
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit: 'megabyte',
    maximumFractionDigits: 0,
  }).format(Math.max(1, bytes / 1_048_576));
}

/** Fills the rows of the section and holds its buttons. */
export function startDevice(document: Document): void {
  const root = document.querySelector<HTMLElement>('[data-you-device]');
  const kept = root?.querySelector<HTMLElement>('[data-you-kept]');
  const waits = root?.querySelector<HTMLElement>('[data-you-waits]');
  const empty = root?.querySelector<HTMLButtonElement>('[data-you-empty]');
  const again = root?.querySelector<HTMLButtonElement>('[data-you-again]');
  // Without a safe connection the browser keeps nothing, and has no store to ask.
  if (!root || !kept || !waits || !empty || !again || !('caches' in window)) return;
  const nothing = root.dataset['nothing'] ?? '';
  const names = JSON.parse(root.dataset['youDevice'] ?? '') as KeptNames;
  const now = document.getElementById('device-now');

  const show = async (): Promise<void> => {
    const bytes = await keptBytes(caches, names);
    const size = bytes === 0 ? nothing : sizeIn(bytes, document.documentElement.lang);
    kept.textContent = size;
    if (now !== null) now.textContent = size;
    empty.hidden = bytes === 0;
    again.hidden = bytes !== 0 || !(await isEmptied(caches, names));
    const count = await waiting(caches, indexedDB, names);
    waits.textContent =
      count === 0 ? nothing : new Intl.NumberFormat(document.documentElement.lang).format(count);
  };
  const press = (button: HTMLButtonElement, work: () => Promise<void>): void => {
    button.addEventListener('click', () => {
      void work()
        .then(show)
        .then(() => {
          // The button that was pressed is gone, and the one that undoes it stands in its place.
          const other = button === empty ? again : empty;
          (other.hidden ? kept.closest('a') : other)?.focus();
        })
        .catch(() => undefined);
    });
  };
  press(empty, () => emptyDevice(caches, names));
  press(again, () => keepAgain(caches, names));
  void show().catch(() => undefined);
}
