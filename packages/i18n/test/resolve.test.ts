import { describe, expect, test } from 'vitest';

import { browserLanguages, resolveLocale } from '../src/index.ts';

describe('browserLanguages', () => {
  test.each([
    ['ro', ['ro']],
    ['en-US,en;q=0.9', ['en', 'en']],
    ['en-US, ro-MD;q=0.8, es;q=0.7', ['en', 'ro', 'es']],
    ['es;q=0.7, ro;q=0.8, en', ['en', 'ro', 'es']],
    ['RO-ro', ['ro']],
    ['fr;q=0.5, de;q=0.5, es;q=0.5', ['fr', 'de', 'es']],
    ['*', []],
    ['', []],
    ['en;q=abc, ro', ['ro']],
    ['ro;q=0, es;q=0.0, en', ['en']],
    ['ro;q=1.5, es', ['es']],
    ['x-klingon, 12, ro', ['ro']],
    ['ro ; q = 0.4 , es ; q = 0.6', ['es', 'ro']],
  ])('reads %s', (header, languages) => {
    expect(browserLanguages(header)).toEqual(languages);
  });
});

describe('resolveLocale', () => {
  test('takes the parameter before the cookie, and the cookie before the browser', () => {
    expect(resolveLocale({ parameter: 'es', cookie: 'ro', acceptLanguage: 'en' })).toBe('es');
    expect(resolveLocale({ parameter: null, cookie: 'ro', acceptLanguage: 'es' })).toBe('ro');
    expect(resolveLocale({ acceptLanguage: 'es' })).toBe('es');
  });

  test('lets the parameter choose English over a Romanian cookie or browser', () => {
    expect(resolveLocale({ parameter: 'en', cookie: 'ro', acceptLanguage: 'ro' })).toBe('en');
    expect(resolveLocale({ cookie: 'en', acceptLanguage: 'ro' })).toBe('en');
  });

  test('passes over a value that names no language of the site', () => {
    expect(resolveLocale({ parameter: 'fr', cookie: 'ro' })).toBe('ro');
    expect(resolveLocale({ parameter: 'RO', cookie: 'es' })).toBe('es');
    expect(resolveLocale({ parameter: '', cookie: 'xx', acceptLanguage: 'es' })).toBe('es');
    expect(resolveLocale({ parameter: 'ro,es', cookie: null })).toBe('en');
  });

  test('finds Romanian or Spanish anywhere in the browser list, whatever stands before it', () => {
    expect(resolveLocale({ acceptLanguage: 'en-US,en;q=0.9,ro;q=0.8' })).toBe('ro');
    expect(resolveLocale({ acceptLanguage: 'en-GB, fr;q=0.9, es-ES;q=0.5' })).toBe('es');
    expect(resolveLocale({ acceptLanguage: 'de, ca;q=0.9, es;q=0.8, ro;q=0.7' })).toBe('es');
    expect(resolveLocale({ acceptLanguage: 'de, es;q=0.7, ro;q=0.8' })).toBe('ro');
  });

  test('reads Romanian written for Moldova, under either code', () => {
    expect(resolveLocale({ acceptLanguage: 'ro-MD' })).toBe('ro');
    expect(resolveLocale({ acceptLanguage: 'ru, mo;q=0.9' })).toBe('ro');
  });

  test('does not take a language the browser refuses', () => {
    expect(resolveLocale({ acceptLanguage: 'en, ro;q=0' })).toBe('en');
    expect(resolveLocale({ acceptLanguage: 'ro;q=0, es;q=0.1' })).toBe('es');
  });

  test('answers in English when nothing names Romanian or Spanish', () => {
    expect(resolveLocale({})).toBe('en');
    expect(resolveLocale({ acceptLanguage: 'fr-FR, de;q=0.8' })).toBe('en');
    expect(resolveLocale({ acceptLanguage: null, cookie: undefined, parameter: undefined })).toBe(
      'en',
    );
  });
});
