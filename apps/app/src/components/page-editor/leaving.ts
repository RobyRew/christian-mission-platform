/**
 * The script of the page editor that keeps what was typed (docs/slices/P1-22.md, repair 8). Each part of the page is a
 * form of its own, and saving one draws the page again, so what stood typed in another was gone without a word. Here:
 *
 * - One part is open at a time. Opening one closes the other, and the row that was pressed stays where it is.
 * - Something typed and not saved is asked about first (Leaving.astro): when its part is closed or another is opened,
 *   when a link leads away, when another form of the page or of the frame is sent, and at Back.
 * - Closing the tab, reloading and typing another address are asked about by the browser, in its own words: no page may
 *   draw there (`beforeunload`).
 * - A save is sent once the server has answered a short question. Sent without a signal it would lead to the browser's
 *   own page of a lost connection, and the way back from there draws the page anew, without what was typed.
 *
 * Back is asked about here and not left to the browser, because the browser of a phone may ask nothing: with the first
 * letter the page puts itself on the history once more, so that Back comes to the same page, which can still ask. When
 * nothing is typed any more, that step is passed over.
 *
 * What counts as typed is a field that differs from how the server drew it, so a letter typed and taken away again asks
 * nothing. A form drawn again with what a refused save had posted says so itself (`data-unsaved`).
 */
import { filled } from '../panel/said.ts';

/** What a field is at rest and what it holds, as the browser tells it. */
export interface FieldState {
  type: string;
  value: string;
  defaultValue?: string;
  checked?: boolean;
  defaultChecked?: boolean;
  options?: Iterable<{ selected: boolean; defaultSelected: boolean }>;
}

/** The kinds of controls nobody types in: a file belongs to the form of its upload. */
const NOT_TYPED: ReadonlySet<string> = new Set([
  'hidden',
  'file',
  'submit',
  'button',
  'reset',
  'fieldset',
]);

const oneLineEnd = (text: string): string => text.replace(/\r\n?/g, '\n');

/** Whether a field holds something else than it was drawn with. */
export function isTyped(field: FieldState): boolean {
  if (NOT_TYPED.has(field.type)) return false;
  if (field.options !== undefined) {
    const options = [...field.options];
    // A menu drawn without a choice stands on its first one.
    const drawn = Math.max(
      options.findIndex((option) => option.defaultSelected),
      0,
    );
    return options.findIndex((option) => option.selected) !== drawn;
  }
  if (field.type === 'checkbox' || field.type === 'radio') {
    return field.checked !== field.defaultChecked;
  }
  const drawn = oneLineEnd(field.defaultValue ?? '');
  // A field of one line leaves the line ends of its text out.
  return oneLineEnd(field.value) !== (field.type === 'textarea' ? drawn : drawn.replace(/\n/g, ''));
}

/**
 * Where a link leads from the page at `here`: `away`, to a place `within` it, or `aside`, which leaves the page as it
 * is (another tab, a file to keep, a number to call).
 */
export function leadOf(
  link: { href: string; target: string; download: boolean },
  here: string,
): 'away' | 'within' | 'aside' {
  if (link.download || (link.target !== '' && link.target !== '_self')) return 'aside';
  const [to, from] = [new URL(link.href), new URL(here)];
  if (to.protocol !== 'http:' && to.protocol !== 'https:') return 'aside';
  const same = to.origin === from.origin && to.pathname === from.pathname;
  return same && to.search === from.search && link.href.includes('#') ? 'within' : 'away';
}

const PART = '.mk-parts > .mk-part > details';
/** The forms a person types in: a block's, and the moment to publish at. */
const TYPED_IN = 'input[name="action"]:is([value="save"], [value="schedule"])';
const UNSAVED = 'data-unsaved';
/** The moment to publish at, drawn again as a refused post had it. */
const REFUSED_AT = 'input[name="at"][aria-invalid="true"]';
const NOTE = '.pk-savebar-note';
/** The step the page put on the history, by its state. */
const HELD = 'typed';
/** Where to go on after the save that the sheet sent, kept for the page the save leads to. */
const ONWARD = 'page-editor.onward';
const SAVED: ReadonlySet<string | null> = new Set(['save', 'schedule']);

