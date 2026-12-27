/**
 * How many of the materials of a page this device holds (Saved.astro). Only the device knows: the addresses the service
 * worker keeps (src/portal/worker.ts) are looked up in its cache, and a material counts when all of its own are there.
 * The page asks the worker to read its list, hears from it as each thing is put in, and counts again; "Save the rest"
 * asks at once, also after the phone was emptied. Where there is no worker nothing is said.
 */

/** What the page writes for the script (Saved.astro). */
export interface SavedNames {
  /** The worker's cache of what is read offline, and the name of the messages between the two. */
  cache: string;
  message: string;
  /** The materials the device may keep, each with the addresses of all that belongs to it. */
  materials: Readonly<Record<string, readonly string[]>>;
  /** What is said, `{count}` and `{total}` in it; and in its place while the device holds none, on the page of one. */
  words: string;
  none?: string | undefined;
}

/** The materials of which the device does not hold everything. */
export async function notSaved(store: CacheStorage, names: SavedNames): Promise<Set<string>> {
  const ids = Object.keys(names.materials);
  // A cache is made by opening it, and that is the worker's to do.
  if (!(await store.has(names.cache))) return new Set(ids);
  // Asked for all at once: a question for each address, at each thing put in, kept a phone with many materials counting.
  const held = new Set(
    (await (await store.open(names.cache)).keys()).map((request) => {
      const { pathname, search } = new URL(request.url);
      return pathname + search;
    }),
  );
  return new Set(
    ids.filter((id) => names.materials[id]?.some((address) => !held.has(address)) === true),
  );
}

/** What the page says of `count` materials saved of `total`. */
export function savedWords(names: SavedNames, count: number, total: number, lang: string): string {
  if (count === 0 && names.none !== undefined) return names.none;
  const number = new Intl.NumberFormat(lang);
  return names.words
    .replace('{count}', number.format(count))
    .replace('{total}', number.format(total));
}

/** Draws the line and the words of the rows, and holds the button. */
export function startSaved(document: Document): void {
  const root = document.querySelector<HTMLElement>('[data-saved]');
  const line = root?.querySelector<HTMLElement>('[data-saved-words]');
  if (!root || !line) return;
  // Without a safe connection the browser has neither.
  if (!('serviceWorker' in navigator) || !('caches' in window)) {
    root.dataset['never'] = '';
    return;
  }
  const worker = navigator.serviceWorker;
  const names = JSON.parse(root.dataset['saved'] ?? '') as SavedNames;
  const rest = root.querySelector<HTMLButtonElement>('[data-saved-rest]');
  const full = root.querySelector<HTMLElement>('[data-saved-full]');
  const said = root.querySelector<HTMLElement>('[data-saved-said]');
  const total = Object.keys(names.materials).length;
  let pressed = false;

  /** `done` when the worker is at the end: what is missing then is said, and may be asked for again. */
  const draw = async (done: boolean, noRoom = false): Promise<void> => {
    const missing = await notSaved(caches, names);
    line.textContent = savedWords(
      names,
      total - missing.size,
      total,
      document.documentElement.lang,
    );
    root.hidden = false;
    if (missing.size > 0 && !done) return;
    for (const row of document.querySelectorAll<HTMLElement>('[data-not-saved]')) {
      row.hidden = !missing.has(row.dataset['notSaved'] ?? '');
    }
    if (full) full.hidden = !noRoom || missing.size === 0;
    if (!pressed) {
      if (rest) rest.hidden = missing.size === 0;
      return;
    }
    pressed = false;
    if (said) said.textContent = [line, full].map((each) => drawnText(each)).join(' ');
    if (!rest) return;
    rest.removeAttribute('aria-disabled');
    rest.hidden = missing.size === 0;
    if (rest.hidden) line.focus();
  };

  // One count after the other: a slower one that began before would say less than there is. What comes in meanwhile is
  // one more count and not one for each, and the end stays said until it is drawn.
  let next: { done: boolean; noRoom: boolean } | undefined;
  let counting = false;
  const count = async (done: boolean, noRoom = false): Promise<void> => {
    next = done ? { done, noRoom } : (next ?? { done, noRoom });
    if (counting) return;
    counting = true;
    while (next !== undefined) {
      const asked: { done: boolean; noRoom: boolean } = next;
      next = undefined;
      await draw(asked.done, asked.noRoom).catch(() => undefined);
    }
    counting = false;
  };
  const ask = async (now: boolean): Promise<void> => {
    (await worker.ready).active?.postMessage({ type: names.message, now });
  };
  worker.addEventListener('message', (event: MessageEvent<unknown>) => {
    const told = event.data as { type?: string; done?: boolean; full?: boolean } | null;
    if (told?.type === names.message) void count(told.done === true, told.full === true);
  });
  rest?.addEventListener('click', () => {
    if (pressed) return;
    pressed = true;
    rest.setAttribute('aria-disabled', 'true');
    void ask(true);
  });
  void worker.ready.then(() => count(false)).then(() => ask(false));
}

/** The text of a part that is drawn. */
function drawnText(part: HTMLElement | null | undefined): string {
  return part && !part.hidden ? part.textContent : '';
}
