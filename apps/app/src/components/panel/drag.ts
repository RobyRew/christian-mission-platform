/**
 * Taking people in hand (docs/slices/P1-23.md, section 8; DragArea.astro, Target.astro, Grip.astro): one row or several
 * by the handle, or a card wherever it is pressed, held over a team and let go there. It is a quicker way to press a
 * button that stands on the page: letting go ticks who was in hand and presses the button of that team, so that what is
 * sent, what is refused and what can be taken back are the button's.
 *
 * - With a mouse and a pen. A finger scrolls; there the ticked rows and the teams in a sheet are the way.
 * - A row that is ticked takes every ticked row along; one that is not is taken alone, and the ticks become its own.
 * - A target says before one lets go what will be: "Place 3 here, 8 of 8 then", or why nothing will. It says the same
 *   to whoever points at it or reaches it by the keyboard while rows are ticked.
 * - More in hand than one press takes are taken by no target: each says how many it takes, as the bar does.
 * - Near an edge the list, or the page, scrolls. Escape, a window left behind and a place that is no target put
 *   everything back, the ticks too.
 * - What is in hand, what a target says and that nobody was moved are heard as well as seen.
 *
 * On the page: an item is `data-drag="id"` with `data-name`, and may say `data-short` (the name in hand), `data-detail`
 * (the line under it, when it is in hand alone) and `data-from` (the target it is in). One with a handle is taken by
 * it, and with `data-drag-anywhere` wherever it is pressed too. A target is `data-drop="id"`, a button or an element
 * that holds one marked `data-drop-go`, and may say `data-has`, `data-of` and `data-refuses`; what it says stands in
 * its `data-drop-note`.
 * An item without a box of its own is posted under the name `data-drag-field` of the area, and one whose box is off is
 * taken by nobody: what is off is not posted, and a page turns it off for whoever cannot be moved.
 */
import { tooMany } from './pick-bar.ts';
import { filled, wordsOn } from './said.ts';

/** What the hand and the targets say, in the page's language. */
export interface DragWords {
  here: string;
  hereMany: string;
  then: string;
  drop: string;
  taken: string;
  back: string;
  already: string;
}

/** Who is in hand, as a target reads it. */
export interface InHand {
  short: string;
  /** The target they are in now. */
  from?: string | undefined;
}

/** A target: how many it has, of how many, and why it takes nobody. */
export interface DropTarget {
  id: string;
  has?: number | undefined;
  of?: number | undefined;
  refuses?: string | undefined;
}

/** What letting go over `target` does, and whether it does anything. */
export function foreseen(
  says: DragWords,
  hand: readonly InHand[],
  target: DropTarget,
  lang: string,
): { text: string; takes: boolean } {
  if (target.refuses !== undefined) return { text: target.refuses, takes: false };
  const coming = hand.filter((each) => each.from !== target.id);
  const [only] = coming;
  if (only === undefined) return { text: says.already, takes: false };
  const number = (count: number): string => new Intl.NumberFormat(lang).format(count);
  const here =
    coming.length === 1
      ? filled(says.here, { name: only.short })
      : filled(says.hereMany, { count: number(coming.length) });
  if (target.has === undefined || target.of === undefined) return { text: here, takes: true };
  const then = filled(says.then, {
    count: number(target.has + coming.length),
    of: number(target.of),
  });
  return { text: `${here}, ${then}`, takes: true };
}

/** The most names the hand shows; the number beside them says how many there are. */
const MOST_NAMES = 3;

/** "Carmen, Ilinca, Victor", and an ellipsis for the others. */
export function namesIn(hand: readonly InHand[]): string {
  const names = hand.slice(0, MOST_NAMES).map((each) => each.short);
  return `${names.join(', ')}${hand.length > MOST_NAMES ? '\u2026' : ''}`;
}

/** How far the pointer goes before a press is a taking, and how near an edge it scrolls, in CSS pixels. */
const FAR = 5;
const EDGE = 56;
/** The most it scrolls in one frame. */
const FASTEST = 18;

/** How far to scroll for a pointer at `at` between two edges: nothing in the middle, faster the nearer to an edge. */
export function pull(at: number, from: number, to: number): number {
  const edge = Math.min(EDGE, (to - from) / 4);
  if (at < from + edge) return -Math.ceil(FASTEST * Math.min(1, (from + edge - at) / edge));
  if (at > to - edge) return Math.ceil(FASTEST * Math.min(1, (at - to + edge) / edge));
  return 0;
}

