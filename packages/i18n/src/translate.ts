/**
 * The words of the interfaces by key (I18N-01): a text in the visitor's language, or the English one when
 * that language has none for the key.
 */
import { type Locale } from './locales.ts';
import { en, type MessageKey } from './messages/en.ts';
import { es } from './messages/es.ts';
import { ro } from './messages/ro.ts';

export type { MessageKey };

/** Each language's texts. A language may lack a key; English never does. */
export const MESSAGES: Record<Locale, Partial<Record<MessageKey, string>>> = { en, ro, es };

/** The names of the holes a text has, as `{name}`. */
export function holesOf(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort();
}

/** The text for a key, with its holes filled from `values`. A hole without a value is left as written. */
export function translate(
  locale: Locale,
  key: MessageKey,
  values: Readonly<Record<string, string>> = {},
): string {
  const text = MESSAGES[locale][key] ?? en[key];
  return text.replace(/\{(\w+)\}/g, (hole, name: string) => values[name] ?? hole);
}

export type Translate = (key: MessageKey, values?: Readonly<Record<string, string>>) => string;

/** `translate` for one language. */
export function translator(locale: Locale): Translate {
  return (key, values) => translate(locale, key, values);
}
