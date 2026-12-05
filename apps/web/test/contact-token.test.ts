/**
 * The form token (docs/slices/P1-09.md, decision 8 step 3 and step 5, "The pieces": `src/forms/token.ts`,
 * acceptance test 2): base64url of the form's kind, the moment it was drawn and a submission id, signed with
 * HMAC-SHA256 under `WEB_FORM_SECRET`. A token out of form, of the other form or signed otherwise is
 * `invalid`; one read before 3 seconds is `too_fast`, one read after 24 hours is `expired`.
 */
import { createHmac } from 'node:crypto';

import { describe, expect, test } from 'vitest';

import { issueToken, MAX_AGE_SECONDS, MIN_FILL_SECONDS, readToken } from '../src/forms/token.ts';

/** Two invented secrets of 32 bytes, written in base64 as `WEB_FORM_SECRET` is. */
const SECRET = Buffer.alloc(32, 7).toString('base64');
const OTHER_SECRET = Buffer.alloc(32, 9).toString('base64');

const DRAWN = Date.UTC(2027, 2, 14, 9, 30, 0);
const SECOND = 1000;
const DAY = 86_400 * SECOND;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** The submission id of a token taken, or what the reading gave when it was refused. */
function submissionOf(read: ReturnType<typeof readToken>): string {
  return typeof read === 'string' ? `refused: ${read}` : read.submission;
}

/**
 * The token with the character at `index` replaced. A base64url character is turned into the one whose value
 * differs in its highest bit, which every character of an encoding carries, the last one included; any other
 * character (a separator) becomes `A`.
 */
function changedAt(token: string, index: number): string {
  const char = token.charAt(index);
  const value = BASE64URL.indexOf(char);
  const replacement = value === -1 ? 'A' : BASE64URL.charAt(value ^ 32);
  return `${token.slice(0, index)}${replacement}${token.slice(index + 1)}`;
}

/**
 * A token made by hand under `secret` for the payload given, in the spelling of decision 8 step 3: the
 * payload and its HMAC-SHA256, each in base64url, joined by a dot.
 */
function signed(payload: string, secret: string): string {
  const mac = createHmac('sha256', secret).update(payload, 'utf8').digest('base64url');
  return `${Buffer.from(payload, 'utf8').toString('base64url')}.${mac}`;
}

describe('test 2: the figures of the fill time', () => {
  test('are 3 seconds and 24 hours', () => {
    expect(MIN_FILL_SECONDS).toBe(3);
    expect(MAX_AGE_SECONDS).toBe(86_400);
  });
});

describe('test 2: a token read back', () => {
  test.each(['message', 'location'] as const)('of the %s form gives its submission id', (kind) => {
    const token = issueToken(kind, SECRET, DRAWN);
    const read = readToken(token, kind, SECRET, DRAWN + 5 * SECOND);
    expect(submissionOf(read)).toMatch(UUID);
  });

  test('gives the same submission id at each reading', () => {
    const token = issueToken('message', SECRET, DRAWN);
    const first = readToken(token, 'message', SECRET, DRAWN + 4 * SECOND);
    const second = readToken(token, 'message', SECRET, DRAWN + 60 * SECOND);
    expect(typeof first).toBe('object');
    expect(second).toEqual(first);
  });

  test('of another drawing carries another submission id', () => {
    const one = readToken(
      issueToken('message', SECRET, DRAWN),
      'message',
      SECRET,
      DRAWN + 10 * SECOND,
    );
    const two = readToken(
      issueToken('message', SECRET, DRAWN),
      'message',
      SECRET,
      DRAWN + 10 * SECOND,
    );
    expect(submissionOf(one)).toMatch(UUID);
    expect(submissionOf(two)).toMatch(UUID);
    expect(one).not.toEqual(two);
  });

  test('is written in base64url characters and its separators only', () => {
    const token = issueToken('location', SECRET, DRAWN);
    expect(token).toMatch(/^[A-Za-z0-9_.-]+$/);
    // The secret is never part of what the page holds.
    expect(token).not.toContain(SECRET);
  });

  test('is taken at exactly 3 seconds and at exactly 24 hours', () => {
    const token = issueToken('message', SECRET, DRAWN);
    expect(submissionOf(readToken(token, 'message', SECRET, DRAWN + 3 * SECOND))).toMatch(UUID);
    expect(submissionOf(readToken(token, 'message', SECRET, DRAWN + DAY))).toMatch(UUID);
  });
});

