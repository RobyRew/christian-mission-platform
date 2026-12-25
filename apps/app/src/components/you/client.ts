/**
 * What the page of a person's own settings does with a script, and does without it by going to the server and back:
 *
 * - at a desk the list at the left marks the section one reads;
 * - on a phone a section named in the address is opened, for a browser that does not do it by itself;
 * - a switch of the notifications is sent without leaving the page: the answer is the page itself, from which the rows
 *   and the line of the folded row are taken, so that what is drawn is what the server says. Two quick presses are sent
 *   one after the other. Without a signal the switch goes back and the section says so; when anything else goes wrong
 *   the form is posted as it is, and the server says what it was.
 */
import { startDevice } from './device.ts';

/** How far down the window the top of a section stands when it is the one that is read. */
const READ_AT = 0.4;

/** The section one reads: the last whose top is above that line, and the last of all at the foot of the page. */
export function readSection(tops: readonly number[], height: number, atFoot: boolean): number {
  if (atFoot) return tops.length - 1;
  const passed = tops.filter((top) => top <= height * READ_AT).length;
  return Math.max(0, passed - 1);
}

function startList(document: Document): void {
  const links = [...document.querySelectorAll<HTMLAnchorElement>('[data-you-list] a[href^="#"]')];
  const parts = links.map((link) => document.getElementById(link.hash.slice(1)));
  const [first] = links;
  if (first === undefined) return;
  const root = document.documentElement;
  /** The section that was pressed stays marked until the person scrolls: the last ones never reach the top. */
  let pressed = false;
  const mark = (at: number): void => {
    for (const [index, link] of links.entries()) {
      if (index === at) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
  };
  const read = (): void => {
    if (pressed || !first.checkVisibility()) return;
    const tops = parts.map((part) => part?.getBoundingClientRect().top ?? Infinity);
    const atFoot =
      root.scrollHeight > root.clientHeight &&
      Math.ceil(root.scrollTop + root.clientHeight) >= root.scrollHeight - 1;
    mark(readSection(tops, root.clientHeight, atFoot));
  };
  const named = (): boolean => {
    const at = links.findIndex((link) => link.hash === location.hash);
    if (at === -1) return false;
    pressed = true;
    mark(at);
    return true;
  };
  for (const link of links) {
    link.addEventListener('click', () => {
      pressed = true;
      mark(links.indexOf(link));
    });
  }
  for (const kind of ['wheel', 'touchmove', 'keydown'] as const) {
    document.addEventListener(
      kind,
      () => {
        pressed = false;
      },
      { passive: true },
    );
  }
  document.addEventListener('scroll', read, { passive: true });
  window.addEventListener('hashchange', named);
  if (!named()) read();
}

function startFolds(document: Document): void {
  const open = (): void => {
    const fold = document.getElementById(location.hash.slice(1))?.closest('details');
    if (fold) fold.open = true;
  };
  window.addEventListener('hashchange', open);
  if (location.hash !== '') open();
}

/** Takes the parts of the page the answer holds, by their ids. */
function take(document: Document, answer: Document, ids: readonly string[]): boolean {
  const pairs = ids.map((id) => [document.getElementById(id), answer.getElementById(id)] as const);
  if (pairs.some(([old, made]) => old === null || made === null)) return false;
  for (const [old, made] of pairs) {
    if (old !== null && made !== null) old.replaceWith(document.importNode(made, true));
  }
  return true;
}

/** What is sent; it is told whether nothing newer waits behind it, since only the last answer says how all stands. */
export type Turn = (isLast: () => boolean) => Promise<void>;

/** The server was not reached. */
export class NoSignal extends Error {}

/**
 * Sends one thing after another, so that the server hears two quick presses in the order they were made. `failed` is told
 * of one that did not go through: without a signal the page stays and the next is tried, and after anything else, where
 * the page is about to be loaded again, nothing that waits is sent.
 */
export function inTurn(): (work: Turn, failed: (reason: unknown) => void) => void {
  let asked = 0;
  let line = Promise.resolve();
  let stopped = false;
  return (work, failed) => {
    asked += 1;
    const mine = asked;
    line = line.then(async () => {
      if (stopped) return;
      try {
        await work(() => mine === asked);
      } catch (reason) {
        stopped = !(reason instanceof NoSignal);
        failed(reason);
      }
    });
  };
}

/** The fields of a switch's form that say the state it asks for (./tells.ts). */
const STATE_FIELDS = ['enabled', 'muted'];

const otherOf = (state: string | null): string => (state === 'true' ? 'false' : 'true');

/** Turns a switch the other way, and what its form asks for with it: the next press takes it back. */
function turn(form: HTMLFormElement, button: HTMLElement): void {
  button.setAttribute('aria-checked', otherOf(button.getAttribute('aria-checked')));
  for (const name of STATE_FIELDS) {
    const field = form.elements.namedItem(name);
    if (field instanceof HTMLInputElement) field.value = otherOf(field.value);
  }
}

function startSwitches(document: Document): void {
  const send = inTurn();
  document.addEventListener('submit', (event) => {
    const { target: form } = event;
    if (!(form instanceof HTMLFormElement) || form.dataset['youPart'] === undefined) return;
    const button = form.querySelector('button');
    const section = form.closest<HTMLElement>('[data-you]');
    if (button === null || section === null) return;
    event.preventDefault();
    const part = form.dataset['youPart'];
    const name = section.dataset['you'] ?? '';
    const said = section.querySelector<HTMLElement>('[data-you-said]');
    const say = (words: string | undefined, done: boolean): void => {
      if (said === null) return;
      said.textContent = '';
      said.classList.toggle('yo-said--not', !done);
      requestAnimationFrame(() => {
        said.textContent = words?.trim() ?? '';
      });
    };
    const body = new URLSearchParams(
      [...new FormData(form)].flatMap(([field, value]): [string, string][] =>
        typeof value === 'string' ? [[field, value]] : [],
      ),
    );
    // It moves under the hand; the answer draws it again.
    turn(form, button);
    send(
      async (isLast) => {
        // Not `form.action`: that names the field the form has of this name.
        const address = form.getAttribute('action') ?? '';
        const answer = await fetch(address, { method: 'POST', body }).catch(() => {
          throw new NoSignal();
        });
        if (!answer.ok || !answer.redirected) throw new Error('refused');
        const text = await answer.text();
        if (!isLast()) return;
        const page = new DOMParser().parseFromString(text, 'text/html');
        // Whoever went on by keyboard meanwhile stays where they are.
        const held = document.activeElement?.closest(`#${part}`) ? document.activeElement.id : '';
        if (!take(document, page, [part, `${name}-now`])) throw new Error('another page');
        document.getElementById(held)?.focus({ preventScroll: true });
        say(page.querySelector(`[data-you="${name}"] [data-you-said]`)?.textContent, true);
      },
      (reason) => {
        turn(form, button);
        if (reason instanceof NoSignal) say(form.dataset['youOffline'], false);
        else form.submit();
      },
    );
  });
}

export function startYou(document: Document): void {
  startFolds(document);
  startList(document);
  startSwitches(document);
  startDevice(document);
}
