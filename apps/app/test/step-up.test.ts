import { describe, expect, test } from 'vitest';

import { LOGTO_ACR } from '@robyrew/astro-logto';

import {
  isRecentSignIn,
  RECENT_SIGN_IN_MS,
  secondFactorOf,
  withoutForeignReturnTo,
  withSecondFactor,
} from '../src/step-up.ts';

// The review of docs/slices/P1-02.md, part 2: a sign-in route drops a `returnTo` that is not a path of
// this service before the session helper reads it; the helper keeps a same-site path but takes control
// characters, and `/<tab>/host` reaches a browser as `//host`.
describe('a sign-in route drops a returnTo that is not a path of this service', () => {
  const at = (query: string): URL => new URL(`https://app.example.org/auth/step-up${query}`);

  test('a path of this service is kept: nothing to send the browser to', () => {
    expect(withoutForeignReturnTo(at('?returnTo=%2Fadmin%2Froles%3Fall%3D1'))).toBeUndefined();
    expect(withoutForeignReturnTo(at(''))).toBeUndefined();
  });

  test.each([
    ['a tab after the first slash', '%2F%09%2Fevil.example'],
    ['a newline after the first slash', '%2F%0A%2Fevil.example'],
    ['a carriage return', '%2F%0D%2Fevil.example'],
    ['a delete character', '%2F%7F%2Fevil.example'],
    ['two slashes', '%2F%2Fevil.example'],
    ['a slash and a backslash', '%2F%5Cevil.example'],
    ['an address of another host', 'https%3A%2F%2Fevil.example%2F'],
    ['no slash first', 'admin'],
  ])('%s is dropped, the rest of the query kept', (_name, value) => {
    expect(withoutForeignReturnTo(at(`?lang=ro&returnTo=${value}`))).toBe('/auth/step-up?lang=ro');
    expect(withoutForeignReturnTo(at(`?returnTo=${value}`))).toBe('/auth/step-up');
  });

  test('two returnTo values are dropped together, a good one among them', () => {
    expect(withoutForeignReturnTo(at('?returnTo=%2Fadmin&returnTo=%2F%09%2Fevil.example'))).toBe(
      '/auth/step-up',
    );
  });
});

// docs/slices/P1-02.md, part 2, ruling 31: the step-up's class answers the guard's second factor only while
// its authentication is recent; after it the factor list is asked, so a factor removed at the provider
// closes the staff permissions before the session ends.
describe('the second factor as the guard reads it (ruling 31)', () => {
  const NOW = Date.UTC(2027, 2, 1, 12, 0, 0);
  const stepUp = (agoMs: number) => ({
    authenticatedAt: NOW - agoMs,
    acr: LOGTO_ACR.mfa,
    amr: ['pwd', 'mfa'],
  });
  /** The factor list, as a stand-in that counts its questions and answers no factor. */
  function factorList(): { ask: () => Promise<boolean | 'unknown'>; asked: () => number } {
    let asked = 0;
    return {
      ask: () => {
        asked += 1;
        return Promise.resolve(false);
      },
      asked: () => asked,
    };
  }

  test('a step-up made a moment ago, and one made 15 minutes ago to the millisecond, answer yes without asking', async () => {
    for (const ago of [0, RECENT_SIGN_IN_MS]) {
      const list = factorList();
      await expect(secondFactorOf(stepUp(ago), NOW, list.ask)).resolves.toBe(true);
      expect(list.asked(), `a step-up made ${String(ago)} ms ago`).toBe(0);
    }
  });

  test('a step-up made 15 minutes and 1 ms ago asks the factor list, whose answer stands', async () => {
    const list = factorList();
    await expect(secondFactorOf(stepUp(RECENT_SIGN_IN_MS + 1), NOW, list.ask)).resolves.toBe(false);
    expect(list.asked()).toBe(1);
    await expect(
      secondFactorOf(stepUp(16 * 60_000), NOW, () => Promise.resolve('unknown' as const)),
    ).resolves.toBe('unknown');
  });

  test('a session of an ordinary sign-in, or one whose class lacks mfa among its methods, asks the factor list', async () => {
    const sessions = [
      { authenticatedAt: NOW, acr: null, amr: null },
      { authenticatedAt: NOW, acr: LOGTO_ACR.mfa, amr: ['pwd'] },
      { authenticatedAt: NOW + 60_000, acr: LOGTO_ACR.mfa, amr: ['mfa'] },
      {},
    ];
    for (const session of sessions) {
      const list = factorList();
      await expect(secondFactorOf(session, NOW, list.ask)).resolves.toBe(false);
      expect(list.asked()).toBe(1);
    }
  });

  // Ruling 14: the class and the method are both read; `mfa` among the methods is not the class.
  test.each([
    ['another class', 'urn:logto:acr:1fa'],
    ['the class in other letters', 'urn:logto:acr:MFA'],
    ['an empty class', ''],
    ['a null class', null],
    ['no class', undefined],
  ])(
    'a session with mfa among its methods and %s asks the factor list, and is no recent sign-in',
    async (_name, acr) => {
      const session = { authenticatedAt: NOW - 60_000, acr, amr: ['pwd', 'mfa'] };
      const list = factorList();
      await expect(secondFactorOf(session, NOW, list.ask)).resolves.toBe(false);
      expect(list.asked()).toBe(1);
      expect(withSecondFactor(session)).toBe(false);
      expect(isRecentSignIn(session, NOW)).toBe(false);
    },
  );

  // Ruling 15: the fifteen minutes run from the authentication. The class of a session that does not say
  // when it authenticated says nothing of how long ago that was.
  test.each([
    ['no time', undefined],
    ['a null time', null],
    ['a time that is not a number', Number.NaN],
    ['a time that is no moment', Number.NEGATIVE_INFINITY],
  ])(
    'a session of the class mfa with %s of its authentication asks the factor list, and is no recent sign-in',
    async (_name, authenticatedAt) => {
      const session = { authenticatedAt, acr: LOGTO_ACR.mfa, amr: ['pwd', 'mfa'] };
      const list = factorList();
      await expect(secondFactorOf(session, NOW, list.ask)).resolves.toBe(false);
      expect(list.asked()).toBe(1);
      expect(withSecondFactor(session)).toBe(true);
      expect(isRecentSignIn(session, NOW)).toBe(false);
    },
  );
});
