/**
 * The bot check's origin in the policy of a page (docs/slices/P1-09.md, "The pieces":
 * `packages/core/src/http/headers.ts`, acceptance test 6): `botCheckOrigin` is added to `script-src` (and
 * to `script-src-elem` when the framework wrote one) and to `frame-src` in place of `'none'`, and to no
 * other directive; without it the policy is as before; an origin out of form throws.
 */
import { describe, expect, test } from 'vitest';

import { pagePolicy } from './headers.ts';
import type { PolicyOptions } from './headers.ts';

const HASH_A = "'sha256-WtvkuySJ4NRKFCQFgWM3oKYB1E24f8+ifUcVGGb3NxI='";
const HASH_B = "'sha256-mM0BFHcNBf/5uJZsXW3QnwjK6CDlvtNcduc1t1EPyw4='";
const FRAMEWORK = `script-src 'self' ${HASH_A} ${HASH_B}; style-src 'self' ; style-src-attr 'none';`;
const WITH_ELEM = `${FRAMEWORK} script-src-elem 'self' ${HASH_A};`;

const BOT = 'https://bot-check.example.org';
const STATS = 'https://stats.example.org';

/** The directives this option may change; every other directive stays as it was. */
const CHANGED = new Set(['script-src', 'script-src-elem', 'frame-src']);

// Reads a policy into its directives, each with its list of sources.
function directives(policy: string): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const part of policy.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/).filter(Boolean);
    if (name !== undefined) result.set(name.toLowerCase(), sources);
  }
  return result;
}

function sourcesOf(policy: string, name: string): string[] {
  return directives(policy).get(name) ?? [];
}

describe('test 6: pagePolicy with botCheckOrigin', () => {
  test('adds the origin to script-src, keeping self and the hashes', () => {
    const sources = sourcesOf(
      pagePolicy(FRAMEWORK, { service: 'web', botCheckOrigin: BOT }),
      'script-src',
    );
    expect(sources).toContain(BOT);
    expect(sources).toEqual(expect.arrayContaining(["'self'", HASH_A, HASH_B, BOT]));
    expect(sources.filter((source) => source === BOT)).toHaveLength(1);
  });

  test("sets frame-src to the origin in place of 'none'", () => {
    const plain = directives(pagePolicy(FRAMEWORK, { service: 'web' }));
    expect(plain.get('frame-src')).toEqual(["'none'"]);
    const policy = directives(pagePolicy(FRAMEWORK, { service: 'web', botCheckOrigin: BOT }));
    expect(policy.get('frame-src')).toEqual([BOT]);
  });

  test('adds the origin to script-src-elem when the framework wrote one', () => {
    const policy = directives(pagePolicy(WITH_ELEM, { service: 'web', botCheckOrigin: BOT }));
    expect(policy.get('script-src-elem')).toContain(BOT);
    expect(policy.get('script-src-elem')).toContain(HASH_A);
    expect(policy.get('script-src')).toContain(BOT);
  });

  test('writes no script-src-elem when the framework wrote none', () => {
    const policy = directives(pagePolicy(FRAMEWORK, { service: 'web', botCheckOrigin: BOT }));
    expect(policy.has('script-src-elem')).toBe(false);
  });

  test.each([FRAMEWORK, WITH_ELEM])('names the origin in no other directive (%#)', (framework) => {
    const plain = directives(pagePolicy(framework, { service: 'web' }));
    const policy = directives(pagePolicy(framework, { service: 'web', botCheckOrigin: BOT }));
    expect([...policy.keys()].sort()).toEqual([...plain.keys()].sort());
    for (const [name, sources] of policy) {
      if (CHANGED.has(name)) continue;
      expect(sources, name).not.toContain(BOT);
      expect(sources, name).toEqual(plain.get(name));
    }
    // connect-src, img-src and default-src in particular keep self alone.
    for (const name of ['default-src', 'connect-src', 'img-src', 'form-action']) {
      expect(policy.get(name), name).toEqual(plain.get(name));
    }
  });

  test('names the origin only where it belongs, counted over the whole policy', () => {
    const policy = pagePolicy(WITH_ELEM, { service: 'web', botCheckOrigin: BOT });
    const named = [...directives(policy)]
      .filter(([, sources]) => sources.includes(BOT))
      .map(([name]) => name)
      .sort();
    expect(named).toEqual(['frame-src', 'script-src', 'script-src-elem']);
    expect(policy.split(BOT)).toHaveLength(4);
  });

  test('keeps the statistics origin beside it', () => {
    const policy = directives(
      pagePolicy(FRAMEWORK, { service: 'web', botCheckOrigin: BOT, statisticsOrigin: STATS }),
    );
    expect(policy.get('script-src')).toEqual(expect.arrayContaining([BOT, STATS]));
    expect(policy.get('connect-src')).toContain(STATS);
    expect(policy.get('connect-src')).not.toContain(BOT);
    expect(policy.get('frame-src')).toEqual([BOT]);
  });

  test('writes an origin given with a slash at its end without the slash', () => {
    const policy = pagePolicy(FRAMEWORK, { service: 'web', botCheckOrigin: `${BOT}/` });
    expect(sourcesOf(policy, 'script-src')).toContain(BOT);
    expect(sourcesOf(policy, 'frame-src')).toEqual([BOT]);
    expect(policy).not.toContain(`${BOT}/`);
  });

  test('takes a stand-in over plain HTTP on the machine itself', () => {
    const local = 'http://127.0.0.1:4410';
    const policy = pagePolicy(FRAMEWORK, { service: 'web', botCheckOrigin: local });
    expect(sourcesOf(policy, 'script-src')).toContain(local);
    expect(sourcesOf(policy, 'frame-src')).toEqual([local]);
  });
});

