import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '../support/fixtures.ts';
import {
  capture,
  fileStem,
  isOnThisMachine,
  parseArguments,
  REVIEW_SIZES,
} from '../tools/screenshots.ts';

/** Width and height of a PNG, read from its header. */
function pngSize(file: string): { width: number; height: number } {
  const header = readFileSync(file).subarray(0, 24);
  expect(header.subarray(1, 4).toString('latin1')).toBe('PNG');
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
}

test.describe('the screenshot tool', () => {
  let out: string;

  test.beforeEach(() => {
    out = mkdtempSync(join(tmpdir(), 'screenshots-'));
  });

  test.afterEach(() => {
    rmSync(out, { recursive: true, force: true });
  });

  test('writes the first viewport and the whole page of each address at each size', async ({
    browser,
  }) => {
    // A page of its own: three viewports tall, laid out at the width of the device.
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
          '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Fixture</title>' +
          '<link rel="stylesheet" href="https://example.com/blocked.css"></head>' +
          '<body><main><h1>Fixture</h1><p>One</p><p>Two</p><p>Three</p></main></body></html>',
      );
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address() as AddressInfo;
    const sizes = [REVIEW_SIZES[0], REVIEW_SIZES[4]].filter((size) => size !== undefined);

    try {
      const shots = await capture(
        browser,
        [`http://127.0.0.1:${port}/first/`, `http://127.0.0.1:${port}/second`],
        out,
        sizes,
      );

      expect(shots.map((shot) => shot.top.slice(out.length + 1))).toEqual([
        `${port}-first-375x667-top.png`,
        `${port}-second-375x667-top.png`,
        `${port}-first-1280x800-top.png`,
        `${port}-second-1280x800-top.png`,
      ]);
      // A phone size is captured at two device pixels per point, a wide one at one.
      expect(pngSize(shots[0]?.top ?? '')).toEqual({ width: 750, height: 1334 });
      expect(pngSize(shots[2]?.top ?? '')).toEqual({ width: 1280, height: 800 });
      for (const shot of shots) {
        expect(pngSize(shot.full).width).toBe(pngSize(shot.top).width);
        expect(pngSize(shot.full).height).toBeGreaterThanOrEqual(pngSize(shot.top).height);
      }
    } finally {
      server.close();
    }
  });

  test('loads a page as for a visitor who asked for less motion, when told to', async ({
    browser,
  }) => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(
        '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
          '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Fixture</title>' +
          '<style>body{margin:0;background:#fff}div{height:100vh;background:#000}' +
          '@media (prefers-reduced-motion: reduce){div{background:#fff}}</style></head>' +
          '<body><div></div></body></html>',
      );
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address() as AddressInfo;
    const address = `http://127.0.0.1:${port}/`;
    const size = REVIEW_SIZES.slice(0, 1);

    try {
      const [moving] = await capture(browser, [address], join(out, 'moving'), size);
      const [still] = await capture(browser, [address], join(out, 'still'), size, {
        reducedMotion: true,
      });

      // The page paints black, and white under the reduced-motion preference: the two files differ.
      expect(readFileSync(moving?.top ?? '').equals(readFileSync(still?.top ?? ''))).toBe(false);
    } finally {
      server.close();
    }
  });

  test('refuses an address on another host before it opens anything', async ({ browser }) => {
    await expect(capture(browser, ['https://example.com/'], out)).rejects.toThrow(
      'Not an address on this machine: https://example.com/',
    );
  });

  test('lists the six review sizes of the design plan', () => {
    expect(REVIEW_SIZES.map((size) => `${size.width}x${size.height}`)).toEqual([
      '375x667',
      '390x844',
      '430x932',
      '768x1024',
      '1280x800',
      '1440x900',
    ]);
  });

  test('takes only http and https addresses on this machine', () => {
    expect(isOnThisMachine('http://127.0.0.1:4500/concepts/a/')).toBe(true);
    expect(isOnThisMachine('http://localhost:4321/')).toBe(true);
    expect(isOnThisMachine('https://example.com/')).toBe(false);
    expect(isOnThisMachine('http://127.0.0.1.example.com/')).toBe(false);
    expect(isOnThisMachine('file:///etc/hosts')).toBe(false);
    expect(isOnThisMachine('not an address')).toBe(false);
  });

  test('names files after the port, the path and the parameters', () => {
    expect(fileStem('http://127.0.0.1:4500/concepts/a/')).toBe('4500-concepts-a');
    expect(fileStem('http://127.0.0.1:4401/')).toBe('4401');
    expect(fileStem('http://localhost/')).toBe('page');
    expect(fileStem('http://127.0.0.1:4401/preview/shell?lang=ro')).toBe(
      '4401-preview-shell-lang-ro',
    );
    expect(fileStem('http://127.0.0.1:4401/?lang=es&x=1#top')).toBe('4401-lang-es-x-1');
  });

  test('reads its arguments, and refuses them without a directory or with a foreign address', () => {
    expect(parseArguments(['--out', '/tmp/shots', 'http://127.0.0.1:4500/a/'])).toEqual({
      out: '/tmp/shots',
      addresses: ['http://127.0.0.1:4500/a/'],
      reducedMotion: false,
    });
    expect(
      parseArguments(['--reduced-motion', '--out', '/tmp/shots', 'http://127.0.0.1:4500/a/']),
    ).toEqual({ out: '/tmp/shots', addresses: ['http://127.0.0.1:4500/a/'], reducedMotion: true });
    expect(parseArguments(['http://127.0.0.1:4500/a/', '--out', '/tmp/shots'])?.addresses).toEqual([
      'http://127.0.0.1:4500/a/',
    ]);
    expect(parseArguments(['http://127.0.0.1:4500/a/'])).toBeNull();
    expect(parseArguments(['--out', '/tmp/shots'])).toBeNull();
    expect(parseArguments(['--out', '/tmp/shots', 'https://example.com/'])).toBeNull();
  });
});
