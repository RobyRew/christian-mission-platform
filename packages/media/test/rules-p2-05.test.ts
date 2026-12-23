/**
 * The rule of P2-05 (docs/hardening.md, "P2-05 — resources by level, songs, offline reading") that lives in
 * packages/media/src/kinds.ts, written from its sentence: `sniff` reads an MP3 by its ID3 tag or its first
 * MPEG frame, an audio file in an MP4 container by its brand, and a JPEG is not taken for MPEG.
 */
import { describe, expect, test } from 'vitest';

import { sniff } from '../src/kinds.ts';

function bytes(...parts: (string | number[])[]): Uint8Array {
  return Uint8Array.from(
    parts.flatMap((part) => (typeof part === 'string' ? [...Buffer.from(part, 'latin1')] : part)),
  );
}

describe('P2-05: sniff and audio', () => {
  test('an ID3 tag is an MP3', () => {
    expect(sniff(bytes('ID3', [4, 0, 0, 0, 0, 0, 0]))).toEqual({
      kind: 'audio',
      contentType: 'audio/mpeg',
    });
  });

  test('an MPEG layer III frame without a tag is an MP3', () => {
    expect(sniff(bytes([0xff, 0xfb, 0x90, 0x00, 0, 0, 0, 0]))).toEqual({
      kind: 'audio',
      contentType: 'audio/mpeg',
    });
  });

  test('a frame sync with the layer bits of another layer is no audio', () => {
    expect(sniff(bytes([0xff, 0xe0, 0x00, 0x00, 0, 0, 0, 0]))).toBeNull();
    expect(sniff(bytes([0xff, 0xfd, 0x90, 0x00, 0, 0, 0, 0]))).toBeNull();
  });

  test.each(['M4A ', 'M4B '])('an MP4 container with the brand "%s" is audio/mp4', (brand) => {
    expect(sniff(bytes([0, 0, 0, 0x20], 'ftyp', brand, [0, 0, 0, 0]))).toEqual({
      kind: 'audio',
      contentType: 'audio/mp4',
    });
  });

  test('an MP4 container of another brand is no audio', () => {
    expect(sniff(bytes([0, 0, 0, 0x20], 'ftyp', 'isom', [0, 0, 0, 0]))).toBeNull();
  });

  test('a JPEG stays an image and is not taken for MPEG audio', () => {
    expect(sniff(bytes([0xff, 0xd8, 0xff, 0xe0], 'JFIF'))).toEqual({
      kind: 'image',
      contentType: 'image/jpeg',
    });
    expect(sniff(bytes([0xff, 0xd8, 0xfb, 0x90, 0, 0, 0, 0]))).toBeNull();
  });
});
