/**
 * The words the pages of the people directory and of the churches draw the same way (docs/slices/P2-01.md):
 * the line after an action (`?done=` and `?error=`), the kind and the state of a person, a season's name.
 */
import type { PersonSource, PersonState } from '@platform/apply/people/directory';
import { PEOPLE_ERROR_REASONS, type PeopleErrorReason } from '@platform/apply/people/errors';
import { siteDateLocale } from '@platform/content/dates';
import { type Locale, type MessageKey, plural, type Translate } from '@platform/i18n';

/** The actions a page names in `?done=`. */
const DONE = {
  people: ['merge', 'mergeAlumni', 'suspend', 'suspendPerson', 'reinstate'],
  churches: ['add', 'rename', 'merge'],
} as const;

export type WordsOf = keyof typeof DONE;

function isReason(value: string): value is PeopleErrorReason {
  return (PEOPLE_ERROR_REASONS as readonly string[]).includes(value);
}

/** The sentence of a refusal on the pages of `of`. */
export function refusedText(t: Translate, of: WordsOf, reason: PeopleErrorReason): string {
  return t(`${of}.refused.${reason}`);
}

/** The line of `?done=<action>` or `?error=<reason>` of an address, or nothing for a value it does not name. */
export function outcomeLine(
  t: Translate,
  of: WordsOf,
  url: URL,
): { tone: 'done' | 'refused'; text: string } | undefined {
  const done = url.searchParams.get('done');
  const actions: readonly string[] = DONE[of];
  if (done !== null && actions.includes(done)) {
    return { tone: 'done', text: t(`${of}.done.${done}` as MessageKey) };
  }
  const error = url.searchParams.get('error');
  if (error !== null && isReason(error))
    return { tone: 'refused', text: refusedText(t, of, error) };
  return undefined;
}

/** The name of a kind of person. */
export function sourceName(t: Translate, source: PersonSource): string {
  return t(`people.source.${source}`);
}

/** The name of a state of the list. */
export function stateName(t: Translate, state: PersonState): string {
  return t(`people.state.${state}`);
}

/** In how many seasons a person took part, in words: "1 season", "3 seasons". */
export function seasonsText(t: Translate, locale: Locale, count: number): string {
  return t(plural(locale, 'people.seasons.count', count), {
    count: new Intl.NumberFormat(locale).format(count),
  });
}

/** A name kept per language (a season's, a region's) in the page's language, else in English. */
export function nameIn(name: Record<string, string>, locale: Locale): string {
  return name[locale] ?? name['en'] ?? '';
}

const SIZES = {
  xs: 'apply.option.tshirtSizes.xs',
  s: 'apply.option.tshirtSizes.s',
  m: 'apply.option.tshirtSizes.m',
  l: 'apply.option.tshirtSizes.l',
  xl: 'apply.option.tshirtSizes.xl',
  xxl: 'apply.option.tshirtSizes.xxl',
  xxxl: 'apply.option.tshirtSizes.xxxl',
} as const satisfies Record<string, MessageKey>;

const FITS = {
  fitted: 'apply.option.tshirtFits.fitted',
  straight: 'apply.option.tshirtFits.straight',
} as const satisfies Record<string, MessageKey>;

/** A T-shirt's size and cut in the words of the form, as an application's record has them: "Size L, straight". */
export function tshirtText(
  t: Translate,
  size: string | null,
  fit: string | null,
): string | undefined {
  if (size === null || !Object.hasOwn(SIZES, size)) return undefined;
  const sized = t(SIZES[size as keyof typeof SIZES]);
  if (fit === null || !Object.hasOwn(FITS, fit)) return sized;
  return `${sized}, ${t(FITS[fit as keyof typeof FITS]).toLocaleLowerCase()}`;
}

/** A full name as the pages write it. */
export function fullName(person: { givenName: string; familyName: string }): string {
  return `${person.givenName} ${person.familyName}`;
}

/** A day of the database (`YYYY-MM-DD`) written in the page's language. */
export function dayText(locale: Locale, day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  if (year === undefined || month === undefined || date === undefined) return day;
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, date)));
}
