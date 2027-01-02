/**
 * The script of the bar under a list with what is ticked in it (docs/slices/P1-23.md, section 8; PickBar.astro). The
 * boxes are the page's own and post as they are; the bar stands there without this script too, drawn by the style as
 * soon as a box is ticked. The script counts them, and adds the quick ways:
 *
 * - Shift and a press tick every row between the last one ticked and this one, or untick them;
 * - X ticks the row the focus is in, with Shift the rows up to it;
 * - Escape unticks all, as the cross of the bar does;
 * - a thing to do with a key of its own (`data-pick-key`) answers to that key while something is ticked.
 *
 * Where the server takes no more than so many at once, the bar says so as soon as more are ticked, and every button that
 * would send them rests until they are fewer: nobody presses and is refused.
 *
 * And it tells the style how high the bar is drawn: a phone keeps that much room under the last row (pick-bar.css).
 */
import { isPageKey, singleKeys } from './keys.ts';
import { counted, type Forms, wordsOn } from './said.ts';

/** What the bar says, in the page's language. */
export interface PickWords {
  count: Forms;
}

/** The most one press takes, where the server takes no more at once (`data-most` of the bar). */
function mostOf(bar: HTMLElement): number {
  const most = Number(bar.dataset['most'] ?? '');
  return most > 0 ? most : Number.POSITIVE_INFINITY;
}

/**
 * What the bar of a list says to so many at once; nothing when one press takes them. `area` is where its rows are
 * dragged, which lies in the list with its bar or round it.
 */
export function tooMany(area: Element, number: number): string | undefined {
  const list = area.closest('[data-pick]') ?? area;
  const bar = list.querySelector<HTMLElement>('[data-pick-bar]');
  if (bar === null || number <= mostOf(bar)) return undefined;
  return bar.querySelector('[data-pick-most]')?.textContent.trim();
}

const ROW = '[data-pick-row]';
const BOX = `${ROW} input[type="checkbox"]`;

/** The places from one row to another, both of them included, whichever comes first. */
export function between(one: number, other: number): number[] {
  const from = Math.min(one, other);
  return Array.from({ length: Math.abs(other - one) + 1 }, (_, index) => from + index);
}

