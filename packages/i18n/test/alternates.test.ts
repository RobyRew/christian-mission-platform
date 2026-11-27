import { describe, expect, test } from 'vitest';

import {
  alternates,
  inLanguage,
  LANGUAGE_COOKIE,
  LANGUAGE_PARAMETER,
  languageCookie,
  pageAddress,
} from '../src/index.ts';

describe('alternates', () => {
  test('gives one address per language with ?lang=, then the address without a language', () => {
    expect(alternates(new URL('https://example.org/about'))).toEqual([
      { hreflang: 'en', href: 'https://example.org/about?lang=en' },
      { hreflang: 'ro', href: 'https://example.org/about?lang=ro' },
      { hreflang: 'es', href: 'https://example.org/about?lang=es' },
      { hreflang: 'x-default', href: 'https://example.org/about' },
    ]);
  });

  test('drops the parameters and the fragment the address came with', () => {
    const address = new URL('https://example.org/mission?lang=ro&utm_source=mail#costs');
    expect(pageAddress(address)).toBe('https://example.org/mission');
    expect(inLanguage(address, 'es')).toBe('https://example.org/mission?lang=es');
    expect(alternates(address).map(({ href }) => href)).toEqual([
      'https://example.org/mission?lang=en',
      'https://example.org/mission?lang=ro',
      'https://example.org/mission?lang=es',
      'https://example.org/mission',
    ]);
  });

  test('keeps the root address as the root', () => {
    expect(alternates(new URL('http://127.0.0.1:4401/')).at(-1)).toEqual({
      hreflang: 'x-default',
      href: 'http://127.0.0.1:4401/',
    });
  });
});

describe('the language cookie', () => {
  test('is called lang, like the parameter', () => {
    expect(LANGUAGE_COOKIE).toBe('lang');
    expect(LANGUAGE_PARAMETER).toBe('lang');
  });

  test('lasts a year, for the whole site, out of reach of scripts and of other sites', () => {
    expect(languageCookie('ro', false)).toBe(
      'lang=ro; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax',
    );
  });

  test('is marked secure only when the site is served over HTTPS', () => {
    expect(languageCookie('es', true)).toBe(
      'lang=es; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax; Secure',
    );
  });
});
