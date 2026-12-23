/**
 * The overrides of templates (docs/slices/P1-14.md, decisions 6 to 8 and "The pieces", store.ts): rows of
 * `email_template`, the organisation's (no season) or a season's, each holding every part of a key's words
 * in English and, where written, Romanian and Spanish. Every statement is raw SQL with bound values, run on
 * the client the caller gives, inside its `withContext`.
 *
 * Who may save an override (`seasons.manage`, decision 8) is the route's guard; this module checks the
 * words, the key's flags and the version the editor read.
 *
 * It also holds how a text's holes are filled and how a message's words are laid out, which `render.ts`
 * uses: the checks here and the rendering there count a subject and measure the HTML the same way.
 */
import type { Queryable } from '@platform/db/context';
import type { Translated } from '@platform/forms/definition';
import { charCount, normaliseText } from '@platform/forms/text';
import { holesOf, type Locale, LOCALES, MESSAGES, type MessageKey } from '@platform/i18n';

import { EmailError } from '../errors.ts';
import { type LayoutInput, renderLayout } from '../layout.ts';
import { TEMPLATES, type TemplateEntry, type TemplateKey, wordsOf } from './catalogue.ts';

export interface Override {
  key: TemplateKey;
  seasonId: string | null;
  /**
   * Absent for a key whose entry has `sharedSubject` (the six `application.*` keys, whose rows hold a
   * null subject and preheader), and for a row written with none: the code's subject applies.
   */
  subject?: Translated;
  preheader?: Translated;
  heading: Translated;
  paragraphs: Translated[];
  action?: Translated;
  updatedAt: Date;
}

/**
 * The words of an override as the editor sends them, before they are checked. A key whose entry has
 * `sharedSubject` takes neither a subject nor a preheader; every other key needs a subject.
 */
export interface OverrideTexts {
  subject?: Translated;
  preheader?: Translated;
  heading: Translated;
  paragraphs: readonly Translated[];
  action?: Translated;
}

export type OverrideErrorCode =
  'blank' | 'too_long' | 'markup' | 'hole' | 'subject_hole' | 'subject_too_long' | 'address';

/**
 * A text refused by `checkOverride`. `part` is `subject`, `preheader`, `heading`, `action`, `paragraphs`
 * (the list itself: none or more than 8) or `paragraphs.<index>` counted from 0.
 */
export interface OverrideError {
  part: string;
  locale: Locale;
  code: OverrideErrorCode;
}

/** A part with no Romanian or Spanish text: the message falls to the level's English there. */
export interface MissingText {
  part: string;
  locale: 'ro' | 'es';
}

export interface OverrideInput extends OverrideTexts {
  key: TemplateKey;
  seasonId: string | null;
  /** The `updatedAt` the editor read; absent when it read no override, so that none may exist yet. */
  expected?: Date;
  personId: string;
}

// --- holes ---------------------------------------------------------------------------------------------

/** The holes a subject may name (decision 4): no personal value and no outcome. */
export const SUBJECT_HOLES: ReadonlySet<string> = new Set(['organisation', 'season']);

/**
 * The most code points a value fills into a subject; a longer one is cut to this length, its last being
 * an ellipsis. It is `ORG_NAME`'s longest (settings.ts), and a season's name may hold 200: without the cut a
 * subject naming `{season}` could pass the outbox's 200 characters at send time and roll the sender back.
 * `checkOverride` counts each subject hole at this length (decision 6).
 */
export const SUBJECT_HOLE_LONGEST = 80;

/** The outbox's longest subject, in code points (message.ts). */
const SUBJECT_CHARACTERS = 200;

/** A hole as `holesOf` of `@platform/i18n` reads it. */
const HOLE = /\{(\w+)\}/g;

/**
 * The text with each hole named in `values` replaced by its value, in one pass: a value that itself holds
 * `{season}` is not filled a second time. A hole with no value is left as written.
 */
export function fillHoles(text: string, values: ReadonlyMap<string, string>): string {
  return text.replace(HOLE, (hole, name: string) => values.get(name) ?? hole);
}

/** A value as a subject holds it: at most `SUBJECT_HOLE_LONGEST` code points. */
export function subjectValue(value: string): string {
  const points = Array.from(value);
  if (points.length <= SUBJECT_HOLE_LONGEST) return value;
  return `${points.slice(0, SUBJECT_HOLE_LONGEST - 1).join('')}…`;
}

