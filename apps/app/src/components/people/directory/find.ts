/**
 * The words of a search in the address of the list (docs/slices/P1-23.md, section 7: "search and chips in the
 * address"). A name that is typed stands in no address (docs/slices/P1-13.md, decision 8): the browser keeps it, and so
 * does every server on the way. It is sealed there, for the person who searched and nobody else, so that a chip, a page
 * and the way back keep the search without a script.
 *
 * AES-256-GCM under a key derived from the secret of the sessions, with the person's id as what it is bound to. An
 * address handed to a colleague is the same list without the search.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
/** Longer than any search sealed here: 100 letters of four bytes each. */
const MOST_BYTES = 512;

function keyOf(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, 'platform/everyone', 'find/v1', 32));
}

/** `words` for the address of `person`. */
export function sealFind(secret: string, person: string, words: string): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, keyOf(secret), nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(person, 'utf8'));
  return Buffer.concat([
    nonce,
    cipher.update(words, 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64url');
}

/** The words of an address; undefined for one sealed for somebody else, changed or out of form. */
export function openFind(
  secret: string,
  person: string,
  find: string | undefined,
): string | undefined {
  if (find === undefined || find.length > MOST_BYTES * 2) return undefined;
  const sealed = Buffer.from(find, 'base64url');
  if (sealed.length <= NONCE_BYTES + TAG_BYTES || sealed.length > MOST_BYTES) return undefined;
  const end = sealed.length - TAG_BYTES;
  try {
    const decipher = createDecipheriv(ALGORITHM, keyOf(secret), sealed.subarray(0, NONCE_BYTES), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(person, 'utf8'));
    decipher.setAuthTag(sealed.subarray(end));
    return Buffer.concat([
      decipher.update(sealed.subarray(NONCE_BYTES, end)),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return undefined;
  }
}