describe('test 6: pagePolicy without botCheckOrigin', () => {
  // What P0-10 and P1-02 gave each of these before this option: the framework's script sources with the
  // statistics origin when set, and frame-src 'none'.
  const CASES: readonly (readonly [string, string, PolicyOptions, readonly string[]])[] = [
    ['web plain', FRAMEWORK, { service: 'web' }, ["'self'", HASH_A, HASH_B]],
    [
      'web with the framework script-src-elem',
      WITH_ELEM,
      { service: 'web' },
      ["'self'", HASH_A, HASH_B],
    ],
    [
      'web with donate and statistics',
      FRAMEWORK,
      { service: 'web', donate: true, statisticsOrigin: STATS },
      ["'self'", HASH_A, HASH_B, STATS],
    ],
  ];

  test.each(CASES)('is the policy as before for %s', (_label, framework, options, scripts) => {
    const policy = directives(pagePolicy(framework, options));
    expect([...(policy.get('script-src') ?? [])].sort()).toEqual([...scripts].sort());
    expect(policy.get('frame-src')).toEqual(["'none'"]);
    for (const name of ['default-src', 'img-src', 'font-src']) {
      expect(policy.get(name), name).toEqual(["'self'"]);
    }
    expect(pagePolicy(framework, options)).not.toContain('bot-check');
  });
});

describe('test 6: an origin out of form', () => {
  test.each([
    'http://bot-check.example.org',
    'https://bot-check.example.org/turnstile/v0/api.js',
    'https://bot-check.example.org/?a=1',
    'https://bot-check.example.org/#top',
    'https://user:secret@bot-check.example.org',
    'bot-check.example.org',
    '',
    'ftp://bot-check.example.org',
    "https://bot-check.example.org; script-src 'unsafe-inline'",
    'https://bot-check.example.org frame-src *',
  ])('throws: %j', (botCheckOrigin) => {
    expect(() => pagePolicy(FRAMEWORK, { service: 'web', botCheckOrigin })).toThrow();
  });
});
