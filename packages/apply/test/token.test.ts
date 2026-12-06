/**
 * The form token of a step and the guardian's link token (docs/slices/P1-12.md, decisions 16 and 22;
 * acceptance tests 7 and 8). Written from the slice's text alone: `issueFormToken`, `readFormToken`,
 * `newGuardianToken` and `guardianTokenHash` as "The pieces" name them. Moments are milliseconds, as
 * `Date.now()` gives them; the fill time of decision 16 is at least 2 seconds and at most 24 hours.
 */
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';

import { describe, expect, test } from 'vitest';

import {
  guardianTokenHash,
  issueFormToken,
  newGuardianToken,
  readFormToken,
} from '../src/token.ts';

const SECOND = 1000;
const HOUR = 3600 * SECOND;
const DRAWN = Date.parse('2026-12-06T09:00:00.000Z');

const SECRET = new Uint8Array(randomBytes(32));
const OTHER_SECRET = new Uint8Array(randomBytes(32));

const CLAIM = {
  application: randomUUID(),
  season: randomUUID(),
  step: 'contact' as const,
  at: DRAWN,
  submission: randomUUID(),
};

/** The claim of a season's first step, before the application exists. */
const FIRST_CLAIM = {
  season: randomUUID(),
  step: 'about' as const,
  at: DRAWN,
  submission: randomUUID(),
};

const BASE64URL = /^[A-Za-z0-9_-]+$/;
const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

/**
 * The same text with the character at `index` replaced. A character of the base64url alphabet is replaced
 * by the one 32 places away, which changes the highest of its six bits: a bit every encoded byte uses, so
 * the change is one of the bytes and not of the unused bits of a last character.
 */
function changedAt(text: string, index: number): string {
  const position = BASE64URL_ALPHABET.indexOf(text.charAt(index));
  const replacement = position < 0 ? 'A' : BASE64URL_ALPHABET.charAt(position ^ 32);
  return text.slice(0, index) + replacement + text.slice(index + 1);
}

