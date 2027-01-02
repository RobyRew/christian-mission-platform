/**
 * What the page of an email does while somebody writes (docs/slices/P1-22.md, section 3.9): the letter beside the form
 * follows the words, with the same code the server puts it together with (./letter.ts); a chip puts what may be written
 * where the cursor is; a language says how many texts it still lacks; "Add a paragraph" shows the next empty one.
 * ../season-editor/changes.ts holds the bar of the same form.
 */
import { counted, type Forms } from '../panel/said.ts';

import {
  lacking,
  type LetterDefaults,
  type LetterFill,
  letterOf,
  type Piece,
  plainOf,
  wordsIn,
} from './letter.ts';

/** What the page carries for this script, in `data-email`. */
interface EmailWords {
  letters: Readonly<Record<string, { fill: LetterFill; defaults: LetterDefaults }>>;
  chips: Readonly<Record<string, { none: string; forms: Forms }>>;
}

type Field = HTMLInputElement | HTMLTextAreaElement;

/** `pieces` written into `element`, what is filled in marked as the server marks it. */
function write(element: Element | null, pieces: readonly Piece[]): void {
  element?.replaceChildren(
    ...pieces.map(({ text, filled }) => {
      if (!filled) return text;
      const mark = document.createElement('mark');
      mark.textContent = text;
      return mark;
    }),
  );
}

/** Holds the form of one email, its letters and the chips of its languages. */
export function holdEmail(form: HTMLFormElement): void {
  const { letters, chips } = JSON.parse(form.dataset['email'] ?? '{}') as EmailWords;
  const fields = new Map(
    [...form.querySelectorAll<Field>('.em-field input, .em-field textarea')].map(
      (field) => [field.name, field] as const,
    ),
  );
  const given = (name: string): string => fields.get(name)?.value ?? '';

  const drawLetter = (letter: HTMLElement): void => {
    const language = letter.dataset['letter'] ?? '';
    const of = letters[language];
    if (of === undefined) return;
    const drawn = letterOf(wordsIn(language, given, of.defaults), of.fill);
    const at = (part: string): HTMLElement | null => letter.querySelector(`[data-at="${part}"]`);
    write(at('subject'), drawn.subject);
    const preheader = at('preheader');
    write(preheader, drawn.preheader ?? []);
    if (preheader !== null) preheader.hidden = drawn.preheader === undefined;
    write(at('heading'), drawn.heading);
    at('paragraphs')?.replaceChildren(
      ...drawn.paragraphs.map((pieces) => {
        const paragraph = document.createElement('p');
        write(paragraph, pieces);
        return paragraph;
      }),
    );
    write(at('action'), drawn.action ?? []);
    const plain = at('plain');
    if (plain !== null) plain.textContent = plainOf(drawn, of.fill);
  };

  /** Under each translation that is empty while the English text is there: the English one is sent. */
  const drawLacks = (): void => {
    for (const [name, field] of fields) {
      const [part, language] = [name.slice(0, -3), name.slice(-2)];
      const line = document.getElementById(`${field.id}-missing`);
      if (line === null || language === 'en') continue;
      const lacks = given(`${part}.en`).trim() !== '' && field.value.trim() === '';
      line.hidden = !lacks;
      const others = (field.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .filter((id) => id !== '' && id !== line.id);
      const described = [...others, ...(lacks ? [line.id] : [])].join(' ');
      if (described === '') field.removeAttribute('aria-describedby');
      else field.setAttribute('aria-describedby', described);
    }
    for (const [language, words] of Object.entries(chips)) {
      const input = document.querySelector(
        `input[form="${form.id}"][type="radio"][value="${language}"]`,
      );
      const label = input?.closest('label')?.querySelector('span:last-child') ?? null;
      const count = lacking(language, given);
      const text =
        count === 0 ? words.none : counted(words.forms, count, document.documentElement.lang);
      if (label !== null && label.textContent !== text) label.textContent = text;
    }
  };

  const draw = (): void => {
    for (const letter of form.querySelectorAll<HTMLElement>('[data-letter]')) drawLetter(letter);
    drawLacks();
  };

  // The paragraphs nobody has written yet stand behind one button.
  const add = form.querySelector<HTMLButtonElement>('[data-add]');
  const spares = (): HTMLElement[] => [
    ...form.querySelectorAll<HTMLElement>('.em-part[data-spare]'),
  ];
  const foldSpares = (): void => {
    for (const part of spares()) {
      part.hidden = [...part.querySelectorAll<Field>('textarea')].every(
        (field) => field.value.trim() === '',
      );
    }
    if (add !== null) add.hidden = spares().every((part) => !part.hidden);
  };
  add?.addEventListener('click', () => {
    const next = spares().find((part) => part.hidden);
    if (next === undefined) return;
    next.hidden = false;
    add.hidden = spares().every((part) => !part.hidden);
    // The field of the language that is shown: the others are not drawn.
    [...next.querySelectorAll<Field>('textarea')]
      .find((field) => field.offsetParent !== null)
      ?.focus();
  });

  // A chip puts its hole where the cursor was, and leaves the cursor after it. It writes as the keyboard does, so that
  // the browser's own Undo takes it back.
  for (const put of form.querySelectorAll<HTMLElement>('[data-put]')) {
    put.hidden = false;
    const field = document.getElementById(put.dataset['put'] ?? '') as Field | null;
    if (field === null) continue;
    let from = field.value.length;
    let until = from;
    field.addEventListener('blur', () => {
      from = field.selectionStart ?? field.value.length;
      until = field.selectionEnd ?? from;
      // The Tab key selects the whole of a field: a chip adds to it, and never takes its place.
      if (from === 0 && until === field.value.length) from = until;
    });
    for (const button of put.querySelectorAll<HTMLButtonElement>('[data-hole]')) {
      button.addEventListener('click', () => {
        const text = `{${button.dataset['hole'] ?? ''}}`;
        field.focus();
        field.setSelectionRange(
          Math.min(from, field.value.length),
          Math.min(until, field.value.length),
        );
        // `insertText` is what a key does; where a browser has left it out, the value is written instead.
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- nothing else writes into a field and leaves the browser's Undo its step
        if (!document.execCommand('insertText', false, text)) {
          field.setRangeText(text, field.selectionStart ?? 0, field.selectionEnd ?? 0, 'end');
          field.dispatchEvent(new InputEvent('input', { bubbles: true }));
        }
      });
    }
  }

  form.addEventListener('input', draw);
  form.addEventListener('season:undone', () => {
    foldSpares();
    draw();
  });
  foldSpares();
  draw();
}
