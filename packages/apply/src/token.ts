/**
 * The two tokens of applying (docs/slices/P1-12.md, decisions 16, 20 and 22).
 *
 * The form token is a hidden field of the application's form and of the forms of what was sent: the
 * application's id (once there is one), the season, the form, the moment it was drawn and a submission id,
 * signed with HMAC-SHA256 under a key of the browser and the account made from `APP_FORM_SECRET`. It is `<payload>.<mac>`, each part in base64url without padding; the payload is
 * `application.season.step.at.submission` (an empty first field before the draft exists) and the MAC is
 * taken over a label of this token and the payload's bytes, so that a value signed for another purpose
 * under the same secret is not read as a form token. Each part is read only in its one canonical spelling,
 * so that no changed character reads as the same token, and the MAC is compared in constant time.
 *
 * The guardian's token is 32 random bytes written as 43 characters of base64url; only its SHA-256 is
 * stored, and the token itself appears only in the link of the guardian's email.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import { isId } from '@platform/core/access/scopes';

import { type StepKey, isStepKey } from './steps.ts';

/** The shortest time from drawing a step to posting it: 2 seconds (decision 16). */
export const MIN_FILL_MS = 2_000;

/** The oldest drawing a post may come from: 24 hours (decision 16). */
export const MAX_AGE_MS = 86_400_000;

/** The fewest bytes of the form secret: those of the HMAC's own output. */
const LEAST_SECRET = 32;

/** The longest token read; a real one is about 200 characters. */
const MOST_TOKEN = 512;

/** What the MAC is taken over before the payload: the name of this token. */
const LABEL = 'apply-form-token\n';

/** A season as a route names it: its slug (or its id, which has the same form). */
const SEASON = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MOST_SEASON = 60;

/** A moment in milliseconds, in decimal, without a sign or a leading zero. */
const MILLISECONDS = /^(?:0|[1-9][0-9]{0,15})$/;

/** The letters of base64url. */
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** The length of an HMAC-SHA256 written in base64url without padding. */
const MAC_LETTERS = 43;

/** The guardian's token: 32 bytes, 43 letters of base64url. */
const GUARDIAN_BYTES = 32;
const GUARDIAN_LETTERS = 43;

/** What a form token holds. */
export interface FormClaim {
  /** The application's id; absent on the first step, before the draft exists. */
  application?: string;
  /** The season's slug or id. */
  season: string;
  step: StepKey;
  /** When the step was drawn, in milliseconds since the Unix epoch. */
  at: number;
  /** The submission id (a UUID), the `idempotency_key` of a send (decision 20). */
  submission: string;
}

/**
 * Why a token is not read: `form`, out of form; `signature`, not signed under this secret (a changed
 * character included); `fast`, drawn less than 2 seconds before (or after) the read; `stale`, drawn more
 * than 24 hours before.
 */
export type FormTokenRefusal = 'form' | 'signature' | 'fast' | 'stale';

function checkSecret(secret: Uint8Array): void {
  if (!(secret instanceof Uint8Array) || secret.length < LEAST_SECRET) {
    throw new RangeError('The argument secret holds fewer than 32 bytes');
  }
}

function mac(secret: Uint8Array, payload: string): Buffer {
  return createHmac('sha256', secret).update(LABEL, 'utf8').update(payload, 'utf8').digest();
}

/** The bytes of `text` when it is base64url in its canonical spelling, otherwise `undefined`. */
function decode(text: string): Buffer | undefined {
  if (!BASE64URL.test(text)) return undefined;
  const bytes = Buffer.from(text, 'base64url');
  // The last letter can carry bits the bytes do not hold; a spelling other than the canonical one is
  // refused, so that changing such a letter does not give a token that reads the same.
  return bytes.toString('base64url') === text ? bytes : undefined;
}

function isSeason(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MOST_SEASON && SEASON.test(value);
}

