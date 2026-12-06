/**
 * The consents and the reference of the text each answer was given to (docs/slices/P1-12.md, decision 18).
 * A text that is a published page is named `page:<key>@<revision id>`; a text of the message files is named
 * `text:<message key>@<hash>`, the hash being the first 16 hex digits of the SHA-256 of the words in the
 * language shown. Both forms are the ones the check on `consent.text_ref` in `0021_application.sql` takes.
 *
 * Pure, and synchronous in the browser and on the server alike: the SHA-256 is computed here, since Web
 * Crypto's digest only answers through a promise and `node:crypto` is not in a browser.
 */

/** Every kind of consent: the applicant's four, then the guardian's four (04 §4.3). */
export const CONSENT_KINDS = [
  'privacy',
  'conduct',
  'photo',
  'newsletter',
  'guardian_processing',
  'guardian_rules',
  'guardian_photo',
  'guardian_chat',
] as const;

export type ConsentKind = (typeof CONSENT_KINDS)[number];

/** The consents the applicant answers on the step `consents`. */
export const APPLICANT_CONSENTS = ['privacy', 'conduct', 'photo', 'newsletter'] as const;

/** The consents a guardian answers by the link or that staff record. */
export const GUARDIAN_CONSENTS = [
  'guardian_processing',
  'guardian_rules',
  'guardian_photo',
  'guardian_chat',
] as const;

export type ApplicantConsent = (typeof APPLICANT_CONSENTS)[number];
export type GuardianConsent = (typeof GUARDIAN_CONSENTS)[number];

/** True when `value` is one of `CONSENT_KINDS`. */
export function isConsentKind(value: unknown): value is ConsentKind {
  return typeof value === 'string' && (CONSENT_KINDS as readonly string[]).includes(value);
}

/** A reference to a published revision of a page: the page's key and the revision's id. */
export const PAGE_REF = /^page:([a-z0-9-]{1,60})@([0-9a-f-]{36})$/;

/** A reference to a text of the message files: the message key and 16 hex digits of the words' digest. */
export const MESSAGE_REF = /^text:([A-Za-z0-9_.]{1,120})@([0-9a-f]{16})$/;

/**
 * The reference of the text a consent was given to, either form: what `consent.text_ref` holds, the same
 * pattern as its check in `0021_application.sql`. `pageRef` and `textRef` make only what it takes.
 */
export const TEXT_REF =
  /^(page:[a-z0-9-]{1,60}@[0-9a-f-]{36}|text:[A-Za-z0-9_.]{1,120}@[0-9a-f]{16})$/;

/** A page's key and a revision's id, each in the form `PAGE_REF` reads. */
const PAGE_KEY = /^[a-z0-9-]{1,60}$/;
const REVISION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MESSAGE_KEY = /^[A-Za-z0-9_.]{1,120}$/;

/**
 * `page:<key>@<revisionId>`, for a consent given to a published page (`privacy`, and `conduct` while its
 * text is the page `rules`). Throws a `RangeError`, naming neither value, when the key is not a page's key
 * or the id not a UUID in lower case.
 */
export function pageRef(key: string, revisionId: string): string {
  if (!PAGE_KEY.test(key) || !REVISION_ID.test(revisionId)) {
    throw new RangeError('A page reference takes a page key and a revision id');
  }
  return `page:${key}@${revisionId}`;
}

/**
 * `text:<messageKey>@<16 hex digits>`, for a consent given to a text of the message files: the digits are
 * the first 16 of the SHA-256 of `words` in UTF-8, the words exactly as shown. The same words give the same
 * reference; a change of one letter gives another. Throws a `RangeError`, naming no value, when the key is
 * not in the form the database's check takes.
 */
export function textRef(messageKey: string, words: string): string {
  if (!MESSAGE_KEY.test(messageKey)) {
    throw new RangeError('A text reference takes a message key of letters, digits, `_` and `.`');
  }
  return `text:${messageKey}@${sha256Hex(words).slice(0, 16)}`;
}

/** The SHA-256 round constants (FIPS 180-4, §4.2.2). */
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** The SHA-256 initial hash value (FIPS 180-4, §5.3.3). */
const H0 = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/**
 * The SHA-256 of `text` encoded as UTF-8, as 64 lower-case hex digits (FIPS 180-4, §6.2). A lone surrogate
 * is encoded as U+FFFD, as `TextEncoder` does.
 */
export function sha256Hex(text: string): string {
  const message = new TextEncoder().encode(text);
  const bitLength = message.length * 8;
  // The message, a 1 bit, zeros, and the length in 64 bits, to a multiple of 64 bytes.
  const padded = new Uint8Array(Math.ceil((message.length + 9) / 64) * 64);
  padded.set(message);
  padded[message.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(padded.length - 4, bitLength >>> 0);

  const hash = Uint32Array.from(H0);
  const w = new Uint32Array(64);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let t = 0; t < 16; t += 1) w[t] = view.getUint32(offset + t * 4);
    for (let t = 16; t < 64; t += 1) {
      const w15 = w[t - 15] ?? 0;
      const w2 = w[t - 2] ?? 0;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[t] = (w[t - 16] ?? 0) + s0 + (w[t - 7] ?? 0) + s1;
    }
    let a = hash[0] ?? 0;
    let b = hash[1] ?? 0;
    let c = hash[2] ?? 0;
    let d = hash[3] ?? 0;
    let e = hash[4] ?? 0;
    let f = hash[5] ?? 0;
    let g = hash[6] ?? 0;
    let h = hash[7] ?? 0;
    for (let t = 0; t < 64; t += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const choice = (e & f) ^ (~e & g);
      const t1 = (h + s1 + choice + (K[t] ?? 0) + (w[t] ?? 0)) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + majority) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    hash[0] = (hash[0] ?? 0) + a;
    hash[1] = (hash[1] ?? 0) + b;
    hash[2] = (hash[2] ?? 0) + c;
    hash[3] = (hash[3] ?? 0) + d;
    hash[4] = (hash[4] ?? 0) + e;
    hash[5] = (hash[5] ?? 0) + f;
    hash[6] = (hash[6] ?? 0) + g;
    hash[7] = (hash[7] ?? 0) + h;
  }
  return Array.from(hash, (word) => word.toString(16).padStart(8, '0')).join('');
}
