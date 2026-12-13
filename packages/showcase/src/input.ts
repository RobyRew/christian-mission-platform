/**
 * What a person types for a testimonial or a picture of the gallery, read into values
 * (docs/slices/P2-09.md). Each reader takes the raw texts of a form and gives typed values or throws
 * `ShowcaseError('invalid')` with the fields at fault. The limits are the ones the checks of
 * 0040_showcase.sql hold, counted in code points as the database counts.
 */
import { normalId } from '@platform/core/access/scopes';
import { charCount, normaliseText } from '@platform/forms/text';

import { ShowcaseError } from './errors.ts';

/** The languages of a text; English is the base. */
export const LANGUAGES = ['en', 'ro', 'es'] as const;
export type Language = (typeof LANGUAGES)[number];

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);
}

/** Words in one to three of the languages. */
export type Words = Partial<Record<Language, string>>;

/** The longest first name, testimonial, place, alternative text and caption, in code points. */
export const NAME_MOST = 40;
export const QUOTE_MOST = 220;
export const PLACE_MOST = 40;
export const ALT_MOST = 160;
export const CAPTION_MOST = 200;

/** The states of a testimonial, in the order the panel's tabs show them. */
export const STATUSES = ['pending', 'published', 'declined', 'withdrawn'] as const;
export type Status = (typeof STATUSES)[number];

export function isStatus(value: unknown): value is Status {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value);
}

/** Who gave a consent, and how staff recorded it (a participant's own is `online`). */
export const GIVERS = ['self', 'guardian'] as const;
export type Giver = (typeof GIVERS)[number];
export const STAFF_MEANS = ['in_writing', 'spoken'] as const;
export type Means = (typeof STAFF_MEANS)[number] | 'online';

/** The sources of the gallery, in the order its filter shows them. */
export const SOURCES = ['upload', 'instagram', 'facebook'] as const;
export type Source = (typeof SOURCES)[number];

export function isSource(value: unknown): value is Source {
  return typeof value === 'string' && (SOURCES as readonly string[]).includes(value);
}

type Read = (field: string) => unknown;

/**
 * A typed text, normalised as every typed text is (no control character, no markup) and on one line: the
 * line breaks a text box lets a person type become spaces. `null` for an empty one, `undefined` for one that
 * does not pass.
 */
export function typed(value: unknown, most: number): string | null | undefined {
  const flat = (typeof value === 'string' ? value : '').replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ');
  const normalised = normaliseText(flat, false);
  if ('error' in normalised) return undefined;
  const { text } = normalised;
  if (text === '') return null;
  return charCount(text) > most ? undefined : text;
}

/**
 * Words from the fields `<name>.en`, `.ro`, `.es`: `null` when all three are empty, `undefined` when one does
 * not pass, or when `english` and a translation is given without the English.
 */
export function wordsOf(
  read: Read,
  name: string,
  most: number,
  english: boolean,
): Words | null | undefined {
  const words: Words = {};
  for (const language of LANGUAGES) {
    const text = typed(read(`${name}.${language}`), most);
    if (text === undefined) return undefined;
    if (text !== null) words[language] = text;
  }
  if (Object.keys(words).length === 0) return null;
  if (english && words.en === undefined) return undefined;
  return words;
}

/** The version a form carries in `expected`: a whole number from 1, or `stale`. */
export function readVersion(value: unknown): number {
  const text = typeof value === 'string' ? value : '';
  if (!/^[1-9][0-9]{0,9}$/.test(text)) throw new ShowcaseError('stale');
  const version = Number(text);
  if (version > 2_147_483_647) throw new ShowcaseError('stale');
  return version;
}

/** A season's id from a field: `null` when empty, `undefined` when it is no id. */
function seasonOf(value: unknown): string | null | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') return null;
  return normalId(text);
}

/** What a participant sends of their testimonial (POR-08): one text, in the language they write. */
export interface OwnValues {
  name: string;
  /** The words, in `locale`. */
  text: string;
  locale: Language;
  place: string | null;
}

/**
 * A participant's form: `name`, `quote`, `locale`, `place`, and `consent` ticked (`yes`); the consent is the
 * condition of sending, so a form without it is `invalid` on `consent`.
 */
