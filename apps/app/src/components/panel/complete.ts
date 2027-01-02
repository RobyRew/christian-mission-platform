/**
 * The script of a field that completes (docs/slices/P1-23.md, section 9; Complete.astro): a combobox with a list of
 * answers as WAI-ARIA describes it. The focus stays in the field, the answer that Return takes is named by
 * `aria-activedescendant`, and what is found is said in words.
 *
 * It stands over the page's own field and posts what that one posts. Over a `<select>` it draws a field of its own,
 * takes the select's place on the page and chooses in it, so that a form without this script and one with it send the
 * same name and value; over a plain field it completes the field itself.
 *
 * - Over a select the first answer is the one Return and Tab take, since only an answer can be posted; what is typed
 *   and is none of them is said by the field when the form is sent. Over a plain field nothing is taken unasked: what
 *   is typed is a value too.
 * - A choice ends with the first letter typed after it: what is posted is what the field shows. Escape brings the last
 *   choice back.
 * - Nothing is asked before two letters. A question is asked once the person pauses, one at a time, and the answer to
 *   an older one is dropped. Until the new answer is there, what the older one gave is narrowed by what was typed since.
 * - The row that adds is the last, stands there once the answers are, and is taken by Return or a press, never by Tab.
 * - The words go in the body of a post, in no address.
 */
import { foldText, searchWords } from '@platform/db/search';

import { piecesOf } from '../search/marks.ts';
import { WORDS_FIELD } from '../search/paths.ts';
import { type Answer, LEAST_LETTERS } from './complete-shape.ts';
import { counted, filled, type Forms, wordsOn } from './said.ts';

/** How long after the last letter it asks, and how long it waits for an answer. */
const PAUSE_MS = 250;
const PATIENCE_MS = 10_000;

/** What the field says, in the page's language. */
export interface CompleteWords {
  count: Forms;
  nothing: string;
  noAnswer: string;
  tooMany: string;
  /** The session ended since the page was drawn. */
  ended: string;
  choose: string;
  /** The row that adds; none where nothing can be added. */
  add?: string | undefined;
}

/** A line of the list: an answer, or the row that adds what was typed. */
interface Line extends Answer {
  adds?: boolean;
}

/** Whether an answer holds every word, in its name or in the line under it. */
export function holds(answer: Pick<Answer, 'name' | 'detail'>, words: readonly string[]): boolean {
  const text = foldText(`${answer.name} ${answer.detail ?? ''}`);
  return words.every((word) => text.includes(word));
}

/** The answers that hold the words, those whose name begins with the first of them before the others. */
export function narrowed(answers: readonly Answer[], words: readonly string[]): Answer[] {
  const found = answers.filter((answer) => holds(answer, words));
  const [first = ''] = words;
  const begins = (answer: Answer): boolean => ` ${foldText(answer.name)}`.includes(` ${first}`);
  return [...found.filter(begins), ...found.filter((answer) => !begins(answer))];
}

/** The choices of a select as answers; the empty one, which chooses nothing, is none. */
function choicesOf(select: HTMLSelectElement): Answer[] {
  return [...select.options]
    .filter((option) => option.value !== '' && !option.disabled)
    .map((option) => ({
      value: option.value,
      name: option.text.trim(),
      detail: option.dataset['detail'],
      initials: option.dataset['initials'],
    }));
}

/** The field drawn over a select, which takes its id, its label and what describes it. */
function fieldOver(select: HTMLSelectElement): HTMLInputElement {
  const field = document.createElement('input');
  field.type = 'text';
  field.id = select.id;
  select.removeAttribute('id');
  for (const name of ['aria-describedby', 'aria-invalid', 'aria-label', 'aria-labelledby']) {
    const value = select.getAttribute(name);
    if (value !== null) field.setAttribute(name, value);
  }
  field.required = select.required;
  field.disabled = select.disabled;
  // A field that is not drawn cannot say what it lacks: the one that is drawn asks for the answer.
  select.required = false;
  const held = document.activeElement === select;
  select.before(field);
  select.hidden = true;
  if (held) field.focus();
  return field;
}

let lists = 0;