/**
 * A subject, or a preheader, which a list shows beside it, filled from its own holes only: `{organisation}`
 * and `{season}`, each value cut by `subjectValue` (the review's rulings 1 to 3). Any other hole a row
 * might hold stays as written, so no name reaches a lock screen through it.
 */
export function fillSubject(text: string, values: ReadonlyMap<string, string>): string {
  return text.replace(HOLE, (hole, name: string) => {
    const value = SUBJECT_HOLES.has(name) ? values.get(name) : undefined;
    return value === undefined ? hole : subjectValue(value);
  });
}

// --- words and layout ----------------------------------------------------------------------------------

/** The words of a message in one language, before the holes are filled. */
export interface Texts {
  subject: string;
  preheader?: string;
  heading: string;
  paragraphs: string[];
  /** The button's label; absent for a key that takes no button. */
  action?: string;
}

/** A default text in `locale`, or the English one when that language has none (I18N-01). */
function message(locale: Locale, key: MessageKey): string {
  const text = MESSAGES[locale][key] ?? MESSAGES.en[key];
  if (text === undefined) throw new Error(`No English text for ${key}`);
  return text;
}

/** A key's default words in `locale`, from the message keys of `@platform/i18n`. */
export function defaultTexts(key: TemplateKey, locale: Locale): Texts {
  const words = wordsOf(key);
  return {
    subject: message(locale, words.subject),
    preheader: message(locale, words.preheader),
    heading: message(locale, words.heading),
    paragraphs: words.paragraphs.map((paragraph) => message(locale, paragraph)),
    ...(words.action === undefined ? {} : { action: message(locale, words.action) }),
  };
}

/** A text in `locale`, or the same text's English when it has none in that language. */
export function textIn(text: Translated, locale: Locale): string {
  return text[locale] ?? text.en;
}

/** The most bytes of HTML a message holds (decision 13). */
export const HTML_BUDGET = 30_000;

const encoder = new TextEncoder();

/** The size of a text in bytes of UTF-8. */
export function byteLength(text: string): number {
  return encoder.encode(text).length;
}

export interface LayoutWords {
  locale: Locale;
  orgName: string;
  allowedOrigins: readonly string[];
  texts: Texts;
  /** Each hole's value. */
  holes: ReadonlyMap<string, string>;
  /** Paragraphs that follow the key's own as they are: the staff reply of `contact.reply`. */
  body: readonly string[];
  /** The button's address; no button without it or without a label. */
  href: string | undefined;
}

/**
 * What a message hands the base template: the heading, the paragraphs and the label filled with every
 * hole, the preheader with a subject's holes only (`fillSubject`), the body after the key's paragraphs.
 * The editor's preview draws the same parts (docs/slices/P1-14.md, part 2c).
 */
export function layoutInputOf(words: LayoutWords): LayoutInput {
  const { texts, holes, href } = words;
  const fill = (text: string): string => fillHoles(text, holes);
  return {
    locale: words.locale,
    orgName: words.orgName,
    ...(texts.preheader === undefined ? {} : { preheader: fillSubject(texts.preheader, holes) }),
    heading: fill(texts.heading),
    paragraphs: [...texts.paragraphs.map(fill), ...words.body],
    ...(href === undefined || texts.action === undefined
      ? {}
      : { action: { label: fill(texts.action), href } }),
    allowedOrigins: words.allowedOrigins,
  };
}

/** The HTML and the text part of a message, from `layoutInputOf`; `renderLayout` escapes each string. */
export function layoutOf(words: LayoutWords): { html: string; text: string } {
  return renderLayout(layoutInputOf(words));
}

// --- checks --------------------------------------------------------------------------------------------

/** The longest text of each part, in code points: the checks of `email_template` (0015). */
const LONGEST = {
  subject: 200,
  preheader: 150,
  heading: 120,
  paragraph: 1000,
  action: 40,
} as const;

/** The most paragraphs an override holds (`is_translation_list(paragraphs, 8, 1000)`). */
const MOST_PARAGRAPHS = 8;

const OTHER_LOCALES = ['ro', 'es'] as const;

/**
 * One part of an override: its name, its text and its longest. A preheader is held to the holes of a
 * subject, as a list shows it beside the subject (the review's ruling 3).
 */
interface Part {
  name: string;
  kind: 'subject' | 'preheader' | 'body';
  text: Translated;
  longest: number;
}

