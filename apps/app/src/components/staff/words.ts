/**
 * The words the staff screens draw the same way (docs/slices/P1-04.md, ruling 29): the season editor of
 * P1-01 under the messages `season.*`, the page editor of P1-04 under `content.*`, the resources of P1-08
 * under `resources.admin.*`, the inbox of P1-09 under `inbox.*`. What differs between them is the prefix of
 * their messages, and the routes whose refusals come back as `?error=<route>.<code>`; each is a parameter
 * here. A text in three languages and an instant are written one way on every screen.
 */
import { siteDateLocale } from '@platform/content/dates';
import { type Locale, type MessageKey, MESSAGES, type Translate, translator } from '@platform/i18n';

import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';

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

/** The name of a language inside a sentence: Romanian and Spanish write it with a small letter there. */
export function languageInText(locale: Locale, language: Locale): string {
  return new Intl.DisplayNames([locale], { type: 'language' }).of(language) ?? language;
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

/** The organisation's time zone, as the seasons have it unless they name another. */
export const ORGANISATION_ZONE = DEFAULT_TIME_ZONE;

/** The calendar day of `at` in `zone`, as `YYYY-MM-DD`. */
function dayIn(at: Date, zone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: zone,
  }).format(at);
}

/** The hour and the minutes, on a clock of 24 hours in every language. */
const CLOCK = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const;

/** The date of `at`: the day and the month, and the year when it is not this one. */
function dateText(locale: Locale, at: Date, zone: string, now: Date): string {
  const sameYear = dayIn(at, zone).slice(0, 4) === dayIn(now, zone).slice(0, 4);
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    ...(sameYear ? {} : { year: 'numeric' }),
    month: 'short',
    day: 'numeric',
    timeZone: zone,
  }).format(at);
}

/** The hour and the minutes alone: "09:20". */
export function clockText(locale: Locale, at: Date, zone: string = ORGANISATION_ZONE): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), { ...CLOCK, timeZone: zone }).format(at);
}

/**
 * An instant inside a sentence ("Saved 2 Dec, 09:20", "Publicată pe 2 dec., 09:20"), in the season's or the
 * organisation's time zone and without its name, which every line used to carry; the year only when it is
 * another one. It never says "today": the sentences of the three languages put "on", "pe" and "el" before
 * it. An instant that stands alone is written by `whenText`, or by When.astro, which adds the whole of it.
 */
export function utcText(
  locale: Locale,
  at: Date,
  zone: string = ORGANISATION_ZONE,
  now: Date = new Date(),
): string {
  return `${dateText(locale, at, zone, now)}, ${clockText(locale, at, zone)}`;
}

/** An instant after a word such as "Saved": the clock alone for today, and with its date for an earlier day. */
export function savedText(
  locale: Locale,
  at: Date,
  zone: string = ORGANISATION_ZONE,
  now: Date = new Date(),
): string {
  return dayIn(at, zone) === dayIn(now, zone)
    ? clockText(locale, at, zone)
    : utcText(locale, at, zone, now);
}

/**
 * An instant that stands alone, such as a cell or the end of a row: "Today, 09:20", "Yesterday, 18:05",
 * "2 Dec, 09:20", and "2 Dec 2025, 09:20" in another year, in `zone`.
 */
export function whenText(
  locale: Locale,
  at: Date,
  zone: string = ORGANISATION_ZONE,
  now: Date = new Date(),
): string {
  const day = dayIn(at, zone);
  const today = dayIn(now, zone);
  const yesterday = new Date(`${today}T12:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const t = translator(locale);
  const time = clockText(locale, at, zone);
  if (day === today) return t('panel.when.today', { time });
  if (day === yesterday.toISOString().slice(0, 10)) return t('panel.when.yesterday', { time });
  return utcText(locale, at, zone, now);
}

/** The whole of an instant, its zone named: the title of the element that shows a short form of it. */
export function fullText(locale: Locale, at: Date, zone: string = ORGANISATION_ZONE): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    ...CLOCK,
    second: '2-digit',
    timeZone: zone,
    timeZoneName: 'short',
  }).format(at);
}