/** Holds one field with its answers. */
export function holdComplete(root: HTMLElement): void {
  const own = root.querySelector<HTMLInputElement | HTMLSelectElement>(
    '.pk-complete-field > :is(select, input)',
  );
  const pop = root.querySelector<HTMLElement>('[data-complete-pop]');
  const list = root.querySelector<HTMLUListElement>('[data-complete-list]');
  const status = root.querySelector<HTMLElement>('[data-complete-said]');
  if (own === null || pop === null || list === null || status === null) return;
  const says = wordsOn(root) as CompleteWords;
  const { lang } = document.documentElement;
  const source = root.dataset['source'];
  const added = root.querySelector<HTMLInputElement>('[data-complete-added]');
  const icon = root.querySelector<HTMLTemplateElement>('[data-complete-icon]');
  const plus = root.querySelector<HTMLTemplateElement>('[data-complete-plus]');
  const select = own instanceof HTMLSelectElement ? own : undefined;
  const field = own instanceof HTMLSelectElement ? fieldOver(own) : own;

  lists += 1;
  list.id = `pk-complete-${String(lists)}`;
  field.setAttribute('role', 'combobox');
  field.setAttribute('aria-autocomplete', 'list');
  field.setAttribute('aria-controls', list.id);
  field.setAttribute('aria-expanded', 'false');
  field.autocomplete = 'off';
  field.spellcheck = false;
  const { placeholder } = root.dataset;
  if (placeholder !== undefined) field.placeholder = placeholder;

  /** What the field stood for when it was last right: Escape brings it back. */
  let last = { value: own.value, name: field.value, adds: false };
  /** The answers there are to narrow: those of the last question, or every choice of the select. */
  let known: Answer[] = [];
  let lines: Line[] = [];
  let active = -1;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asking: AbortController | undefined;

  const typed = (): string => field.value.trim();
  const isOpen = (): boolean => lines.length > 0;

  /** What is said, drawn in the list's place when `drawn`, else for whoever listens alone. */
  const say = (text: string, drawn = false): void => {
    status.textContent = text;
    status.classList.toggle('pn-hidden', !drawn);
    pop.toggleAttribute('data-open', isOpen() || drawn);
    place();
  };

  /** Under the field, or over it where the window ends first, or the keys of a phone that lie over it begin. */
  const place = (): void => {
    root.classList.remove('pk-complete--up');
    if (!pop.hasAttribute('data-open')) return;
    const at = field.getBoundingClientRect();
    const height = pop.getBoundingClientRect().height;
    const top = visualViewport?.offsetTop ?? 0;
    const bottom = top + (visualViewport?.height ?? innerHeight);
    if (at.bottom + height > bottom && at.top - top > height) {
      root.classList.add('pk-complete--up');
    }
  };

  const mark = (index: number): void => {
    active = index;
    for (const [at, row] of [...list.children].entries()) {
      row.setAttribute('aria-selected', String(at === index));
      if (at === index) row.scrollIntoView({ block: 'nearest' });
    }
    const row = list.children[index];
    if (row === undefined) field.removeAttribute('aria-activedescendant');
    else field.setAttribute('aria-activedescendant', row.id);
  };

  /** One line: the picture, the name with what was typed marked in it, and the line under it. */
  const rowOf = (line: Line, words: readonly string[], index: number): HTMLLIElement => {
    const row = document.createElement('li');
    row.id = `${list.id}-${String(index)}`;
    row.setAttribute('role', 'option');
    row.className = 'pk-complete-row';
    const drawing = line.adds === true ? plus : icon;
    if (line.initials !== undefined || drawing !== null) {
      const face = document.createElement('span');
      face.className = `pk-face${
        line.adds === true ? ' pk-face--none' : line.initials === undefined ? ' pk-face--thing' : ''
      }`;
      face.setAttribute('aria-hidden', 'true');
      if (line.initials === undefined) {
        if (drawing !== null) face.append(drawing.content.cloneNode(true));
      } else face.textContent = line.initials;
      row.append(face);
    }
    const text = document.createElement('span');
    text.className = 'pk-complete-text';
    const name = document.createElement('b');
    if (line.adds === true) name.textContent = line.name;
    else {
      for (const piece of piecesOf(line.name, words)) {
        if (piece.typed) {
          const marked = document.createElement('mark');
          marked.textContent = piece.text;
          name.append(marked);
        } else name.append(piece.text);
      }
    }
    text.append(name);
    if (line.detail !== undefined && line.detail !== '') {
      const detail = document.createElement('small');
      detail.textContent = line.detail;
      text.append(' ', detail);
    }
    row.append(text);
    return row;
  };

  const close = (): void => {
    lines = [];
    active = -1;
    list.replaceChildren();
    list.hidden = true;
    field.setAttribute('aria-expanded', 'false');
    field.removeAttribute('aria-activedescendant');
    say('');
  };

  /** Draws the answers; `settled` once they are the ones of what is typed, and not of what was typed before. */
  const draw = (answers: readonly Answer[], settled: boolean): void => {
    const text = typed();
    // Opened over a choice, the list shows what else there is: nothing was typed to mark in it.
    const words = text === last.name ? [] : searchWords(text);
    lines = [...answers];
    const named = answers.some((answer) => foldText(answer.name) === foldText(text));
    if (says.add !== undefined && settled && text !== '' && !named) {
      lines.push({ value: '', name: filled(says.add, { words: text }), adds: true });
    }
    list.replaceChildren(...lines.map((line, index) => rowOf(line, words, index)));
    list.hidden = !isOpen();
    field.setAttribute('aria-expanded', String(isOpen()));
    mark(isOpen() && select !== undefined ? 0 : -1);
    const none = filled(says.nothing, { words: text });
    if (!isOpen()) say(settled ? none : '', settled);
    // The row that adds is no result: with it alone, whoever listens hears that nothing was found.
    else if (!settled) say('');
    else say(answers.length === 0 ? none : counted(says.count, answers.length, lang));
  };

  /** What the field stands for from here on, in the select and in the field that carries what is new. */
  const stand = (choice: typeof last): void => {
    last = choice;
    if (select !== undefined) {
      const { value, name } = choice;
      if (value !== '' && ![...select.options].some((option) => option.value === value)) {
        select.add(new Option(name, value));
      }
      select.value = value;
    }
    if (added !== null) {
      added.disabled = !choice.adds;
      added.value = choice.adds ? choice.name : '';
    }
    field.value = choice.name;
    field.setCustomValidity('');
  };

  const take = (line: Line): void => {
    clearTimeout(timer);
    asking?.abort();
    if (line.href !== undefined) {
      location.assign(line.href);
      return;
    }
    stand({
      value: line.adds === true ? '' : line.value,
      name: line.adds === true ? typed() : line.name,
      adds: line.adds === true,
    });
    close();
    own.dispatchEvent(new Event('change', { bubbles: true }));
  };

  /** What was typed is no choice yet: nothing is posted for it, and the form says what is missing. */
  const release = (): void => {
    if (added !== null) {
      added.disabled = true;
      added.value = '';
    }
    if (select === undefined) return;
    select.value = '';
    field.setCustomValidity(typed() === '' ? '' : says.choose);
  };

  const ask = async (address: string): Promise<void> => {
    const words = typed();
    asking?.abort();
    const mine = new AbortController();
    asking = mine;
    let failed = says.noAnswer;
    try {
      const response = await fetch(address, {
        method: 'POST',
        body: new URLSearchParams([[WORDS_FIELD, words]]),
        headers: { accept: 'application/json' },
        signal: AbortSignal.any([mine.signal, AbortSignal.timeout(PATIENCE_MS)]),
      });
      if (response.status === 429) failed = says.tooMany;
      else if (response.status === 401) failed = says.ended;
      if (response.redirected || !response.ok) throw new Error('No answers');
      const { answers } = (await response.json()) as { answers: Answer[] };
      if (mine.signal.aborted || typed() !== words) return;
      known = answers;
      draw(answers, true);
    } catch {
      // Dropped for a newer one, or the field was left; else the person hears that no answer came.
      if (mine.signal.aborted || typed() !== words) return;
      close();
      say(failed, true);
    }
  };

  /** Every choice the page itself has, for a field opened without a letter. */
  const all = (): Answer[] => (select === undefined ? [] : choicesOf(select));

  field.addEventListener('input', () => {
    clearTimeout(timer);
    release();
    const words = searchWords(typed());
    if (words.length === 0 || (source !== undefined && foldText(typed()).length < LEAST_LETTERS)) {
      asking?.abort();
      known = [];
      close();
      return;
    }
    if (source === undefined) {
      draw(narrowed(all(), words), true);
      return;
    }
    const still = narrowed(known, words);
    if (still.length > 0) draw(still, false);
    else close();
    timer = setTimeout(() => {
      void ask(source);
    }, PAUSE_MS);
  });

  field.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    const { key } = event;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (!isOpen()) {
        const words = searchWords(typed());
        const chosen = typed() === last.name;
        const answers = chosen || words.length === 0 ? all() : narrowed(known, words);
        if (answers.length === 0) return;
        event.preventDefault();
        draw(answers, false);
        mark(
          Math.max(
            0,
            answers.findIndex((each) => each.value === last.value),
          ),
        );
        return;
      }
      event.preventDefault();
      const step = key === 'ArrowDown' ? 1 : -1;
      const from = active === -1 && step === -1 ? 0 : active;
      mark((from + step + lines.length) % lines.length);
      return;
    }
    const line = lines[active];
    if (key === 'Enter' && event.repeat) {
      // Held down after it took an answer, the key would send the form before the answer was read.
      event.preventDefault();
    } else if (key === 'Enter' && line !== undefined) {
      event.preventDefault();
      take(line);
    } else if (
      key === 'Tab' &&
      line !== undefined &&
      line.adds !== true &&
      line.href === undefined
    ) {
      take(line);
    } else if (key === 'Escape') {
      const drawn = pop.hasAttribute('data-open');
      if (!drawn && (select === undefined || field.value === last.name)) return;
      // The first Escape is the field's own: a sheet it stands in stays open.
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(timer);
      asking?.abort();
      close();
      // What is typed in a plain field is a value of its own, and stays.
      if (select !== undefined) stand(last);
    }
  });

  field.addEventListener('blur', () => {
    clearTimeout(timer);
    asking?.abort();
    const text = foldText(typed());
    if (select === undefined) {
      if (field.value !== last.name) last = { value: field.value, name: field.value, adds: false };
    } else if (text === '') stand({ value: '', name: '', adds: false });
    else if (field.value !== last.name) {
      // A name written out in full is the choice it names, when it names one alone.
      const same = [...known, ...all()].filter(
        (each, index, every) =>
          foldText(each.name) === text &&
          each.href === undefined &&
          every.findIndex((other) => other.value === each.value) === index,
      );
      const [only] = same;
      if (only !== undefined && same.length === 1) take(only);
    }
    close();
  });

  // The press on an answer leaves the focus in the field.
  pop.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });
  list.addEventListener('click', (event) => {
    const row = event.target instanceof Element ? event.target.closest('li') : null;
    const line = row === null ? undefined : lines[[...list.children].indexOf(row)];
    if (line !== undefined) take(line);
  });
  own.form?.addEventListener('reset', () => {
    // The browser puts the fields back after this.
    setTimeout(() => {
      close();
      const name = select === undefined ? field.value : (select.selectedOptions[0]?.text ?? '');
      stand({ value: own.value, name: own.value === '' ? '' : name.trim(), adds: false });
    });
  });

  if (select !== undefined) {
    const [chosen] = select.selectedOptions;
    // What was added in a post that was refused stands in the field again, to be read beside what is wrong with it.
    const again = select.value === '' ? (added?.value.trim() ?? '') : '';
    stand({
      value: select.value,
      name: select.value === '' ? again : (chosen?.text.trim() ?? ''),
      adds: again !== '',
    });
  }
  root.setAttribute('data-complete-held', '');
}

export function startComplete(document: Document): void {
  const held = document.querySelectorAll<HTMLElement>('[data-complete]:not([data-complete-held])');
  for (const root of held) holdComplete(root);
}
