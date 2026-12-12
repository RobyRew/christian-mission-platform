/// <reference lib="dom" />
/**
 * The browser's half of the form engine (docs/slices/P1-11.md, decisions 13 and 27). A page loads it with
 *
 *     <script>import '@platform/forms/client';</script>
 *
 * For each wrapper that `components/FormFields.astro` draws, it reads the definition, the mode and the
 * messages of the page's language from the wrapper's attribute `data-form-payload`, finds the enclosing
 * form, sets `novalidate` on it (decision 30: the engine's check replaces the browser's own, so a date
 * outside its `min` and `max` gets the engine's message and a draft with a half-typed date can be saved),
 * and:
 *
 * - when focus leaves a field, checks the field with `validateAnswer` in `draft` mode, the check the server
 *   runs, and writes or clears the message in the field's message element, which the component draws from
 *   the start with `aria-live="polite"`, so a screen reader says it (decision 28,
 *   docs/plan/05-design.md §6); when the focus leaves by a press of the mouse or a tap, the message waits
 *   for the end of the press, as a message that comes or goes moves what is under it, and a button that
 *   moves between the press and its release gets no click;
 * - on submit, checks every field in the payload's mode; with an error it stops the submit, shows the
 *   messages and moves focus to the first field with an error; without one it disables the form's submit
 *   controls, so a second press sends nothing more while the request is in flight (04 §3), and enables
 *   them again when the page comes back from the back-forward cache;
 * - on load, when the server drew errors (`data-has-errors`), moves focus to the first field with one, or
 *   to the message above the fields (`data-form-error`) when no field has one (decision 29).
 *
 * It imports `validate.ts` and, through it, the definition's types, the limits, `text.ts` and `zod`;
 * nothing of the database or of `@platform/i18n`, whose words reach the browser in the payload. Every
 * message is written through `textContent`, so no text becomes markup.
 */
import type { Question } from './definition.ts';
import { validateAnswer, type AnswerError, type AnswerErrorCode } from './validate.ts';

type Mode = 'draft' | 'submit';

/** What `clientPayload` of `messages.ts` writes; declared here so the script imports nothing of that module. */
interface Payload {
  mode: Mode;
  definition: { questions: Question[] };
  messages: Record<string, Partial<Record<AnswerErrorCode, string> | undefined>>;
}

type Control = HTMLInputElement | HTMLTextAreaElement;

/** One question as drawn in the page. */
interface Field {
  question: Question;
  wrapper: HTMLElement;
  /** The id of the input, from which the hint's and the message's ids are made. */
  id: string;
  /** The inputs that carry the field's value, the hidden input of a stored file included. */
  controls: Control[];
  /** The element that names the message in `aria-describedby`: the input, or a group's `fieldset`. */
  described: HTMLElement;
  /** The message element the component draws for the field (`data-field-error`), or null without one. */
  message: HTMLElement | null;
}

/** Marks a value the script leaves to the server: a file chosen for upload is no stored file's id yet. */
const LEFT_TO_SERVER = Symbol('left to server');