describe('7. issueFormToken and readFormToken', () => {
  test('7. a token read back a minute after it was drawn gives its claim', () => {
    const token = issueFormToken(SECRET, CLAIM);
    expect(typeof token).toBe('string');
    expect(token.length).toBeGreaterThan(0);
    expect(readFormToken(SECRET, token, DRAWN + 60 * SECOND)).toEqual({ ok: true, claim: CLAIM });
  });

  test('7. a claim without an application reads back without one', () => {
    const token = issueFormToken(SECRET, FIRST_CLAIM);
    const read = readFormToken(SECRET, token, DRAWN + 60 * SECOND);
    expect(read).toEqual({ ok: true, claim: FIRST_CLAIM });
    expect(read.ok && 'application' in read.claim ? read.claim.application : undefined).toBe(
      undefined,
    );
  });

  test('7. two claims that differ give two tokens, each reading back its own claim', () => {
    const one = issueFormToken(SECRET, CLAIM);
    const other = issueFormToken(SECRET, { ...CLAIM, step: 'church' });
    expect(other).not.toBe(one);
    expect(readFormToken(SECRET, other, DRAWN + 60 * SECOND)).toEqual({
      ok: true,
      claim: { ...CLAIM, step: 'church' },
    });
  });

  test('7. a token holds the secret in no form', () => {
    const token = issueFormToken(SECRET, CLAIM);
    expect(token).not.toContain(Buffer.from(SECRET).toString('base64url'));
    expect(token).not.toContain(hex(SECRET));
  });

  test('7. every changed character of a token is refused, by its signature or its form', () => {
    const token = issueFormToken(SECRET, CLAIM);
    for (let index = 0; index < token.length; index += 1) {
      const changed = changedAt(token, index);
      const read = readFormToken(SECRET, changed, DRAWN + 60 * SECOND);
      expect(read.ok, `position ${String(index)}`).toBe(false);
      if (!read.ok)
        expect(['signature', 'form'], `position ${String(index)}`).toContain(read.reason);
    }
  });

  test('7. a character of the alphabet changed in the middle of the token is refused', () => {
    const token = issueFormToken(SECRET, CLAIM);
    const middle = Math.floor(token.length / 2);
    const read = readFormToken(SECRET, changedAt(token, middle), DRAWN + 60 * SECOND);
    expect(read.ok).toBe(false);
  });

  test("7. a token signed under another secret is refused with 'signature'", () => {
    const token = issueFormToken(OTHER_SECRET, CLAIM);
    expect(readFormToken(SECRET, token, DRAWN + 60 * SECOND)).toEqual({
      ok: false,
      reason: 'signature',
    });
  });

  /**
   * A token of the claim's payload signed by hand under `secret`, the MAC taken over `label` and the
   * payload, as the module's header describes it.
   */
  function signedWith(secret: Uint8Array, label: string): string {
    const payload = [
      CLAIM.application,
      CLAIM.season,
      CLAIM.step,
      String(CLAIM.at),
      CLAIM.submission,
    ].join('.');
    const mac = createHmac('sha256', secret).update(label, 'utf8').update(payload, 'utf8').digest();
    return `${Buffer.from(payload, 'utf8').toString('base64url')}.${mac.toString('base64url')}`;
  }

  test("7. the payload signed by hand over the token's label is the token issueFormToken gives", () => {
    const token = signedWith(SECRET, 'apply-form-token\n');
    expect(token).toBe(issueFormToken(SECRET, CLAIM));
    expect(readFormToken(SECRET, token, DRAWN + 60 * SECOND)).toEqual({ ok: true, claim: CLAIM });
  });

  test.each([
    ['without a label', ''],
    ['over another label', 'apply-other-token\n'],
    ['over the label without its line break', 'apply-form-token'],
  ])("7. the payload signed under the same secret %s is refused with 'signature'", (_, label) => {
    expect(readFormToken(SECRET, signedWith(SECRET, label), DRAWN + 60 * SECOND)).toEqual({
      ok: false,
      reason: 'signature',
    });
  });

  test("7. a read 1 second after the step was drawn is refused with 'fast'", () => {
    const token = issueFormToken(SECRET, CLAIM);
    expect(readFormToken(SECRET, token, DRAWN + SECOND)).toEqual({ ok: false, reason: 'fast' });
  });

  test("7. a read at the moment the step was drawn is refused with 'fast'", () => {
    const token = issueFormToken(SECRET, CLAIM);
    expect(readFormToken(SECRET, token, DRAWN)).toEqual({ ok: false, reason: 'fast' });
  });

  test('7. a read 2 seconds after the step was drawn gives the claim', () => {
    const token = issueFormToken(SECRET, CLAIM);
    expect(readFormToken(SECRET, token, DRAWN + 2 * SECOND)).toEqual({ ok: true, claim: CLAIM });
  });

  test('7. a read 24 hours after the step was drawn gives the claim', () => {
    const token = issueFormToken(SECRET, CLAIM);
    expect(readFormToken(SECRET, token, DRAWN + 24 * HOUR)).toEqual({ ok: true, claim: CLAIM });
  });

  test("7. a read 24 hours and a second after the step was drawn is refused with 'stale'", () => {
    const token = issueFormToken(SECRET, CLAIM);
    expect(readFormToken(SECRET, token, DRAWN + 24 * HOUR + SECOND)).toEqual({
      ok: false,
      reason: 'stale',
    });
  });

  test("7. a token under another secret is refused with 'signature' even when its time is fast", () => {
    const token = issueFormToken(OTHER_SECRET, CLAIM);
    expect(readFormToken(SECRET, token, DRAWN + SECOND)).toEqual({
      ok: false,
      reason: 'signature',
    });
  });

  test.each(['', 'not a token', '\u0000', 'Înscriere'])("7. %j is refused with 'form'", (text) => {
    expect(readFormToken(SECRET, text, DRAWN + 60 * SECOND)).toEqual({
      ok: false,
      reason: 'form',
    });
  });

  test.each(['.', '..', 'a.b.c.d'])("7. %j is refused with 'form' or 'signature'", (text) => {
    const read = readFormToken(SECRET, text, DRAWN + 60 * SECOND);
    expect(read.ok).toBe(false);
    if (!read.ok) expect(['form', 'signature']).toContain(read.reason);
  });

  test("7. a token cut short is refused with 'form' or 'signature', never read", () => {
    const token = issueFormToken(SECRET, CLAIM);
    for (const cut of [1, Math.floor(token.length / 2), token.length - 1]) {
      const read = readFormToken(SECRET, token.slice(0, cut), DRAWN + 60 * SECOND);
      expect(read.ok).toBe(false);
      if (!read.ok) expect(['form', 'signature']).toContain(read.reason);
    }
  });

  test('7. a token with a character added at its end is refused', () => {
    const token = issueFormToken(SECRET, CLAIM);
    expect(readFormToken(SECRET, `${token}A`, DRAWN + 60 * SECOND).ok).toBe(false);
  });

  test("7. a read before the moment the step was drawn is refused with 'fast'", () => {
    const token = issueFormToken(SECRET, CLAIM);
    for (const early of [1, 2 * SECOND, 3 * SECOND, HOUR, 24 * HOUR]) {
      expect(readFormToken(SECRET, token, DRAWN - early), String(early)).toEqual({
        ok: false,
        reason: 'fast',
      });
    }
  });

  /** A token of `payload` signed by hand under `secret` over the token's label. */
  function signedPayload(secret: Uint8Array, payload: string): string {
    const mac = createHmac('sha256', secret)
      .update('apply-form-token\n', 'utf8')
      .update(payload, 'utf8')
      .digest();
    return `${Buffer.from(payload, 'utf8').toString('base64url')}.${mac.toString('base64url')}`;
  }

  /** The five fields of the claim's payload, in the order the module's header gives them. */
  const FIELDS = [CLAIM.application, CLAIM.season, CLAIM.step, String(CLAIM.at), CLAIM.submission];

  test("7. a signed payload of five fields is read; a sixth field is refused with 'form'", () => {
    expect(readFormToken(SECRET, signedPayload(SECRET, FIELDS.join('.')), DRAWN + HOUR)).toEqual({
      ok: true,
      claim: CLAIM,
    });
    for (const extra of ['', 'extra', randomUUID()]) {
      const token = signedPayload(SECRET, [...FIELDS, extra].join('.'));
      expect(readFormToken(SECRET, token, DRAWN + HOUR), extra).toEqual({
        ok: false,
        reason: 'form',
      });
    }
  });

  test("7. a signed payload whose step is no step of the form is refused with 'form'", () => {
    for (const step of ['payment', 'Contact', 'contact ', 'step']) {
      const payload = [CLAIM.application, CLAIM.season, step, String(CLAIM.at), CLAIM.submission];
      const token = signedPayload(SECRET, payload.join('.'));
      expect(readFormToken(SECRET, token, DRAWN + HOUR), step).toEqual({
        ok: false,
        reason: 'form',
      });
    }
  });

  test('7. issueFormToken throws a RangeError for a step that is no step of the form', () => {
    for (const step of ['payment', 'Contact', 'step']) {
      expect(() => issueFormToken(SECRET, { ...CLAIM, step: step as 'contact' }), step).toThrow(
        RangeError,
      );
    }
  });

  /**
   * The same base64url text with the low bit of its last letter flipped: where that letter carries bits
   * the bytes do not hold, the text is another spelling of the same bytes.
   */
  function respelled(text: string): string {
    const position = BASE64URL_ALPHABET.indexOf(text.charAt(text.length - 1));
    return text.slice(0, -1) + BASE64URL_ALPHABET.charAt(position ^ 1);
  }

  test("7. the MAC in another spelling of the same bytes is refused with 'signature'", () => {
    const token = issueFormToken(SECRET, CLAIM);
    const [payload = '', mac = ''] = token.split('.');
    const other = respelled(mac);
    // 32 bytes in 43 letters leave two bits of the last letter unused: the bytes are the same.
    expect(other).not.toBe(mac);
    expect(hex(Buffer.from(other, 'base64url'))).toBe(hex(Buffer.from(mac, 'base64url')));
    expect(readFormToken(SECRET, `${payload}.${other}`, DRAWN + HOUR)).toEqual({
      ok: false,
      reason: 'signature',
    });
  });

  test("7. the payload in another spelling of the same bytes is refused with 'signature'", () => {
    const token = issueFormToken(SECRET, FIRST_CLAIM);
    const [payload = '', mac = ''] = token.split('.');
    const other = respelled(payload);
    // The payload of a first step is 94 bytes, one past a multiple of 3: its last letter carries four
    // unused bits, so the bytes are the same.
    expect(Buffer.from(payload, 'base64url').length % 3).toBe(1);
    expect(other).not.toBe(payload);
    expect(hex(Buffer.from(other, 'base64url'))).toBe(hex(Buffer.from(payload, 'base64url')));
    expect(readFormToken(SECRET, `${other}.${mac}`, DRAWN + HOUR)).toEqual({
      ok: false,
      reason: 'signature',
    });
  });
});