function isMoment(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * The form token of one drawing of a step. Throws a `RangeError` that names the argument at fault, never its
 * value: a secret under 32 bytes, an application or a submission that is no id, a season that is no slug, a
 * step that is not one, a moment that is no whole number of milliseconds.
 */
export function issueFormToken(
  secret: Uint8Array,
  claim: {
    application?: string | undefined;
    season: string;
    step: StepKey;
    at: number;
    submission: string;
  },
): string {
  checkSecret(secret);
  if (claim.application !== undefined && !isId(claim.application)) {
    throw new RangeError('The argument claim.application is not an id');
  }
  if (!isSeason(claim.season)) throw new RangeError('The argument claim.season is not a season');
  if (!isStepKey(claim.step)) throw new RangeError('The argument claim.step is not a step');
  if (!isMoment(claim.at)) throw new RangeError('The argument claim.at is not a moment');
  if (!isId(claim.submission)) throw new RangeError('The argument claim.submission is not an id');

  const payload = [
    claim.application ?? '',
    claim.season,
    claim.step,
    String(claim.at),
    claim.submission,
  ].join('.');
  return `${Buffer.from(payload, 'utf8').toString('base64url')}.${mac(secret, payload).toString('base64url')}`;
}

/**
 * The claim of a form token signed under `secret`, read at `now` (milliseconds since the Unix epoch), or the
 * reason it is refused. The signature is checked before anything the payload says is believed, and the time
 * after the payload's form: at least 2 seconds and at most 24 hours since the step was drawn. Throws a
 * `RangeError` only for a secret under 32 bytes.
 */
export function readFormToken(
  secret: Uint8Array,
  token: string,
  now: number,
): { ok: true; claim: FormClaim } | { ok: false; reason: FormTokenRefusal } {
  checkSecret(secret);
  if (typeof token !== 'string' || token.length > MOST_TOKEN) return { ok: false, reason: 'form' };
  const parts = token.split('.');
  if (parts.length !== 2) return { ok: false, reason: 'form' };
  const [encodedPayload = '', encodedMac = ''] = parts;
  if (
    !BASE64URL.test(encodedPayload) ||
    !BASE64URL.test(encodedMac) ||
    encodedMac.length !== MAC_LETTERS
  ) {
    return { ok: false, reason: 'form' };
  }

  // Letters of the right alphabet and length that are not the bytes signed, in their one spelling, under
  // this secret: a changed character or another secret.
  const payloadBytes = decode(encodedPayload);
  const given = decode(encodedMac);
  if (payloadBytes === undefined || given === undefined) return { ok: false, reason: 'signature' };
  const payload = payloadBytes.toString('utf8');
  const expected = mac(secret, payload);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: 'signature' };
  }

  const fields = payload.split('.');
  if (fields.length !== 5) return { ok: false, reason: 'form' };
  const [application = '', season = '', step = '', at = '', submission = ''] = fields;
  if (application !== '' && !isId(application)) return { ok: false, reason: 'form' };
  if (!isSeason(season) || !isStepKey(step) || !MILLISECONDS.test(at) || !isId(submission)) {
    return { ok: false, reason: 'form' };
  }
  const drawn = Number(at);
  if (!Number.isSafeInteger(drawn)) return { ok: false, reason: 'form' };

  const elapsed = now - drawn;
  // A drawing in the future reads as too fast: the post waits as a quick one would.
  if (!(elapsed >= MIN_FILL_MS)) return { ok: false, reason: 'fast' };
  if (elapsed > MAX_AGE_MS) return { ok: false, reason: 'stale' };

  const claim: FormClaim = { season, step, at: drawn, submission };
  if (application !== '') claim.application = application;
  return { ok: true, claim };
}

function digest(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(createHash('sha256').update(bytes).digest());
}

/**
 * A new guardian's token: 32 random bytes written as 43 characters of base64url, and the SHA-256 of those
 * bytes, the only form of it the database keeps (decision 22).
 */
export function newGuardianToken(): { token: string; hash: Uint8Array } {
  const bytes = randomBytes(GUARDIAN_BYTES);
  try {
    return { token: bytes.toString('base64url'), hash: digest(bytes) };
  } finally {
    bytes.fill(0);
  }
}

/**
 * The SHA-256 of a guardian's token as a link presents it, or `undefined` for anything that is not 43
 * characters of base64url in their canonical spelling. Nothing is read or thrown either way, so a page can
 * check a token's form before it reads anything.
 */
export function guardianTokenHash(token: string): Uint8Array | undefined {
  if (typeof token !== 'string' || token.length !== GUARDIAN_LETTERS) return undefined;
  const bytes = decode(token);
  if (bytes?.length !== GUARDIAN_BYTES) return undefined;
  try {
    return digest(bytes);
  } finally {
    bytes.fill(0);
  }
}
