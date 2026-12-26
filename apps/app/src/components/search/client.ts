/**
 * The script of the search (docs/slices/P1-22.md, 3.2): it opens the field at "/" and at Cmd K or Ctrl K, shows what is
 * found while the person types, and lets Return open the first line. Without it the form is posted at Return and its
 * page says the same, so whatever goes wrong here leaves the form to the browser.
 *
 * - The keys act outside a field, never with another key held but the one named, and never over a sheet that asks: the
 *   search would lie over the question, out of reach as the rest of the page is.
 * - What is asked is the form itself, posted to its own address, and the answer is the part under the field
 *   (Found.astro). The words are in the body. A question is asked once the person pauses, and an older one is dropped.
 * - Return opens the first line only when the lines are of the words in the field; else the form is posted.
 * - Up and Down go from the field through the lines and back.
 */
import { singleKeys } from '../panel/keys.ts';
import { EVERY_FIELD, PART_PARAMETER, SEARCH_ID, WORDS_ID } from './paths.ts';

/** How long after the last letter it asks, and how many letters are a question. */
const PAUSE_MS = 250;
const LEAST = 2;

/**
 * Whether a key typed there is part of a text. A field that is not drawn is none: the one of the search holds the focus
 * for a moment after Escape closed it.
 */
function isField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    target.checkVisibility() &&
    (target.isContentEditable || target.closest('input, textarea, select') !== null)
  );
}

/** The part under the field, asked of `address`; nothing when the answer is anything else. */
async function partOf(address: string, init: RequestInit): Promise<HTMLElement | undefined> {
  const at = new URL(address, location.href);
  at.searchParams.set(PART_PARAMETER, '1');
  const answer = await fetch(at, { ...init, headers: { accept: 'text/html' } });
  if (answer.redirected || !(answer.ok || answer.status === 429)) return undefined;
  const page = new DOMParser().parseFromString(await answer.text(), 'text/html');
  const part = page.querySelector<HTMLElement>('[data-search-part]');
  return part === null ? undefined : document.importNode(part, true);
}