/** The boxes round `element` that scroll, the nearest first. */
function scrollersOf(element: Element | null): Element[] {
  const found: Element[] = [];
  for (let each = element; each !== null; each = each.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(each);
    const scrolls = (overflow: string): boolean => overflow === 'auto' || overflow === 'scroll';
    if (
      (scrolls(overflowY) && each.scrollHeight > each.clientHeight) ||
      (scrolls(overflowX) && each.scrollWidth > each.clientWidth)
    ) {
      found.push(each);
    }
  }
  return found;
}

const ITEM = '[data-drag]';
const HANDLE = '[data-drag-handle]';
const TARGET = '[data-drop]';

function boxOf(item: Element): HTMLInputElement | null {
  return item.querySelector<HTMLInputElement>('input[type="checkbox"]');
}

function inHand(item: HTMLElement): InHand & { name: string; detail: string | undefined } {
  const name = item.dataset['name'] ?? '';
  return {
    name,
    detail: item.dataset['detail'],
    short: item.dataset['short'] ?? name.split(' ')[0] ?? name,
    from: item.dataset['from'],
  };
}

function targetOf(element: HTMLElement): DropTarget {
  const number = (value: string | undefined): number | undefined =>
    value === undefined || value === '' ? undefined : Number(value);
  return {
    id: element.dataset['drop'] ?? '',
    has: number(element.dataset['has']),
    of: number(element.dataset['of']),
    refuses: element.dataset['refuses'],
  };
}

/**
 * Writes in the text that is there. A new one in its place would take away the node the pointer stands over, and a
 * browser then says neither that the pointer left it nor where it was.
 */
function write(element: HTMLElement, text: string): void {
  const [first, ...others] = element.childNodes;
  if (first instanceof Text && others.length === 0) {
    if (first.data !== text) first.data = text;
  } else element.textContent = text;
}

/** What is on its way, from the first step of the pointer to the letting go. */
interface Taking {
  items: HTMLElement[];
  hand: ReturnType<typeof inHand>[];
  card: HTMLElement;
  /** The boxes as they were. */
  before: Map<HTMLInputElement, boolean>;
  over: HTMLElement | undefined;
  x: number;
  y: number;
  frame: number;
}

