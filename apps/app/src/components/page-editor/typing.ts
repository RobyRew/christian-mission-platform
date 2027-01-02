/**
 * The script of the page editor (docs/slices/P1-22.md, 3.8 and repair 8; docs/slices/P1-23.md, section 4). Without it
 * each part has its Save, and every press is a page. With it:
 *
 * - A part is saved a moment after the last key, and at once when its field is left, to the address in the form's
 *   `data-typing` (src/pages/admin/pages/[key]/save.ts). "Saved 09:20" stands at the end of the title, the counts of the
 *   missing texts follow, and so does the page in the frame (./frame.ts). When a save made another number of items than
 *   the fields show, the fields are drawn again as soon as nobody types in them.
 * - A save that is refused says so at the field. Where somebody else changed the same part, the form is posted to the
 *   editor itself, which draws both texts with the choice between them; so it is where the draft was published or thrown
 *   away meanwhile, and the editor says so over the words. With no answer the words stay where they are typed, "Try
 *   again" stands under them, and it is tried again when the connection is back.
 * - An answer that trying again cannot change says what happened: the session ended, with the way to sign in beside the
 *   page; the right was taken away; somebody removed the part.
 * - What cannot be saved by a pause in typing is asked about before it is left (./Leaving.astro): when a link leads
 *   away, when another form is sent, and at Back. Those are the words of a season, which visitors read at once, and a
 *   page that waits for its publishing hour. Closing the tab is asked about by the browser.
 * - A picture is sent as soon as it is chosen, or dropped on its row, and is shown once it is ready.
 */
import { type Forms, counted, filled, wordsOn } from '../panel/said.ts';

import { holdFrame, redrawFrame } from './frame.ts';
import { hourText, ownHours, pageDateLocale, readerZone } from './hours.ts';
import { type FieldState, isReached, isTyped, leadOf } from './leaving.ts';

/** What the script says, in the page's language (./EditorScreen.astro). */
export interface TypingWords {
  saving: string;
  saved: string;
  notSaved: string;
  /** Nothing was saved, and the words are still in the field. */
  stays: string;
  again: string;
  /** The session ended, and where one signs in. */
  ended: string;
  signIn: string;
  /** The person may not write here any more. */
  refused: string;
  /** Somebody took the part out of the page. */
  removed: string;
  noAnswer: string;
  /** The page waits for an hour that a save takes away. */
  waits: string;
  sending: string;
  zone: string;
  texts: Forms;
}

/** What a save answers (src/pages/admin/pages/[key]/save.ts). */
interface Saved {
  expected: number;
  base: string;
  at: string;
  page: Record<'ro' | 'es', number>;
  items: number;
}
interface FieldFault {
  id: string;
  field: string;
  text: string;
}

/** How long after the last key a part is saved, and how often a picture that is being prepared is asked for. */
const PAUSE = 900;
const PREPARED = { every: 2500, times: 12 } as const;
/** What a browser sends after its page is gone holds 64 KiB at most. */
const KEPT_BYTES = 60_000;
/** The step the page put on the history, by its state. */
const HELD = 'typed';

const isHeld = (state: unknown): boolean =>
  typeof state === 'object' && state !== null && HELD in state;

/** What a form would post of its words: the version and the mark of the part are no words. */
export function wordsOf(form: URLSearchParams): string {
  const words = new URLSearchParams(form);
  for (const name of ['expected', 'base', 'keep']) words.delete(name);
  return words.toString();
}

/** What an answer of the save means for the form that asked. */
export type Outcome =
  | { kind: 'saved'; saved: Saved }
  | { kind: 'invalid'; faults: readonly FieldFault[] }
  /** The editor draws the answer itself: two texts to choose from, or the words over a draft that is gone. */
  | { kind: 'drawn' }
  /** Nothing was saved, and the words stay: the page waits for its hour, or what the answer says happened. */
  | { kind: 'waits' | 'ended' | 'refused' | 'removed' | 'kept' };