/** Answered to anybody, without the database: whether the server can be reached at all. */
const PROBE = '/healthz';
/** How long that may take before the connection counts as lost, in milliseconds. */
const PROBE_MS = 8000;

/** Whether the server answers. */
export async function isReached(ask: typeof fetch = fetch): Promise<boolean> {
  try {
    const answer = await ask(PROBE, { cache: 'no-store', signal: AbortSignal.timeout(PROBE_MS) });
    return answer.ok;
  } catch {
    return false;
  }
}

const isHeld = (state: unknown): boolean =>
  typeof state === 'object' && state !== null && HELD in state;

/** Takes the place to go on to out of the tab's storage; none where the browser keeps none. */
function takeOnward(): string | undefined {
  try {
    const kept = sessionStorage.getItem(ONWARD) ?? undefined;
    sessionStorage.removeItem(ONWARD);
    return kept;
  } catch {
    return undefined;
  }
}

function keepOnward(to: string | undefined): void {
  try {
    if (to === undefined) sessionStorage.removeItem(ONWARD);
    else sessionStorage.setItem(ONWARD, to);
  } catch {
    // The save is sent all the same, and the person goes on by hand.
  }
}

/** What stands behind the question. */
interface Asked {
  form: HTMLFormElement;
  /** Does what was pressed, once nothing typed stands in its way. */
  go: () => void;
  /** Where the page goes on after a save: an address, or `#part`. */
  onward?: string | undefined;
  /** The part of this page that was pressed, empty when one is only closed; none when the page is left. */
  part?: string | undefined;
}