function readPayload(text: string | null): Payload | null {
  if (text === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const candidate = parsed as Partial<Payload>;
  if (
    (candidate.mode !== 'draft' && candidate.mode !== 'submit') ||
    typeof candidate.definition !== 'object' ||
    !Array.isArray(candidate.definition.questions) ||
    typeof candidate.messages !== 'object'
  ) {
    return null;
  }
  return candidate as Payload;
}

function isControl(element: Element): element is Control {
  return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
}

function findFields(root: HTMLElement, payload: Payload): Field[] {
  const wrappers = Array.from(root.querySelectorAll<HTMLElement>('[data-field][data-question]'));
  const fields: Field[] = [];
  for (const question of payload.definition.questions) {
    const wrapper = wrappers.find(
      (element) => element.getAttribute('data-question') === question.key,
    );
    const name = wrapper?.getAttribute('data-field');
    if (wrapper === undefined || name === null || name === undefined) continue;
    const id = name.replaceAll('.', '-');
    const controls = Array.from(wrapper.querySelectorAll('input, textarea'))
      .filter(isControl)
      .filter((control) => control.name === name || control.name === `${name}.file`);
    const fieldset = wrapper.querySelector('fieldset');
    const single = controls.find((control) => control.id === id);
    const described = fieldset ?? single;
    if (described === undefined) continue;
    const message =
      Array.from(wrapper.querySelectorAll<HTMLElement>('[data-field-error]')).find(
        (element) => element.id === `${id}-error`,
      ) ?? null;
    fields.push({ question, wrapper, id, controls, described, message });
  }
  return fields;
}

/** The inputs a person sees and moves through; the hidden input of a stored file is not one. */
function visibleControls(field: Field): Control[] {
  return field.controls.filter(
    (control) => !(control instanceof HTMLInputElement && control.type === 'hidden'),
  );
}

/** The field's current value, as `readAnswers` of `form-data.ts` reads the same inputs on the server. */
function readValue(field: Field): unknown {
  const { question, controls } = field;
  const checked = controls.filter(
    (control): control is HTMLInputElement =>
      control instanceof HTMLInputElement && control.checked,
  );
  switch (question.type) {
    case 'yes_no': {
      const value = checked[0]?.value;
      if (value === 'yes') return true;
      if (value === 'no') return false;
      return value;
    }
    case 'rating':
    case 'single_choice':
      return checked[0]?.value;
    case 'multiple_choice':
      return checked.map((control) => control.value);
    case 'file': {
      const upload = controls.find(
        (control): control is HTMLInputElement =>
          control instanceof HTMLInputElement && control.type === 'file',
      );
      if (upload?.files !== null && upload?.files !== undefined && upload.files.length > 0) {
        return LEFT_TO_SERVER;
      }
      const stored = controls.find(
        (control) => control instanceof HTMLInputElement && control.type === 'hidden',
      );
      return stored?.value;
    }
    default:
      return visibleControls(field)[0]?.value;
  }
}

function check(field: Field, mode: Mode): AnswerError | null {
  const value = readValue(field);
  if (value === LEFT_TO_SERVER) return null;
  return validateAnswer(field.question, value, mode);
}

function describedTokens(element: HTMLElement): string[] {
  return (element.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((token) => token !== '');
}

function setDescribedTokens(element: HTMLElement, tokens: string[]): void {
  if (tokens.length === 0) element.removeAttribute('aria-describedby');
  else element.setAttribute('aria-describedby', tokens.join(' '));
}

/**
 * Writes the message of `error` into the field's message element, or empties it when there is none. The
 * element stays in the page either way, so its live region is there before anything is written into it;
 * `aria-describedby` names it only while it holds a message.
 */
function show(field: Field, error: AnswerError | null, payload: Payload): void {
  const errorId = `${field.id}-error`;
  const tokens = describedTokens(field.described).filter((token) => token !== errorId);

  if (error === null) {
    if (field.message !== null) field.message.textContent = '';
    for (const control of visibleControls(field)) control.removeAttribute('aria-invalid');
    setDescribedTokens(field.described, tokens);
    return;
  }

  const words = payload.messages[field.question.key];
  const text = words?.[error.code] ?? words?.wrong_type ?? error.code;
  for (const control of visibleControls(field)) control.setAttribute('aria-invalid', 'true');
  if (field.message === null) {
    setDescribedTokens(field.described, tokens);
    return;
  }
  field.message.textContent = text;
  setDescribedTokens(field.described, [...tokens, errorId]);
}

/** Moves focus into a field: a group's checked input when there is one, else its first input. */
function focusField(field: Field): void {
  const controls = visibleControls(field);
  const checked = controls.find(
    (control) => control instanceof HTMLInputElement && control.checked,
  );
  (checked ?? controls[0])?.focus();
}

function submitControls(form: HTMLFormElement): (HTMLButtonElement | HTMLInputElement)[] {
  return Array.from(form.elements).filter(
    (element): element is HTMLButtonElement | HTMLInputElement =>
      (element instanceof HTMLButtonElement && element.type === 'submit') ||
      (element instanceof HTMLInputElement &&
        (element.type === 'submit' || element.type === 'image')),
  );
}

function attach(root: HTMLElement): void {
  const payload = readPayload(root.getAttribute('data-form-payload'));
  if (payload === null) return;
  const fields = findFields(root, payload);
  const fieldOf = (target: EventTarget | null): Field | undefined =>
    target instanceof Node ? fields.find((field) => field.wrapper.contains(target)) : undefined;

  /** Whether a press of the mouse, or the one a tap gives, has begun and not ended. */
  let pressing = false;
  /** The fields left during the press, checked once it has ended. */
  const left = new Set<Field>();
  window.addEventListener(
    'mousedown',
    () => {
      pressing = true;
    },
    true,
  );
  const release = (): void => {
    pressing = false;
    // After the click the release gives, and the submit a click may give, which checks every field itself.
    setTimeout(() => {
      for (const field of left) show(field, check(field, 'draft'), payload);
      left.clear();
    }, 0);
  };
  // A drag and a context menu end a press without a release.
  for (const type of ['mouseup', 'dragend', 'contextmenu']) {
    window.addEventListener(type, release, true);
  }

  root.addEventListener('focusout', (event) => {
    const field = fieldOf(event.target);
    if (field === undefined) return;
    // Moving between the radios of one group is not leaving the field.
    if (event.relatedTarget instanceof Node && field.wrapper.contains(event.relatedTarget)) return;
    if (pressing) left.add(field);
    else show(field, check(field, 'draft'), payload);
  });

  // A file input changes without the focus moving on most phones.
  root.addEventListener('change', (event) => {
    if (!(event.target instanceof HTMLInputElement) || event.target.type !== 'file') return;
    const field = fieldOf(event.target);
    if (field !== undefined) show(field, check(field, 'draft'), payload);
  });

  const form = root.closest('form');
  if (form !== null) {
    form.noValidate = true;
    let disabled: (HTMLButtonElement | HTMLInputElement)[] = [];

    form.addEventListener('submit', (event) => {
      left.clear();
      let first: Field | undefined;
      for (const field of fields) {
        const error = check(field, payload.mode);
        show(field, error, payload);
        if (error !== null && first === undefined) first = field;
      }
      if (first !== undefined) {
        event.preventDefault();
        focusField(first);
        return;
      }
      // Disabled after the submit has been handled: a submit control disabled during the event would be
      // left out of the data the form sends, and another listener may still stop the submit.
      setTimeout(() => {
        if (event.defaultPrevented) return;
        disabled = submitControls(form).filter((control) => !control.disabled);
        for (const control of disabled) control.disabled = true;
      }, 0);
    });

    window.addEventListener('pageshow', (event) => {
      if (!event.persisted) return;
      for (const control of disabled) control.disabled = false;
      disabled = [];
    });
  }

  if (root.hasAttribute('data-has-errors')) {
    const first = fields.find((field) =>
      visibleControls(field).some((control) => control.getAttribute('aria-invalid') === 'true'),
    );
    if (first !== undefined) focusField(first);
    else root.querySelector<HTMLElement>('[data-form-error]')?.focus();
  }
}

for (const root of Array.from(
  document.querySelectorAll<HTMLElement>('[data-form-fields][data-form-payload]'),
)) {
  attach(root);
}