/**
 * The parts to check. A key with `sharedSubject` has no subject or preheader of its own to check;
 * `saveOverride` refuses one given to it.
 */
function partsOf(texts: OverrideTexts, entry: TemplateEntry): Part[] {
  const own = !entry.sharedSubject;
  return [
    ...(own && texts.subject !== undefined
      ? [
          {
            name: 'subject',
            kind: 'subject' as const,
            text: texts.subject,
            longest: LONGEST.subject,
          },
        ]
      : []),
    ...(own && texts.preheader !== undefined
      ? [
          {
            name: 'preheader',
            kind: 'preheader' as const,
            text: texts.preheader,
            longest: LONGEST.preheader,
          },
        ]
      : []),
    { name: 'heading', kind: 'body', text: texts.heading, longest: LONGEST.heading },
    ...texts.paragraphs.map((text, index) => ({
      name: `paragraphs.${String(index)}`,
      kind: 'body' as const,
      text,
      longest: LONGEST.paragraph,
    })),
    // A key that takes no button has no label to check; `saveOverride` refuses one given to it.
    ...(texts.action === undefined || entry.action === 'none'
      ? []
      : [{ name: 'action', kind: 'body' as const, text: texts.action, longest: LONGEST.action }]),
  ];
}

/** The length of a subject with each of its holes at `SUBJECT_HOLE_LONGEST` code points. */
function longestSubject(text: string): number {
  const longest = 'x'.repeat(SUBJECT_HOLE_LONGEST);
  return charCount(
    text.replace(HOLE, (hole, name: string) => (SUBJECT_HOLES.has(name) ? longest : hole)),
  );
}

/** The faults of one text, normalised, in one language. */
function faultsOf(part: Part, text: string, declared: ReadonlySet<string>): OverrideErrorCode[] {
  const codes: OverrideErrorCode[] = [];
  if (charCount(text) > part.longest) codes.push('too_long');
  for (const hole of new Set(holesOf(text))) {
    if (part.kind !== 'body' && !SUBJECT_HOLES.has(hole)) {
      if (!codes.includes('subject_hole')) codes.push('subject_hole');
    } else if (!declared.has(hole)) {
      if (!codes.includes('hole')) codes.push('hole');
    }
  }
  if (part.kind === 'subject' && longestSubject(text) > SUBJECT_CHARACTERS) {
    codes.push('subject_too_long');
  }
  return codes;
}

interface Inspection {
  errors: OverrideError[];
  missing: MissingText[];
  /** The texts normalised, a blank Romanian or Spanish text left out: what `saveOverride` stores. */
  clean: OverrideTexts;
}

function inspect(entry: TemplateEntry, texts: OverrideTexts, measure: boolean): Inspection {
  const errors: OverrideError[] = [];
  const missing: MissingText[] = [];
  const declared = new Set(entry.holes);
  const cleaned = new Map<string, Translated>();

  if (!entry.sharedSubject && texts.subject === undefined) {
    errors.push({ part: 'subject', locale: 'en', code: 'blank' });
  }
  if (texts.paragraphs.length === 0) {
    errors.push({ part: 'paragraphs', locale: 'en', code: 'blank' });
  } else if (texts.paragraphs.length > MOST_PARAGRAPHS) {
    errors.push({ part: 'paragraphs', locale: 'en', code: 'too_long' });
  }
  if (entry.action !== 'none' && texts.action === undefined) {
    errors.push({ part: 'action', locale: 'en', code: 'blank' });
  }

  for (const part of partsOf(texts, entry)) {
    const clean: Partial<Record<Locale, string>> = {};
    for (const locale of LOCALES) {
      const raw = part.text[locale];
      // A control character and a tag start are both characters a text may not hold (P-91); the list
      // of codes names them together as `markup`.
      const result = raw === undefined ? { text: '' } : normaliseText(raw, false);
      if ('error' in result) {
        errors.push({ part: part.name, locale, code: 'markup' });
        continue;
      }
      if (result.text === '') {
        if (locale === 'en') errors.push({ part: part.name, locale, code: 'blank' });
        else missing.push({ part: part.name, locale });
        continue;
      }
      clean[locale] = result.text;
      for (const code of faultsOf(part, result.text, declared)) {
        errors.push({ part: part.name, locale, code });
      }
    }
    cleaned.set(part.name, {
      en: clean.en ?? '',
      ...(clean.ro === undefined ? {} : { ro: clean.ro }),
      ...(clean.es === undefined ? {} : { es: clean.es }),
    });
  }

  const take = (name: string, fallback: Translated): Translated => cleaned.get(name) ?? fallback;
  const subject =
    entry.sharedSubject || texts.subject === undefined ? undefined : take('subject', texts.subject);
  const preheader =
    entry.sharedSubject || texts.preheader === undefined
      ? undefined
      : take('preheader', texts.preheader);
  const action =
    texts.action === undefined || entry.action === 'none'
      ? undefined
      : take('action', texts.action);
  const clean: OverrideTexts = {
    ...(subject === undefined ? {} : { subject }),
    heading: take('heading', texts.heading),
    paragraphs: texts.paragraphs.map((text, index) => take(`paragraphs.${String(index)}`, text)),
    ...(preheader === undefined ? {} : { preheader }),
    ...(action === undefined ? {} : { action }),
  };
  const listed = clean.paragraphs.length >= 1 && clean.paragraphs.length <= MOST_PARAGRAPHS;
  if (measure && listed) {
    for (const locale of LOCALES) {
      if (byteLength(longestHtml(entry, clean, locale)) > HTML_BUDGET) {
        errors.push({ part: 'paragraphs', locale, code: 'too_long' });
      }
    }
  }
  return { errors, missing, clean };
}

