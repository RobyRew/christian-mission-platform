import { describe, expect, test } from 'vitest';

import { pictureFileHeaders, privateFileHeaders, publicFileHeaders } from '../src/serve.ts';

const ID = '5b0c1a7e-2f4d-4c1e-9a3b-0d6e8f1a2b3c';
const POLICY = "default-src 'none'; sandbox";

/** Reads a header by name without regard to the case the name was written in. */
function header(headers: Record<string, string>, name: string): string | undefined {
  const found = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase());
  return found?.[1];
}

function expectNoLineBreak(headers: Record<string, string>): void {
  for (const [key, value] of Object.entries(headers)) {
    expect(key).not.toMatch(/[\r\n]/);
    expect(value).not.toMatch(/[\r\n]/);
  }
}

describe('privateFileHeaders', () => {
  test('puts the stored type, an attachment, nosniff, the policy and no caching on an original', () => {
    const headers = privateFileHeaders({ id: ID, contentType: 'image/jpeg', name: 'photo.jpg' });

    expect(header(headers, 'Content-Type')).toBe('image/jpeg');
    expect(header(headers, 'Content-Disposition')).toMatch(/^attachment(;|$)/);
    expect(header(headers, 'X-Content-Type-Options')).toBe('nosniff');
    expect(header(headers, 'Content-Security-Policy')).toBe(POLICY);
    expect(header(headers, 'Cache-Control')).toBe('private, no-store');
  });

  test('offers an original under the name of the asset', () => {
    const headers = privateFileHeaders({
      id: ID,
      contentType: 'application/pdf',
      name: 'letter.pdf',
    });

    expect(header(headers, 'Content-Disposition')).toContain('filename="letter.pdf"');
  });

  test('offers an original without a name as <id>.<extension>', () => {
    const headers = privateFileHeaders({ id: ID, contentType: 'image/png', name: null });

    expect(header(headers, 'Content-Disposition')).toContain(`filename="${ID}.png"`);
  });

  test('puts the type of the variant and its name on an AVIF variant', () => {
    const headers = privateFileHeaders(
      { id: ID, contentType: 'image/jpeg', name: 'photo.jpg' },
      { format: 'avif', width: 640 },
    );

    expect(header(headers, 'Content-Type')).toBe('image/avif');
    expect(header(headers, 'Content-Disposition')).toMatch(/^attachment(;|$)/);
    expect(header(headers, 'Content-Disposition')).toContain(`filename="${ID}-640.avif"`);
    expect(header(headers, 'X-Content-Type-Options')).toBe('nosniff');
    expect(header(headers, 'Content-Security-Policy')).toBe(POLICY);
    expect(header(headers, 'Cache-Control')).toBe('private, no-store');
  });

  test('puts image/webp on a WebP variant', () => {
    const headers = privateFileHeaders(
      { id: ID, contentType: 'image/png', name: null },
      { format: 'webp', width: 320 },
    );

    expect(header(headers, 'Content-Type')).toBe('image/webp');
    expect(header(headers, 'Content-Disposition')).toContain(`filename="${ID}-320.webp"`);
  });

  test('writes a name with a quote, a semicolon, line breaks and a letter outside ASCII safely', () => {
    const name = 'a"b;c\r\nd é.pdf';
    const headers = privateFileHeaders({ id: ID, contentType: 'application/pdf', name });
    const disposition = header(headers, 'Content-Disposition') ?? '';

    expectNoLineBreak(headers);
    const parts = /^attachment;\s*filename="([^"]*)";\s*filename\*=UTF-8''(\S*)$/.exec(disposition);
    expect(parts).not.toBeNull();
    const fallback = parts?.[1] ?? '';
    const extended = parts?.[2] ?? '';
    // The fallback holds printable ASCII only, and none of the four characters set aside.
    expect(fallback).toMatch(/^[ -~]*$/);
    expect(fallback).not.toMatch(/["\\;%]/);
    expect(fallback.startsWith('a_b_c')).toBe(true);
    expect(fallback.endsWith('.pdf')).toBe(true);
    // The extended value is the name, percent-encoded as UTF-8.
    expect(extended).not.toMatch(/["\\;\s]/);
    expect(extended.toLowerCase()).toContain('%c3%a9');
    expect(decodeURIComponent(extended)).toBe(name);
  });

  test('writes a percent sign of a name as an underscore in the fallback and as %25 in the extended value', () => {
    const headers = privateFileHeaders({
      id: ID,
      contentType: 'application/pdf',
      name: '100%.pdf',
    });
    const disposition = header(headers, 'Content-Disposition') ?? '';

    expect(disposition).toContain('filename="100_.pdf"');
    expect(disposition).toContain("filename*=UTF-8''100%25.pdf");
  });
});

describe('publicFileHeaders', () => {
  test('gives an image an hour in a cache, nosniff, the policy and an inline disposition', () => {
    const headers = publicFileHeaders({ contentType: 'image/avif', kind: 'image' });

    expect(header(headers, 'Content-Type')).toBe('image/avif');
    // docs/hardening.md, review H7, files: a year, until a withdrawn file was seen to outlive its withdrawal.
    expect(header(headers, 'Cache-Control')).toBe('public, max-age=3600');
    expect(header(headers, 'X-Content-Type-Options')).toBe('nosniff');
    expect(header(headers, 'Content-Security-Policy')).toBe(POLICY);
    expect(header(headers, 'Content-Disposition')).toMatch(/^inline(;|$)/);
  });

  test('gives a PDF an attachment disposition, with its name when given', () => {
    const named = publicFileHeaders({
      contentType: 'application/pdf',
      kind: 'pdf',
      name: 'letter.pdf',
    });
    const unnamed = publicFileHeaders({ contentType: 'application/pdf', kind: 'pdf' });

    expect(header(named, 'Content-Type')).toBe('application/pdf');
    expect(header(named, 'Content-Disposition')).toMatch(/^attachment(;|$)/);
    expect(header(named, 'Content-Disposition')).toContain('filename="letter.pdf"');
    expect(header(unnamed, 'Content-Disposition')).toMatch(/^attachment(;|$)/);
    for (const headers of [named, unnamed]) {
      expect(header(headers, 'Cache-Control')).toBe('public, max-age=3600');
      expect(header(headers, 'X-Content-Type-Options')).toBe('nosniff');
      expect(header(headers, 'Content-Security-Policy')).toBe(POLICY);
    }
  });

  test('writes the name of a PDF without a line break, a raw quote or a raw semicolon', () => {
    const headers = publicFileHeaders({
      contentType: 'application/pdf',
      kind: 'pdf',
      name: 'x";\r\nSet-Cookie: a=b é.pdf',
    });
    const disposition = header(headers, 'Content-Disposition') ?? '';

    expectNoLineBreak(headers);
    expect(/^attachment;\s*filename="([^"]*)";\s*filename\*=UTF-8''(\S*)$/.test(disposition)).toBe(
      true,
    );
  });
});

// docs/slices/P1-21.md, "Serving a picture".
test('a drawn picture is shown inline, under the policy of the other files, and kept for an hour', () => {
  const other = publicFileHeaders({ kind: 'image', contentType: 'image/webp' });
  expect(pictureFileHeaders()).toEqual({
    ...other,
    'Content-Type': 'image/jpeg',
    'Cache-Control': 'public, max-age=3600',
  });
});
