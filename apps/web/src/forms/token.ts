/**
 * The form token of the two public forms (docs/slices/P1-09.md, decision 8, steps 3 and 5): a hidden field
 * made when the page is drawn, holding the form's kind, the moment it was drawn and a submission id, signed
 * with HMAC-SHA256 under `WEB_FORM_SECRET`.
 *
 * The token is `<payload>.<mac>`, each part in base64url without padding: the payload is
 * `kind.issuedMs.submission`, the MAC is taken over the payload's bytes and compared in constant time. A
 * part is read only in its one canonical spelling, so that no changed character reads as the same token.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import type { ContactKind } from '@platform/contact/fields';

/** The shortest time from drawing to sending a person takes; a quicker post is sent again (step 5). */
export const MIN_FILL_SECONDS = 3;

/** The oldest drawing a post may come from: 24 hours (step 5). */
export const MAX_AGE_SECONDS = 86_400;

/** The forms a token is made for: the two contact forms and the newsletter box (docs/slices/P1-S3.md). */
export type FormKind = ContactKind | 'newsletter';

/** Why a token is not read: out of form, of the other form or signed otherwise; too fast; too old. */
export type TokenRefusal = 'invalid' | 'too_fast' | 'expired';

const KINDS: ReadonlySet<string> = new Set<FormKind>(['message', 'location', 'newsletter']);

/** A UUID in the lower case `randomUUID` writes. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A moment in milliseconds, in decimal, without a sign or a leading zero. */
const MILLISECONDS = /^(?:0|[1-9][0-9]{0,15})$/;

/** The letters of base64url. */
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** A key for the MAC: a text as its UTF-8 bytes, or the bytes given. */
type Secret = string | Uint8Array;

function milliseconds(now: number | Date | undefined): number {
  if (now === undefined) return Date.now();
  return typeof now === 'number' ? now : now.getTime();
}

function mac(payload: string, secret: Secret): Buffer {
  return createHmac('sha256', secret).update(payload, 'utf8').digest();
}

/** The bytes of `text` when it is base64url in its canonical spelling, otherwise `null`. */
function decode(text: string): Buffer | null {
  if (!BASE64URL.test(text)) return null;
  const bytes = Buffer.from(text, 'base64url');
  // The last letter can carry bits the bytes do not hold; a spelling other than the canonical one is out
  // of form, so that changing such a letter does not give a token that reads the same.
  return bytes.toString('base64url') === text ? bytes : null;
}

/** A token for a drawing of the form of `kind`, made at `now` (milliseconds or a date; the clock by default). */
export function issueToken(kind: FormKind, secret: Secret, now?: number | Date): string {
  const payload = `${kind}.${String(Math.floor(milliseconds(now)))}.${randomUUID()}`;
  return `${Buffer.from(payload, 'utf8').toString('base64url')}.${mac(payload, secret).toString('base64url')}`;
}

/**
 * The submission id of a token made for the form of `kind` under `secret`, read at `now`. `invalid` for a
 * token out of form, of the other form or signed under another secret; `too_fast` when it was drawn less
 * than `MIN_FILL_SECONDS` before `now` (or after it); `expired` when more than `MAX_AGE_SECONDS` before.
 */
export function readToken(
  value: string | null | undefined,
  kind: FormKind,
  secret: Secret,
  now?: number | Date,
): { submission: string } | TokenRefusal {
  if (typeof value !== 'string' || value.length > 512) return 'invalid';
  const parts = value.split('.');
  if (parts.length !== 2) return 'invalid';
  const [encodedPayload = '', encodedMac = ''] = parts;
  const payloadBytes = decode(encodedPayload);
  const given = decode(encodedMac);
  if (payloadBytes === null || given === null) return 'invalid';

  const payload = payloadBytes.toString('utf8');
  const expected = mac(payload, secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return 'invalid';

  const fields = payload.split('.');
  if (fields.length !== 3) return 'invalid';
  const [tokenKind = '', issued = '', submission = ''] = fields;
  if (!KINDS.has(tokenKind) || tokenKind !== kind) return 'invalid';
  if (!MILLISECONDS.test(issued) || !UUID.test(submission)) return 'invalid';

  const elapsed = milliseconds(now) - Number(issued);
  if (elapsed < MIN_FILL_SECONDS * 1000) return 'too_fast';
  if (elapsed > MAX_AGE_SECONDS * 1000) return 'expired';
  return { submission };
}