// --- the measure of an override (the review's ruling 4) --------------------------------------------------

/** The longest a value is (decision 5) and the longest `ORG_NAME` is (settings.ts), in code points. */
const VALUE_LONGEST = 200;
const ORG_NAME_LONGEST = 80;

/** Romanian letters of two bytes each in UTF-8: a value of them is the most bytes its length allows. */
const ROMANIAN_LETTERS = Array.from('ăâîșțĂÂÎȘȚ');

function longestValue(length: number): string {
  return Array.from(
    { length },
    (_, index) => ROMANIAN_LETTERS[index % ROMANIAN_LETTERS.length] ?? 'ă',
  ).join('');
}

/** An origin and an address of the length a sender's button carries, for the measure only. */
const MEASURE_ORIGIN = 'https://app.example.org';
const MEASURE_HREF = `${MEASURE_ORIGIN}/applications/00000000-0000-4000-8000-000000000000`;

/**
 * The HTML of an override in `locale` with every declared hole at its longest (200 code points of
 * Romanian, the organisation at 80, as is the organisation's name in the wordmark and the footer), laid
 * out as `render.ts` lays out a message. A key with `sharedSubject` carries the shared preheader; a key
 * that takes a button and an override with no label carries the default label.
 */
function longestHtml(entry: TemplateEntry, texts: OverrideTexts, locale: Locale): string {
  const defaults = defaultTexts(entry.key, locale);
  const preheader = entry.sharedSubject
    ? defaults.preheader
    : texts.preheader === undefined
      ? undefined
      : textIn(texts.preheader, locale);
  const label =
    entry.action === 'none'
      ? undefined
      : texts.action === undefined
        ? defaults.action
        : textIn(texts.action, locale);
  const holes = new Map(
    entry.holes.map(
      (hole) =>
        [hole, longestValue(hole === 'organisation' ? ORG_NAME_LONGEST : VALUE_LONGEST)] as const,
    ),
  );
  return layoutOf({
    locale,
    orgName: longestValue(ORG_NAME_LONGEST),
    allowedOrigins: [MEASURE_ORIGIN],
    texts: {
      subject: '',
      ...(preheader === undefined ? {} : { preheader }),
      heading: textIn(texts.heading, locale),
      paragraphs: texts.paragraphs.map((paragraph) => textIn(paragraph, locale)),
      ...(label === undefined ? {} : { action: label }),
    },
    holes,
    body: [],
    href: entry.action === 'none' ? undefined : MEASURE_HREF,
  }).html;
}

// --- addresses in a text (hardening review H6, P1-14.2) -------------------------------------------------

/**
 * An address as a mail program turns it into a link: a scheme followed by `://`, or a host that begins with
 * `www.` and is not the end of an email address or of a longer name. It runs to the next space, `<`, `>` or
 * `"`. An email address (`name@example.org`) and a scheme with no `//` (`javascript:`, `mailto:`) are not
 * addresses in this sense.
 */
const ADDRESS = /[a-z][a-z0-9+.-]*:\/\/[^\s<>"]*|(?<![\w@.-])www\.[^\s<>"]*/giu;

