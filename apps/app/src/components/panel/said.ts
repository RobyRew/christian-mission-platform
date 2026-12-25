/**
 * The words a script of the kit says for itself (docs/slices/P1-23.md, sections 8 and 9). The server writes them into
 * the page in the page's language, with their holes left open, and the script fills those: no message is written in a
 * script, and none is sent that the page does not use.
 */
import type { MessageKey, Translate } from '@platform/i18n';

/** A message in the forms its number takes. */
export interface Forms {
  one: string;
  few: string;
  other: string;
}

/** The three forms of the message `base`, each with its hole for the number still open. */
export function formsOf(t: Translate, base: string): Forms {
  const form = (name: keyof Forms): string => t(`${base}.${name}` as MessageKey);
  return { one: form('one'), few: form('few'), other: form('other') };
}

/** `text` with its holes filled; a hole nobody fills stays as it is. */
export function filled(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(/\{(\w+)\}/g, (hole, name: string) => values[name] ?? hole);
}

/** The form for `count` in `locale`, with the number in it: "1 person", "3 people". */
export function counted(forms: Forms, count: number, locale: string): string {
  const rule = new Intl.PluralRules(locale).select(count);
  const form = rule === 'one' || rule === 'few' ? forms[rule] : forms.other;
  return filled(form, { count: new Intl.NumberFormat(locale).format(count) });
}

/** The words an element of the page carries for its script, as JSON in `data-words`; its component says which. */
export function wordsOn(element: HTMLElement): unknown {
  return JSON.parse(element.dataset['words'] ?? '{}');
}