export function readOwn(read: Read): OwnValues {
  const faults: string[] = [];
  const name = typed(read('name'), NAME_MOST);
  const text = typed(read('quote'), QUOTE_MOST);
  const locale = read('locale');
  const place = typed(read('place'), PLACE_MOST);
  if (name === null || name === undefined) faults.push('name');
  if (text === null || text === undefined) faults.push('quote');
  if (!isLanguage(locale)) faults.push('locale');
  if (place === undefined) faults.push('place');
  if (read('consent') !== 'yes') faults.push('consent');
  if (
    faults.length > 0 ||
    name === null ||
    name === undefined ||
    text === null ||
    text === undefined ||
    !isLanguage(locale) ||
    place === undefined
  ) {
    throw new ShowcaseError('invalid', faults);
  }
  return { name, text, locale, place };
}

/** What staff type of a testimonial: its words in each language they give, the original one among them. */
export interface TestimonialValues {
  name: string;
  quote: Words;
  originalLocale: Language;
  place: Words | null;
  season: string | null;
}

/** A testimonial's form in the panel: `name`, `quote.*`, `originalLocale`, `place.*`, `season`. */
export function readTestimonial(read: Read): TestimonialValues {
  const faults: string[] = [];
  const name = typed(read('name'), NAME_MOST);
  const quote = wordsOf(read, 'quote', QUOTE_MOST, false);
  const original = read('originalLocale');
  const place = wordsOf(read, 'place', PLACE_MOST, false);
  const season = seasonOf(read('season'));
  if (name === null || name === undefined) faults.push('name');
  if (quote === null || quote === undefined) faults.push('quote');
  if (!isLanguage(original)) faults.push('originalLocale');
  else if (quote !== null && quote !== undefined && quote[original] === undefined) {
    faults.push('quote');
  }
  if (place === undefined) faults.push('place');
  if (season === undefined) faults.push('season');
  if (
    faults.length > 0 ||
    name === null ||
    name === undefined ||
    quote === null ||
    quote === undefined ||
    !isLanguage(original) ||
    place === undefined ||
    season === undefined
  ) {
    throw new ShowcaseError('invalid', faults);
  }
  return { name, quote, originalLocale: original, place, season };
}

/** A consent staff record: who gave it and how. */
export interface ConsentValues {
  givenBy: Giver;
  means: Means;
}

/** The consent's form: `givenBy` and `means` of the lists above. */
export function readConsent(read: Read): ConsentValues {
  const givenBy = read('givenBy');
  const means = read('means');
  const faults: string[] = [];
  const giver = GIVERS.find((each) => each === givenBy);
  const how = STAFF_MEANS.find((each) => each === means);
  if (giver === undefined) faults.push('givenBy');
  if (how === undefined) faults.push('means');
  if (giver === undefined || how === undefined) throw new ShowcaseError('invalid', faults);
  return { givenBy: giver, means: how };
}

/** What staff type of a picture of the gallery. */
export interface GalleryValues {
  alt: Words | null;
  caption: Words | null;
  season: string | null;
}

/** A picture's form: `alt.*`, `caption.*` (English first, as the gallery's texts are), `season`. */
export function readGallery(read: Read): GalleryValues {
  const faults: string[] = [];
  const alt = wordsOf(read, 'alt', ALT_MOST, true);
  const caption = wordsOf(read, 'caption', CAPTION_MOST, true);
  const season = seasonOf(read('season'));
  if (alt === undefined) faults.push('alt');
  if (caption === undefined) faults.push('caption');
  if (season === undefined) faults.push('season');
  if (alt === undefined || caption === undefined || season === undefined) {
    throw new ShowcaseError('invalid', faults);
  }
  return { alt, caption, season };
}

/** The text of `words` in `locale`, else English, else the first one there is. */
export function wordsIn(words: Words, locale: Language): { text: string; lang: Language } {
  const own = words[locale];
  if (own !== undefined) return { text: own, lang: locale };
  if (words.en !== undefined) return { text: words.en, lang: 'en' };
  const first = LANGUAGES.find((language) => words[language] !== undefined) ?? 'en';
  return { text: words[first] ?? '', lang: first };
}
