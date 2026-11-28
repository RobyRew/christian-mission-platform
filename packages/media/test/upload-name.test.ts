import { describe, expect, test } from 'vitest';

import { cleanName } from '../src/upload.ts';

describe('cleanName', () => {
  test('leaves an ordinary name as it is', () => {
    expect(cleanName('Report 2026 (final).pdf')).toBe('Report 2026 (final).pdf');
    expect(cleanName('café-niño.jpg')).toBe('café-niño.jpg');
  });

  test('removes C0 control characters and U+007F', () => {
    expect(cleanName('a\u0000b\u0001c\tD\ne\rf\u001fg\u007fh.pdf')).toBe('abcDefgh.pdf');
  });

  test('removes C1 control characters', () => {
    expect(cleanName('a\u0080b\u0085c\u009fd.pdf')).toBe('abcd.pdf');
  });

  test('removes slashes and backslashes', () => {
    expect(cleanName('../../etc/passwd')).toBe('....etcpasswd');
    expect(cleanName('C:\\Users\\Example\\photo.jpg')).toBe('C:UsersExamplephoto.jpg');
  });

  test('removes the bidirectional controls', () => {
    const controls = [
      '\u202a',
      '\u202b',
      '\u202c',
      '\u202d',
      '\u202e',
      '\u2066',
      '\u2067',
      '\u2068',
      '\u2069',
    ];
    for (const control of controls) {
      expect(cleanName(`photo${control}gpj.exe`)).toBe('photogpj.exe');
    }
  });

  test('keeps the characters next to the bidirectional ranges', () => {
    expect(cleanName('a\u2029b\u202fc\u206ad')).toBe('a\u2029b\u202fc\u206ad');
  });

  test('trims spaces at both ends and keeps those inside', () => {
    expect(cleanName('   a  b   ')).toBe('a  b');
    expect(cleanName(' \t a \n ')).toBe('a');
  });

  test('cuts a name to 200 code points', () => {
    const cut = cleanName('x'.repeat(250));

    expect(cut).toBe('x'.repeat(200));
    expect(cleanName('x'.repeat(200))).toBe('x'.repeat(200));
  });

  test('counts code points, not UTF-16 units, so a name of emoji is not cut in the middle of one', () => {
    const cut = cleanName('\u{1F600}'.repeat(250)) ?? '';

    expect(Array.from(cut)).toHaveLength(200);
    expect(cut).toBe('\u{1F600}'.repeat(200));
  });

  test('gives null for a name of spaces, of nothing, or of characters that are all removed', () => {
    expect(cleanName('     ')).toBeNull();
    expect(cleanName('')).toBeNull();
    expect(cleanName('\u0000\u0001\u202e//\\\\')).toBeNull();
    expect(cleanName(' \t\n ')).toBeNull();
  });
});