/** Punctuation that closes a sentence after an address and that a mail program leaves out of the link. */
const TRAILING = /[.,;:!?)\]}'"]+$/u;

/**
 * Whether an address found in a text leads to one of `origins`, the origins a button's address is checked
 * against (`linkAddress` of layout.ts): its origin is one of them and it carries no user name or password.
 * A `www.` address is read as `https://` followed by it. An address that does not parse, or that holds a
 * backslash, leads nowhere allowed.
 */
function allowedAddress(found: string, origins: ReadonlySet<string>): boolean {
  const address = found.replace(TRAILING, '');
  // `new URL` reads a backslash as a slash, and another reader takes what follows it for the host.
  if (address.includes('\\')) return false;
  const absolute = /^www\./iu.test(address) ? `https://${address}` : address;
  let url: URL;
  try {
    url = new URL(absolute);
  } catch {
    return false;
  }
  return url.username === '' && url.password === '' && origins.has(url.origin);
}

/** The origins as `URL` writes them, so that `https://Example.org/` and `https://example.org` are one. */
function originSet(allowedOrigins: readonly string[]): Set<string> {
  const set = new Set<string>();
  for (const origin of allowedOrigins) {
    try {
      set.add(new URL(origin).origin);
    } catch {
      // An origin that does not parse allows nothing.
    }
  }
  return set;
}

/**
 * The faults `address` of an override's words: each text, in each language, that holds an address whose
 * origin is not one of `allowedOrigins`. A season's editor could otherwise put a link to another host into
 * an applicant's email, as a mail program turns such text into a link (P1-14.2).
 */
function addressFaults(
  entry: TemplateEntry,
  texts: OverrideTexts,
  allowedOrigins: readonly string[],
): OverrideError[] {
  const origins = originSet(allowedOrigins);
  const errors: OverrideError[] = [];
  for (const part of partsOf(texts, entry)) {
    for (const locale of LOCALES) {
      const text = part.text[locale];
      if (text === undefined) continue;
      const found = text.match(ADDRESS) ?? [];
      if (found.some((address) => !allowedAddress(address, origins))) {
        errors.push({ part: part.name, locale, code: 'address' });
      }
    }
  }
  return errors;
}

/**
 * The faults of an override's words, and the parts that lack a Romanian or Spanish text. Each text is
 * normalised as `normaliseText` does it and counted in code points; an English text must be there; a hole
 * the key does not declare is refused, and in a subject or a preheader any hole but `{organisation}` and
 * `{season}`; a subject is refused when, with each hole at `SUBJECT_HOLE_LONGEST` code points, it passes
 * 200. A key other than the six `application.*` ones needs a subject (`blank` at `subject`). The override
 * is then laid out in each language with every hole at its longest, and refused (`too_long` at
 * `paragraphs`, in that language) when its HTML passes `HTML_BUDGET`: a message the outbox would take
 * badly at the sender's change is refused at the save instead (the review's ruling 4). A text that holds
 * an address (a scheme followed by `://`, or a host that begins with `www.`) whose origin is not one of
 * `allowedOrigins`, the origins a button's address is checked against, is refused with `address` (hardening
 * review H6, P1-14.2). Words already stored are read as they are: only a save is checked.
 */
export function checkOverride(
  key: TemplateKey,
  texts: OverrideTexts,
  allowedOrigins: readonly string[],
): { errors: OverrideError[]; missing: MissingText[] } {
  const entry = entryOf(key);
  const { errors, missing, clean } = inspect(entry, texts, true);
  return { errors: [...errors, ...addressFaults(entry, clean, allowedOrigins)], missing };
}

// --- rows ----------------------------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The entry of a key named at run time; a name outside the catalogue is `EmailError('invalid', 'key')`. */
function entryOf(key: string): TemplateEntry {
  if (!Object.hasOwn(TEMPLATES, key)) throw new EmailError('invalid', 'key');
  return TEMPLATES[key as TemplateKey];
}

