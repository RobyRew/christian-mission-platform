import { describe, expect, test } from 'vitest';

import { EmailError } from '../src/errors.ts';
import { MAIL_ADDRESS, normalizeAddress, parseQueuedMessage, PRIORITIES } from '../src/message.ts';

function valid(): Record<string, unknown> {
  return {
    priority: 'transactional',
    kind: 'application.received',
    recipient: 'ana@example.org',
    locale: 'en',
    subject: 'Your application arrived',
    text: 'Thank you.',
    html: '<p>Thank you.</p>',
  };
}

/** Parses `input` and returns the error it throws; fails the test when nothing is thrown. */
function refusal(input: unknown): EmailError {
  try {
    parseQueuedMessage(input);
  } catch (error) {
    expect(error).toBeInstanceOf(EmailError);
    if (error instanceof EmailError) return error;
  }
  throw new Error('parseQueuedMessage did not throw');
}

function expectRefused(patch: Record<string, unknown>, field: string, secret?: string): void {
  const error = refusal({ ...valid(), ...patch });
  expect(error.code).toBe('invalid');
  expect(error.field).toBe(field);
  expect(error.message).toContain(field);
  if (secret !== undefined) expect(error.message).not.toContain(secret);
}

describe('PRIORITIES', () => {
  test('number the three priorities from the most urgent', () => {
    expect(PRIORITIES).toEqual({ transactional: 0, digest: 1, bulk: 2 });
  });
});

