import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { directoryStore } from '@platform/media/store';
import { publicFileHeaders } from '@platform/media/serve';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { GET } from '../src/pages/files/[name].ts';
import { methodsFor, ROUTES } from '../src/routes.ts';

type Context = Parameters<typeof GET>[0];

const HEX = '0123456789abcdef0123456789abcdef';
const OTHER = 'fedcba9876543210fedcba9876543210';
const BODY = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

/** A request context holding what the route reads: the name and the public directory. */
function call(name: string | undefined, publicDir: string | undefined): Promise<Response> {
  const context = { params: { name }, locals: { settings: { publicDir } } } as unknown as Context;
  return Promise.resolve(GET(context));
}

let directory = '';

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'public-store-'));
  const store = directoryStore(directory);
  await store.put(`${HEX}.avif`, BODY, 'image/avif');
  await store.put(`${HEX}.webp`, BODY, 'image/webp');
  await store.put(`${HEX}.pdf`, BODY, 'application/pdf');
  // Files a lookup by an out-of-form name could reach if the route did not check the name first.
  await writeFile(join(directory, `${HEX}.png`), BODY);
  await writeFile(join(directory, HEX.toUpperCase()), BODY);
  await mkdir(join(directory, '.types'), { recursive: true });
  // Names that only end like a public name, or only begin like one, held by the store with their types.
  for (const name of [`x${HEX}.webp`, `${HEX}.webpx`, `${HEX}.pdf2`]) {
    await writeFile(join(directory, name), BODY);
    await writeFile(join(directory, '.types', name), 'image/webp');
  }
});

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('the route of published files', () => {
  test.each(['avif', 'webp', 'pdf'] as const)('gives the bytes of a %s copy', async (extension) => {
    const response = await call(`${HEX}.${extension}`, directory);
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(BODY);
  });

  test.each([
    ['avif', 'image/avif', 'image'],
    ['webp', 'image/webp', 'image'],
    ['pdf', 'application/pdf', 'pdf'],
  ] as const)(
    'sends the headers of publicFileHeaders for a %s copy',
    async (extension, type, kind) => {
      const response = await call(`${HEX}.${extension}`, directory);
      const expected = publicFileHeaders({ contentType: type, kind });
      for (const [name, value] of Object.entries(expected)) {
        expect(response.headers.get(name), name).toBe(value);
      }
    },
  );

  test('sends the length of the copy', async () => {
    const response = await call(`${HEX}.webp`, directory);
    expect(response.headers.get('Content-Length')).toBe(String(BODY.byteLength));
  });

  test('answers 404 for a name that holds no copy', async () => {
    expect((await call(`${OTHER}.avif`, directory)).status).toBe(404);
  });

  test('answers 404 for a name of 31 characters', async () => {
    expect((await call(`${HEX.slice(1)}.avif`, directory)).status).toBe(404);
  });

  test('answers 404 for a name of capitals', async () => {
    expect((await call(`${HEX.toUpperCase()}.avif`, directory)).status).toBe(404);
    expect((await call(HEX.toUpperCase(), directory)).status).toBe(404);
  });

  test('answers 404 for a name with ..', async () => {
    expect((await call('../secret.avif', directory)).status).toBe(404);
    expect((await call(`${HEX.slice(2)}..avif`, directory)).status).toBe(404);
  });

  test('answers 404 for another extension, though a file of that name is in the store', async () => {
    expect((await call(`${HEX}.png`, directory)).status).toBe(404);
    expect((await call(`${HEX}.AVIF`, directory)).status).toBe(404);
  });

  test('answers 404 for a name that only ends like a public name, though the store holds it', async () => {
    expect((await call(`x${HEX}.webp`, directory)).status).toBe(404);
  });

  test('answers 404 for a name that only begins like a public name, though the store holds it', async () => {
    expect((await call(`${HEX}.webpx`, directory)).status).toBe(404);
    expect((await call(`${HEX}.pdf2`, directory)).status).toBe(404);
  });

  test('answers 404 for no name', async () => {
    expect((await call(undefined, directory)).status).toBe(404);
  });

  test('answers 404 without a public directory', async () => {
    expect((await call(`${HEX}.avif`, undefined)).status).toBe(404);
  });

  test('reads nothing from the store for a name out of form', async () => {
    // A directory that is a file: any read of the store through it fails, so a 404 means no read was made.
    const broken = join(directory, `${HEX}.png`);
    for (const name of [`${HEX.slice(1)}.avif`, HEX.toUpperCase(), '../x.avif', `${HEX}.png`]) {
      expect((await call(name, broken)).status, name).toBe(404);
    }
  });

  test('is a route of the list with GET, answering HEAD with it and no other method', () => {
    expect(methodsFor(ROUTES, '/files/[name]')).toEqual(['GET', 'HEAD']);
  });
});