export function outcomeOf(status: number, body: unknown): Outcome {
  const given = (typeof body === 'object' && body !== null ? body : {}) as {
    saved?: Saved;
    invalid?: FieldFault[];
    clash?: boolean;
    no_draft?: boolean;
    waits?: boolean;
  };
  if (status === 200 && given.saved !== undefined) return { kind: 'saved', saved: given.saved };
  if (status === 422 && given.invalid !== undefined) {
    return { kind: 'invalid', faults: given.invalid };
  }
  if (status === 409 && (given.clash === true || given.no_draft === true)) return { kind: 'drawn' };
  if (status === 409 && given.waits === true) return { kind: 'waits' };
  if (status === 401) return { kind: 'ended' };
  if (status === 403) return { kind: 'refused' };
  if (status === 404) return { kind: 'removed' };
  return { kind: 'kept' };
}

export function startTyping(document: Document): void {
  const root = document.querySelector<HTMLElement>('.wb');
  const panel = root?.querySelector<HTMLElement>('#panel');
  if (root === null || panel === null || panel === undefined) return;
  const says = wordsOn(root) as TypingWords;
  const lang = pageDateLocale(document);
  const zone = readerZone();
  const frame = root.querySelector<HTMLIFrameElement>('.wb-real iframe');
  const stamp = document.querySelector<HTMLElement>('[data-stamp]');
  root.dataset['live'] = '';

  const formNow = (): HTMLFormElement | null =>
    panel.querySelector<HTMLFormElement>('form[data-typing]');
  const savesItself = (form: HTMLFormElement): boolean =>
    (form.dataset['typing'] ?? '') !== '' && form.dataset['waits'] === undefined;
  const sent = (form: HTMLFormElement): URLSearchParams => {
    const post = new URLSearchParams();
    for (const [name, value] of new FormData(form)) {
      if (typeof value === 'string') post.append(name, value);
    }
    return post;
  };

  /** The words of each form as they are stored. */
  const stored = new WeakMap<HTMLFormElement, string>();
  const draw = (form: HTMLFormElement): string => {
    // What a browser puts back into the fields after a reload was typed before it, and is not stored.
    const typed =
      form.hasAttribute('data-unsaved') ||
      ([...form.elements] as unknown as FieldState[]).some(isTyped);
    const words = typed ? '' : wordsOf(sent(form));
    stored.set(form, words);
    return words;
  };
  const isUnsaved = (form: HTMLFormElement | null): form is HTMLFormElement =>
    form !== null && wordsOf(sent(form)) !== (stored.get(form) ?? draw(form));

  // ---- What is said ----

  const told = (form: HTMLFormElement): HTMLElement | null => form.querySelector('[data-told]');
  const tell = (form: HTMLFormElement, text: string, again = false, signIn = false): void => {
    const line = told(form);
    if (line === null) return;
    line.textContent = text;
    if (text === '') line.removeAttribute('role');
    else line.setAttribute('role', 'alert');
    if (!again) return;
    const ways = document.createElement('span');
    ways.className = 'wb-told-ways';
    if (signIn) {
      // In another tab: this page holds the words that are not saved yet.
      const link = document.createElement('a');
      link.href = '/';
      link.target = '_blank';
      link.rel = 'noopener';
      link.className = 'se-button pk-button pk-button--quiet';
      link.textContent = says.signIn;
      ways.append(link);
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'se-button pk-button pk-button--quiet';
    button.textContent = says.again;
    button.addEventListener('click', () => void save());
    ways.append(button);
    line.append(' ', ways);
  };
  const say = (text: string, at?: string): void => {
    if (stamp === null) return;
    stamp.textContent = text;
    if (at === undefined) return;
    const time = document.createElement('time');
    time.dateTime = at;
    time.textContent = hourText(
      new Date(at),
      { shape: 'saved', today: '', yesterday: '' },
      lang,
      zone,
    );
    stamp.append(' ', time);
  };
  const unfault = (form: HTMLFormElement): void => {
    for (const line of form.querySelectorAll('[data-typed-fault]')) {
      const control = form.querySelector(`[aria-describedby~="${line.id}"]`);
      control?.removeAttribute('aria-invalid');
      const others = (control?.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .filter((id) => id !== line.id && id !== '');
      if (others.length === 0) control?.removeAttribute('aria-describedby');
      else control?.setAttribute('aria-describedby', others.join(' '));
      line.remove();
    }
  };
  /** Each fault under its field, in the sentence the server gave; one whose field is not drawn is said at the foot. */
  const fault = (form: HTMLFormElement, faults: readonly FieldFault[]): void => {
    const elsewhere: string[] = [];
    for (const { id, field, text } of faults) {
      const control = id === '' ? null : document.getElementById(id);
      if (control === null || !form.contains(control)) {
        elsewhere.push(field === '' ? text : `${field}: ${text}`);
        continue;
      }
      const line = document.createElement('p');
      line.className = 'se-fault';
      line.id = `${id}-typed-fault`;
      line.dataset['typedFault'] = '';
      line.textContent = text;
      control.setAttribute('aria-invalid', 'true');
      control.setAttribute(
        'aria-describedby',
        `${control.getAttribute('aria-describedby') ?? ''} ${line.id}`.trim(),
      );
      control.after(line);
    }
    tell(form, elsewhere.length === 0 ? '' : elsewhere.join(' '));
  };

  /** What a save changes on the page beside the fields. */
  const follow = (form: HTMLFormElement, saved: Saved): void => {
    for (const field of panel.querySelectorAll<HTMLInputElement>('input[name="expected"]')) {
      field.value = String(saved.expected);
    }
    for (const field of panel.querySelectorAll<HTMLInputElement>('input[name="base"]')) {
      field.value = saved.base;
    }
    const place = document.querySelector<HTMLInputElement>('#place input[name="expected"]');
    if (place !== null) place.value = String(saved.expected);
    for (const drafted of document.querySelectorAll<HTMLElement>('[data-drafted]')) {
      drafted.hidden = false;
    }
    for (const language of ['ro', 'es'] as const) {
      const count = panel.querySelector<HTMLElement>(`[data-missing="${language}"]`);
      if (count === null) continue;
      const lacks = saved.page[language];
      count.hidden = lacks === 0;
      const [digits, words] = count.children;
      if (digits !== undefined) digits.textContent = new Intl.NumberFormat(lang).format(lacks);
      if (words !== undefined) words.textContent = counted(says.texts, lacks, lang);
    }
    const all = saved.page.ro + saved.page.es;
    const line = root.querySelector<HTMLElement>('[data-lacks]');
    if (line !== null) {
      line.hidden = all === 0;
      line.textContent = counted(says.texts, all, lang);
    }
    say(says.saved, saved.at);
    unfault(form);
    tell(form, '');
  };

  /** Draws the fields again as they are stored now. */
  const redraw = async (): Promise<void> => {
    const answer = await fetch(root.dataset['here'] ?? location.href, {
      credentials: 'same-origin',
    });
    if (!answer.ok || isUnsaved(formNow())) return;
    const drawn = new DOMParser()
      .parseFromString(await answer.text(), 'text/html')
      .getElementById('panel');
    if (drawn === null) return;
    // What was open stays open.
    const open = new Set(
      [...panel.querySelectorAll<HTMLDetailsElement>('details[id][open]')].map((each) => each.id),
    );
    panel.replaceChildren(...[...drawn.childNodes].map((node) => document.importNode(node, true)));
    for (const each of panel.querySelectorAll<HTMLDetailsElement>('details[id]')) {
      if (open.has(each.id)) each.open = true;
    }
    ownHours(document);
    const form = formNow();
    if (form !== null) draw(form);
  };
  /** The fields show another number of items than the part has. */
  let outdated = false;
  const catchUp = (): void => {
    if (!outdated || panel.contains(document.activeElement) || isUnsaved(formNow())) return;
    outdated = false;
    void redraw();
  };

  // ---- The save ----

  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<boolean> | undefined;

  const send = async (form: HTMLFormElement): Promise<boolean> => {
    const post = sent(form);
    const words = wordsOf(post);
    const held = form.querySelectorAll('input[type="hidden"][name$=".held"]').length;
    const slow = setTimeout(() => {
      say(says.saving);
    }, PAUSE);
    let outcome: Outcome = { kind: 'kept' };
    try {
      const answer = await fetch(form.dataset['typing'] ?? '', {
        method: 'POST',
        body: post,
        credentials: 'same-origin',
        keepalive: post.toString().length < KEPT_BYTES,
        redirect: 'error',
      });
      outcome = outcomeOf(answer.status, await answer.json().catch(() => undefined));
    } catch {
      // No connection: what is typed stays, and is sent again.
    } finally {
      clearTimeout(slow);
    }
    if (!form.isConnected) return true;
    switch (outcome.kind) {
      case 'saved': {
        form.removeAttribute('data-unsaved');
        stored.set(form, words);
        follow(form, outcome.saved);
        if (frame !== null) void redrawFrame(frame).catch(() => undefined);
        outdated = outcome.saved.items !== held || form.dataset['redraws'] !== undefined;
        delete form.dataset['redraws'];
        catchUp();
        return true;
      }
      case 'drawn':
        // The browser does not ask about a page that is left this way.
        passes = true;
        HTMLFormElement.prototype.submit.call(form);
        return false;
      case 'waits':
        form.dataset['waits'] = '';
        say(says.notSaved);
        tell(form, says.waits);
        return false;
      case 'invalid':
        unfault(form);
        say(says.notSaved);
        fault(form, outcome.faults);
        return false;
      case 'refused':
      case 'removed':
        say(says.notSaved);
        tell(form, says[outcome.kind]);
        return false;
      case 'ended':
        say(says.notSaved);
        tell(form, says.ended, true, true);
        return false;
      case 'kept':
        say(says.notSaved);
        tell(form, says.stays, true);
        return false;
    }
  };

  /** Saves what is typed now; the answer is whether all of it is stored. One save runs at a time. */
  const save = async (): Promise<boolean> => {
    clearTimeout(timer);
    for (;;) {
      const form = formNow();
      if (!isUnsaved(form)) return true;
      if (!savesItself(form)) return false;
      const before = running;
      if (before !== undefined) {
        if (!(await before)) return false;
        continue;
      }
      running = send(form);
      const ended = await running.finally(() => (running = undefined));
      if (!ended) return false;
    }
  };

  // ---- Before it is left ----

  /** The page is left on purpose, and nothing is asked. */
  let passes = false;
  window.addEventListener('beforeunload', (event) => {
    if (!passes && isUnsaved(formNow())) event.preventDefault();
  });
  window.addEventListener('pageshow', () => (passes = false));
  document.addEventListener('visibilitychange', () => {
    const form = formNow();
    if (document.visibilityState === 'hidden' && form !== null && savesItself(form)) void save();
  });
  window.addEventListener('online', () => {
    const form = formNow();
    if (form !== null && savesItself(form)) void save();
  });

  const template = root.querySelector<HTMLTemplateElement>('template[data-leaving]');
  if (template !== null) root.append(template.content);
  const sheet = root.querySelector<HTMLDialogElement>('.pe-leave > dialog');
  // Opened as a modal one, which holds the page behind it out of reach.
  sheet?.removeAttribute('popover');
  const title = sheet?.querySelector<HTMLElement>('.pk-question-title');
  const asks = title?.textContent.trim() ?? '';
  let goes: (() => void) | undefined;
  const ask = (go: () => void): void => {
    if (sheet === null || sheet.open) return;
    goes = go;
    const name = document.getElementById('panel-title')?.textContent.trim() ?? '';
    if (title !== null && title !== undefined) title.textContent = filled(asks, { part: name });
    sheet.showModal();
  };
  sheet?.querySelector('.pk-button--quiet')?.addEventListener('click', () => {
    sheet.close();
  });
  sheet?.addEventListener('submit', (event) => {
    event.preventDefault();
    const answer = event.submitter instanceof HTMLButtonElement ? event.submitter.value : '';
    if (answer === '') return;
    sheet.close();
    const form = formNow();
    if (answer === 'yes') {
      form?.requestSubmit();
      return;
    }
    passes = true;
    goes?.();
  });
  /** Goes on once nothing typed stands in the way. */
  const settle = (go: () => void): void => {
    void (async () => {
      const form = formNow();
      if (!isUnsaved(form) || (savesItself(form) && (await save()))) go();
      else if (!passes) ask(go);
    })();
  };

  /** Back is asked about here: with the first letter the page stands on the history once more. */
  let heldAt = isHeld(history.state) ? location.href : undefined;
  const hold = (): void => {
    if (isHeld(history.state)) return;
    history.scrollRestoration = 'manual';
    history.pushState({ [HELD]: true }, '');
    heldAt = location.href;
  };
  window.addEventListener('popstate', () => {
    if (isHeld(history.state) || location.href !== heldAt) return;
    heldAt = undefined;
    if (!isUnsaved(formNow())) {
      history.back();
      return;
    }
    hold();
    ask(() => {
      history.go(-2);
    });
  });

  // ---- What happens on the page ----

  const typed = (event: Event): void => {
    const form = formNow();
    if (form === null || !(event.target instanceof Element)) return;
    if (!form.contains(event.target)) return;
    if (event.target.matches('[data-redraws]')) form.dataset['redraws'] = '';
    const words = event.target.closest('.pe-words');
    const lacks = words?.querySelector<HTMLElement>('.pe-lacks');
    if (lacks !== null && lacks !== undefined && 'value' in event.target) {
      lacks.hidden = String(event.target.value).trim() !== '';
    }
    clearTimeout(timer);
    if (!isUnsaved(form)) return;
    if (savesItself(form)) timer = setTimeout(() => void save(), PAUSE);
    else hold();
  };
  panel.addEventListener('input', typed);
  panel.addEventListener('change', (event) => {
    typed(event);
    const form = formNow();
    if (isUnsaved(form) && savesItself(form)) void save();
  });
  panel.addEventListener('focusout', () => {
    setTimeout(catchUp);
  });

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || !(event.target instanceof Element)) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest<HTMLAnchorElement>('a[href]');
    if (link === null || !isUnsaved(formNow())) return;
    const { href, target } = link;
    if (
      leadOf({ href, target, download: link.hasAttribute('download') }, location.href) !== 'away'
    ) {
      return;
    }
    event.preventDefault();
    settle(() => {
      location.assign(href);
    });
  });

  /** The form that is sent now, nothing standing in its way any more. */
  let clear: HTMLFormElement | undefined;
  document.addEventListener('submit', (event) => {
    const { submitter, target: form } = event;
    if (event.defaultPrevented || !(form instanceof HTMLFormElement)) return;
    if ((submitter?.getAttribute('formmethod') ?? form.getAttribute('method')) === 'dialog') return;
    const own = formNow();
    // A question about the words themselves carries them (./EditorScreen.astro): nothing is left behind.
    if (form === clear || form.closest('[data-own-words]') !== null || !isUnsaved(own)) {
      passes = true;
      return;
    }
    event.preventDefault();
    const go = (): void => {
      clear = form;
      form.requestSubmit(submitter);
      clear = undefined;
    };
    if (form !== own) {
      settle(go);
      return;
    }
    // Sent without a signal, the post would lead to the browser's own page of a lost connection, and the words be gone.
    void isReached().then((reached) => {
      if (reached) go();
      else tell(form, says.noAnswer);
    });
  });

  // ---- Pictures ----

  panel.addEventListener('change', (event) => {
    if (!(event.target instanceof HTMLInputElement) || event.target.type !== 'file') return;
    const { form, files } = event.target;
    if (form === null || files === null || files.length === 0) return;
    const line = event.target.closest('[data-drop-file]')?.querySelector('[data-says]');
    if (line !== null && line !== undefined) line.textContent = says.sending;
    form.requestSubmit();
  });
  const rowOf = (event: DragEvent): HTMLElement | null =>
    event.target instanceof Element ? event.target.closest<HTMLElement>('[data-drop-file]') : null;
  for (const name of ['dragenter', 'dragover'] as const) {
    panel.addEventListener(name, (event) => {
      const row = rowOf(event);
      if (row === null || event.dataTransfer?.types.includes('Files') !== true) return;
      event.preventDefault();
      row.dataset['over'] = '';
    });
  }
  panel.addEventListener('dragleave', (event) => {
    const row = rowOf(event);
    if (row !== null && !row.contains(event.relatedTarget as Node | null))
      delete row.dataset['over'];
  });
  panel.addEventListener('drop', (event) => {
    const row = rowOf(event);
    const field = row?.querySelector<HTMLInputElement>('input[type="file"]');
    const files = event.dataTransfer?.files;
    if (row === null || field === null || field === undefined || files === undefined) return;
    event.preventDefault();
    delete row.dataset['over'];
    if (files.length === 0) return;
    field.files = files;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  let asked = 0;
  const waiting = setInterval(() => {
    asked += 1;
    if (panel.querySelector('[data-pending]') === null || asked > PREPARED.times) {
      clearInterval(waiting);
      return;
    }
    if (panel.contains(document.activeElement) || isUnsaved(formNow())) return;
    void redraw()
      .then(() => {
        if (panel.querySelector('[data-pending]') === null && frame !== null) {
          return redrawFrame(frame);
        }
        return undefined;
      })
      .catch(() => undefined);
  }, PREPARED.every);

  // ---- The page in the frame ----

  const place = document.querySelector<HTMLFormElement>('#place');
  const held = (): void => {
    if (frame === null) return;
    holdFrame(frame, {
      press: (href) => {
        settle(() => {
          location.assign(href);
        });
      },
      place:
        place === null
          ? undefined
          : (block, beside) => {
              for (const [name, value] of Object.entries({ block, beside })) {
                const field = document.createElement('input');
                [field.type, field.name, field.value] = ['hidden', name, value];
                place.append(field);
              }
              place.requestSubmit();
            },
    });
  };
  frame?.addEventListener('load', held);
  if (frame?.contentDocument?.readyState === 'complete') held();

  // ---- The hour a page goes out, in the zone of whoever types it ----

  const own = document.querySelector<HTMLInputElement>('[data-own-zone]');
  const at = document.querySelector<HTMLInputElement>('input[type="datetime-local"][name="at"]');
  if (own !== null && at !== null && own.value !== zone) {
    // A day that was refused is drawn as it was typed, in the zone it was typed in.
    const given = at.dataset['at'];
    if (given !== undefined) {
      at.value = new Intl.DateTimeFormat('sv-SE', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: zone,
      })
        .format(new Date(given))
        .replace(' ', 'T');
    }
    own.value = zone;
    const line = document.getElementById('schedule-zone');
    if (line !== null) line.textContent = filled(says.zone, { zone });
  }

  const first = formNow();
  if (first !== null && isUnsaved(first) && savesItself(first)) {
    if (!first.hasAttribute('data-unsaved')) void save();
    else if (first.querySelector('[aria-invalid]') === null) {
      // The server drew what was typed after it refused it, for the draft that was gone: one press saves it into a new one.
      say(says.notSaved);
      tell(first, says.stays, true);
    }
  }
  if (location.hash === '#missing') {
    document.getElementById('missing')?.querySelector<HTMLElement>('input, textarea')?.focus();
  }
}
