/**
 * An automatic email as the person will read it (docs/slices/P1-22.md, section 3.9), put together from the words of
 * the form: by the server for the page as it is drawn, and by ./editor.ts while somebody types, from the same code. No
 * import here reaches the catalogue or the store, so that the script stays small; test/email-letter.test.ts holds every
 * letter to what `renderPreview` of packages/email writes for it.
 *
 * What is filled in stands apart from the words around it (`filled`), so that whoever writes sees what changes from one
 * person to the next.
 */

/** The holes a subject and the line under it may name (`SUBJECT_HOLES`), and how long their value may be there. */
const SUBJECT_HOLES: readonly string[] = ['organisation', 'season'];
const SUBJECT_LONGEST = 80;
const HOLE = /\{(\w+)\}/g;

/** The most paragraphs a key's words hold (`email_template`'s check). */
export const MOST_PARAGRAPHS = 8;

/** A run of text, and whether it is a value filled in. */
export interface Piece {
  text: string;
  filled: boolean;
}

/** The words of one language before anything is filled in, each part that has none taken from English. */
export interface LetterWords {
  subject: string;
  preheader?: string;
  heading: string;
  paragraphs: string[];
  action?: string;
}

/** What a letter is filled with, in the language of the letter. */
export interface LetterFill {
  organisation: string;
  /** The value of each hole. */
  holes: Readonly<Record<string, string>>;
  /** Paragraphs that are no words of the template: the text of an announcement, the days a season promises. */
  after: readonly string[];
  /** The line at the foot. */
  foot: string;
  /** Where the button leads, for the plain text. */
  href: string;
}

/** The words that stand whatever the form says: a shared subject, and those of a part left empty in all languages. */
export interface LetterDefaults {
  /** The subject and the line under it are the platform's own (`sharedSubject`), and the form has neither. */
  shared: boolean;
  subject: string;
  preheader?: string | undefined;
  /** Absent for an email without a button. */
  action?: string | undefined;
}

/** A letter, ready to be drawn. */
export interface Letter {
  subject: Piece[];
  preheader?: Piece[];
  heading: Piece[];
  paragraphs: Piece[][];
  action?: Piece[];
}

/**
 * The words of `language` as the store reads them (`overrideTexts` of packages/email): a part without a text in it takes
 * the English one, a paragraph empty in every language is none, a label left out is the platform's.
 */
export function wordsIn(
  language: string,
  given: (name: string) => string,
  defaults: LetterDefaults,
): LetterWords {
  const text = (part: string): string =>
    [`${part}.${language}`, `${part}.en`]
      // A text is kept on one line (`oneLine` of ../staff/form.ts).
      .map((name) =>
        given(name)
          .replace(/\r\n?|\n/g, ' ')
          .trim(),
      )
      .find((each) => each !== '') ?? '';
  const holds = (part: string): boolean =>
    ['en', 'ro', 'es'].some((each) => given(`${part}.${each}`).trim() !== '');
  const preheader = defaults.shared
    ? defaults.preheader
    : holds('preheader')
      ? text('preheader')
      : undefined;
  return {
    subject: defaults.shared || !holds('subject') ? defaults.subject : text('subject'),
    ...(preheader === undefined ? {} : { preheader }),
    heading: text('heading'),
    paragraphs: Array.from({ length: MOST_PARAGRAPHS }, (_, index) => `paragraphs.${String(index)}`)
      .filter(holds)
      .map(text),
    ...(defaults.action === undefined
      ? {}
      : { action: holds('action') ? text('action') : defaults.action }),
  };
}

/** `text` cut at its holes, each that has a value filled with it; one without stands as it was written. */
export function piecesOf(text: string, value: (hole: string) => string | undefined): Piece[] {
  const pieces: Piece[] = [];
  let at = 0;
  for (const found of text.matchAll(HOLE)) {
    const filled = value(found[1] ?? '');
    if (filled === undefined) continue;
    if (found.index > at) pieces.push({ text: text.slice(at, found.index), filled: false });
    pieces.push({ text: filled, filled: true });
    at = found.index + found[0].length;
  }
  if (at < text.length) pieces.push({ text: text.slice(at), filled: false });
  return pieces;
}

function shortened(value: string): string {
  const points = Array.from(value);
  return points.length <= SUBJECT_LONGEST
    ? value
    : `${points.slice(0, SUBJECT_LONGEST - 1).join('')}…`;
}

/** The letter of `words`, filled. */
export function letterOf(words: LetterWords, fill: LetterFill): Letter {
  const { holes } = fill;
  const value = (hole: string): string | undefined =>
    Object.hasOwn(holes, hole) ? holes[hole] : undefined;
  const body = (text: string): Piece[] => piecesOf(text, value);
  const line = (text: string): Piece[] =>
    piecesOf(text, (hole) => {
      const given = SUBJECT_HOLES.includes(hole) ? value(hole) : undefined;
      return given === undefined ? undefined : shortened(given);
    });
  return {
    subject: line(words.subject),
    ...(words.preheader === undefined ? {} : { preheader: line(words.preheader) }),
    heading: body(words.heading),
    paragraphs: [
      ...words.paragraphs.map(body),
      ...fill.after.map((text) => [{ text, filled: true }]),
    ],
    ...(words.action === undefined ? {} : { action: body(words.action) }),
  };
}

/** The text of `pieces`, without the marks. */
export const textOf = (pieces: readonly Piece[]): string => pieces.map(({ text }) => text).join('');

/** The letter as plain text, the part a mail program without HTML shows (`renderLayout` of packages/email). */
export function plainOf(letter: Letter, fill: LetterFill): string {
  return `${[
    fill.organisation,
    textOf(letter.heading),
    ...letter.paragraphs.map(textOf),
    ...(letter.action === undefined ? [] : [`${textOf(letter.action)}\n${fill.href}`]),
    fill.foot,
  ].join('\n\n')}\n`;
}

/** How many parts of the form have an English text and none in `language`. */
export function lacking(language: string, given: (name: string) => string): number {
  const parts = [
    'subject',
    'preheader',
    'heading',
    'action',
    ...Array.from({ length: MOST_PARAGRAPHS }, (_, index) => `paragraphs.${String(index)}`),
  ];
  return parts.filter(
    (part) => given(`${part}.en`).trim() !== '' && given(`${part}.${language}`).trim() === '',
  ).length;
}
