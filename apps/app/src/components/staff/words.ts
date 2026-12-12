/**
 * The words the staff screens draw the same way (docs/slices/P1-04.md, ruling 29): the season editor of
 * P1-01 under the messages `season.*`, the page editor of P1-04 under `content.*`, the resources of P1-08
 * under `resources.admin.*`, the inbox of P1-09 under `inbox.*`. What differs between them is the prefix of
 * their messages, and the routes whose refusals come back as `?error=<route>.<code>`; each is a parameter
 * here. A text in three languages and an instant are written one way on every screen.
 */
import { type Locale, type MessageKey, MESSAGES, type Translate } from '@platform/i18n';

/** The prefix of an editor's messages. */
export type EditorPrefix = 'season' | 'content' | 'resources.admin' | 'inbox' | 'questions';

/** The three languages of a translated text, in the order the forms draw them. */
export const LANGUAGES = ['en', 'ro', 'es'] as const;

/** Whether `key` is a key of the messages, so that a code read from a request or a row may name one. */
export function isMessageKey(key: string): key is MessageKey {
  return Object.hasOwn(MESSAGES.en, key);
}

/** The name of one of the three languages, in the page's language, from the editor's messages. */
export function languageLabel(t: Translate, prefix: EditorPrefix, locale: Locale): string {
  return t(`${prefix}.language.${locale}`);
}

/**
 * The sentence of a fault beside a field: `<prefix>.fault.<code>`, or the editor's sentence for a field to
 * check when the messages do not name the code.
 */
export function faultText(t: Translate, prefix: EditorPrefix, code: string): string {
  const key = `${prefix}.fault.${code}`;
  return isMessageKey(key) ? t(key) : t(`${prefix}.fault.invalid`);
}

/**
 * The line of `?done=<action>`: `<prefix>.done.<action>`, or nothing for an action the messages do not
 * name (P1-01 ruling 26, P1-04 ruling 32).
 */
export function doneLine(
  t: Translate,
  prefix: EditorPrefix,
  done: string | null,
): string | undefined {
  if (done === null) return undefined;
  const key = `${prefix}.done.${done}`;
  return isMessageKey(key) ? t(key) : undefined;
}

/**
 * The line of `?error=<route>.<code>`: `<prefix>.error.<code>` for a route of `sources`, or nothing for a
 * value of any other form or a code the messages do not name.
 */
export function errorLine(
  t: Translate,
  prefix: EditorPrefix,
  sources: ReadonlySet<string>,
  error: string | null,
): string | undefined {
  if (error === null) return undefined;
  const dot = error.indexOf('.');
  if (dot <= 0 || !sources.has(error.slice(0, dot))) return undefined;
  const key = `${prefix}.error.${error.slice(dot + 1)}`;
  return isMessageKey(key) ? t(key) : undefined;
}

/** A text in the three languages, in the page's language, or in English when it has none there. */
export function textIn(text: { en: string; ro?: string; es?: string }, locale: Locale): string {
  return text[locale] ?? text.en;
}

/**
 * An instant written in the page's language, in UTC with the zone named: the organisation has none. The
 * parts are named one by one, since `Intl` takes no `timeZoneName` beside `dateStyle` and `timeStyle`.
 */
export function utcText(locale: Locale, at: Date): string {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  }).format(at);
}
