/**
 * What `/files/<32 hex>.jpg` and `/icons/<name>` answer (docs/slices/P1-21.md, "Serving a picture" and "Icons"). Whether
 * a picture may be seen is what the test says here; test/pictures.integration.test.ts asks the view.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { pictureFileHeaders } from '@platform/media/serve';
import { directoryStore } from '@platform/media/store';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { GET } from '../src/pages/files/[name].ts';
import { GET as ICON } from '../src/pages/icons/[icon].ts';
import { isShownPicture } from '../src/pictures.ts';

vi.mock('../src/pictures.ts', () => ({ isShownPicture: vi.fn() }));
const shown = vi.mocked(isShownPicture);

const HEX = '0123456789abcdef0123456789abcdef';
const OTHER = 'fedcba9876543210fedcba9876543210';
const BODY = new Uint8Array([255, 216, 255, 224, 1, 2, 3]);

let directory = '';

function call(name: string, publicDir: string | undefined = directory): Promise<Response> {
  const context = { params: { name }, locals: { settings: { publicDir } } };
  return Promise.resolve(GET(context as unknown as Parameters<typeof GET>[0]));
}

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'drawn-pictures-'));
  await directoryStore(directory).put(`${HEX}.jpg`, BODY, 'image/jpeg');
  await writeFile(join(directory, `${HEX.slice(1)}.jpg`), BODY);
  await writeFile(join(directory, `${HEX}.jpeg`), BODY);
});
afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});
beforeEach(() => {
  shown.mockReset().mockResolvedValue(true);
});

describe('a drawn picture', () => {
  test('is sent with its bytes, its length and the headers of a picture', async () => {
    const response = await call(`${HEX}.jpg`);
    expect(response.status).toBe(200);
    for (const [name, value] of Object.entries(pictureFileHeaders())) {
      expect(response.headers.get(name), name).toBe(value);
    }
    expect(response.headers.get('Content-Type')).toBe('image/jpeg');
    expect(response.headers.get('Content-Length')).toBe(String(BODY.byteLength));
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(BODY);
    expect(shown).toHaveBeenCalledWith(`${HEX}.jpg`);
  });

  test('is a 404 no cache keeps when the view does not show it, though its file is there', async () => {
    shown.mockResolvedValue(false);
    const response = await call(`${HEX}.jpg`);
    expect(response.status).toBe(404);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect((await response.arrayBuffer()).byteLength).toBe(0);
  });

  test('is a 503 no cache keeps when the database does not answer', async () => {
    shown.mockRejectedValue(new Error('no answer'));
    const response = await call(`${HEX}.jpg`);
    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  test('is a 404 when its file is not there, and without a store', async () => {
    for (const response of [
      await call(`${OTHER}.jpg`),
      await GET({
        params: { name: `${HEX}.jpg` },
        locals: { settings: { publicDir: undefined } },
      } as unknown as Parameters<typeof GET>[0]),
    ]) {
      expect(response.status).toBe(404);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    }
  });

  test.each([`${HEX.slice(1)}.jpg`, `${HEX}.jpeg`, `${HEX.toUpperCase()}.jpg`, `../${HEX}.jpg`])(
    'asks neither the view nor the store for %s',
    async (name) => {
      expect((await call(name, join(directory, `${HEX}.jpg`))).status).toBe(404);
      expect(shown).not.toHaveBeenCalled();
    },
  );
});

describe('the icons', () => {
  const icon = (name: string): Promise<Response> =>
    Promise.resolve(ICON({ params: { icon: name } } as unknown as Parameters<typeof ICON>[0]));

  test.each([
    ['icon-192.png', 192],
    ['apple-touch-icon.png', 180],
  ])('%s is a PNG of its size', async (name, size) => {
    const response = await icon(name);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('image/png');
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(response.headers.get('Content-Length')).toBe(String(bytes.length));
    expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([size, size]);
  });

  test.each(['icon-512.png', 'favicon.ico', 'constructor', '../icon-192.png'])(
    'any other name is a 404: %s',
    async (name) => {
      expect((await icon(name)).status).toBe(404);
    },
  );
});