/** Holds one list with its bar. */
export function holdPick(root: HTMLElement): void {
  const bar = root.querySelector<HTMLElement>('[data-pick-bar]');
  const count = root.querySelector<HTMLElement>('[data-pick-count]');
  const status = root.querySelector<HTMLElement>('[data-pick-said]');
  if (bar === null || count === null || status === null) return;
  const says = wordsOn(bar) as PickWords;
  const { lang } = document.documentElement;
  const boxes = (): HTMLInputElement[] =>
    [...root.querySelectorAll<HTMLInputElement>(BOX)].filter((box) => !box.disabled);
  const ticked = (): HTMLInputElement[] => boxes().filter((box) => box.checked);

  /** The things to do that have a key, with the button or the link that does each. */
  const keyed = (): [string, HTMLElement][] =>
    [...bar.querySelectorAll<HTMLElement>('[data-pick-key]')].flatMap((each) => {
      const button = each.matches('a, button')
        ? each
        : each.querySelector<HTMLElement>('a, button');
      return button === null ? [] : [[each.dataset['pickKey'] ?? '', button]];
    });

  /** The box the next range starts from. */
  let last: HTMLInputElement | undefined;
  let told = ticked().length;
  /** Many are set at once, and are told once. */
  let setting = false;

  const most = mostOf(bar);
  const note = bar.querySelector<HTMLElement>('[data-pick-most]');
  /** The buttons that rest while more are ticked than one press takes. */
  const resting = new Set<HTMLButtonElement>();

  /** Lets what would send the ticked rows rest, in the bar and wherever else on the page it names their form. */
  const rest = (over: boolean): void => {
    if (note !== null) note.hidden = !over;
    if (!over) {
      for (const button of resting) button.disabled = false;
      resting.clear();
      return;
    }
    const sends = [...(boxes()[0]?.form?.elements ?? []), ...bar.querySelectorAll('button')];
    for (const button of sends) {
      if (!(button instanceof HTMLButtonElement) || button.disabled) continue;
      button.disabled = true;
      resting.add(button);
    }
  };

  const show = (): void => {
    if (setting) return;
    const number = ticked().length;
    const over = number > most;
    if (number > 0) count.textContent = counted(says.count, number, lang);
    if (number !== told) {
      const said = [counted(says.count, number, lang), over ? note?.textContent.trim() : ''];
      status.textContent = said.filter(Boolean).join('. ');
    }
    rest(over);
    told = number;
  };

  /** Ticks or unticks these; whoever listens to a box hears it from each that changed. */
  const set = (some: readonly HTMLInputElement[], checked: boolean): void => {
    setting = true;
    for (const box of some) {
      if (box.checked === checked) continue;
      box.checked = checked;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    }
    setting = false;
    show();
  };

  /** From the last box to `box`, all as `checked`. */
  const setTo = (box: HTMLInputElement, checked: boolean): void => {
    const all = boxes();
    const from = last === undefined ? -1 : all.indexOf(last);
    const to = all.indexOf(box);
    set(
      (from === -1 ? [to] : between(from, to)).flatMap((index) => all[index] ?? []),
      checked,
    );
    last = box;
  };

  const letGo = (): void => {
    const some = ticked();
    const inBar = bar.contains(document.activeElement);
    set(some, false);
    last = undefined;
    // The bar is gone with the last tick, and the focus would go with it.
    if (inBar) some.at(-1)?.focus();
  };

  // Shift and a press mark the text between; here they mark rows.
  root.addEventListener('mousedown', (event) => {
    if (!event.shiftKey || !(event.target instanceof Element)) return;
    if (event.target.closest(`${ROW} :is(label, input[type="checkbox"])`) !== null) {
      event.preventDefault();
    }
  });
  root.addEventListener('click', (event) => {
    const { target } = event;
    if (!(target instanceof HTMLInputElement) || !target.matches(BOX)) return;
    if (event.shiftKey) setTo(target, target.checked);
    last = target;
  });
  root.addEventListener('change', show);
  root.querySelector('[data-pick-clear]')?.addEventListener('click', (event) => {
    event.preventDefault();
    letGo();
  });

  document.addEventListener('keydown', (event) => {
    // A key held down is one press: "Move to" would be sent as often as the key repeats.
    if (event.repeat || !isPageKey(event)) return;
    const key = event.key.toLowerCase();
    if (key === 'x') {
      const row = document.activeElement?.closest<HTMLElement>(ROW);
      if (row === null || row === undefined || !root.contains(row)) return;
      const box = row.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (box === null || box.disabled) return;
      event.preventDefault();
      if (event.shiftKey) setTo(box, true);
      else {
        set([box], !box.checked);
        last = box;
      }
      return;
    }
    if (told === 0) return;
    if (key === 'escape') {
      event.preventDefault();
      letGo();
      return;
    }
    const [, button] = keyed().find(([each]) => each === key) ?? [];
    if (button === undefined || event.shiftKey) return;
    event.preventDefault();
    button.click();
  });

  // The keys are named once they do something, and not where the person turned them off.
  if (singleKeys(document)) {
    for (const [key, button] of keyed())
      button.setAttribute('aria-keyshortcuts', key.toUpperCase());
  }
  new ResizeObserver(() => {
    // With nothing ticked there is no bar, and no height to keep room for.
    if (bar.offsetHeight === 0) return;
    document.documentElement.style.setProperty('--pk-bar', `${String(bar.offsetHeight)}px`);
  }).observe(bar);
  bar.setAttribute('data-pick-held', '');
  show();
}

export function startPick(document: Document): void {
  for (const root of document.querySelectorAll<HTMLElement>('[data-pick]')) holdPick(root);
}
