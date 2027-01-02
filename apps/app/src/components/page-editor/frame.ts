/**
 * The editor's side of the page in the frame (./PageFrame.astro). Nothing runs in the frame itself; the two documents
 * are of one origin, so the editor reads and changes the other from here:
 *
 * - after a save the parts that are drawn another way now take the place of the old ones, and the page stays where it
 *   was scrolled to;
 * - a press on a part is told to the editor first, which saves what is being typed;
 * - a part is taken by its handle and let go on another, whose place it takes. Where a browser tells the editor nothing
 *   of what happens in such a frame, the handles stay a drawing and the list of the parts has its own.
 */
import { pull } from '../panel/drag.ts';

const PART = '[data-part]';

/** The parts of `next` that are not as they stand in `now`, by their place; nothing when the parts are others. */
export function changedParts(
  now: readonly { part: string; markup: string }[],
  next: readonly { part: string; markup: string }[],
): number[] | undefined {
  if (now.length !== next.length || now.some((each, at) => each.part !== next[at]?.part)) {
    return undefined;
  }
  return next.flatMap((each, at) => (each.markup === now[at]?.markup ? [] : [at]));
}

const partsIn = (page: Element): HTMLElement[] => [...page.querySelectorAll<HTMLElement>(PART)];
const drawnAs = (parts: readonly HTMLElement[]): { part: string; markup: string }[] =>
  parts.map((each) => ({ part: each.dataset['part'] ?? '', markup: each.outerHTML }));

/** Draws the page in the frame again, a part at a time. */
export async function redrawFrame(frame: HTMLIFrameElement): Promise<void> {
  const address = new URL(frame.src);
  address.hash = '';
  const answer = await fetch(address, { credentials: 'same-origin' });
  const shown = frame.contentDocument?.querySelector('.cv-page');
  if (!answer.ok || shown === null || shown === undefined) return;
  const drawn = new DOMParser()
    .parseFromString(await answer.text(), 'text/html')
    .querySelector('.cv-page');
  if (drawn === null) return;
  const [now, next] = [partsIn(shown), partsIn(drawn)];
  const changed = changedParts(drawnAs(now), drawnAs(next));
  if (changed === undefined) {
    shown.replaceWith(shown.ownerDocument.importNode(drawn, true));
    return;
  }
  for (const at of changed) {
    const part = next[at];
    if (part !== undefined) now[at]?.replaceWith(shown.ownerDocument.importNode(part, true));
  }
}

/** What the editor does with what happens in the frame. */
export interface FrameOptions {
  /** A part was pressed, or another link of the frame. */
  press: (href: string) => void;
  /** The part `part` was let go on the part `beside`. */
  place: ((part: string, beside: string) => void) | undefined;
}

/** Whether the editor is told what happens in the frame. */
function isHeard(document: Document): boolean {
  let heard = false;
  const note = 'wb-heard';
  document.addEventListener(note, () => (heard = true), { once: true });
  document.dispatchEvent(new Event(note));
  return heard;
}

/** Listens to one document of the frame: a new one comes with every page it shows. */
export function holdFrame(frame: HTMLIFrameElement, { press, place }: FrameOptions): void {
  const { contentDocument: shown } = frame;
  if (!shown?.querySelector('.cv-page') || !isHeard(shown)) return;
  shown.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    const link = target?.closest<HTMLAnchorElement>('a[href]');
    if (link === null || link === undefined || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    press(link.href);
  });
  if (place === undefined) return;
  const root = shown.documentElement;
  root.dataset['grips'] = '';

  let held: { part: HTMLElement; pointer: number; x: number; y: number; frame: number } | undefined;
  let over: HTMLElement | undefined;
  const look = (): void => {
    if (held === undefined) return;
    const under = shown.elementFromPoint(held.x, held.y)?.closest<HTMLElement>('[data-moves]');
    const next = under === held.part || under === null ? undefined : under;
    if (next === over) return;
    if (over !== undefined) delete over.dataset['over'];
    over = next;
    if (over !== undefined) over.dataset['over'] = '';
  };
  const scroll = (): void => {
    if (held === undefined) return;
    const by = pull(held.y, 0, frame.clientHeight);
    if (by !== 0) {
      frame.contentWindow?.scrollBy(0, by);
      look();
    }
    held.frame = requestAnimationFrame(scroll);
  };
  const end = (): void => {
    if (held === undefined) return;
    cancelAnimationFrame(held.frame);
    delete held.part.dataset['held'];
    if (over !== undefined) delete over.dataset['over'];
    [held, over] = [undefined, undefined];
  };
  shown.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch' || event.button !== 0 || !event.isPrimary) return;
    const grip = (event.target as Element | null)?.closest('.cv-grip');
    const part = grip?.closest<HTMLElement>('[data-moves]');
    if (part === null || part === undefined) return;
    event.preventDefault();
    part.dataset['held'] = '';
    const { pointerId: pointer, clientX: x, clientY: y } = event;
    held = { part, pointer, x, y, frame: requestAnimationFrame(scroll) };
  });
  shown.addEventListener('pointermove', (event) => {
    if (held?.pointer !== event.pointerId) return;
    [held.x, held.y] = [event.clientX, event.clientY];
    look();
  });
  shown.addEventListener('pointerup', (event) => {
    if (held?.pointer !== event.pointerId) return;
    const [from, to] = [held.part.dataset['part'], over?.dataset['part']];
    end();
    if (from !== undefined && to !== undefined) place(from, to);
  });
  shown.addEventListener('pointercancel', end);
  frame.contentWindow?.addEventListener('blur', end);
  for (const each of [shown, document]) {
    each.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') end();
    });
  }
}