function isTemplateKey(key: string): key is TemplateKey {
  return Object.hasOwn(TEMPLATES, key);
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

interface TemplateRow {
  key: string;
  season_id: string | null;
  subject: unknown;
  preheader: unknown;
  heading: unknown;
  paragraphs: unknown;
  action: unknown;
  updated_at: unknown;
}

/** The columns every statement reads back; the time is cut to milliseconds, as a `Date` holds it. */
const COLUMNS = `key, season_id::text as season_id, subject, preheader, heading, paragraphs, action,
                 date_trunc('milliseconds', updated_at) as updated_at`;

/** A text of the table as `Translated`, or undefined when the value has no English string. */
function translatedOf(value: unknown): Translated | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const en: unknown = Reflect.get(value, 'en');
  if (typeof en !== 'string') return undefined;
  const text: Translated = { en };
  for (const locale of OTHER_LOCALES) {
    const words: unknown = Reflect.get(value, locale);
    if (typeof words === 'string') text[locale] = words;
  }
  return text;
}

const OUT_OF_FORM = 'An email_template row is out of form';

/** A row as an override, or undefined for a key the catalogue no longer holds. */
function overrideOf(row: TemplateRow): Override | undefined {
  if (!isTemplateKey(row.key)) return undefined;
  const subject = row.subject === null ? undefined : translatedOf(row.subject);
  const heading = translatedOf(row.heading);
  const paragraphs = Array.isArray(row.paragraphs)
    ? row.paragraphs.map((item: unknown) => translatedOf(item))
    : [];
  const preheader = row.preheader === null ? undefined : translatedOf(row.preheader);
  const action = row.action === null ? undefined : translatedOf(row.action);
  const listed = paragraphs.filter((item): item is Translated => item !== undefined);
  if (
    (row.subject !== null && subject === undefined) ||
    heading === undefined ||
    listed.length === 0 ||
    listed.length !== paragraphs.length ||
    (row.preheader !== null && preheader === undefined) ||
    (row.action !== null && action === undefined) ||
    !(row.updated_at instanceof Date)
  ) {
    throw new Error(OUT_OF_FORM);
  }
  return {
    key: row.key,
    seasonId: row.season_id,
    ...(subject === undefined ? {} : { subject }),
    ...(preheader === undefined ? {} : { preheader }),
    heading,
    paragraphs: listed,
    ...(action === undefined ? {} : { action }),
    updatedAt: row.updated_at,
  };
}

function checkedSeason(seasonId: string | null | undefined): string | null {
  if (seasonId === undefined || seasonId === null) return null;
  if (!UUID.test(seasonId)) throw new EmailError('invalid', 'seasonId');
  return seasonId;
}

/**
 * The overrides of a key: the season's when `seasonId` is given and has one, and the organisation's. A
 * `seasonId` that is not a uuid is `EmailError('invalid', 'seasonId')`.
 */
export async function readOverrides(
  client: Queryable,
  key: TemplateKey,
  seasonId?: string,
): Promise<{ season?: Override; org?: Override }> {
  const season = checkedSeason(seasonId);
  const rows = rowsOf<TemplateRow>(
    await client.query(
      `select ${COLUMNS} from email_template
       where key = $1 and (season_id is null or season_id = $2::uuid)`,
      [key, season],
    ),
  );
  const found: { season?: Override; org?: Override } = {};
  for (const row of rows) {
    const override = overrideOf(row);
    if (override === undefined) continue;
    if (override.seasonId === null) found.org = override;
    else found.season = override;
  }
  return found;
}

/** The parts of a stored override that lack a Romanian or Spanish text. */
function missingOf(override: Override): MissingText[] {
  return inspect(TEMPLATES[override.key], override, false).missing;
}

/**
 * Every override, by key and then the organisation's before the seasons', with the parts that lack a
 * Romanian or Spanish text. A row whose key the catalogue no longer holds is left out.
 */
export async function listOverrides(
  client: Queryable,
): Promise<
  { key: TemplateKey; seasonId: string | null; updatedAt: Date; missing: MissingText[] }[]
> {
  const rows = rowsOf<TemplateRow>(
    await client.query(`select ${COLUMNS} from email_template order by key, season_id nulls first`),
  );
  const listed: {
    key: TemplateKey;
    seasonId: string | null;
    updatedAt: Date;
    missing: MissingText[];
  }[] = [];
  for (const row of rows) {
    const override = overrideOf(row);
    if (override === undefined) continue;
    listed.push({
      key: override.key,
      seasonId: override.seasonId,
      updatedAt: override.updatedAt,
      missing: missingOf(override),
    });
  }
  return listed;
}

function checkedExpected(expected: Date | undefined): Date | undefined {
  if (expected !== undefined && Number.isNaN(expected.getTime())) {
    throw new EmailError('invalid', 'expected');
  }
  return expected;
}

