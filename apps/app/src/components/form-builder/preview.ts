/**
 * What the preview says after a check of the answers (docs/slices/P1-11.md, part 2, rulings 44 and 48). Its
 * form sends nothing: a submit checks the answers, and one that passes is stopped here and answered with the
 * sentence that they fit. That sentence speaks of the answers as they were checked, so it goes when one
 * changes.
 */

/** The line the sentence is written in, which carries the sentence in `data-words`. */
export interface ResultLine {
  textContent: string | null;
  readonly dataset: Readonly<Record<string, string | undefined>>;
}

/**
 * Writes `line` after each submit of `form`, and empties it at each change of an answer. It is called after
 * the script of packages/forms has added its own listener, which stops a submit it finds a fault in.
 */
export function tellResult(form: EventTarget, line: ResultLine): void {
  form.addEventListener('submit', (event) => {
    const faulty = event.defaultPrevented;
    event.preventDefault();
    line.textContent = faulty ? '' : (line.dataset['words'] ?? '');
  });
  form.addEventListener('input', () => {
    line.textContent = '';
  });
}
