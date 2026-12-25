/// <reference lib="dom" />
/**
 * The script of the one-page form and of "coming back" (docs/slices/P1-19.md): one module, no library. The
 * pages work without it; it adds
 *
 * - the guardian's section, which comes and goes with the birth date, and a line in the live region for what
 *   appears;
 * - the check of an address, a number, a date or an age when its field is left, never while it is typed;
 * - the ticks of the sections and the "4 of 6" of the bar;
 * - the country of a number typed with its `+`; − and + of an age and the T-shirt sizes that age has; "Remove"
 *   of a child; an optional choice taken back by a second press; the "i" of a field;
 * - the post by `fetch`, the code's card, and the answers of the contract written into the page;
 * - the device's draft, without what `isKept` of ./pure.ts leaves out, and "Clear the form".
 *
 * When a `fetch` fails, its answer is not one of the contract's, or it asks for a page drawn anew
 * (`isRedrawn`), the form posts by itself and the server draws the page. Any other refusal is said here: a
 * second post would try a code that the first has used. Every word is written through `textContent`, so no
 * answer becomes markup.
 */
import { sizeOfAge } from '@platform/apply/options';

import {
  ACTION,
  BIRTH_DAY,
  BIRTH_MONTH,
  BIRTH_YEAR,
  CHALLENGE,
  CODE,
  type OneAnswer,
  type OneFault,
} from '../one.ts';

import {
  besideCode,
  countryOfTyped,
  dayOf,
  digitsOf,
  dropDraft,
  DRAFT_PREFIX,
  type Draft,
  draftOf,
  endsCode,
  isRedrawn,
  isUnderAge,
  isWritten,
  looksLikeEmail,
  looksLikePhone,
  looksLikeReach,
  maskedAddress,
  readDraft,
} from './pure.ts';
import { faultKey, idsOf, inOrder, placeOfFault } from './words.ts';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const CONTROLS = 'input, select, textarea';

/** The answer of a list of several that stands alone (`EXPERIENCE_KINDS`). */
const ALONE = 'none';

function all<T extends Element = HTMLElement>(root: ParentNode, selector: string): T[] {
  return [...root.querySelectorAll<T>(selector)];
}

function controlsOf(root: ParentNode): Control[] {
  return all<Control>(root, CONTROLS);
}

function named(form: HTMLElement, name: string): Control[] {
  return controlsOf(form).filter((control) => control.name === name);
}

function isTicked(control: Control): boolean {
  return control instanceof HTMLInputElement && /^(?:checkbox|radio)$/.test(control.type);
}

function wordsIn(element: HTMLElement, name: string): Record<string, unknown> {
  try {
    return JSON.parse(element.dataset[name] ?? '{}') as Record<string, unknown>;
  } catch {
    return {};
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Whether an element is in the page: not in a closed part, nor in one that waits. */
function isDrawn(element: Element): boolean {
  return element.checkVisibility();
}

// ---------------------------------------------------------------------------------------------------------
// The help of a field
// ---------------------------------------------------------------------------------------------------------

function startHelp(root: HTMLElement): void {
  const set = (button: Element, open: boolean): void => {
    button.setAttribute('aria-expanded', String(open));
    const panel = document.getElementById(button.getAttribute('aria-controls') ?? '');
    panel?.toggleAttribute('data-closed', !open);
  };
  root.addEventListener('click', (event) => {
    const button = (event.target as Element).closest('[data-info]');
    if (button !== null) set(button, button.getAttribute('aria-expanded') !== 'true');
  });
  // A press does not give a button the focus in every browser, so Escape is heard from the whole page.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    for (const button of all(root, '[data-info][aria-expanded="true"]')) {
      set(button, false);
      if (document.activeElement === document.body) button.focus();
    }
  });
}

// ---------------------------------------------------------------------------------------------------------
// The faults
// ---------------------------------------------------------------------------------------------------------

function fieldOf(root: HTMLElement, name: string): HTMLElement | undefined {
  return all(root, '[data-field]').find((field) => field.dataset['field'] === name);
}

/** Writes the fault of a field beside it, or takes it away. */
function setFault(field: HTMLElement, message: string): void {
  const place = all(field, '[data-fault]').at(-1);
  if (place !== undefined) place.textContent = message;
  for (const control of controlsOf(field)) {
    if (message === '') control.removeAttribute('aria-invalid');
    else control.setAttribute('aria-invalid', 'true');
  }
}

/** The words of a fault: the question's own when the season wrote the field, else those of the form. */
function wordsOf(
  field: HTMLElement | undefined,
  words: Record<string, unknown>,
  fault: OneFault,
): string {
  const question = field?.closest<HTMLElement>('[data-question-words]');
  const own = question === null || question === undefined ? {} : wordsIn(question, 'questionWords');
  return text(own[fault.code]) || text(words[faultKey(fault.field, fault.code)]);
}