function json(text: Translated | undefined): string | null {
  return text === undefined ? null : JSON.stringify(text);
}

/**
 * Writes an override and returns it as stored. Refused with `EmailError('invalid', <field>)`: a season
 * override of a key that is not `seasonBound` (`seasonId`), checked first so that each refusal is
 * reachable (the review's ruling 8: no editable key is unbound to a season), a key that is not `editable`
 * (`key`), a subject or a preheader for a key with `sharedSubject` (`subject`, `preheader`; such a row
 * holds null in both), a label for a key that takes no button (`action`), the first fault
 * `checkOverride` finds (its part), and a version that is not the stored one (`stale`): an `expected`
 * other than the row's `updatedAt`, or none while a row exists. Texts are stored normalised, a blank
 * Romanian or Spanish text left out.
 */
export async function saveOverride(client: Queryable, input: OverrideInput): Promise<Override> {
  const entry = entryOf(input.key);
  if (input.seasonId !== null && !entry.seasonBound) throw new EmailError('invalid', 'seasonId');
  if (!entry.editable) throw new EmailError('invalid', 'key');
  const season = checkedSeason(input.seasonId);
  if (entry.sharedSubject && input.subject !== undefined) {
    throw new EmailError('invalid', 'subject');
  }
  if (entry.sharedSubject && input.preheader !== undefined) {
    throw new EmailError('invalid', 'preheader');
  }
  if (entry.action === 'none' && input.action !== undefined) {
    throw new EmailError('invalid', 'action');
  }
  if (!UUID.test(input.personId)) throw new EmailError('invalid', 'personId');
  const expected = checkedExpected(input.expected);
  const { errors, clean } = inspect(entry, input, true);
  const [first] = errors;
  if (first !== undefined) throw new EmailError('invalid', first.part);

  const words = [
    json(clean.subject),
    json(clean.preheader),
    json(clean.heading),
    JSON.stringify(clean.paragraphs),
    json(clean.action),
    input.personId,
  ];
  // With no `expected` the row must not exist yet: `on conflict do nothing` leaves the stored one alone
  // and returns no row. With one, only the row of that version is changed.
  const result =
    expected === undefined
      ? await client.query(
          `insert into email_template
             (subject, preheader, heading, paragraphs, action, updated_by, key, season_id)
           values ($1::jsonb, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, $6::uuid, $7, $8::uuid)
           on conflict do nothing
           returning ${COLUMNS}`,
          [...words, input.key, season],
        )
      : await client.query(
          `update email_template
              set subject = $1::jsonb, preheader = $2::jsonb, heading = $3::jsonb,
                  paragraphs = $4::jsonb, action = $5::jsonb, updated_by = $6::uuid,
                  updated_at = clock_timestamp()
            where key = $7 and season_id is not distinct from $8::uuid
              and date_trunc('milliseconds', updated_at) = $9::timestamptz
           returning ${COLUMNS}`,
          [...words, input.key, season, expected.toISOString()],
        );
  const [row] = rowsOf<TemplateRow>(result);
  const saved = row === undefined ? undefined : overrideOf(row);
  if (saved === undefined) throw new EmailError('invalid', 'stale');
  return saved;
}

/**
 * Deletes an override, so the key falls to the next level (the organisation's, then the default in code).
 * Refused with `EmailError('invalid', <field>)`: a season override of a key that is not `seasonBound`
 * (`seasonId`), checked first as `saveOverride` does, a key that is not `editable` (`key`), and an
 * `expected` that is not the stored `updatedAt`, or no row at all (`stale`).
 */
export async function resetOverride(
  client: Queryable,
  target: { key: TemplateKey; seasonId: string | null; expected: Date },
): Promise<void> {
  const entry = entryOf(target.key);
  if (target.seasonId !== null && !entry.seasonBound) throw new EmailError('invalid', 'seasonId');
  if (!entry.editable) throw new EmailError('invalid', 'key');
  const season = checkedSeason(target.seasonId);
  if (Number.isNaN(target.expected.getTime())) throw new EmailError('invalid', 'expected');
  const result = await client.query(
    `delete from email_template
      where key = $1 and season_id is not distinct from $2::uuid
        and date_trunc('milliseconds', updated_at) = $3::timestamptz`,
    [target.key, season, target.expected.toISOString()],
  );
  const { rowCount } = result as { rowCount?: number | null };
  if (rowCount !== 1) throw new EmailError('invalid', 'stale');
}