/** Holds one field with what stands under it. */
function hold(root: HTMLElement): void {
  const form = root.querySelector<HTMLFormElement>('[data-search-form]');
  const field = root.querySelector<HTMLInputElement>('[data-search-words]');
  const found = root.querySelector<HTMLElement>('[data-search-found]');
  const status = root.querySelector<HTMLElement>('[data-search-status]');
  const everywhere = root.querySelector<HTMLInputElement>('[data-search-everywhere]');
  if (form === null || field === null || found === null || status === null || everywhere === null) {
    return;
  }
  const over = root.hasAttribute('popover');
  /** The words the lines are of; those of a page came with it. */
  let shown: string | undefined = field.value.trim() === '' ? undefined : field.value.trim();
  /** What stands there while nothing is typed. */
  let fresh: Promise<HTMLElement | undefined> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asking: AbortController | undefined;

  const lines = (): HTMLElement[] => [...found.querySelectorAll<HTMLElement>('[data-search-hit]')];
  const put = (part: HTMLElement | undefined, words: string | undefined): void => {
    if (part === undefined) return;
    found.replaceChildren(part);
    shown = words;
    everywhere.value = part.dataset['searchEvery'] === undefined ? '' : '1';
    status.textContent = part.dataset['searchSaid'] ?? '';
  };

  /** What was opened last, read once a page and not before the field is opened; asked again when it did not come. */
  const showFresh = async (): Promise<void> => {
    fresh ??= partOf(form.action, {}).catch(() => undefined);
    const part = await fresh;
    if (part === undefined) fresh = undefined;
    if (field.value.trim() === '' && part !== undefined) {
      put(document.importNode(part, true), undefined);
    }
  };

  const ask = async (every: string): Promise<void> => {
    const words = field.value.trim();
    asking?.abort();
    const mine = new AbortController();
    asking = mine;
    const body = new URLSearchParams([
      ...[...new FormData(form)].flatMap(([name, value]): [string, string][] =>
        typeof value === 'string' && name !== EVERY_FIELD ? [[name, value]] : [],
      ),
      [EVERY_FIELD, every],
    ]);
    try {
      const part = await partOf(form.action, { method: 'POST', body, signal: mine.signal });
      if (!mine.signal.aborted && field.value.trim() === words) put(part, words);
    } catch {
      // Dropped for a newer one, or without a connection: Return posts the form.
    }
  };

  field.addEventListener('input', () => {
    clearTimeout(timer);
    const words = field.value.trim();
    if (words === shown) return;
    if (words === '') {
      asking?.abort();
      void showFresh();
    } else if (words.length >= LEAST) {
      timer = setTimeout(() => {
        void ask(everywhere.value);
      }, PAUSE_MS);
    }
  });

  form.addEventListener('submit', (event) => {
    clearTimeout(timer);
    const { submitter } = event;
    const words = field.value.trim();
    if (submitter instanceof HTMLButtonElement && submitter.name === EVERY_FIELD) {
      event.preventDefault();
      void ask(submitter.value).then(() => {
        field.focus();
      });
      return;
    }
    if (words === '') {
      event.preventDefault();
      return;
    }
    const [first] = lines();
    if (words !== shown || first === undefined) return;
    event.preventDefault();
    first.click();
  });

  root.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const all = lines();
    const at = all.findIndex((line) => line === document.activeElement);
    if (at === -1 && document.activeElement !== field) return;
    event.preventDefault();
    const next = event.key === 'ArrowDown' ? at + 1 : at - 1;
    (next < 0 ? field : (all[next] ?? all[at] ?? field)).focus();
  });

  if (!over) return;
  /** What the field held as the search opened, until the browser says that it is open. */
  let held: string | undefined;
  /** Selects the words of before, for the next letter to replace, while nothing was typed. */
  const select = (): void => {
    if (held === field.value) field.select();
  };
  // The words are selected as the field takes the focus. The browser says `toggle` a moment later: on a slow device a
  // person had typed by then, and their first letters were selected with it and lost to the next one.
  // They are selected before that too: a browser whose window is not the one in use gives the field the focus and says
  // no `focus`, and the letters typed then stood behind the words of before.
  // WebKit sets the caret at the start again after `focus`, so what was selected there is lost, and the letters typed
  // stood before the words of before: they are selected again at `toggle`, and by `open` in the same moment.
  root.addEventListener('beforetoggle', (event) => {
    held = event.newState === 'open' ? field.value : undefined;
    if (held !== undefined) field.select();
  });
  field.addEventListener('focus', select);
  root.addEventListener('toggle', (event) => {
    if (event.newState !== 'open') return;
    select();
    held = undefined;
    if (field.value.trim() === '') void showFresh();
  });
}

/** Opens the search over the page, or goes to the field of its page; not while a sheet holds the page. */
function open(document: Document): boolean {
  if (document.querySelector('dialog:modal') !== null) return false;
  const over = document.getElementById(SEARCH_ID);
  const field = document.getElementById(WORDS_ID);
  if (over?.matches('[popover]') === true) {
    if (over.matches(':popover-open')) return true;
    over.showPopover();
    if (field instanceof HTMLInputElement) field.select();
    return true;
  }
  if (!(field instanceof HTMLInputElement)) return false;
  field.focus();
  field.select();
  return true;
}

export function startSearch(document: Document): void {
  for (const root of document.querySelectorAll<HTMLElement>('[data-search]')) hold(root);
  // The buttons say their key once it does something, as it is called on the person's keyboard.
  const mac = navigator.userAgent.includes('Mac OS X');
  for (const key of document.querySelectorAll<HTMLElement>('[data-search-key]')) {
    if (mac) key.textContent = '\u2318K';
    key.hidden = false;
  }
  for (const button of document.querySelectorAll('[data-search-open]')) {
    button.setAttribute(
      'aria-keyshortcuts',
      singleKeys(document) ? '/ Meta+K Control+K' : 'Meta+K Control+K',
    );
  }
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || event.altKey) return;
    const letter = event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey);
    const slash = event.key === '/' && !event.metaKey && !event.ctrlKey && singleKeys(document);
    if (letter ? event.shiftKey : !slash) return;
    // In a field "/" is a letter, and Cmd K is the field's own.
    if (isField(event.target)) return;
    if (open(document)) event.preventDefault();
  });
}