// ---------------------------------------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------------------------------------

/** The state of one form while it is sent. */
interface Sender {
  form: HTMLFormElement;
  say: (message: string) => void;
  answer: (answer: OneAnswer) => void;
  sending: string;
}

/** Waits for the bot check's token, eight seconds at the most; without its widget there is nothing to wait for. */
async function challenge(form: HTMLFormElement): Promise<void> {
  if (form.querySelector('.cf-turnstile') === null) return;
  for (let tries = 0; tries < 80; tries += 1) {
    if (named(form, CHALLENGE).some((control) => control.value !== '')) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** A token of the bot check answers one post: the widget is asked for another. */
function renewChallenge(): void {
  (window as unknown as { turnstile?: { reset(): void } }).turnstile?.reset();
}

function startSending({ form, say, answer, sending }: Sender): void {
  let busy = false;
  /** The form posts by itself: the server answers with the page. */
  const plain = (action: string): void => {
    const field = document.createElement('input');
    field.type = 'hidden';
    field.name = ACTION;
    field.value = action;
    form.append(field);
    HTMLFormElement.prototype.submit.call(form);
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy) return;
    const button = event.submitter as HTMLButtonElement | null;
    const action = button?.value ?? 'send';
    busy = true;
    form.setAttribute('aria-busy', 'true');
    say(sending);
    // The line a screen reader reads is emptied with the answer: after a refusal it went on saying "Sending…".
    const done = (): void => {
      busy = false;
      form.removeAttribute('aria-busy');
      say('');
    };
    void (async () => {
      let read: OneAnswer | undefined;
      try {
        await challenge(form);
        const body = new FormData(form);
        body.set(ACTION, action);
        const response = await fetch(form.getAttribute('action') ?? location.href, {
          method: 'POST',
          body,
          headers: { Accept: 'application/json' },
          credentials: 'same-origin',
        });
        read = (await response.json()) as OneAnswer;
      } catch {
        read = undefined;
      }
      // Without an answer, or with one that needs a page drawn again, the browser posts the form.
      if (
        read === undefined ||
        typeof read.state !== 'string' ||
        (read.state === 'refused' && isRedrawn(read.reason))
      ) {
        plain(action);
        return;
      }
      renewChallenge();
      done();
      answer(read);
    })();
  });
  // A page shown again from the browser's history is not in the middle of a post.
  window.addEventListener('pageshow', () => {
    busy = false;
    form.removeAttribute('aria-busy');
  });
}

// ---------------------------------------------------------------------------------------------------------
// The code's card
// ---------------------------------------------------------------------------------------------------------

interface CodeCard {
  open(email: string, again: number): void;
  close(): void;
  refuse(why: 'wrong' | 'ended'): void;
}

