/**
 * What the name of a file says of the material in it (docs/slices/P1-22.md, 3.8: start with the file; the title is
 * proposed from its name): "A-son-comes-home_ES.pdf" is A son comes home, in Spanish, and goes to the lesson of that
 * title which has no Spanish yet. The server reads a name so when the title was left empty, and the strip's script when a
 * file is chosen, before it is sent. Nothing here reads the file.
 */
import type { ResourceLocale } from '@platform/resources/input';

/** A material a file may go to: its titles, and the languages it has nothing in. */
export interface Taker {
  id: string;
  titles: readonly string[];
  missing: readonly string[];
  /** The number a lesson has in the list. */
  number?: number | undefined;
}

export interface Proposal {
  /** Empty when the name says nothing. */
  title: string;
  locale: ResourceLocale | undefined;
}

/** How the languages are written at the end of a file's name, compared without accents and in small letters. */
const LANGUAGES: Readonly<Record<string, ResourceLocale>> = {
  en: 'en',
  eng: 'en',
  english: 'en',
  engleza: 'en',
  ingles: 'en',
  ro: 'ro',
  ron: 'ro',
  rom: 'ro',
  romanian: 'ro',
  romana: 'ro',
  rumano: 'ro',
  es: 'es',
  esp: 'es',
  spa: 'es',
  spanish: 'es',
  spaniola: 'es',
  espanol: 'es',
};

/** Small letters without accents, with one space between the words. */
export function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * The title and the language a file's name says. A language is the last word, or the first, when others are left beside
 * it; two small letters after a space are a word of the title ("pan en"), and after a dash, a dot or a line below they are
 * a language. The number of a copy ("(1)") and one that only sorts the files ("04 ", "4. ") are left out.
 */
export function proposed(name: string): Proposal {
  const base = name
    .replace(/^.*[\\/]/, '')
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .replace(/\s*\(\d{1,3}\)\s*$/, '')
    .trim();
  let locale: ResourceLocale | undefined;
  let rest = base;
  const last = /^(.+?)([\s._()[\]-]+)([\p{L}]{2,9})[)\]]?$/u.exec(base);
  const first = /^([\p{L}]{2,9})([\s._-]+)(.+)$/u.exec(base);
  const says = (word: string, mark: string): ResourceLocale | undefined =>
    word.length === 2 && word !== word.toUpperCase() && mark.trim() === ''
      ? undefined
      : LANGUAGES[plain(word)];
  if (last !== null) {
    locale = says(last[3] ?? '', last[2] ?? '');
    if (locale !== undefined) rest = last[1] ?? '';
  }
  if (
    locale === undefined &&
    first !== null &&
    (first[1] ?? '') === (first[1] ?? '').toUpperCase()
  ) {
    locale = says(first[1] ?? '', first[2] ?? '');
    if (locale !== undefined) rest = first[3] ?? '';
  }
  // A name without a space has its words parted by dashes, dots or lines below; in one with spaces a dash is its own.
  const words = (/\s/.test(rest) ? rest.replace(/_+/g, ' ') : rest.replace(/[-_.+]+/g, ' '))
    .replace(/^(?:0\d+|\d+(?=[.)_]))[\s.)_-]*(?=\S)/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { title: words.charAt(0).toUpperCase() + words.slice(1), locale };
}

/** A lesson by its number, with or without its title behind it: "lesson 4", "lectia 4 a son comes home". */
const NUMBERED = /^(?:lesson|lectia|lectie|leccion) (\d{1,3})(?: (.+))?$/;

/**
 * The material the title names: one of the same title, or the lesson of the number it says, which has nothing yet in the
 * language when one is known.
 */
export function takerOf(proposal: Proposal, takers: readonly Taker[]): Taker | undefined {
  const title = plain(proposal.title);
  if (title === '') return undefined;
  const free = takers.filter(
    (taker) => proposal.locale === undefined || taker.missing.includes(proposal.locale),
  );
  const of = (name: string): Taker | undefined =>
    free.find((taker) => taker.titles.some((known) => plain(known) === name));
  const [, number, rest] = NUMBERED.exec(title) ?? [];
  return (
    of(title) ??
    (rest === undefined
      ? free.find((taker) => number !== undefined && taker.number === Number(number))
      : of(rest))
  );
}

/** What the two lists of the strip hold: where the file goes, and its language. */
export interface Choice {
  to: string;
  locale: string;
}

/**
 * The two lists for a file. What the person chose in them, or opened the strip for, stays. The rest is what the name of
 * this file says, and where it says nothing what the strip was opened with, so no file keeps the place of the one that
 * was chosen before it.
 */
export function choiceOf(
  proposal: Proposal,
  takers: readonly Taker[],
  opened: Choice,
  chosen: { to?: string | undefined; locale?: string | undefined },
): Choice {
  const to = chosen.to ?? takerOf(proposal, takers)?.id ?? opened.to;
  const missing = takers.find((taker) => taker.id === to)?.missing;
  return { to, locale: chosen.locale ?? proposal.locale ?? missing?.[0] ?? opened.locale };
}