export function startLeaving(document: Document): void {
  const template = document.querySelector<HTMLTemplateElement>('template[data-leaving]');
  const page = template?.closest<HTMLElement>('.se-page');
  if (template === null || page === null || page === undefined) return;
  page.append(template.content);
  const sheet = page.querySelector<HTMLDialogElement>('.pe-leave > dialog');
  const title = sheet?.querySelector<HTMLElement>('.pk-question-title');
  const does = sheet?.querySelector<HTMLElement>('button[value="yes"] > span');
  const noAnswer = page.querySelector<HTMLElement>('.pe-leave')?.dataset['noAnswer'] ?? '';
  if (sheet === null || !title || !does) return;
  // Opened as a modal one, which holds the page behind it out of reach.
  sheet.removeAttribute('popover');
  const asks = title.textContent.trim();

  const parts = [...page.querySelectorAll<HTMLDetailsElement>(PART)];
  const forms = parts.flatMap((part) => part.querySelector(TYPED_IN)?.closest('form') ?? []);
  const partOf = (inside: Element | null): HTMLDetailsElement | undefined =>
    parts.find((part) => inside !== null && part.contains(inside));
  const partAt = (hash: string): HTMLDetailsElement | undefined =>
    partOf(document.getElementById(hash.slice(1)));

  /** The forms that show what a refused post had in them: nothing of it is stored. */
  const refused = new Set(
    forms.filter((form) => form.hasAttribute(UNSAVED) || form.querySelector(REFUSED_AT) !== null),
  );
  const isUnsaved = (form: HTMLFormElement): boolean =>
    refused.has(form) || ([...form.elements] as unknown as FieldState[]).some(isTyped);
  const unsaved = (but?: HTMLFormElement): HTMLFormElement | undefined =>
    forms.find((form) => form !== but && isUnsaved(form));

  const warn = (event: BeforeUnloadEvent): void => {
    event.preventDefault();
  };

  /** The address the page put on the history once more. */
  let heldAt = isHeld(history.state) ? location.href : undefined;
  const hold = (): void => {
    if (isHeld(history.state)) return;
    // Back to the same page would otherwise scroll it to where it was when it was opened.
    history.scrollRestoration = 'manual';
    history.pushState({ [HELD]: true }, '');
    heldAt = location.href;
  };

  /** Shows which form is not saved, and stands in the way of leaving while there is one. */
  const mark = (): void => {
    for (const form of forms) form.toggleAttribute(UNSAVED, isUnsaved(form));
    if (unsaved() === undefined) window.removeEventListener('beforeunload', warn);
    else window.addEventListener('beforeunload', warn);
  };

  /** Opens or closes `part`, the others closed, with its row left where it stands in the window. */
  const turn = (part: HTMLDetailsElement, open: boolean): void => {
    const before = part.getBoundingClientRect().top;
    if (open) for (const other of parts) if (other !== part) other.open = false;
    part.open = open;
    const moved = part.getBoundingClientRect().top - before;
    if (moved !== 0) window.scrollBy({ top: moved, behavior: 'instant' });
  };

  /** The line beside Save. The form of the moment to publish at has none: a date is soon chosen again. */
  const noteOf = (form: HTMLFormElement): HTMLElement | null => form.querySelector(NOTE);
  /** What that line says while something is typed, as the server wrote it. */
  const notSaved = forms.map(noteOf).find((note) => note !== null)?.textContent ?? '';
  /** Says beside Save that nothing was sent, or that it is not saved yet. */
  const say = (note: HTMLElement, sent: boolean): void => {
    note.textContent = sent ? notSaved : noAnswer;
    if (sent) note.removeAttribute('role');
    else note.setAttribute('role', 'alert');
  };

  let asked: Asked | undefined;
  const ask = (about: Asked): void => {
    if (sheet.open) return;
    asked = about;
    const part = partOf(about.form);
    const name = part === undefined ? null : document.getElementById(`${part.id}-title`);
    title.textContent = filled(asks, { part: name?.textContent.trim() ?? '' });
    // The part's own button names what saving does: "Schedule" where the moment to publish was typed.
    const own = [...about.form.querySelectorAll<HTMLElement>('button.pk-button')].at(-1);
    does.textContent = own?.textContent.trim() ?? '';
    sheet.showModal();
  };

  /** Where the save that is being sent goes on to. */
  let onward: string | undefined;
  /** The form that goes now, the server having answered. */
  let clear: HTMLFormElement | undefined;
  let probing = false;
  const send = async (
    form: HTMLFormElement,
    note: HTMLElement,
    submitter: HTMLElement | null,
    to: string | undefined,
  ): Promise<void> => {
    // A second press while the first one waits is the same save.
    if (probing) return;
    probing = true;
    const reached = await isReached();
    probing = false;
    say(note, reached);
    if (!reached) {
      note.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      return;
    }
    [clear, onward] = [form, to];
    form.requestSubmit(submitter);
    [clear, onward] = [undefined, undefined];
  };
  const save = (about: Asked): void => {
    onward = about.onward;
    about.form.requestSubmit();
    onward = undefined;
  };

  const drop = ({ form, go, part }: Asked): void => {
    const drawnAsPosted = refused.delete(form);
    form.reset();
    mark();
    if (!drawnAsPosted || part === undefined) {
      go();
      return;
    }
    // The page stays, and holds only what was posted: what is stored is asked of the server. The address is read off
    // the attribute, since a field of the form is called "action" and `form.action` is that field.
    const stored = new URL(form.getAttribute('action') ?? '', location.href);
    stored.searchParams.set('block', part);
    stored.hash = part;
    location.assign(stored);
  };

  sheet.addEventListener('submit', (event) => {
    event.preventDefault();
    const answer = event.submitter instanceof HTMLButtonElement ? event.submitter.value : '';
    if (asked === undefined || answer === '') return;
    sheet.close();
    if (answer === 'yes') save(asked);
    else drop(asked);
  });
  sheet.querySelector('.pk-button--quiet')?.addEventListener('click', () => {
    sheet.close();
  });

  page.addEventListener('input', () => {
    const told = page.querySelector<HTMLElement>(`${NOTE}[role="alert"]`);
    if (told !== null) say(told, true);
    mark();
    if (unsaved() !== undefined) hold();
  });

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const summary = event.target.closest('summary');
    const part = parts.find((each) => each === summary?.parentElement);
    if (part !== undefined) {
      event.preventDefault();
      const open = !part.open;
      const form = open
        ? unsaved()
        : forms.find((each) => partOf(each) === part && isUnsaved(each));
      if (form === undefined) {
        turn(part, open);
        return;
      }
      ask({
        form,
        go: () => {
          turn(part, open);
          summary?.focus({ preventScroll: true });
        },
        onward: open ? `#${part.id}` : undefined,
        part: open ? part.id : '',
      });
      return;
    }

    const link = event.target.closest<HTMLAnchorElement>('a[href]');
    if (link === null || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const lead = leadOf(
      { href: link.href, target: link.target, download: link.hasAttribute('download') },
      location.href,
    );
    if (lead === 'aside') return;
    const within = lead === 'within' ? partAt(link.hash) : undefined;
    // A place on the page that is in sight already, or in no part of it.
    if (lead === 'within' && (within === undefined || within.open)) return;
    const form = unsaved();
    if (form === undefined) {
      if (within !== undefined) turn(within, true);
      return;
    }
    event.preventDefault();
    ask({
      form,
      go: () => {
        link.click();
      },
      onward: lead === 'within' ? link.hash : link.href,
      part: within?.id,
    });
  });

  document.addEventListener('submit', (event) => {
    const { submitter, target: form } = event;
    if (event.defaultPrevented || !(form instanceof HTMLFormElement)) return;
    if ((submitter?.getAttribute('formmethod') ?? form.getAttribute('method')) === 'dialog') return;
    const other = unsaved(form);
    if (other === undefined) {
      const note = form !== clear && forms.includes(form) && isUnsaved(form) ? noteOf(form) : null;
      if (note !== null) {
        event.preventDefault();
        void send(form, note, submitter, onward);
        return;
      }
      window.removeEventListener('beforeunload', warn);
      keepOnward(onward);
      return;
    }
    event.preventDefault();
    ask({
      form: other,
      go: () => {
        form.requestSubmit(submitter);
      },
    });
  });

  window.addEventListener('popstate', () => {
    // A link to a place on the page comes here too, with another address than the one that was held.
    if (isHeld(history.state) || location.href !== heldAt) return;
    heldAt = undefined;
    const form = unsaved();
    if (form === undefined) {
      history.back();
      return;
    }
    // Held again before it is asked: a second press of Back finds the page still there.
    hold();
    ask({
      form,
      go: () => {
        history.go(-2);
      },
    });
  });

  // A place found by the browser's own search, or named by the address, opens its part without a press.
  for (const part of parts) {
    part.addEventListener('toggle', () => {
      if (part.open && unsaved() === undefined) turn(part, true);
    });
  }

  /** What a browser gives back into the fields after a reload, or on the way back, is in sight again. */
  const settle = (): void => {
    mark();
    const typed = partOf(unsaved() ?? null);
    if (typed !== undefined) turn(typed, true);
  };

  const goOn = takeOnward();
  const saved = goOn !== undefined && SAVED.has(new URLSearchParams(location.search).get('done'));
  if (saved && !goOn.startsWith('#')) {
    location.replace(goOn);
    return;
  }
  const first = (saved ? partAt(goOn) : undefined) ?? partAt(location.hash);
  // The server may draw several open, one for each fault of a page that was not published.
  const open = first ?? parts.find((part) => part.open);
  if (open !== undefined) turn(open, true);
  const summary = first?.querySelector('summary');
  if (saved && summary !== null && summary !== undefined) {
    // The line that says it was saved is above, out of sight: whoever listens hears it after the name of the part.
    const said = page.querySelector('[role="status"]');
    if (said !== null) {
      if (said.id === '') said.id = 'leave-said';
      summary.setAttribute('aria-describedby', said.id);
    }
    summary.scrollIntoView({ block: 'start', behavior: 'instant' });
    summary.focus({ preventScroll: true });
  }
  settle();
  window.addEventListener('pageshow', settle);
  // A step put on the history before the person has touched the page is one a browser passes over at Back.
  if (refused.size > 0) document.addEventListener('pointerdown', hold, { once: true });
}
