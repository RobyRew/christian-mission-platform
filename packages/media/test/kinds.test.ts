import { describe, expect, test } from 'vitest';

import { acceptAttribute, extensionOf, KINDS, SNIFF_BYTES, sniff } from '../src/kinds.ts';

function bytes(...parts: (string | number[])[]): Uint8Array {
  return Uint8Array.from(
    parts.flatMap((part) => (typeof part === 'string' ? [...Buffer.from(part, 'latin1')] : part)),
  );
}

function box(size: number, major: string, ...compatible: string[]): Uint8Array {
  const head = bytes([0, 0, (size >> 8) & 0xff, size & 0xff], 'ftyp', major, [0, 0, 0, 0]);
  const brands = bytes(...compatible);
  const all = new Uint8Array(Math.max(size, head.length + brands.length));
  all.set(head);
  all.set(brands, head.length);
  return all;
}

describe('sniff', () => {
  test.each([
    ['JPEG', bytes([0xff, 0xd8, 0xff, 0xe0], 'JFIF'), 'image', 'image/jpeg'],
    [
      'PNG',
      bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]),
      'image',
      'image/png',
    ],
    ['WebP', bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 '), 'image', 'image/webp'],
    ['AVIF with the major brand avif', box(24, 'avif', 'mif1', 'avif'), 'image', 'image/avif'],
    ['AVIF with the major brand avis', box(24, 'avis', 'msf1', 'avis'), 'image', 'image/avif'],
    [
      'AVIF with the major brand mif1 and avif compatible',
      box(24, 'mif1', 'mif1', 'avif'),
      'image',
      'image/avif',
    ],
    [
      'AVIF with the major brand msf1 and avis compatible',
      box(24, 'msf1', 'msf1', 'avis'),
      'image',
      'image/avif',
    ],
    ['PDF', bytes('%PDF-1.7\n%'), 'pdf', 'application/pdf'],
  ] as const)('recognises %s from its first bytes', (_name, head, kind, contentType) => {
    expect(sniff(head)).toEqual({ kind, contentType });
  });

  test.each([
    ['GIF', bytes('GIF89a', [1, 0, 1, 0])],
    ['SVG', bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ['SVG after an XML declaration', bytes('<?xml version="1.0"?><svg></svg>')],
    ['HEIC', box(24, 'heic', 'mif1', 'heic')],
    ['HEIC under mif1 with only heic compatible', box(24, 'mif1', 'heic', 'mif1')],
    ['HEIF under heix', box(24, 'heix', 'mif1', 'heic')],
    ['HTML', bytes('<!doctype html><html></html>')],
    ['ZIP', bytes('PK', [3, 4, 20, 0, 0, 0, 8, 0])],
    ['RIFF that is not WebP', bytes('RIFF', [1, 2, 3, 4], 'WAVEfmt ')],
    ['an empty head', new Uint8Array(0)],
    ['a JPEG signature cut short', bytes([0xff, 0xd8])],
    ['a PNG signature cut short', bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a])],
    ['a WebP head cut short', bytes('RIFF', [1, 2, 3, 4], 'WEB')],
    ['a PDF signature cut short', bytes('%PDF')],
    ['an ftyp box cut short', bytes([0, 0, 0, 24], 'ftyp', 'avi')],
  ] as const)('gives null for %s', (_name, head) => {
    expect(sniff(head)).toBeNull();
  });

  test('looks for avif among the compatible brands only inside the box', () => {
    const outside = box(16, 'mif1', 'avif');
    expect(outside.length).toBeGreaterThan(16);

    expect(sniff(outside)).toBeNull();
  });

  test('looks for avif among the compatible brands only inside the first bytes', () => {
    const late = box(48, 'mif1', 'mif1', 'heic', 'heic', 'heic', 'avif');
    expect(late.length).toBe(48);
    expect(Buffer.from(late).indexOf('avif')).toBeGreaterThanOrEqual(SNIFF_BYTES);

    expect(sniff(late)).toBeNull();
  });

  test('finds avif among several compatible brands inside both', () => {
    expect(sniff(box(32, 'mif1', 'heic', 'miaf', 'avif'))).toEqual({
      kind: 'image',
      contentType: 'image/avif',
    });
  });

  test('does not take a signature from later than its place', () => {
    expect(sniff(bytes([0, 0xff, 0xd8, 0xff]))).toBeNull();
    expect(sniff(bytes(' %PDF-1.7'))).toBeNull();
  });
});

describe('KINDS and extensionOf', () => {
  test('lists the image types and the PDF type with their size limits', () => {
    expect(KINDS.image.contentTypes).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/avif',
    ]);
    expect(KINDS.image.maxBytes).toBe(26_214_400);
    expect(KINDS.pdf.contentTypes).toEqual(['application/pdf']);
    expect(KINDS.pdf.maxBytes).toBe(20_971_520);
  });

  test.each([
    ['image/jpeg', 'jpg'],
    ['image/png', 'png'],
    ['image/webp', 'webp'],
    ['image/avif', 'avif'],
    ['application/pdf', 'pdf'],
  ] as const)('gives the extension of %s', (contentType, extension) => {
    expect(extensionOf(contentType)).toBe(extension);
  });
});

describe('acceptAttribute', () => {
  test('lists the image types for the kind image', () => {
    expect(acceptAttribute(['image'])).toBe('image/jpeg,image/png,image/webp,image/avif');
  });

  test('lists the image types and then the PDF type for both kinds', () => {
    expect(acceptAttribute(['image', 'pdf'])).toBe(
      'image/jpeg,image/png,image/webp,image/avif,application/pdf',
    );
  });

  test('lists the PDF type alone for the kind pdf', () => {
    expect(acceptAttribute(['pdf'])).toBe('application/pdf');
  });

  test('joins kinds in the order given', () => {
    expect(acceptAttribute(['pdf', 'image'])).toBe(
      'application/pdf,image/jpeg,image/png,image/webp,image/avif',
    );
  });
});