function startCode(
  form: HTMLFormElement,
  say: (message: string) => void,
  /** What draws the address again; without it the link to another address is followed as a link. */
  onChange: (() => void) | undefined,
): CodeCard | undefined {
  const card = form.querySelector<HTMLElement>('[data-codebox]');
  const input = card?.querySelector<HTMLInputElement>(`input[name="${CODE}"]`);
  const confirm = card?.querySelector<HTMLButtonElement>('[data-code-confirm]');
  const again = card?.querySelector<HTMLButtonElement>('[data-code-again]');
  const field = card?.querySelector<HTMLElement>(`[data-field="${CODE}"]`);
  const news = card?.querySelector<HTMLElement>('[data-code-fresh]');
  if (!card || !input || !confirm || !again || !field || !news) return undefined;
  const boxes = all(card, '.one-digits span, [data-digit]');
  const words = wordsIn(card, 'words');
  let tried = '';
  let timer: ReturnType<typeof setInterval> | undefined;

  /** Counts the seconds down on the button, which is out of use until they have passed. */
  const count = (seconds: number): void => {
    clearInterval(timer);
    const until = Date.now() + seconds * 1000;
    const draw = (): void => {
      const left = Math.ceil((until - Date.now()) / 1000);
      again.disabled = left > 0;
      again.textContent =
        left > 0 ? text(words['againIn']).replace('{seconds}', String(left)) : text(words['again']);
      if (left <= 0) clearInterval(timer);
    };
    draw();
    if (seconds > 0) timer = setInterval(draw, 1000);
  };

  /** Marks the box the next digit goes into, and the last one once the six are there. */
  const mark = (): void => {
    const next = Math.min(input.value.length, boxes.length - 1);
    for (const [at, box] of boxes.entries()) {
      box.toggleAttribute('data-next', at === next);
    }
  };
  /** The sentence about another code, drawn under the boxes: they empty themselves, and a person sees why. */
  const tell = (message: string): void => {
    news.textContent = message;
    news.hidden = message === '';
  };
  mark();

  input.addEventListener('input', () => {
    const digits = digitsOf(input.value);
    if (input.value !== digits) input.value = digits;
    mark();
    if (digits.length < 6) {
      tried = '';
      return;
    }
    if (digits === tried) return;
    tried = digits;
    setFault(field, '');
    form.requestSubmit(confirm);
  });
  // Enter confirms what is typed, whichever button of the form a browser would press for it.
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    form.requestSubmit(confirm);
  });
  // The gap people copy with a code is taken out before it lands in the field.
  input.addEventListener('paste', (event) => {
    const digits = digitsOf(event.clipboardData?.getData('text') ?? '');
    if (digits === '') return;
    event.preventDefault();
    input.value = digits;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  card.querySelector('[data-code-change]')?.addEventListener('click', (event) => {
    if (onChange === undefined) return;
    event.preventDefault();
    onChange();
  });
  if (!card.hidden) count(Number(card.dataset['again'] ?? '0'));

  return {
    open(email, seconds) {
      const fresh = !card.hidden;
      const place = card.querySelector<HTMLElement>('[data-code-email]');
      if (place !== null) {
        place.textContent = place.dataset['masked'] === undefined ? email : maskedAddress(email);
      }
      card.hidden = false;
      input.disabled = false;
      input.value = '';
      tried = '';
      setFault(field, '');
      mark();
      count(seconds);
      tell(fresh ? text(words['fresh']) : '');
      say(fresh ? text(words['fresh']) : (card.querySelector('p')?.textContent ?? ''));
      card.scrollIntoView({ block: 'center' });
      input.focus({ preventScroll: true });
    },
    close() {
      card.hidden = true;
      input.disabled = true;
      input.value = '';
      clearInterval(timer);
    },
    refuse(why) {
      const message = text(words[why]);
      setFault(field, message);
      tell('');
      say(message);
      input.value = '';
      mark();
      input.focus();
      if (why === 'ended') count(0);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// The device's draft
// ---------------------------------------------------------------------------------------------------------

/** The browser's storage, or none where it is refused. */
function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** Takes away every draft past its 14 days, of any season. */
function clean(store: Storage): void {
  for (let index = store.length - 1; index >= 0; index -= 1) {
    const key = store.key(index);
    if (key?.startsWith(DRAFT_PREFIX) !== true) continue;
    if (readDraft(store.getItem(key), Date.now()) === undefined) store.removeItem(key);
  }
}

/** Puts values into the form's controls, a row of a child opened for the ones it holds. */
function fill(form: HTMLFormElement, fields: Record<string, readonly string[]>): void {
  for (const [name, values] of Object.entries(fields)) {
    for (const [index, control] of named(form, name).entries()) {
      if (control instanceof HTMLInputElement && control.type === 'file') continue;
      if (isTicked(control)) (control as HTMLInputElement).checked = values.includes(control.value);
      else control.value = values[index] ?? values[0] ?? '';
      const row = control.closest<HTMLDetailsElement>('details[data-child]');
      if (row !== null && values.some((value) => value !== '')) row.open = true;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------
// The form of an application
// ---------------------------------------------------------------------------------------------------------

export function startForm(form: HTMLFormElement): void {
  const words = wordsIn(form, 'words');
  const faultWords = (words['faults'] ?? {}) as Record<string, unknown>;
  const notices = (words['notices'] ?? {}) as Record<string, unknown>;
  const page = form.closest<HTMLElement>('.one') ?? form;
  const live = form.querySelector('[data-say]');
  const say = (message: string): void => {
    if (live === null) return;
    // The same sentence twice is said twice only when the region was empty in between.
    live.textContent = '';
    setTimeout(() => (live.textContent = message), 60);
  };
  startHelp(form);

  // -- The sections' ticks -------------------------------------------------------------------------------

  /** Whether a number typed without its `+` stands beside a list that names no country. */
  const lacksCountry = (field: HTMLElement): boolean => {
    const number = field.querySelector<HTMLInputElement>('[data-phone-number]')?.value.trim() ?? '';
    if (number === '' || number.startsWith('+')) return false;
    // The emergency contact's is read in the applicant's own country when it has none.
    const own = named(form, 'phoneCountry')[0]?.value ?? '';
    return (field.querySelector('select')?.value ?? '') === '' && own === '';
  };
  const isAnswered = (field: HTMLElement): boolean => {
    const controls = controlsOf(field).filter((control) => control.dataset['aside'] === undefined);
    if (controls.some((control) => control.getAttribute('aria-invalid') === 'true')) return false;
    if (controls.some(isTicked)) return controls.some((each) => (each as HTMLInputElement).checked);
    return controls.every((control) => control.value.trim() !== '') && !lacksCountry(field);
  };
  const count = (): void => {
    let done = 0;
    let total = 0;
    for (const section of all(form, '[data-section]')) {
      const id = section.dataset['section'] ?? '';
      const complete =
        !section.hidden &&
        all(section, '[data-need]')
          .filter((field) => isDrawn(field))
          .every(isAnswered);
      if (!section.hidden) total += 1;
      if (complete) done += 1;
      section.toggleAttribute('data-done', complete);
      for (const mark of all(page, `[data-tick="${id}"], [data-meter="${id}"]`)) {
        mark.hidden = section.hidden;
        mark.toggleAttribute('data-done', complete);
        const word = mark.querySelector<HTMLElement>('[data-done-word]');
        if (word !== null) word.hidden = !complete;
      }
    }
    const progress = form.querySelector<HTMLElement>('[data-progress]');
    const place = progress?.querySelector('[data-progress-words]');
    if (!progress || !place) return;
    progress.hidden = false;
    place.textContent = text(words['progress'])
      .replace('{done}', String(done))
      .replace('{total}', String(total));
  };

  // -- What comes and goes -------------------------------------------------------------------------------

  const birth = (): string | null | undefined => {
    const value = (name: string): string => named(form, name)[0]?.value ?? '';
    return dayOf(value(BIRTH_YEAR), value(BIRTH_MONTH), value(BIRTH_DAY));
  };
  const guardian = form.querySelector<HTMLElement>('#section-guardian');
  /** Out of sight, the section's fields are out of use too, so that nothing of them is posted. */
  const hideGuardian = (hidden: boolean): void => {
    if (guardian === null) return;
    guardian.hidden = hidden;
    const inner = guardian.querySelector('fieldset');
    if (inner !== null) inner.disabled = hidden;
  };
  const setGuardian = (aloud: boolean): void => {
    const starts = form.dataset['starts'];
    const day = birth();
    if (guardian === null || starts === undefined || typeof day !== 'string') return;
    const hidden = !isUnderAge(day, starts);
    if (guardian.hidden === hidden) return;
    hideGuardian(hidden);
    if (aloud) say(text(words[hidden ? 'noGuardian' : 'guardian']));
  };

  /** The code drawn over the list of countries. */
  const setCodes = (): void => {
    for (const list of all<HTMLSelectElement>(form, '[data-phone-country]')) {
      const shown = list.parentElement?.querySelector('[data-phone-code]');
      if (shown) shown.textContent = list.selectedOptions[0]?.dataset['code'] ?? '+';
    }
  };
  /** The country follows a number typed with its `+`. */
  const followNumber = (input: HTMLInputElement): void => {
    const list = input.closest('.one-phone')?.querySelector<HTMLSelectElement>('select');
    if (!list || !input.value.trim().startsWith('+')) return;
    const country = countryOfTyped(input.value, list.value);
    if (country === undefined || country === list.value) return;
    list.value = country;
    setCodes();
  };
  /** Once left, the number stands beside its code and does not say it twice. */
  const tidyNumber = (field: HTMLElement): void => {
    const input = field.querySelector<HTMLInputElement>('[data-phone-number]');
    const code = field.querySelector('select')?.selectedOptions[0]?.dataset['code'];
    if (input && code !== undefined) input.value = besideCode(input.value, code);
  };
  /** The country of residence is the phone's until it is chosen: the most common answer costs no press. */
  const followCountry = (): void => {
    const [phone] = named(form, 'phoneCountry');
    const [home] = named(form, 'country');
    if (home?.value !== '' || phone === undefined || phone.value === '') return;
    home.value = phone.value;
    const field = home.closest<HTMLElement>('[data-field]');
    if (field !== null) setFault(field, '');
  };
  /**
   * The code of a phone nobody has typed into follows: the person's own the country they live in, the emergency
   * contact's the person's own. One that was chosen or stands beside a number stays.
   */
  const followCode = (name: 'phoneCountry' | 'emergency.phoneCountry', country: string): void => {
    const [list] = named(form, name);
    const [number] = named(form, name.replace('Country', ''));
    if (list === undefined || country === '' || list.dataset['chosen'] !== undefined) return;
    if (list.value !== '' && number?.value.trim() !== '') return;
    list.value = country;
    setCodes();
    const field = list.closest<HTMLElement>('[data-field]');
    if (field !== null && number?.value.trim() !== '') check(field);
  };
  const followCodes = (): void => {
    followCode('emergency.phoneCountry', named(form, 'phoneCountry')[0]?.value ?? '');
  };

  /**
   * The T-shirt of a child follows the age: the sizes that age has, the one that holds it chosen, and nothing at
   * all while there is no age or for one under 2. What was chosen stays while the age still has it.
   */
  const fitSizes = (row: HTMLElement): void => {
    const place = row.querySelector<HTMLElement>('[data-sizes]');
    const typed = row.querySelector<HTMLInputElement>('input[type="number"]')?.value.trim() ?? '';
    if (place === null) return;
    const age = /^\d{1,2}$/.test(typed) ? Number(typed) : -1;
    const options = all(place, '.one-choice').map((label) => ({
      label,
      input: label.querySelector('input'),
      fits: age >= Number(label.dataset['from']) && age <= Number(label.dataset['to']),
    }));
    for (const { label, input, fits } of options) {
      label.hidden = !fits;
      if (input !== null && !fits) input.checked = false;
    }
    place.hidden = !options.some(({ fits }) => fits);
    // The size of the age before is not the one of the next; another than that one was pressed, and stays.
    const before = sizeOfAge(Number(place.dataset['age'] ?? age));
    place.dataset['age'] = String(age);
    const chosen = options.find(({ input }) => input?.checked === true)?.input?.value;
    if (chosen !== undefined && chosen !== before) return;
    for (const { input } of options) {
      if (input !== null) input.checked = input.value === sizeOfAge(age);
    }
  };
  const fitAll = (): void => {
    for (const row of all(form, '[data-child]')) fitSizes(row);
  };

  // -- The checks of a field that is left ----------------------------------------------------------------

  const faultOf = (field: HTMLElement): OneFault['code'] | undefined => {
    const name = field.dataset['field'] ?? '';
    const [control] = controlsOf(field).filter((each) => each.dataset['aside'] === undefined);
    const value = control?.value.trim() ?? '';
    switch (field.dataset['check']) {
      case 'email':
        return value === '' || looksLikeEmail(value) ? undefined : 'not_an_email';
      case 'reach':
        return value === '' || looksLikeReach(value) ? undefined : 'wrong_type';
      case 'phone': {
        if (value === '') return undefined;
        const own = named(form, 'phoneCountry')[0]?.value ?? '';
        const listed = field.querySelector('select')?.value ?? '';
        const picked = listed === '' ? own : listed;
        if (lacksCountry(field)) return 'unknown_option';
        if (!looksLikePhone(value, picked)) return 'not_a_phone';
        const mine = named(form, 'phone')[0]?.value.replace(/\D/g, '');
        return name === 'emergency.phone' && mine === value.replace(/\D/g, '')
          ? 'same_phone'
          : undefined;
      }
      case 'date': {
        const day = birth();
        if (day === null) return 'not_a_date';
        return typeof day === 'string' &&
          (day < '1900-01-01' || day > (form.dataset['starts'] ?? '9'))
          ? 'out_of_range'
          : undefined;
      }
      case 'age':
        return value !== '' && !(Number(value) >= 0 && Number(value) <= 17)
          ? 'out_of_range'
          : undefined;
      default:
        return undefined;
    }
  };
  const check = (field: HTMLElement): void => {
    const name = field.dataset['field'] ?? '';
    const code = faultOf(field);
    if (code !== undefined) {
      const message = wordsOf(field, faultWords, { field: name, code });
      setFault(field, message);
      say(`${field.dataset['label'] ?? ''}: ${message}`);
    } else if (name === 'birthDate' && isRefused()) {
      // The birth date the season did not take still stands, and so does the sentence under it.
    } else if (isAnswered(field) || field.querySelector('[aria-invalid="true"]') !== null) {
      // What the server refused stays until something else stands in the field.
      const empty = controlsOf(field).every((each) => !isTicked(each) && each.value.trim() === '');
      if (!empty) setFault(field, '');
    }
    count();
  };
  // A message that comes moves what is under it: a field left by a press is checked once the press is over.
  let pressed = false;
  const waiting = new Set<HTMLElement>();
  document.addEventListener('pointerdown', () => (pressed = true), true);
  for (const end of ['pointerup', 'pointercancel']) {
    document.addEventListener(
      end,
      () => {
        pressed = false;
        setTimeout(() => {
          for (const field of waiting) check(field);
          waiting.clear();
        }, 0);
      },
      true,
    );
  }
  form.addEventListener('focusout', (event) => {
    const field = (event.target as Element).closest<HTMLElement>('[data-field]');
    if (field === null || field.dataset['field'] === CODE) return;
    if (event.relatedTarget instanceof Node && field.contains(event.relatedTarget)) return;
    if (field.dataset['check'] === 'phone') {
      tidyNumber(field);
      if (field.dataset['field'] === 'phone') {
        followCountry();
        followCodes();
      }
    }
    if (pressed) waiting.add(field);
    else check(field);
  });

  // -- The draft -----------------------------------------------------------------------------------------

  const store = form.dataset['keeps'] === undefined ? undefined : storage();
  const key = `${DRAFT_PREFIX}${form.dataset['season'] ?? ''}`;
  const sealed = new Set(
    (form.querySelector<HTMLElement>('[data-questions]')?.dataset['sealed'] ?? '').split(' '),
  );
  // Gone also from the page of someone who was not known when it was written.
  const forget = (): void => {
    dropDraft(storage(), form.dataset['season'] ?? '');
  };
  let sentAway = false;
  let writing: ReturnType<typeof setTimeout> | undefined;
  /** The birth date the season did not take: for as long as it stands, this device keeps nothing either. */
  let refused: string | null | undefined;
  const isRefused = (): boolean => refused !== undefined && birth() === refused;
  const refuseBirth = (): void => {
    refused = birth();
    clearTimeout(writing);
    forget();
  };
  const write = (): void => {
    clearTimeout(writing);
    if (store === undefined || sentAway) return;
    if (isRefused()) return;
    const draft: Draft = draftOf(new FormData(form), sealed, Date.now());
    try {
      if (Object.keys(draft.fields).length === 0) forget();
      else store.setItem(key, JSON.stringify(draft));
    } catch {
      // A full or refused storage keeps no draft, and the form goes on without one.
    }
  };
  const later = (): void => {
    clearTimeout(writing);
    writing = setTimeout(write, 400);
  };
  window.addEventListener('pagehide', () => {
    if (writing !== undefined) write();
  });

  /** What each group of one answer holds, so that a press on the chosen one is told from a first press. */
  const held = new Map<string, string>();
  const refresh = (): void => {
    setGuardian(false);
    fitAll();
    setCodes();
    held.clear();
    for (const input of all<HTMLInputElement>(form, 'input[type="radio"]:checked')) {
      held.set(input.name, input.value);
    }
    count();
  };
  if (form.dataset['refused'] !== undefined) refuseBirth();
  if (store !== undefined) {
    clean(store);
    const draft = readDraft(store.getItem(key), Date.now());
    if (draft !== undefined && form.dataset['typed'] === undefined) fill(form, draft.fields);
    const line = form.querySelector<HTMLElement>('[data-device]');
    if (line !== null) line.hidden = false;
  }

  // "Clear the form", and for as long as nothing else is typed, its undoing.
  const clear = form.querySelector<HTMLButtonElement>('[data-clear]');
  let before: Record<string, string[]> | undefined;
  clear?.addEventListener('click', () => {
    if (before !== undefined) {
      fill(form, before);
      before = undefined;
      clear.textContent = text(words['clear']);
      write();
      refresh();
      return;
    }
    before = {};
    for (const [name, value] of new FormData(form)) {
      if (typeof value === 'string') before[name] = [...(before[name] ?? []), value];
    }
    form.reset();
    // A page the server drew again holds what was typed as its defaults, which a reset goes back to.
    if (form.dataset['typed'] !== undefined) {
      for (const control of controlsOf(form)) {
        if (control.type === 'hidden') continue;
        if (isTicked(control)) (control as HTMLInputElement).checked = false;
        else control.value = control.dataset['preset'] ?? '';
      }
    }
    for (const list of all<HTMLSelectElement>(form, '[data-chosen]')) delete list.dataset['chosen'];
    for (const row of all<HTMLDetailsElement>(form, 'details[data-child]')) row.open = false;
    for (const field of all(form, '[data-field]')) setFault(field, '');
    if (typeof birth() !== 'string') hideGuardian(true);
    clearTimeout(writing);
    forget();
    clear.textContent = text(words['undo']);
    say(text(words['cleared']));
    refresh();
  });

  // -- What a press or a letter changes --------------------------------------------------------------------

  form.addEventListener('input', (event) => {
    const { target } = event;
    if (!(target instanceof HTMLElement) || (target as Control).name === CODE) return;
    if (before !== undefined && clear) {
      before = undefined;
      clear.textContent = text(words['clear']);
    }
    if (target.dataset['phoneNumber'] !== undefined) followNumber(target as HTMLInputElement);
    if (/^dependents\.\d+\.age$/.test((target as Control).name)) {
      const row = target.closest<HTMLElement>('[data-child]');
      if (row !== null) fitSizes(row);
    }
    later();
    count();
  });
  form.addEventListener('change', (event) => {
    const { target } = event;
    if (!(target instanceof HTMLElement)) return;
    const field = target.closest<HTMLElement>('[data-field]');
    if (field?.dataset['field'] === 'birthDate') setGuardian(true);
    if (target.dataset['phoneCountry'] !== undefined) {
      target.dataset['chosen'] = '';
      setCodes();
      followCodes();
    }
    if ((target as Control).name === 'country') {
      followCode('phoneCountry', (target as Control).value);
      followCodes();
    }
    if (target instanceof HTMLInputElement && isTicked(target) && target.checked) {
      if (target.type === 'radio') held.set(target.name, target.value);
      // "Not yet" stands alone: beside another answer it says nothing, and the server would pass it over.
      if (target.type === 'checkbox') {
        for (const other of named(form, target.name)) {
          if (other === target || !(other instanceof HTMLInputElement)) continue;
          if ((other.value === ALONE) !== (target.value === ALONE)) other.checked = false;
        }
      }
    }
    if (target.dataset['opens'] !== undefined && (target as HTMLInputElement).checked) {
      say(text(words['opened']));
    }
    if (field && isTicked(target as Control)) setFault(field, '');
    count();
  });

  // A press on the chosen one of an optional answer takes it back: a radio button has no other way out.
  form.addEventListener('click', (event) => {
    const { target } = event;
    if (!(target instanceof HTMLInputElement) || target.type !== 'radio') return;
    const field = target.closest<HTMLElement>('[data-field]');
    if (field === null || field.dataset['need'] !== undefined) return;
    if (held.get(target.name) !== target.value) return;
    target.checked = false;
    held.delete(target.name);
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
  });

  /** The rows are named by their place, which one taken away changes. */
  const renumber = (): void => {
    for (const [index, row] of all(form, '[data-child]').entries()) {
      const number = String(index + 1);
      row.dataset['child'] = number;
      const title = row.querySelector('h3');
      if (title !== null) title.textContent = text(words['child']).replace('{number}', number);
    }
  };
  form.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>(
      '[data-step], [data-remove]',
    );
    if (button === null) return;
    const row = button.closest<HTMLElement>('[data-child]');
    if (button.dataset['step'] !== undefined) {
      const input = button.parentElement?.querySelector('input');
      if (!input) return;
      const from =
        input.value === '' ? (button.dataset['step'] === '1' ? -1 : 1) : Number(input.value);
      const next = Math.min(17, Math.max(0, from + Number(button.dataset['step'])));
      input.value = String(next);
      const field = input.closest<HTMLElement>('[data-field]');
      if (field !== null) setFault(field, '');
      say(String(next));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (row instanceof HTMLDetailsElement) {
      for (const control of controlsOf(row)) {
        if (isTicked(control)) (control as HTMLInputElement).checked = false;
        else control.value = '';
      }
      row.open = false;
      // The rows stand in the order they were filled: the emptied one goes last, where the next is added.
      row.parentElement?.append(row);
      const removed = row.dataset['child'] ?? '';
      renumber();
      fitSizes(row);
      say(text(words['removed']).replace('{number}', removed));
      // Of the rows still closed the sheet draws the first alone, which may not be the one that was emptied.
      form.querySelector<HTMLElement>('details[data-child]:not([open]) > summary')?.focus();
      later();
      count();
    }
  });
  // A row that was opened takes the focus at its name.
  for (const row of all<HTMLDetailsElement>(form, 'details[data-child]')) {
    row.querySelector('summary')?.addEventListener('click', () => {
      if (row.open) return;
      setTimeout(() => row.querySelector('input')?.focus(), 0);
    });
  }

  // -- The answers of a post -------------------------------------------------------------------------------

  const answers = form.querySelector<HTMLElement>('[data-answers]');
  const summary = form.querySelector<HTMLElement>('[data-summary]');
  const notice = form.querySelector<HTMLElement>('[data-notice]');
  const contact = notice?.querySelector<HTMLElement>('[data-contact]') ?? null;

  const showAnswers = (): void => {
    if (answers === null) return;
    answers.hidden = false;
    if (answers instanceof HTMLDetailsElement) answers.open = true;
  };
  const code = startCode(form, say, () => {
    code?.close();
    showAnswers();
    const email = form.querySelector<HTMLInputElement>(`#${idsOf('email').id}`);
    email?.focus();
    email?.select();
  });
  const showNotice = (message: string): void => {
    if (notice === null) return;
    const place = notice.querySelector('p') ?? notice;
    place.textContent = message;
    notice.hidden = false;
    notice.scrollIntoView({ block: 'center' });
    notice.focus({ preventScroll: true });
  };
  /** `young` is the server's sentence for a birth date it refused: this page may name an age of before. */
  const showFaults = (errors: readonly OneFault[], young?: string): void => {
    code?.close();
    showAnswers();
    for (const field of all(form, '[data-field]')) setFault(field, '');
    const list = summary?.querySelector('ul');
    list?.replaceChildren();
    const seen = new Set<string>();
    let title = text(words['summary']);
    for (const fault of inOrder(errors.map(placeOfFault))) {
      const name = fault.field;
      if (seen.has(name)) continue;
      seen.add(name);
      const field = fieldOf(form, name) ?? fieldOf(form, `q.${name}`);
      const refusedAge = fault.code === 'too_young';
      const message = (refusedAge ? young : undefined) ?? wordsOf(field, faultWords, fault);
      // Nothing is missing then, so the sentence itself heads the summary.
      if (refusedAge) title = message;
      if (field !== undefined) {
        setFault(field, message);
        for (
          let part = field.closest('details');
          part !== null;
          part = part.parentElement?.closest('details') ?? null
        ) {
          part.open = true;
        }
      }
      const link = document.createElement('a');
      const first = field === undefined ? undefined : controlsOf(field)[0];
      link.href = `#${first?.id ?? 'one-givenName'}`;
      const row = field?.closest<HTMLElement>('[data-child]')?.querySelector('h3')?.textContent;
      const label = field?.dataset['label'] ?? message;
      link.textContent = [row, label].filter(Boolean).join(': ');
      const item = document.createElement('li');
      item.append(link);
      list?.append(item);
    }
    if (summary !== null) {
      const heading = summary.querySelector('h2');
      if (heading !== null) heading.textContent = title;
      summary.hidden = false;
      summary.scrollIntoView({ block: 'start' });
      heading?.focus({ preventScroll: true });
    }
    count();
  };
  // A link of the summary leads to the control itself, below nothing that floats.
  summary?.addEventListener('click', (event) => {
    const link = (event.target as Element).closest('a');
    const control = link === null ? null : document.getElementById(link.hash.slice(1));
    if (control === null) return;
    event.preventDefault();
    (control.closest('[data-field]') ?? control).scrollIntoView({ block: 'center' });
    control.focus({ preventScroll: true });
  });

  startSending({
    form,
    say,
    sending: text(words['sending']),
    answer(answer) {
      if (notice !== null) notice.hidden = true;
      if (summary !== null && answer.state !== 'faults') summary.hidden = true;
      switch (answer.state) {
        case 'faults':
          if (answer.errors.some((fault) => fault.code === 'too_young')) refuseBirth();
          showFaults(answer.errors, answer.young);
          break;
        case 'code':
          if (answers !== null) answers.hidden = true;
          code?.open(answer.email, answer.again);
          break;
        case 'code-fault':
          code?.refuse(answer.code);
          break;
        case 'sent':
        case 'exists':
          sentAway = true;
          forget();
          location.assign(answer.path);
          break;
        case 'closed':
        case 'limited':
        case 'unavailable':
          if (contact !== null) contact.hidden = true;
          showNotice(text(notices[answer.state]));
          break;
        case 'refused':
          if (endsCode(answer.reason)) {
            code?.close();
            showAnswers();
          }
          if (contact !== null) contact.hidden = !isWritten(answer.reason);
          showNotice(text(notices[answer.reason]) || text(notices['failed']));
          break;
      }
    },
  });

  refresh();
  if (summary?.hidden === false) summary.querySelector('h2')?.focus();
}

// ---------------------------------------------------------------------------------------------------------
// What was sent
// ---------------------------------------------------------------------------------------------------------

/** The page of an application: this device keeps no draft of a form that was sent, whichever way it went. */
export function startSent(season: string): void {
  dropDraft(storage(), season);
}

// ---------------------------------------------------------------------------------------------------------
// Coming back
// ---------------------------------------------------------------------------------------------------------

export function startEnter(form: HTMLFormElement): void {
  const words = wordsIn(form, 'words');
  const live = form.querySelector('[data-say]');
  const say = (message: string): void => {
    if (live !== null) live.textContent = message;
  };
  const ask = form.querySelector<HTMLElement>('[data-ask]');
  const notice = form.querySelector<HTMLElement>('[data-notice]');
  const email = fieldOf(form, 'email');
  const input = email?.querySelector('input');
  startHelp(form);
  /**
   * One of the two cards is drawn. Out of sight the button of the first is out of use too: it is the first of the
   * form, which Enter presses, and it asked for another code and ended the one just typed. Its address stays in
   * the post.
   */
  const showAsk = (shown: boolean): void => {
    if (ask === null) return;
    ask.hidden = !shown;
    for (const button of all<HTMLButtonElement>(ask, 'button[type="submit"]')) {
      button.disabled = !shown;
    }
  };
  // The card the server draws for a sent code holds no field for the address, which is on the page the link leads to.
  const askAgain = (): void => {
    code?.close();
    showAsk(true);
    input?.focus();
    input?.select();
  };
  const code = startCode(form, say, ask === null ? undefined : askAgain);
  const showNotice = (message: string): void => {
    if (notice === null) return;
    notice.textContent = message;
    notice.hidden = false;
    notice.focus();
  };
  startSending({
    form,
    say,
    sending: text(words['sending']),
    answer(answer) {
      if (notice !== null) notice.hidden = true;
      if (email !== undefined) setFault(email, '');
      switch (answer.state) {
        case 'faults': {
          const [fault] = answer.errors;
          if (email === undefined || fault === undefined) break;
          setFault(email, text(words[fault.code]) || text(words['not_an_email']));
          input?.focus();
          break;
        }
        case 'code':
          showAsk(false);
          code?.open(answer.email, answer.again);
          break;
        case 'code-fault':
          code?.refuse(answer.code);
          break;
        case 'sent':
        case 'exists':
          location.assign(answer.path);
          break;
        case 'closed':
        case 'limited':
        case 'unavailable':
          showNotice(text(words[answer.state]));
          break;
        case 'refused':
          if (ask !== null && endsCode(answer.reason)) {
            code?.close();
            showAsk(true);
          }
          showNotice(text(words[answer.reason]) || text(words['failed']));
          break;
      }
    },
  });
}
