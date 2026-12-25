// docs/slices/P1-24.md, rule 6: what a typed text is compared with. Every name is invented.
import { describe, expect, test } from 'vitest';

import { type SecretName, secretsIn } from '../src/teams/secret.ts';

const name = (
  kind: SecretName['kind'],
  is: string,
  written: readonly string[] = [is],
): SecretName => ({ kind, name: is, written });

const VILLAGE = name('place', 'Vâlcelușa');
const TWO_WORDS = name('place', 'Livada Veche');
const LEADER = name('leader', 'Radu Ion Exemplu', [
  'Radu Ion Exemplu',
  'Exemplu Radu Ion',
  'Radu Exemplu',
]);
const NAMES = [VILLAGE, TWO_WORDS, LEADER];

const found = (...texts: (string | null | undefined)[]): string[] =>
  secretsIn(NAMES, texts).map((each) => each.name);

describe('a secret name in a text', () => {
  test.each([
    ['as it is written', 'We meet in Vâlcelușa at eight.'],
    ['without its accents', 'We meet in Valcelusa at eight.'],
    ['in capitals', 'VÂLCELUȘA'],
    ['with the other letter for ș', 'Vâlceluşa'],
    ['beside a mark', '(Vâlcelușa), bring boots'],
    ['at the end of a line', 'We go to\nVâlcelușa'],
  ])('is found %s', (_how, text) => {
    expect(found(text)).toEqual(['Vâlcelușa']);
  });

  test.each([
    ['in one line', 'Livada Veche'],
    ['over two lines', 'livada\r\n veche'],
    ['with a hyphen', 'Livada-Veche'],
  ])('of two words is found %s', (_how, text) => {
    expect(found(text)).toEqual(['Livada Veche']);
  });

  test.each([
    ['a part of a longer word', 'The Vâlcelușanu family'],
    ['one word of two', 'Livada is an orchard, veche is old'],
    ['two words that another parts', 'Livada cea Veche'],
    ['nothing', ''],
    ['no text', undefined],
  ])('is not found in %s', (_what, text) => {
    expect(found(text)).toEqual([]);
  });

  test('is not made of the end of one text and the start of the next', () => {
    expect(found('Come to Livada', 'Veche friends')).toEqual([]);
  });

  test('of a leader is found each way it is written', () => {
    for (const text of ['Ask Radu Exemplu', 'EXEMPLU RADU ION', 'radu ion exemplu leads']) {
      expect(found(text)).toEqual(['Radu Ion Exemplu']);
    }
    expect(found('Radu brings the tent')).toEqual([]);
  });

  test('is given once when a team is called after its village, and the villages come first', () => {
    const both = [name('team', 'Livada Veche'), LEADER, TWO_WORDS];
    expect(secretsIn(both, ['Radu Exemplu goes to Livada Veche'])).toEqual([TWO_WORDS, LEADER]);
  });

  test('of marks alone is no word, and finds nothing', () => {
    expect(secretsIn([name('team', '—')], ['one — two', ''])).toEqual([]);
  });
});
