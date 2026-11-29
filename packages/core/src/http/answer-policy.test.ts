import { describe, expect, test } from 'vitest';

import { answerPolicy, pagePolicy, policyHeader } from './headers.ts';
import type { PolicyOptions } from './headers.ts';

const FRAMEWORK =
  "script-src 'self' 'sha256-WtvkuySJ4NRKFCQFgWM3oKYB1E24f8+ifUcVGGb3NxI='; style-src 'self'; style-src-attr 'none'";

/** The policy a published file is served with (packages/media/src/serve.ts). */
const FILE = "default-src 'none'; sandbox";

const CASES: readonly (readonly [string, PolicyOptions])[] = [
  ['web plain', { service: 'web' }],
  [
    'web with donate and statistics',
    { service: 'web', donate: true, statisticsOrigin: 'https://stats.example.org' },
  ],
  ['app plain', { service: 'app' }],
  [
    'app with chat and identity origins',
    {
      service: 'app',
      chatOrigin: 'https://chat.example.org',
      identityOrigin: 'https://id.example.org',
    },
  ],
];

const MARKUP = [
  'text/html',
  'text/html; charset=utf-8',
  'TEXT/HTML',
  ' text/html ',
  'Text/Html;charset=UTF-8',
];

const NOT_MARKUP = [
  null,
  '',
  'image/webp',
  'image/avif',
  'application/pdf',
  'application/json',
  'text/plain',
  'text/plain; note=text/html',
  'text/htmlx',
  'x-text/html',
  'application/xhtml+xml',
  'image/svg+xml',
];

/** Statuses an answer may come back with and no body, which are decided as any other answer. */
const DECIDED_WITHOUT_BODY = [200, 204, 301, 303, 403, 405] as const;

/** The statuses whose bodyless answer the framework replaces with the site's error page (ruling 21). */
const REPLACED = [404, 500] as const;

describe.each(CASES)('answerPolicy, %s', (_name, options) => {
  const decide = answerPolicy(options);
  const fixed = policyHeader(options);
  /** The policy of an answer of 200 with a body, the case every test before ruling 21 was written for. */
  const policyOf = (policy: string | null, contentType: string | null): string => {
    const decided = decide({ policy, contentType, status: 200, bodyless: false });
    if (decided === null) throw new Error('An answer of 200 with a body was left as it is');
    return decided;
  };

  test.each([...MARKUP, ...NOT_MARKUP])(
    'an answer without a policy gets the fixed directives (%j)',
    (type) => {
      expect(policyOf(null, type)).toBe(fixed);
    },
  );

  test.each(MARKUP)('a page has the policy written for it completed (%j)', (type) => {
    const policy = policyOf(FRAMEWORK, type);
    expect(policy).toBe(pagePolicy(FRAMEWORK, options));
    expect(policy).not.toContain(',');
    expect(policy).toContain("default-src 'self'");
  });

  test.each(NOT_MARKUP)('an answer that is not a page keeps its own policy, first (%j)', (type) => {
    const policy = policyOf(FILE, type);
    expect(policy).toBe(`${FILE}, ${fixed}`);
    expect(policy.split(', ')).toEqual([FILE, fixed]);
    expect(policy).not.toContain("default-src 'self'");
  });

  test('an answer that passes twice carries the fixed directives once', () => {
    const once = policyOf(FILE, 'image/webp');
    expect(policyOf(once, 'image/webp')).toBe(once);
    expect(policyOf(policyOf(null, 'application/json'), 'application/json')).toBe(fixed);
  });

  test('a list that holds the fixed directives anywhere is not given them again', () => {
    expect(policyOf(`${fixed}, ${FILE}`, 'image/webp')).toBe(`${fixed}, ${FILE}`);
    expect(policyOf(`${FILE},${fixed},sandbox`, null)).toBe(`${FILE}, ${fixed}, sandbox`);
  });

  test('a policy that only begins like the fixed directives is not taken for them', () => {
    const longer = `${fixed}; script-src 'none'`;
    expect(policyOf(longer, 'image/webp')).toBe(`${longer}, ${fixed}`);
  });

  test('blank policies of a list are left out', () => {
    expect(policyOf(` , ${FILE} ,, `, 'application/pdf')).toBe(`${FILE}, ${fixed}`);
    expect(policyOf(' , ', 'application/pdf')).toBe(fixed);
  });

  test('a page with a list of policies is refused', () => {
    expect(() => policyOf(`${FRAMEWORK}, ${FILE}`, 'text/html')).toThrow(TypeError);
  });

  // docs/slices/P1-04.md, ruling 21.
  describe.each(REPLACED)('a %i', (status) => {
    test.each([...MARKUP, ...NOT_MARKUP])(
      'without a body is left as it is, whatever its policy (%j)',
      (contentType) => {
        for (const policy of [null, FRAMEWORK, FILE, fixed]) {
          expect(decide({ policy, contentType, status, bodyless: true })).toBeNull();
        }
      },
    );

    test.each([...MARKUP, ...NOT_MARKUP])(
      'with a body is decided as before (%j)',
      (contentType) => {
        expect(decide({ policy: null, contentType, status, bodyless: false })).toBe(fixed);
        expect(decide({ policy: FILE, contentType: 'image/webp', status, bodyless: false })).toBe(
          `${FILE}, ${fixed}`,
        );
        expect(
          decide({ policy: FRAMEWORK, contentType: 'text/html', status, bodyless: false }),
        ).toBe(pagePolicy(FRAMEWORK, options));
      },
    );
  });

  test.each(DECIDED_WITHOUT_BODY)('a %i without a body is decided as before', (status) => {
    for (const contentType of [...MARKUP, ...NOT_MARKUP]) {
      expect(decide({ policy: null, contentType, status, bodyless: true })).toBe(fixed);
    }
    expect(decide({ policy: FILE, contentType: 'image/webp', status, bodyless: true })).toBe(
      `${FILE}, ${fixed}`,
    );
    expect(decide({ policy: FRAMEWORK, contentType: 'text/html', status, bodyless: true })).toBe(
      pagePolicy(FRAMEWORK, options),
    );
  });

  test('every status but 404 and 500 is decided the same with or without a body', () => {
    for (let status = 100; status < 600; status += 1) {
      if (status === 404 || status === 500) continue;
      for (const policy of [null, FILE]) {
        const withBody = decide({ policy, contentType: 'image/webp', status, bodyless: false });
        expect(decide({ policy, contentType: 'image/webp', status, bodyless: true })).toBe(
          withBody,
        );
        expect(withBody).not.toBeNull();
      }
    }
  });
});

describe('answerPolicy and its options', () => {
  test('an origin out of form is refused when the function is made', () => {
    expect(() => answerPolicy({ service: 'app', chatOrigin: 'chat.example.org' })).toThrow(
      TypeError,
    );
    expect(() =>
      answerPolicy({ service: 'web', statisticsOrigin: 'https://stats.example.org/x' }),
    ).toThrow(TypeError);
  });

  test('the statistics origin reaches a page and no other answer', () => {
    const decide = answerPolicy({
      service: 'web',
      statisticsOrigin: 'https://stats.example.org',
    });
    const policyOf = (policy: string | null, contentType: string | null): string | null =>
      decide({ policy, contentType, status: 200, bodyless: false });
    expect(policyOf(FRAMEWORK, 'text/html')).toContain('https://stats.example.org');
    expect(policyOf(FILE, 'image/webp')).not.toContain('stats.example.org');
    expect(policyOf(null, 'text/html')).not.toContain('stats.example.org');
  });
});