describe('test 2: a token refused', () => {
  test('of the other form is invalid, both ways', () => {
    const message = issueToken('message', SECRET, DRAWN);
    const location = issueToken('location', SECRET, DRAWN);
    expect(readToken(message, 'location', SECRET, DRAWN + 10 * SECOND)).toBe('invalid');
    expect(readToken(location, 'message', SECRET, DRAWN + 10 * SECOND)).toBe('invalid');
  });

  test('with any one character changed is invalid', () => {
    const token = issueToken('message', SECRET, DRAWN);
    expect(readToken(token, 'message', SECRET, DRAWN + 10 * SECOND)).not.toBe('invalid');
    for (let index = 0; index < token.length; index += 1) {
      const changed = changedAt(token, index);
      expect(changed).not.toBe(token);
      expect(readToken(changed, 'message', SECRET, DRAWN + 10 * SECOND), `at ${index}`).toBe(
        'invalid',
      );
    }
  });

  test('signed under another secret is invalid', () => {
    const token = issueToken('message', OTHER_SECRET, DRAWN);
    expect(readToken(token, 'message', OTHER_SECRET, DRAWN + 10 * SECOND)).not.toBe('invalid');
    expect(readToken(token, 'message', SECRET, DRAWN + 10 * SECOND)).toBe('invalid');
  });

  test('read after 2 seconds is too fast', () => {
    const token = issueToken('message', SECRET, DRAWN);
    expect(readToken(token, 'message', SECRET, DRAWN + 2 * SECOND)).toBe('too_fast');
    expect(readToken(token, 'message', SECRET, DRAWN + 3 * SECOND - 1)).toBe('too_fast');
    expect(readToken(token, 'message', SECRET, DRAWN)).toBe('too_fast');
  });

  test('read after 24 hours and a second is expired', () => {
    const token = issueToken('location', SECRET, DRAWN);
    expect(readToken(token, 'location', SECRET, DRAWN + DAY + SECOND)).toBe('expired');
    expect(readToken(token, 'location', SECRET, DRAWN + 7 * DAY)).toBe('expired');
  });

  test('read before the moment it was drawn is not taken', () => {
    const token = issueToken('message', SECRET, DRAWN);
    expect(typeof readToken(token, 'message', SECRET, DRAWN - 10 * SECOND)).toBe('string');
  });

  test.each([
    ['empty', ''],
    ['not base64url', '!!!!.????'],
    ['a dot alone', '.'],
    ['plain text', 'message.1773480600000.00000000-0000-4000-8000-000000000000'],
    ['very long', 'A'.repeat(10_000)],
  ])('out of form (%s) is invalid', (_what, value) => {
    expect(readToken(value, 'message', SECRET, DRAWN + 10 * SECOND)).toBe('invalid');
  });

  test('signed under the secret but carrying a submission id that is no UUID is invalid', () => {
    // The submission id of a token is a UUID (decision 8 step 3); the same payload with one is read.
    const uuid = '3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f';
    expect(
      submissionOf(
        readToken(
          signed(`message.${String(DRAWN)}.${uuid}`, SECRET),
          'message',
          SECRET,
          DRAWN + 10 * SECOND,
        ),
      ),
    ).toBe(uuid);
    for (const submission of ['', 'not-a-submission', uuid.toUpperCase(), `${uuid}0`, '1']) {
      const token = signed(`message.${String(DRAWN)}.${submission}`, SECRET);
      expect(readToken(token, 'message', SECRET, DRAWN + 10 * SECOND), submission).toBe('invalid');
    }
  });

  test('cut short at either end is invalid', () => {
    const token = issueToken('message', SECRET, DRAWN);
    expect(readToken(token.slice(0, -1), 'message', SECRET, DRAWN + 10 * SECOND)).toBe('invalid');
    expect(readToken(token.slice(1), 'message', SECRET, DRAWN + 10 * SECOND)).toBe('invalid');
  });
});
