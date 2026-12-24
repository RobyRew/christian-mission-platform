/**
 * When a step happens, as the page editor asks for it: a day of the season, a day of the calendar, or a few
 * words. The library holds one text in three languages (`StepItem.date` of @platform/content/blocks), so each
 * choice is a way of writing that text, and a stored text is read back into the choice that writes exactly it.
 * A text no choice writes, among them one that lacks a language, is the words themselves: a page that goes
 * through the editor unchanged is stored as it was.
 */
import { siteDateLocale } from '@platform/content/dates';
import type { Translated } from '@platform/forms/definition';
import type { Locale } from '@platform/i18n';

import { LANGUAGES } from '../staff/words.ts';

/** The choices, in the order they are drawn. */
export const WHENS = ['none', 'closes', 'training', 'start', 'day', 'words'] as const;
export type When = (typeof WHENS)[number];

/** What a day of the season writes: its variable, so that the step follows the season the site shows. */
const SEASON_DAYS: Readonly<Record<'closes' | 'training' | 'start', Required<Translated>>> = {
  closes: {
    en: 'Until {season.registration_closes}',
    ro: 'Până pe {season.registration_closes}',
    es: 'Hasta el {season.registration_closes}',
  },
  training: {
    en: '{season.training_day}',
    ro: '{season.training_day}',
    es: '{season.training_day}',
  },
  start: { en: '{season.start}', ro: '{season.start}', es: '{season.start}' },
};

export function isWhen(value: string): value is When {
  return (WHENS as readonly string[]).includes(value);
}

const longDay = (locale: Locale): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat(siteDateLocale(locale), { dateStyle: 'long', timeZone: 'UTC' });

/** How the site writes a season's days, made once: a stored text is compared with every month's. */
const LONG_DAY = { en: longDay('en'), ro: longDay('ro'), es: longDay('es') };

/** The calendar day `YYYY-MM-DD` at midnight UTC, or nothing for a text that is none. */
function dayAt(day: string): Date | undefined {
  if (!/^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/u.test(day)) return undefined;
  const at = new Date(`${day}T00:00:00.000Z`);
  // A day such as 31 April is refused by one engine and rolled into May by another.
  return Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day ? undefined : at;
}

/** A calendar day in words, in the three languages, as the site writes a season's days. */
export function dayWords(day: string): Required<Translated> | undefined {
  const at = dayAt(day);
  if (at === undefined) return undefined;
  return { en: LONG_DAY.en.format(at), ro: LONG_DAY.ro.format(at), es: LONG_DAY.es.format(at) };
}

function sameWords(a: Partial<Translated>, b: Translated): boolean {
  return LANGUAGES.every((language) => a[language] === b[language]);
}

/** The day whose words `text` is, in all three languages. */
function dayOfWords(text: Partial<Translated>): string | undefined {
  const written = /^([0-9]{1,2}) \p{L}+ ([1-9][0-9]{3})$/u.exec(text.en ?? '');
  const [, date = '', year = ''] = written ?? [];
  if (written === null) return undefined;
  for (let month = 1; month <= 12; month += 1) {
    const day = `${year}-${String(month).padStart(2, '0')}-${date.padStart(2, '0')}`;
    const words = dayWords(day);
    if (words !== undefined && sameWords(text, words)) return day;
  }
  return undefined;
}

/** The choice that writes the stored text, and its day when it is one of the calendar. */
export function whenOf(text: Partial<Translated> | undefined): { when: When; day: string } {
  if (text === undefined) return { when: 'none', day: '' };
  for (const when of ['closes', 'training', 'start'] as const) {
    if (sameWords(text, SEASON_DAYS[when])) return { when, day: '' };
  }
  const day = dayOfWords(text);
  return day === undefined ? { when: 'words', day: '' } : { when: 'day', day };
}

/**
 * The text a posted choice writes: `text`, which is none for "no day", or the field at fault and its code. The
 * words are left for the library to check.
 */
export function whenText(
  when: string,
  day: string,
  words: Translated,
): { text: Translated | undefined } | { at: 'kind' | 'day'; fault: string } {
  if (!isWhen(when)) return { at: 'kind', fault: 'format' };
  switch (when) {
    case 'none':
      return { text: undefined };
    case 'words':
      return { text: words };
    case 'day': {
      if (day === '') return { at: 'day', fault: 'blank' };
      const text = dayWords(day);
      return text === undefined ? { at: 'day', fault: 'format' } : { text };
    }
    default:
      return { text: SEASON_DAYS[when] };
  }
}
