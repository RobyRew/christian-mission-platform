import { describe, expect, test } from 'vitest';

import { pagePolicy, policyHeader } from './headers.ts';
import type { PolicyOptions } from './headers.ts';

const HASH_A = "'sha256-WtvkuySJ4NRKFCQFgWM3oKYB1E24f8+ifUcVGGb3NxI='";
const HASH_B = "'sha256-mM0BFHcNBf/5uJZsXW3QnwjK6CDlvtNcduc1t1EPyw4='";
const FRAMEWORK = `script-src 'self' ${HASH_A} ${HASH_B}; style-src 'self' ; style-src-attr 'none';`;

const FIVE = ['base-uri', 'object-src', 'frame-ancestors', 'form-action', 'frame-src'];
const ADDED = ['default-src', 'img-src', 'font-src', 'connect-src', ...FIVE];

// Reads a policy into its directives, each with its list of sources.
function parts(policy: string): string[][] {
  return policy
    .split(';')
    .map((part) => part.trim().split(/\s+/).filter(Boolean))
    .filter((tokens) => tokens.length > 0);
}

function names(policy: string): string[] {
  return parts(policy).map((tokens) => (tokens[0] ?? '').toLowerCase());
}

function directives(policy: string): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const [name, ...sources] of parts(policy)) {
    if (name !== undefined) result.set(name.toLowerCase(), sources);
  }
  return result;
}

function sourcesOf(policy: string, name: string): string[] {
  return directives(policy).get(name) ?? [];
}

