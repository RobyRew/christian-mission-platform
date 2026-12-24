import type { Locale } from '@platform/i18n';

/**
 * The two answers of a question the server draws (docs/panel.md, `Question`). The first post of an action that
 * asks carries no answer, and the page draws the question with everything that was posted; the buttons of the
 * question post the same fields again with `confirm`: `yes` does it, `no` draws the form as it was typed.
 */
export type Answer = 'ask' | 'yes' | 'no';

/** The answer a post carries; anything but the two words of the buttons is the first press, which asks. */
export function answerOf(form: { get(name: string): unknown }): Answer {
  const given = form.get('confirm');
  return given === 'yes' || given === 'no' ? given : 'ask';
}

/** A field a question posts again as it came. */
export type Kept = readonly [name: string, value: string];

/** The fields of a post for its question, in their order, without those the question draws itself. */
export function keptFields(form: URLSearchParams, drawn: readonly string[] = []): Kept[] {
  return [...form].filter(([name]) => name !== 'confirm' && !drawn.includes(name));
}

/** The most names a sentence or an open list of a question holds. */
export const NAMES = 5;

/** The people a line of a question is about: by name, or by their number when they are more than `NAMES`. */
export function whoText(locale: Locale, names: readonly string[]): string {
  return names.length > NAMES
    ? new Intl.NumberFormat(locale).format(names.length)
    : new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);
}