describe('8. newGuardianToken and guardianTokenHash', () => {
  test('8. a new token is 43 base64url characters of 32 bytes, with a hash of 32 bytes', () => {
    const { token, hash } = newGuardianToken();
    expect(token).toHaveLength(43);
    expect(token).toMatch(BASE64URL);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(hash).toBeInstanceOf(Uint8Array);
    expect(hash).toHaveLength(32);
  });

  test('8. the hash is the SHA-256 of the token, and guardianTokenHash gives the same bytes', () => {
    const { token, hash } = newGuardianToken();
    const ofText = createHash('sha256').update(token, 'utf8').digest('hex');
    const ofBytes = createHash('sha256').update(Buffer.from(token, 'base64url')).digest('hex');
    expect([ofText, ofBytes]).toContain(hex(hash));
    const again = guardianTokenHash(token);
    expect(again).toBeInstanceOf(Uint8Array);
    expect(hex(again ?? new Uint8Array())).toBe(hex(hash));
  });

  test('8. the hash is not the token: the token cannot be read back from what is stored', () => {
    const { token, hash } = newGuardianToken();
    expect(hex(hash)).not.toBe(Buffer.from(token, 'base64url').toString('hex'));
  });

  test('8. two new tokens differ, and so do their hashes', () => {
    const tokens = new Set<string>();
    const hashes = new Set<string>();
    for (let round = 0; round < 50; round += 1) {
      const { token, hash } = newGuardianToken();
      tokens.add(token);
      hashes.add(hex(hash));
    }
    expect(tokens.size).toBe(50);
    expect(hashes.size).toBe(50);
  });

  test('8. any 43 characters of the base64url alphabet give a hash of 32 bytes', () => {
    for (const token of ['A'.repeat(43), `${'_'.repeat(42)}w`, `${'-'.repeat(42)}A`]) {
      const hash = guardianTokenHash(token);
      expect(hash, token).toBeInstanceOf(Uint8Array);
      expect(hash, token).toHaveLength(32);
    }
  });

  test('8. one changed character gives another hash', () => {
    const { token, hash } = newGuardianToken();
    const changed = changedAt(token, 10);
    expect(hex(guardianTokenHash(changed) ?? new Uint8Array())).not.toBe(hex(hash));
  });

  const VALID = newGuardianToken().token;
  const REFUSED: readonly [string, string][] = [
    ['the empty text', ''],
    ['42 characters', VALID.slice(0, 42)],
    ['44 characters', `${VALID}A`],
    ['the token with padding', `${VALID}=`],
    ['the token with a trailing line break', `${VALID}\n`],
    ['the token with a leading space', ` ${VALID.slice(1)}`],
    ['a plus sign', `+${VALID.slice(1)}`],
    ['a slash', `/${VALID.slice(1)}`],
    ['an equals sign inside', `${VALID.slice(0, 20)}=${VALID.slice(21)}`],
    ['a dot', `${VALID.slice(0, 42)}.`],
    ['a letter with a diacritic', `ă${VALID.slice(1)}`],
    ['a control character', `\u0000${VALID.slice(1)}`],
    ['a zero-width character', `${VALID.slice(0, 42)}\u200b`],
    ['a long text', 'A'.repeat(4096)],
    ['the hex of 32 bytes', randomBytes(32).toString('hex')],
    ['standard base64 of 32 bytes', `${randomBytes(32).toString('base64').slice(0, 42)}+`],
  ];

  test.each(REFUSED)(
    '8. guardianTokenHash refuses %s with undefined, without throwing',
    (_, text) => {
      let hash: Uint8Array | undefined = new Uint8Array(1);
      expect(() => {
        hash = guardianTokenHash(text);
      }).not.toThrow();
      expect(hash).toBeUndefined();
    },
  );

  test('8. the alphabet the token is checked against is base64url and nothing else', () => {
    // Every character of the alphabet is taken in the last place but one; a character outside it is not.
    for (const character of BASE64URL_ALPHABET) {
      const token = `${'A'.repeat(41)}${character}A`;
      expect(guardianTokenHash(token), character).toBeInstanceOf(Uint8Array);
    }
    for (const character of ['+', '/', '=', '.', '~', '!', '%', '*', ' ']) {
      const token = `${'A'.repeat(41)}${character}A`;
      expect(guardianTokenHash(token), character).toBeUndefined();
    }
  });
});