const CASES: readonly (readonly [string, PolicyOptions])[] = [
  ['web plain', { service: 'web' }],
  ['web with donate', { service: 'web', donate: true }],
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

const STATS = 'https://stats.example.org';

describe('pagePolicy shape', () => {
  test('gives one policy with no comma', () => {
    for (const [, options] of CASES) {
      expect(pagePolicy(FRAMEWORK, options)).not.toContain(',');
    }
  });

  test('writes each directive name once', () => {
    for (const [, options] of CASES) {
      const list = names(pagePolicy(FRAMEWORK, options));
      expect(new Set(list).size).toBe(list.length);
    }
  });

  test('keeps the three directives of the framework', () => {
    for (const [, options] of CASES) {
      const result = directives(pagePolicy(FRAMEWORK, options));
      expect(result.has('script-src')).toBe(true);
      expect(result.has('style-src')).toBe(true);
      expect(result.get('style-src-attr')).toEqual(["'none'"]);
    }
  });

  test('keeps every hash and self in script-src', () => {
    const sources = sourcesOf(pagePolicy(FRAMEWORK, { service: 'web' }), 'script-src');
    expect(sources).toContain("'self'");
    expect(sources).toContain(HASH_A);
    expect(sources).toContain(HASH_B);
  });

  test('keeps self in style-src', () => {
    expect(sourcesOf(pagePolicy(FRAMEWORK, { service: 'web' }), 'style-src')).toContain("'self'");
  });

  test('keeps the hashes of a style-src that has some', () => {
    const framework = `${FRAMEWORK} style-src 'self' ${HASH_A};`.replace("style-src 'self' ;", '');
    const sources = sourcesOf(pagePolicy(framework, { service: 'web' }), 'style-src');
    expect(sources).toContain("'self'");
    expect(sources).toContain(HASH_A);
  });

  test('adds the directives it writes itself', () => {
    for (const [, options] of CASES) {
      const list = names(pagePolicy(FRAMEWORK, options));
      for (const name of ADDED) expect(list).toContain(name);
    }
  });

  test('gives default-src, img-src, font-src and connect-src only self', () => {
    const result = directives(pagePolicy(FRAMEWORK, { service: 'web' }));
    for (const name of ['default-src', 'img-src', 'font-src', 'connect-src']) {
      expect(result.get(name)).toEqual(["'self'"]);
    }
  });

  test('gives base-uri, object-src and frame-ancestors none', () => {
    const result = directives(pagePolicy(FRAMEWORK, { service: 'web' }));
    for (const name of ['base-uri', 'object-src', 'frame-ancestors']) {
      expect(result.get(name)).toEqual(["'none'"]);
    }
  });

  test('gives form-action self and frame-src none on web plain', () => {
    const result = directives(pagePolicy(FRAMEWORK, { service: 'web' }));
    expect(result.get('form-action')).toEqual(["'self'"]);
    expect(result.get('frame-src')).toEqual(["'none'"]);
  });

  test('adds the PayPal host to form-action on web with donate', () => {
    const result = directives(pagePolicy(FRAMEWORK, { service: 'web', donate: true }));
    expect(result.get('form-action')).toEqual(["'self'", 'https://www.paypal.com']);
  });

  test('names the identity origin in form-action and the chat origin in frame-src on app', () => {
    const result = directives(
      pagePolicy(FRAMEWORK, {
        service: 'app',
        chatOrigin: 'https://chat.example.org',
        identityOrigin: 'https://id.example.org',
      }),
    );
    expect(result.get('form-action')).toEqual(["'self'", 'https://id.example.org']);
    expect(result.get('frame-src')).toEqual(['https://chat.example.org']);
  });
});

describe('pagePolicy against policyHeader', () => {
  for (const [label, options] of CASES) {
    test(`holds the five directives of policyHeader for ${label}`, () => {
      const expected = directives(policyHeader(options));
      const result = directives(pagePolicy(FRAMEWORK, options));
      for (const name of FIVE) {
        expect(result.get(name), name).toEqual(expected.get(name));
      }
    });
  }
});

describe('pagePolicy statistics origin', () => {
  test('puts it in script-src and connect-src on web', () => {
    const result = directives(pagePolicy(FRAMEWORK, { service: 'web', statisticsOrigin: STATS }));
    expect(result.get('script-src')).toContain(STATS);
    expect(result.get('connect-src')).toContain(STATS);
  });

  test('keeps self, the hashes and the origin together in script-src', () => {
    const sources = sourcesOf(
      pagePolicy(FRAMEWORK, { service: 'web', statisticsOrigin: STATS }),
      'script-src',
    );
    expect(sources).toEqual(expect.arrayContaining(["'self'", HASH_A, HASH_B, STATS]));
  });

  test('puts it in no other directive on web', () => {
    const result = directives(pagePolicy(FRAMEWORK, { service: 'web', statisticsOrigin: STATS }));
    for (const [name, sources] of result) {
      if (name === 'script-src' || name === 'connect-src') continue;
      expect(sources, name).not.toContain(STATS);
    }
  });

  test('puts it in script-src-elem when the input has one', () => {
    const framework = `${FRAMEWORK} script-src-elem 'self' ${HASH_A};`;
    const result = directives(pagePolicy(framework, { service: 'web', statisticsOrigin: STATS }));
    expect(result.get('script-src-elem')).toContain(STATS);
    expect(result.get('script-src-elem')).toContain(HASH_A);
  });

  test('does not add a script-src-elem when the input has none', () => {
    const list = names(pagePolicy(FRAMEWORK, { service: 'web', statisticsOrigin: STATS }));
    expect(list).not.toContain('script-src-elem');
  });

  test('puts it in no directive for app', () => {
    const framework = `${FRAMEWORK} script-src-elem 'self';`;
    const policy = pagePolicy(framework, { service: 'app', statisticsOrigin: STATS });
    expect(policy).not.toContain(STATS);
  });

  test('writes the origin without a trailing slash when given with one', () => {
    const policy = pagePolicy(FRAMEWORK, { service: 'web', statisticsOrigin: `${STATS}/` });
    expect(sourcesOf(policy, 'script-src')).toContain(STATS);
    expect(policy).not.toContain(`${STATS}/`);
  });

  test('accepts an http origin on localhost and on 127.0.0.1 with a port', () => {
    for (const origin of ['http://localhost:3000', 'http://127.0.0.1:8080']) {
      const policy = pagePolicy(FRAMEWORK, { service: 'web', statisticsOrigin: origin });
      expect(sourcesOf(policy, 'connect-src')).toContain(origin);
    }
  });

  test('lists the origin once in script-src when the input already names it', () => {
    const framework = `script-src 'self' ${STATS} ${HASH_A}; style-src 'self'; style-src-attr 'none';`;
    const sources = sourcesOf(
      pagePolicy(framework, { service: 'web', statisticsOrigin: STATS }),
      'script-src',
    );
    expect(sources.filter((source) => source === STATS)).toHaveLength(1);
  });
});

describe('pagePolicy directives the input should not control', () => {
  const HOSTILE = [
    'default-src *',
    'frame-src *',
    'form-action *',
    'connect-src *',
    'img-src *',
    'font-src *',
    'base-uri *',
    'object-src *',
    'frame-ancestors *',
    'IMG-SRC *',
    'Default-Src *',
    'FRAME-SRC *',
  ];

  for (const hostile of HOSTILE) {
    test(`drops "${hostile}" from the input`, () => {
      for (const [, options] of CASES) {
        const policy = pagePolicy(`${hostile}; ${FRAMEWORK}`, options);
        const list = names(policy);
        expect(new Set(list).size).toBe(list.length);
        expect(policy).not.toContain('*');
        const expected = directives(pagePolicy(FRAMEWORK, options));
        expect(directives(policy)).toEqual(expected);
      }
    });

    test(`drops "${hostile}" when it comes last in the input`, () => {
      const policy = pagePolicy(`${FRAMEWORK} ${hostile};`, { service: 'web' });
      expect(policy).not.toContain('*');
    });
  }

  test('names no star when every hostile directive arrives together', () => {
    const policy = pagePolicy(`${HOSTILE.join('; ')}; ${FRAMEWORK}`, { service: 'app' });
    expect(policy).not.toContain('*');
  });
});

describe('pagePolicy odd input', () => {
  const expected = pagePolicy(FRAMEWORK, { service: 'web', statisticsOrigin: STATS });
  const options: PolicyOptions = { service: 'web', statisticsOrigin: STATS };

  test('ignores empty parts', () => {
    const odd = `;; script-src 'self' ${HASH_A} ${HASH_B};; style-src 'self' ;;; style-src-attr 'none';;`;
    expect(directives(pagePolicy(odd, options))).toEqual(directives(expected));
  });

  test('ignores leading spaces', () => {
    const odd = `    ${FRAMEWORK.replaceAll('; ', ';    ')}`;
    expect(directives(pagePolicy(odd, options))).toEqual(directives(expected));
  });

  test('ignores tabs between and around tokens', () => {
    const odd = `\tscript-src\t'self'\t${HASH_A}\t${HASH_B};\tstyle-src\t'self'\t;\tstyle-src-attr\t'none';\t`;
    expect(directives(pagePolicy(odd, options))).toEqual(directives(expected));
  });

  test('ignores a missing final semicolon', () => {
    const odd = FRAMEWORK.replace(/;$/, '');
    expect(directives(pagePolicy(odd, options))).toEqual(directives(expected));
  });

  test('gives one policy with no comma and no repeated name for the odd input', () => {
    const policy = pagePolicy(`;;\t ${FRAMEWORK};;`, options);
    const list = names(policy);
    expect(policy).not.toContain(',');
    expect(new Set(list).size).toBe(list.length);
  });
});

describe('pagePolicy refusals', () => {
  test('throws on an input with a comma', () => {
    expect(() => pagePolicy(`${FRAMEWORK}, default-src *`, { service: 'web' })).toThrow();
  });

  test('throws on a comma inside a directive', () => {
    expect(() =>
      pagePolicy("script-src 'self', 'none'; style-src 'self'", { service: 'web' }),
    ).toThrow();
  });

  test('throws on a list of two policies', () => {
    expect(() => pagePolicy(`${FRAMEWORK},${FRAMEWORK}`, { service: 'app' })).toThrow();
  });

  const BAD = [
    'https://stats.example.org/path',
    'https://stats.example.org/a/',
    'https://stats.example.org//',
    'ftp://stats.example.org',
    'javascript://stats.example.org',
    'http://stats.example.org',
    'https://stats.example.org; default-src *',
    'https://stats.example.org *',
    'https://stats.example.org?x=1',
    'https://stats.example.org#x',
    'https://user@stats.example.org',
    "'self'",
    '*',
    '',
    'stats.example.org',
  ];

  for (const bad of BAD) {
    test(`throws on the statistics origin "${bad}"`, () => {
      expect(() => pagePolicy(FRAMEWORK, { service: 'web', statisticsOrigin: bad })).toThrow();
    });
  }

  test('throws on a chat origin with a path', () => {
    expect(() =>
      pagePolicy(FRAMEWORK, { service: 'app', chatOrigin: 'https://chat.example.org/room' }),
    ).toThrow();
  });

  test('throws on an identity origin with another scheme', () => {
    expect(() =>
      pagePolicy(FRAMEWORK, { service: 'app', identityOrigin: 'ws://id.example.org' }),
    ).toThrow();
  });

  test('throws on an identity origin that would start a directive', () => {
    expect(() =>
      pagePolicy(FRAMEWORK, {
        service: 'app',
        identityOrigin: 'https://id.example.org; script-src *',
      }),
    ).toThrow();
  });

  test('throws on a bad origin that belongs to the other service', () => {
    expect(() =>
      pagePolicy(FRAMEWORK, { service: 'web', chatOrigin: 'https://chat.example.org/x' }),
    ).toThrow();
    expect(() =>
      pagePolicy(FRAMEWORK, { service: 'app', statisticsOrigin: 'https://stats.example.org/x' }),
    ).toThrow();
  });
});

describe('pagePolicy sources', () => {
  test('lists no source twice in any directive', () => {
    const framework = `script-src 'self' 'self' ${HASH_A} ${HASH_A} ${HASH_B}; style-src 'self' 'self'; style-src-attr 'none' 'none';`;
    for (const [, options] of CASES) {
      const policy = pagePolicy(framework, { ...options, statisticsOrigin: STATS });
      for (const [name, sources] of directives(policy)) {
        expect(new Set(sources).size, name).toBe(sources.length);
      }
    }
  });

  test('lists a source of the input once when a directive repeats in the input', () => {
    const framework = `${FRAMEWORK} script-src 'self' ${HASH_A};`;
    const result = pagePolicy(framework, { service: 'web' });
    const list = names(result);
    expect(new Set(list).size).toBe(list.length);
    const sources = sourcesOf(result, 'script-src');
    expect(new Set(sources).size).toBe(sources.length);
  });

  // Added by the lead: an empty part of the input is no directive of the result.
  test('writes no empty part, whatever the input holds between its semicolons', () => {
    for (const framework of [FRAMEWORK, `;; ${FRAMEWORK} ; ;`, `\t;${FRAMEWORK}`, '']) {
      const result = pagePolicy(framework, { service: 'web', donate: true });
      expect(result, framework).not.toMatch(/;\s*;/);
      expect(result, framework).not.toMatch(/^\s*;|;\s*$/);
      for (const part of result.split(';')) expect(part.trim(), framework).not.toBe('');
    }
  });

  // Added by the lead: which of two is kept. A browser reads the first directive of a name and ignores
  // the others, so the first is what the framework's policy meant; joining the two would allow more.
  test('keeps the first of a directive the input names twice, and nothing of the second', () => {
    const result = pagePolicy(
      `script-src 'self' ${HASH_A}; style-src 'self'; script-src ${HASH_B} *;`,
      {
        service: 'web',
        statisticsOrigin: 'https://stats.example.org',
      },
    );
    expect(sourcesOf(result, 'script-src')).toEqual([
      "'self'",
      HASH_A,
      'https://stats.example.org',
    ]);
    expect(result).not.toContain(HASH_B);
    expect(result).not.toContain('*');
  });

  test('lists the PayPal host once when donate is set', () => {
    const sources = sourcesOf(
      pagePolicy(FRAMEWORK, { service: 'web', donate: true }),
      'form-action',
    );
    expect(sources.filter((source) => source === 'https://www.paypal.com')).toHaveLength(1);
  });
});