/** Holds one area: its rows or cards, and its targets. */
export function holdDrag(area: HTMLElement): void {
  const says = wordsOn(area) as DragWords;
  const { lang } = document.documentElement;
  const status = document.createElement('p');
  status.className = 'pn-hidden';
  status.setAttribute('role', 'status');
  area.append(status);
  const say = (text: string): void => {
    status.textContent = text;
  };

  /** The press that may become a taking. */
  let pressed: { item: HTMLElement; pointer: number; x: number; y: number } | undefined;
  let taking: Taking | undefined;

  const items = (): HTMLElement[] => [...area.querySelectorAll<HTMLElement>(ITEM)];
  const ticked = (): HTMLElement[] => items().filter((item) => boxOf(item)?.checked === true);

  // What a target says stands in its note, in the place of what it said; `untell` puts that back.
  const notes = new Map<HTMLElement, { text: string; hidden: HTMLElement['hidden'] }>();
  const tell = (target: HTMLElement, hand: readonly InHand[]): { text: string; takes: boolean } => {
    const given = targetOf(target);
    const refuses = given.refuses ?? tooMany(area, hand.length);
    const told = foreseen(says, hand, { ...given, refuses }, lang);
    const note = target.querySelector<HTMLElement>('[data-drop-note]');
    if (note !== null) {
      if (!notes.has(target)) {
        notes.set(target, { text: note.textContent, hidden: note.hidden });
      }
      write(note, told.text);
      note.hidden = false;
    }
    target.dataset['over'] = told.takes ? 'takes' : 'refuses';
    return told;
  };
  const untell = (target: HTMLElement): void => {
    const note = target.querySelector<HTMLElement>('[data-drop-note]');
    const before = notes.get(target);
    if (note !== null && before !== undefined) {
      write(note, before.text);
      note.hidden = before.hidden;
    }
    notes.delete(target);
    delete target.dataset['over'];
  };

  /** The card that follows the hand: the first face, the names, and how many there are. */
  const cardOf = (some: readonly HTMLElement[], hand: Taking['hand']): HTMLElement => {
    const card = document.createElement('div');
    card.className = hand.length > 1 ? 'pk-hand pk-hand--many' : 'pk-hand';
    card.setAttribute('aria-hidden', 'true');
    const top = document.createElement('div');
    top.className = 'pk-hand-card';
    const face = some[0]?.querySelector('.pk-face');
    if (face !== null && face !== undefined) top.append(face.cloneNode(true));
    const text = document.createElement('span');
    text.className = 'pk-hand-text';
    const names = document.createElement('b');
    names.textContent = hand.length === 1 ? (hand[0]?.name ?? '') : namesIn(hand);
    const line = document.createElement('small');
    line.textContent = (hand.length === 1 ? hand[0]?.detail : undefined) ?? says.drop;
    text.append(names, line);
    top.append(text);
    if (hand.length > 1) {
      const count = document.createElement('span');
      count.className = 'pk-hand-count';
      count.textContent = new Intl.NumberFormat(lang).format(hand.length);
      top.append(count);
    }
    card.append(top);
    return card;
  };

  const leave = (): void => {
    if (taking?.over !== undefined) untell(taking.over);
    if (taking !== undefined) taking.over = undefined;
  };

  /** What lies under the pointer now. */
  const look = (): void => {
    if (taking === undefined) return;
    const under = document.elementFromPoint(taking.x, taking.y)?.closest<HTMLElement>(TARGET);
    const target =
      under !== null && under !== undefined && area.contains(under) ? under : undefined;
    if (target === taking.over) return;
    leave();
    if (target === undefined) return;
    taking.over = target;
    const { text } = tell(target, taking.hand);
    say(target.dataset['name'] === undefined ? text : `${target.dataset['name']}: ${text}`);
  };

  /** One frame of a taking: near an edge what is under the pointer scrolls, and the page after it. */
  const scroll = (): void => {
    if (taking === undefined) return;
    const { x, y } = taking;
    let moved = false;
    for (const box of scrollersOf(document.elementFromPoint(x, y))) {
      const at = box.getBoundingClientRect();
      const [left, top] = [box.scrollLeft, box.scrollTop];
      box.scrollBy(pull(x, at.left, at.right), pull(y, at.top, at.bottom));
      moved = box.scrollLeft !== left || box.scrollTop !== top;
      if (moved) break;
    }
    if (!moved) {
      const before = scrollY;
      scrollBy(0, pull(y, 0, innerHeight));
      moved = scrollY !== before;
    }
    if (moved) {
      look();
      place();
    }
    taking.frame = requestAnimationFrame(scroll);
  };

  /** The card stands over the pointer and to its left, whole at the window's edges, and off what the target says. */
  const place = (): void => {
    if (taking === undefined) return;
    const { card, x, y, over } = taking;
    const { offsetWidth: wide, offsetHeight: high } = card;
    const left = Math.max(EDGE / 8, x - wide + EDGE / 4);
    let top = y - high - EDGE / 8;
    const note = over?.querySelector('[data-drop-note]')?.getBoundingClientRect();
    // The card leans, so its corners stand out of its box by as much as this.
    const lean = EDGE / 5;
    if (note !== undefined && note.height > 0 && left < note.right && left + wide > note.left) {
      const covers = top + high + lean > note.top && top - lean < note.bottom;
      if (covers) top = note.top - high - lean;
    }
    card.style.translate = `${String(left)}px ${String(Math.max(EDGE / 8, top))}px`;
  };

  const put = (x: number, y: number): void => {
    if (taking === undefined) return;
    taking.x = x;
    taking.y = y;
    look();
    place();
  };

  const take = (event: PointerEvent): void => {
    if (pressed === undefined) return;
    about('pointer', undefined);
    about('focus', undefined);
    const { item, pointer } = pressed;
    const some = boxOf(item)?.checked === true ? ticked() : [item];
    const hand = some.map(inHand);
    const before = new Map(
      items().flatMap((each) => {
        const box = boxOf(each);
        return box === null ? [] : [[box, box.checked] as const];
      }),
    );
    // The row stays where it is, so that the pointer is its own until it is let go.
    item.setPointerCapture(pointer);
    getSelection()?.removeAllRanges();
    for (const each of some) each.dataset['inHand'] = '';
    area.dataset['dragging'] = '';
    document.documentElement.classList.add('pk-dragging');
    const card = cardOf(some, hand);
    document.body.append(card);
    taking = {
      items: some,
      hand,
      card,
      before,
      over: undefined,
      x: event.clientX,
      y: event.clientY,
      frame: requestAnimationFrame(scroll),
    };
    choose(some);
    say(filled(says.taken, { names: hand.map((each) => each.name).join(', ') }));
  };

  /** The boxes of these are ticked, and no other. */
  const choose = (some: readonly HTMLElement[]): void => {
    const chosen = new Set(some.map(boxOf));
    set((box) => chosen.has(box));
  };
  const set = (checked: (box: HTMLInputElement) => boolean): void => {
    for (const item of items()) {
      const box = boxOf(item);
      if (box === null || box.checked === checked(box)) continue;
      box.checked = checked(box);
      box.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };

  /** Ends what was begun, with nobody moved unless a target was pressed. */
  const end = (): void => {
    if (taking === undefined) return;
    cancelAnimationFrame(taking.frame);
    leave();
    taking.card.remove();
    for (const each of taking.items) delete each.dataset['inHand'];
    delete area.dataset['dragging'];
    document.documentElement.classList.remove('pk-dragging');
    taking = undefined;
  };
  const back = (): void => {
    if (taking === undefined) return;
    const { before } = taking;
    end();
    set((box) => before.get(box) ?? box.checked);
    say(says.back);
  };

  /** Who is in hand is posted by the button of the target: by their boxes, or by a field for each. */
  const drop = (target: HTMLElement): void => {
    if (taking === undefined) return;
    const some = taking.items;
    end();
    const go =
      target instanceof HTMLButtonElement
        ? target
        : target.querySelector<HTMLButtonElement>('button[data-drop-go]');
    if (go === null) return;
    const field = area.dataset['dragField'];
    const posted: HTMLInputElement[] = [];
    for (const item of some) {
      if (boxOf(item) !== null || field === undefined) continue;
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = field;
      input.value = item.dataset['drag'] ?? '';
      go.form?.append(input);
      posted.push(input);
    }
    go.click();
    // The press has read the form. On a page that stays, for want of a signal, or that Back brings again, a field left
    // here would move this person too with whoever is moved next.
    for (const input of posted) input.remove();
  };

  area.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch' || event.button !== 0 || !event.isPrimary) return;
    if (!(event.target instanceof Element)) return;
    const item = event.target.closest<HTMLElement>(ITEM);
    if (item === null || boxOf(item)?.disabled === true) return;
    const byHandle = event.target.closest(HANDLE) !== null;
    const anywhere =
      item.querySelector(HANDLE) === null || item.dataset['dragAnywhere'] !== undefined;
    const onField = event.target.closest('button, input, label, select, textarea') !== null;
    const holds = byHandle || (anywhere && !onField);
    if (!holds) return;
    pressed = { item, pointer: event.pointerId, x: event.clientX, y: event.clientY };
  });
  document.addEventListener('pointermove', (event) => {
    if (event.pointerId !== pressed?.pointer) return;
    if (taking === undefined) {
      if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < FAR) return;
      take(event);
    }
    put(event.clientX, event.clientY);
  });
  document.addEventListener('pointerup', (event) => {
    if (pressed?.pointer !== event.pointerId) return;
    pressed = undefined;
    if (taking === undefined) return;
    put(event.clientX, event.clientY);
    // The press that took it is no press on what lies under it.
    const swallow = (click: Event): void => {
      if (!click.isTrusted) return;
      click.preventDefault();
      click.stopPropagation();
    };
    document.addEventListener('click', swallow, { capture: true });
    setTimeout(() => {
      document.removeEventListener('click', swallow, { capture: true });
    });
    const { over } = taking;
    if (over?.dataset['over'] === 'takes') drop(over);
    else back();
  });
  document.addEventListener('pointercancel', (event) => {
    if (pressed?.pointer !== event.pointerId) return;
    pressed = undefined;
    back();
  });
  addEventListener('blur', () => {
    if (taking === undefined) return;
    pressed = undefined;
    back();
  });
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || taking === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      pressed = undefined;
      back();
    },
    { capture: true },
  );
  // A link and a picture have a dragging of their own, the browser's.
  area.addEventListener('dragstart', (event) => {
    if (pressed !== undefined) event.preventDefault();
  });

  // Pointed at or reached by the keyboard, a target says it too, of the rows that are ticked.
  const told: Record<'pointer' | 'focus', HTMLElement | undefined> = {
    pointer: undefined,
    focus: undefined,
  };
  const about = (by: keyof typeof told, at: EventTarget | null | undefined): void => {
    if (taking !== undefined) return;
    const target = at instanceof Element ? at.closest<HTMLElement>(TARGET) : null;
    const hand = ticked().map(inHand);
    const now = target !== null && area.contains(target) && hand.length > 0 ? target : undefined;
    const before = told[by];
    told[by] = now;
    if (before !== undefined && told.pointer !== before && told.focus !== before) untell(before);
    if (now !== undefined) tell(now, hand);
  };
  // Asked of the whole page: where the pointer went to says that it left, whatever became of what it was over.
  document.addEventListener('pointerover', (event) => {
    about('pointer', event.target);
  });
  document.addEventListener('pointerout', (event) => {
    if (event.relatedTarget === null) about('pointer', undefined);
  });
  document.addEventListener('focusin', (event) => {
    about('focus', event.target);
  });
  document.addEventListener('focusout', (event) => {
    if (event.relatedTarget === null) about('focus', undefined);
  });
  // Another row ticked, by its key: what the target said is of the rows before it.
  area.addEventListener('change', () => {
    about('pointer', told.pointer);
    about('focus', told.focus);
  });
}

export function startDrag(document: Document): void {
  for (const area of document.querySelectorAll<HTMLElement>('[data-drag-area]')) holdDrag(area);
}
