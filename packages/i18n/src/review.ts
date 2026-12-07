/**
 * The ledger of second readings (docs/slices/P1-15.md, decision 3): for each source of translated texts and
 * each key, the digest of the text as a second reader read it. A text whose digest is missing or differs is
 * unread, so a changed text needs a new reading by construction. The ledger is `packages/i18n/reviewed.json`;
 * `scripts/review.ts` lists what is unread and records readings. Nothing here holds or prints a text: a
 * finding names a source and a key.
 */
import { createHash } from 'node:crypto';

/**
 * The sources a reader records. `signIn.ro`, the provider's Romanian phrases (decision 14), joins this list
 * with the file that holds them.
 */
export const REVIEW_SOURCES = [
  'messages.ro',
  'messages.es',
  'providerEmails.ro',
  'providerEmails.es',
] as const;

export type ReviewSource = (typeof REVIEW_SOURCES)[number];

/** Source to key to digest. */
export type Ledger = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** The texts of one source by key. */
export type Texts = Readonly<Record<string, string>>;

/** A text of a source with no digest, or with the digest of another text. */
export interface UnreadText {
  source: ReviewSource;
  key: string;
}

const DIGEST = /^[0-9a-f]{16}$/;

export function isReviewSource(value: unknown): value is ReviewSource {
  return typeof value === 'string' && (REVIEW_SOURCES as readonly string[]).includes(value);
}

/** Orders strings by their UTF-16 code units, the same on every machine whatever its locale. */
export function byCodeUnit(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** The first 16 hexadecimal characters of the SHA-256 of the text in NFC. */
export function digestOf(text: string): string {
  return createHash('sha256').update(text.normalize('NFC'), 'utf8').digest('hex').slice(0, 16);
}

/** The keys of `texts` whose text the ledger has no digest of for `source`, in code-unit order. */
export function unread(ledger: Ledger, source: ReviewSource, texts: Texts): string[] {
  const read = Object.hasOwn(ledger, source) ? ledger[source] : undefined;
  return Object.keys(texts)
    .filter((key) => {
      const text = texts[key];
      const recorded = read !== undefined && Object.hasOwn(read, key) ? read[key] : undefined;
      return text === undefined || recorded !== digestOf(text);
    })
    .sort(byCodeUnit);
}

/** Every unread text of every source given, source by source in the order of `REVIEW_SOURCES`. */
export function unreadTexts(
  ledger: Ledger,
  sources: Readonly<Partial<Record<ReviewSource, Texts>>>,
): UnreadText[] {
  return REVIEW_SOURCES.flatMap((source) => {
    const texts = sources[source];
    if (texts === undefined) return [];
    return unread(ledger, source, texts).map((key) => ({ source, key }));
  });
}

/** One line for an unread text: its source and its key, never the text. */
export function unreadLine(text: UnreadText): string {
  return `${text.source} ${text.key}`;
}

/**
 * The ledger with the current digests of `keys` of `source` recorded. A key the source does not have is
 * returned in `refused` and nothing is recorded, so that a mistyped key does not leave half a reading.
 */
export function recordReadings(
  ledger: Ledger,
  source: ReviewSource,
  texts: Texts,
  keys: readonly string[],
): { ledger: Ledger; refused: string[] } {
  const refused = keys.filter((key) => !Object.hasOwn(texts, key));
  if (refused.length > 0) return { ledger, refused };
  const before = Object.hasOwn(ledger, source) ? ledger[source] : undefined;
  const now = keys.flatMap((key) => {
    const text = texts[key];
    return text === undefined ? [] : [[key, digestOf(text)] as const];
  });
  const recorded = Object.fromEntries([...Object.entries(before ?? {}), ...now]);
  return { ledger: { ...ledger, [source]: recorded }, refused: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The ledger read from parsed JSON. Throws a TypeError naming the source or the key at fault when the value
 * is not an object of sources, each an object of keys to digests of 16 lower-case hexadecimal characters.
 */
export function parseLedger(value: unknown): Ledger {
  if (!isRecord(value)) throw new TypeError('The ledger is not an object');
  // Object.fromEntries defines own properties, so a key such as `__proto__` stays a key.
  return Object.fromEntries(
    Object.entries(value).map(([source, keys]) => {
      if (!isRecord(keys)) throw new TypeError(`The ledger's source ${source} is not an object`);
      const digests = Object.entries(keys).map(([key, digest]) => {
        if (typeof digest !== 'string' || !DIGEST.test(digest)) {
          throw new TypeError(`The ledger's digest of ${source} ${key} is not a digest`);
        }
        return [key, digest] as const;
      });
      return [source, Object.fromEntries(digests)] as const;
    }),
  );
}

/** The ledger as the JSON file holds it: sources and keys in code-unit order, two spaces, a final newline. */
export function serializeLedger(ledger: Ledger): string {
  const sorted = Object.fromEntries(
    Object.entries(ledger)
      .sort(([a], [b]) => byCodeUnit(a, b))
      .map(([source, digests]) => [
        source,
        Object.fromEntries(Object.entries(digests).sort(([a], [b]) => byCodeUnit(a, b))),
      ]),
  );
  return `${JSON.stringify(sorted, null, 2)}\n`;
}
