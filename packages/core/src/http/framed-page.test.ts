// The one page `app` shows in a frame of its own, and the page that shows it (docs/slices/P1-23.md, section 4, Website;
// docs/hardening.md, "The page in our own frame"): what each is allowed, and that no other answer is allowed it.
import { describe, expect, test } from 'vitest';

import { answerPolicy, type PolicyOptions, policyHeader } from './headers.ts';

const SELF = "'self'";
const NONE = "'none'";
const FRAMEWORK =
  "script-src 'self' 'sha256-WtvkuySJ4NRKFCQFgWM3oKYB1E24f8+ifUcVGGb3NxI='; style-src 'self'; style-src-attr 'none'";

const APP: PolicyOptions = {
  service: 'app',
  chatOrigin: 'https://chat.example.org',
  identityOrigin: 'https://id.example.org',
  webOrigin: 'https://www.example.org',
  botCheckOrigin: 'https://check.example.org',
};
const WEB: PolicyOptions = { service: 'web', donate: true };

/** The directives of the policy a page is answered with. */
function page(options: PolicyOptions, framework = FRAMEWORK): Map<string, string[]> {
  const policy = answerPolicy(options)({
    policy: framework,
    contentType: 'text/html',
    status: 200,
    bodyless: false,
  });
  return read(policy ?? '');
}

function read(policy: string): Map<string, string[]> {
  const named = new Map<string, string[]>();
  for (const part of policy.split(';')) {
    const [name = '', ...sources] = part.trim().split(/\s+/);
    if (name !== '') named.set(name, sources);
  }
  return named;
}

const only = (policy: Map<string, string[]>, ...names: string[]): Record<string, string[]> =>
  Object.fromEntries(names.map((name) => [name, policy.get(name) ?? []]));

describe('the page that is shown in our own frame', () => {
  test('may be framed by this service alone, and runs nothing, opens nothing and posts nothing', () => {
    const shown = page({ ...APP, framedByOwn: true });
    expect(
      only(shown, 'frame-ancestors', 'script-src', 'connect-src', 'form-action', 'frame-src'),
    ).toEqual({
      'frame-ancestors': [SELF],
      'script-src': [NONE],
      'connect-src': [NONE],
      'form-action': [NONE],
      'frame-src': [NONE],
    });
    // Its own style and pictures are what it is there for.
    expect(only(shown, 'style-src', 'img-src', 'base-uri', 'object-src')).toEqual({
      'style-src': [SELF],
      'img-src': [SELF],
      'base-uri': [NONE],
      'object-src': [NONE],
    });
  });

  test('takes no script by another of its names, and no hash the framework wrote', () => {
    const shown = page(
      { ...APP, framedByOwn: true },
      `${FRAMEWORK}; script-src-elem 'self' 'sha256-WtvkuySJ4NRKFCQFgWM3oKYB1E24f8+ifUcVGGb3NxI='; script-src-attr 'unsafe-inline'`,
    );
    expect(shown.get('script-src')).toEqual([NONE]);
    expect(shown.has('script-src-elem')).toBe(false);
    expect(shown.has('script-src-attr')).toBe(false);
    expect(JSON.stringify([...shown])).not.toContain('sha256-');
  });

  test('names none of the other origins of the service', () => {
    const shown = JSON.stringify([...page({ ...APP, framedByOwn: true })]);
    expect(shown).not.toContain('https:');
  });
});

describe('the page that shows it', () => {
  test('may hold a frame of this service, and is itself framed by nobody', () => {
    const editor = page({ ...APP, framesOwn: true });
    expect(editor.get('frame-src')).toContain(SELF);
    expect(editor.get('frame-ancestors')).toEqual([NONE]);
  });

  test('has every other directive as a page that shows none', () => {
    const editor = page({ ...APP, framesOwn: true });
    const plain = page(APP);
    editor.delete('frame-src');
    plain.delete('frame-src');
    expect([...editor]).toEqual([...plain]);
  });
});

describe('every other answer', () => {
  test('refuses to be framed, and holds no frame of this service', () => {
    for (const options of [APP, WEB, { service: 'app' }, { service: 'web' }] as const) {
      const plain = page(options);
      expect(plain.get('frame-ancestors')).toEqual([NONE]);
      expect(plain.get('frame-src')).not.toContain(SELF);
      expect(read(policyHeader(options)).get('frame-ancestors')).toEqual([NONE]);
    }
  });

  test('the public site has neither, whatever it is asked', () => {
    const asked: PolicyOptions = { ...WEB, framedByOwn: true, framesOwn: true };
    expect([...page(asked)]).toEqual([...page(WEB)]);
    expect(policyHeader(asked)).toBe(policyHeader(WEB));
  });
});
