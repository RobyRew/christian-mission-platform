import { describe, expect, test } from 'vitest';

import { charCount, MARKUP, normaliseText } from '../src/text.ts';

// docs/slices/P1-11.md, acceptance test 17 and decision 11.

describe('normaliseText', () => {
  test('turns \\r\\n and a lone \\r into \\n', () => {
    expect(normaliseText('a\r\nb', true)).toEqual({ text: 'a\nb' });
    expect(normaliseText('a\rb', true)).toEqual({ text: 'a\nb' });
    expect(normaliseText('a\r\n\r\nb\rc', true)).toEqual({ text: 'a\n\nb\nc' });
  });

  test('refuses a line break when the text is one line', () => {
    expect(normaliseText('a\nb', false)).toEqual({ error: 'control_character' });
    expect(normaliseText('a\r\nb', false)).toEqual({ error: 'control_character' });
    expect(normaliseText('a\rb', false)).toEqual({ error: 'control_character' });
  });

  test('gives NFC, and only NFC', () => {
    expect(normaliseText('Cafe\u0301', false)).toEqual({ text: 'Caf\u00e9' });
    expect(normaliseText('\u00e9', false)).toEqual({ text: '\u00e9' });
    // A compatibility form stays: NFC, not NFKC.
    expect(normaliseText('\ufb01', false)).toEqual({ text: '\ufb01' });
  });

  test('trims both ends', () => {
    expect(normaliseText('  a b  ', false)).toEqual({ text: 'a b' });
    expect(normaliseText('\n \n a\nb \n', true)).toEqual({ text: 'a\nb' });
    expect(normaliseText('\t a \t', false)).toEqual({ text: 'a' });
  });

  test('gives an empty text for whitespace alone', () => {
    expect(normaliseText('   ', false)).toEqual({ text: '' });
    expect(normaliseText('', false)).toEqual({ text: '' });
    expect(normaliseText(' \n ', true)).toEqual({ text: '' });
  });

  test.each([
    ['U+0000', '\u0000'],
    ['U+0001', '\u0001'],
    ['U+0008', '\u0008'],
    ['a tab', '\t'],
    ['U+000B', '\u000b'],
    ['U+000C', '\u000c'],
    ['U+001B', '\u001b'],
    ['U+001F', '\u001f'],
    ['U+007F', '\u007f'],
    ['U+0080', '\u0080'],
    ['U+0085', '\u0085'],
    ['U+009F', '\u009f'],
  ])('refuses %s inside a text, one line or many', (_name, character) => {
    const value = `a${character}b`;
    expect(normaliseText(value, false)).toEqual({ error: 'control_character' });
    expect(normaliseText(value, true)).toEqual({ error: 'control_character' });
  });

  test.each([
    ['U+202A', '\u202a'],
    ['U+202B', '\u202b'],
    ['U+202C', '\u202c'],
    ['U+202D', '\u202d'],
    ['U+202E', '\u202e'],
    ['U+2066', '\u2066'],
    ['U+2067', '\u2067'],
    ['U+2068', '\u2068'],
    ['U+2069', '\u2069'],
  ])('refuses the direction control %s', (_name, character) => {
    expect(normaliseText(`a${character}b`, false)).toEqual({ error: 'control_character' });
    expect(normaliseText(`a${character}b`, true)).toEqual({ error: 'control_character' });
  });

  test.each([
    ['U+200E', '\u200e'],
    ['U+200F', '\u200f'],
    ['U+061C', '\u061c'],
  ])('refuses the direction mark %s, one line or many', (_name, character) => {
    expect(normaliseText(`a${character}b`, false)).toEqual({ error: 'control_character' });
    expect(normaliseText(`a${character}b`, true)).toEqual({ error: 'control_character' });
  });

  test.each([
    ['U+2028', '\u2028'],
    ['U+2029', '\u2029'],
  ])(
    'refuses the separator %s in a one-line text and keeps it in a long one',
    (_name, character) => {
      expect(normaliseText(`a${character}b`, false)).toEqual({ error: 'control_character' });
      expect(normaliseText(`a${character}b`, true)).toEqual({ text: `a${character}b` });
    },
  );

  test('gives control_character for a one-line text holding a separator and markup', () => {
    expect(normaliseText('<b>a\u2028b', false)).toEqual({ error: 'control_character' });
  });

  test('accepts the characters next to those ranges', () => {
    for (const character of [
      '\u00a0',
      '\u00a1',
      '\u2065',
      '\u206a',
      '\u202f',
      '\u200d',
      '\u2010',
      '\u2027',
      '\u061b',
      '\u061d',
    ]) {
      expect(normaliseText(`a${character}b`, false)).toEqual({ text: `a${character}b` });
    }
  });

  test.each([
    ['a lone high surrogate', 'a\ud800b'],
    ['a lone low surrogate', 'a\udc00b'],
    ['a high surrogate at the end', 'a\ud83d'],
  ])('refuses %s', (_name, value) => {
    expect(normaliseText(value, false)).toEqual({ error: 'control_character' });
    expect(normaliseText(value, true)).toEqual({ error: 'control_character' });
  });

  test('accepts a well-formed surrogate pair', () => {
    expect(normaliseText('a\u{1f600}b', false)).toEqual({ text: 'a\u{1f600}b' });
  });

  test.each([
    '<b>hi</b>',
    '<script>alert(1)</script>',
    '</p>',
    '<!--',
    '<?xml',
    'x<a',
    '<A',
    'a <i',
  ])('refuses markup in %j', (value) => {
    expect(normaliseText(value, false)).toEqual({ error: 'markup' });
    expect(normaliseText(value, true)).toEqual({ error: 'markup' });
  });

  test.each(['a < b', '3<4', '<3', 'x <- y', '<', '< a', 'a<', '<-', '<\u00e9', '<1>'])(
    'accepts %j, whose < begins no tag',
    (value) => {
      expect(normaliseText(value, false)).toEqual({ text: value });
    },
  );

  test('finds markup across a line break in a long text', () => {
    expect(normaliseText('line one\n<b>line two', true)).toEqual({ error: 'markup' });
  });

  test('gives control_character when a text holds both a control character and markup', () => {
    expect(normaliseText('<b>\u0000', false)).toEqual({ error: 'control_character' });
    expect(normaliseText('\u0000<b>', true)).toEqual({ error: 'control_character' });
    expect(normaliseText('<script>\u202e', false)).toEqual({ error: 'control_character' });
    expect(normaliseText('<b>\ud800', true)).toEqual({ error: 'control_character' });
    expect(normaliseText('<b>a\nb', false)).toEqual({ error: 'control_character' });
  });
});

describe('MARKUP', () => {
  test('matches the start of a tag, a comment, a declaration and an instruction', () => {
    for (const value of ['<b', '</', '<!', '<?', 'x<Z']) {
      expect(MARKUP.test(value)).toBe(true);
    }
  });

  test('does not match a < followed by anything else', () => {
    for (const value of ['<', '< b', '<3', '<-', 'a<']) {
      expect(MARKUP.test(value)).toBe(false);
    }
  });

  test('keeps no state between two uses', () => {
    expect(MARKUP.test('<b')).toBe(true);
    expect(MARKUP.test('<b')).toBe(true);
  });
});

describe('charCount', () => {
  test('counts code points', () => {
    expect(charCount('')).toBe(0);
    expect(charCount('abc')).toBe(3);
    expect(charCount('\u00e9')).toBe(1);
    expect(charCount('\u{1f600}')).toBe(1);
    expect(charCount('\u{1f600}\u{1f600}a')).toBe(3);
  });
});
