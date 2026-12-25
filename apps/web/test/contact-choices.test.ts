/**
 * What the forms draw from choices (src/components/contact/form-view.ts): the country an offer is drawn again with
 * and the order of the list, the subjects of a message, and the subject an address asks for.
 */
import { describe, expect, test } from 'vitest';

import { countryNames, translator } from '@platform/i18n';

import {
  askedSubject,
  chosenCountry,
  listedCountries,
  PLACE,
  postAddress,
  subjectsOf,
} from '../src/components/contact/form-view.ts';

const t = translator('en');

describe('the country of an offer', () => {
  test('nothing posted chooses nothing, and a country posted is drawn again', () => {
    expect(chosenCountry({})).toBe('');
    expect(chosenCountry({ country: 'MD' })).toBe('MD');
  });

  test('a form drawn while the countries near had chips still gives its country', () => {
    expect(chosenCountry({ country: 'other', countryOther: 'DE' })).toBe('DE');
    expect(chosenCountry({ country: 'other' })).toBe('');
  });

  test('the countries of the regions stand first, in their order, and every country is listed once', () => {
    const all = countryNames('en');
    const { near, others } = listedCountries(all, ['RO', 'MD', 'XX']);
    expect(near.map((country) => country.code)).toEqual(['RO', 'MD']);
    const codes = [...near, ...others].map((country) => country.code);
    expect(codes).toHaveLength(all.length);
    expect(new Set(codes).size).toBe(all.length);
  });
});

describe('what the form may be about', () => {
  test('the listed routes in their order, `general` as a question, and the offer of a place last', () => {
    const subjects = subjectsOf(
      [
        { key: 'general', label: null },
        { key: 'director', label: { en: 'For the director' } },
        { key: 'unnamed', label: null },
      ],
      'ro',
      t,
    );
    expect(subjects).toEqual([
      { key: 'general', label: t('contact.subject.question') },
      { key: 'director', label: 'For the director' },
      { key: PLACE, label: t('contact.subject.place') },
    ]);
  });

  test('without a route a message is a question that posts none, which the server reads as `general`', () => {
    expect(subjectsOf([], 'en', t).map((subject) => subject.key)).toEqual(['', PLACE]);
  });
});

describe('the subject an address asks for', () => {
  test.each([
    ['', undefined],
    ['subject=place', PLACE],
    ['subject=other', undefined],
    ['to=director', 'director'],
    ['subject=place&to=director', PLACE],
  ])('?%s', (query, subject) => {
    expect(askedSubject(new URLSearchParams(query))).toBe(subject);
  });
});

test('a form posts in the language the page’s address names', () => {
  expect(postAddress('/contact', undefined)).toBe('/contact');
  expect(postAddress('/contact/location', 'es')).toBe('/contact/location?lang=es');
});