describe('normalizeAddress', () => {
  test('trims and lower-cases an address', () => {
    expect(normalizeAddress('  Ana@Example.ORG ')).toBe('ana@example.org');
  });

  test('leaves an address in its normal form as it is', () => {
    expect(normalizeAddress('ana@example.org')).toBe('ana@example.org');
  });

  test.each([
    ['a line break', 'ana@example.org\nbcc@example.org'],
    ['a comma', 'ana@example.org,bob@example.org'],
    ['two at signs', 'ana@bob@example.org'],
    ['no at sign', 'ana.example.org'],
    ['a space inside', 'an a@example.org'],
    ['angle brackets', '<ana@example.org>'],
    ['nothing before the at sign', '@example.org'],
    ['nothing after the at sign', 'ana@'],
    ['no characters', ''],
    ['only spaces', '   '],
  ])('refuses an address with %s, naming the recipient and not the value', (_name, value) => {
    let thrown: unknown;
    try {
      normalizeAddress(value);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(EmailError);
    if (thrown instanceof EmailError) {
      expect(thrown.code).toBe('invalid');
      expect(thrown.field).toBe('recipient');
      expect(thrown.message).not.toContain('ana');
    }
  });

  test('accepts an address of 254 characters and refuses one of 255', () => {
    const local = 'a'.repeat(254 - '@example.org'.length);
    expect(normalizeAddress(`${local}@example.org`)).toHaveLength(254);
    expect(() => normalizeAddress(`${local}a@example.org`)).toThrow(EmailError);
  });
});

/**
 * Spellings a mail client reads as something other than one plain mailbox, or that need an extension of
 * SMTP (ruling 1 of the review, acceptance test 36). The old form took each of them.
 */
const OUT_OF_FORM: readonly (readonly [string, string])[] = [
  ['a comment in brackets', 'ana@example.org(1)'],
  ['a comment before the at sign', 'ana(note)@example.org'],
  ['a quoted name', '"Ana"ana@example.org'],
  ['a quoted local part', '"ana"@example.org'],
  ['a colon', 'group:ana@example.org'],
  ['a semicolon', 'ana@example.org;'],
  ['a square bracket', 'ana@[192.0.2.1]'],
  ['a backslash', 'an\\a@example.org'],
  ['a letter outside ASCII', 'ana@exämple.org'],
  ['a letter outside ASCII before the at sign', 'anä@example.org'],
  ['the Kelvin sign, which lower-cases to k', 'Kate@example.org'],
  ['an underscore in the domain', 'ana@exa_mple.org'],
  ['an empty label in the domain', 'ana@example..org'],
];

describe('the form of an address', () => {
  test.each(OUT_OF_FORM)('MAIL_ADDRESS refuses an address with %s', (_name, value) => {
    expect(MAIL_ADDRESS.test(value)).toBe(false);
  });

  test('MAIL_ADDRESS refuses a capital letter, which the outbox stores lower-cased', () => {
    expect(MAIL_ADDRESS.test('Ana@example.org')).toBe(false);
    expect(MAIL_ADDRESS.test('ana@Example.org')).toBe(false);
  });

  test.each([
    "o'brien+tag@example.org",
    "!#$%&'*+/=?^_`{|}~-@example.org",
    'ana.maria-1@mail-2.example.org',
    'a@b',
  ])('MAIL_ADDRESS takes %s', (value) => {
    expect(MAIL_ADDRESS.test(value)).toBe(true);
  });
});

describe('parseQueuedMessage', () => {
  test('returns a message in its form', () => {
    expect(parseQueuedMessage(valid())).toEqual(valid());
  });

  test('normalises the recipient and the reply-to address', () => {
    const parsed = parseQueuedMessage({
      ...valid(),
      recipient: ' Ana@Example.ORG ',
      replyTo: ' Missions@Example.ORG',
    });
    expect(parsed.recipient).toBe('ana@example.org');
    expect(parsed.replyTo).toBe('missions@example.org');
  });

  test('refuses a value that is not an object', () => {
    for (const input of [null, undefined, 'text', 7, []]) {
      const error = refusal(input);
      expect(error.code).toBe('invalid');
    }
  });

  describe('a recipient', () => {
    test.each([
      ['with a line break', 'ana@example.org\nbcc@example.org'],
      ['with a comma', 'ana@example.org,bob@example.org'],
      ['with two at signs', 'ana@bob@example.org'],
      ['with no at sign', 'ana.example.org'],
    ])('%s is refused at the recipient, without its value in the message', (_name, value) => {
      expectRefused({ recipient: value }, 'recipient', 'ana');
    });

    test('longer than 254 characters is refused', () => {
      const local = 'a'.repeat(255 - '@example.org'.length);
      expectRefused({ recipient: `${local}@example.org` }, 'recipient');
    });
  });

  describe('a recipient out of the form of ruling 1', () => {
    test.each(OUT_OF_FORM)(
      'with %s is refused at the recipient, without its value in the message',
      (_name, value) => {
        expectRefused({ recipient: value }, 'recipient', value);
      },
    );

    test.each(OUT_OF_FORM)('with %s is refused at replyTo', (_name, value) => {
      expectRefused({ replyTo: value }, 'replyTo', value);
    });

    test("o'brien+tag@example.org is taken as it is", () => {
      expect(
        parseQueuedMessage({ ...valid(), recipient: "o'brien+tag@example.org" }).recipient,
      ).toBe("o'brien+tag@example.org");
    });

    test('a capital letter does not reach the stored recipient', () => {
      const parsed = parseQueuedMessage({ ...valid(), recipient: 'O.Brien@Example.ORG' });
      expect(parsed.recipient).toBe('o.brien@example.org');
      expect(MAIL_ADDRESS.test(parsed.recipient)).toBe(true);
    });
  });

  describe('a reply-to address', () => {
    test('out of form is refused at replyTo', () => {
      expectRefused({ replyTo: 'missions@example.org, other@example.org' }, 'replyTo', 'missions');
    });
  });

  describe('a subject', () => {
    test('of 200 characters is accepted', () => {
      expect(parseQueuedMessage({ ...valid(), subject: 's'.repeat(200) }).subject).toHaveLength(
        200,
      );
    });

    test('of 201 characters is refused at the subject', () => {
      expectRefused({ subject: 'secret-'.padEnd(201, 's') }, 'subject', 'secret-');
    });

    test('with a line break is refused at the subject', () => {
      expectRefused({ subject: 'Hello\nBcc: x@example.org' }, 'subject', 'Hello');
    });

    test('with another control character is refused at the subject', () => {
      expectRefused({ subject: 'Hello\u0000there' }, 'subject');
      expectRefused({ subject: 'Hello\u007fthere' }, 'subject');
      expectRefused({ subject: 'Hello\tthere' }, 'subject');
    });

    test('of no characters is refused at the subject', () => {
      expectRefused({ subject: '' }, 'subject');
    });
  });

  describe('the bodies', () => {
    test('HTML of 100,000 bytes is accepted', () => {
      expect(parseQueuedMessage({ ...valid(), html: 'a'.repeat(100_000) }).html).toHaveLength(
        100_000,
      );
    });

    test('HTML of 100,001 bytes is refused at html', () => {
      expectRefused({ html: 'a'.repeat(100_001) }, 'html');
    });

    test('HTML is counted in bytes, not in characters', () => {
      expect(parseQueuedMessage({ ...valid(), html: 'é'.repeat(50_000) }).html).toHaveLength(
        50_000,
      );
      expectRefused({ html: 'é'.repeat(50_001) }, 'html');
    });

    test('text of 100,000 bytes is accepted and of 100,001 is refused at text', () => {
      expect(parseQueuedMessage({ ...valid(), text: 'a'.repeat(100_000) }).text).toHaveLength(
        100_000,
      );
      expectRefused({ text: 'a'.repeat(100_001) }, 'text');
    });
  });

  describe('the unsubscribe address', () => {
    const bulk = { priority: 'bulk' as const };

    test('is required of a bulk message', () => {
      expectRefused(bulk, 'listUnsubscribe');
    });

    test('on https is accepted for a bulk message', () => {
      const parsed = parseQueuedMessage({
        ...valid(),
        ...bulk,
        listUnsubscribe: 'https://example.org/unsubscribe/abc',
      });
      expect(parsed.listUnsubscribe).toBe('https://example.org/unsubscribe/abc');
    });

    test('on http is refused', () => {
      expectRefused(
        { ...bulk, listUnsubscribe: 'http://example.org/unsubscribe/abc' },
        'listUnsubscribe',
        'unsubscribe/abc',
      );
    });

    test('on another scheme is refused', () => {
      expectRefused({ ...bulk, listUnsubscribe: 'mailto:stop@example.org' }, 'listUnsubscribe');
    });

    test('with a space or an angle bracket is refused', () => {
      expectRefused({ ...bulk, listUnsubscribe: 'https://example.org/a b' }, 'listUnsubscribe');
      expectRefused({ ...bulk, listUnsubscribe: 'https://example.org/a>' }, 'listUnsubscribe');
    });

    test('is not required of a transactional or a digest message', () => {
      expect(parseQueuedMessage(valid()).listUnsubscribe).toBeUndefined();
      expect(parseQueuedMessage({ ...valid(), priority: 'digest' }).priority).toBe('digest');
    });

    test('on http is refused for a message that is not bulk too', () => {
      expectRefused({ listUnsubscribe: 'http://example.org/u' }, 'listUnsubscribe');
    });
  });

  describe('a kind', () => {
    test('with a capital letter is refused at the kind', () => {
      expectRefused({ kind: 'Application.received' }, 'kind', 'Application');
    });

    test.each(['1test', '', 'has space', '.dot'])('%j is refused at the kind', (kind) => {
      expectRefused({ kind }, 'kind');
    });

    test.each(['test', 'application.received', 'a_b-c.d9'])('%j is accepted', (kind) => {
      expect(parseQueuedMessage({ ...valid(), kind }).kind).toBe(kind);
    });

    test('of 100 characters is accepted and of 101 is refused', () => {
      expect(parseQueuedMessage({ ...valid(), kind: 'a'.repeat(100) }).kind).toHaveLength(100);
      expectRefused({ kind: 'a'.repeat(101) }, 'kind');
    });
  });

  describe('a locale', () => {
    test.each(['en', 'ro', 'es'])('%s is accepted', (locale) => {
      expect(parseQueuedMessage({ ...valid(), locale }).locale).toBe(locale);
    });

    test.each(['fr', 'EN', '', 'en-GB'])('%j is refused at the locale', (locale) => {
      expectRefused({ locale }, 'locale');
    });
  });

  describe('a priority', () => {
    test('outside the three is refused at the priority', () => {
      expectRefused({ priority: 'urgent' }, 'priority');
      expectRefused({ priority: 0 }, 'priority');
    });
  });
});
