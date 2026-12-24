import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type Sharp from 'sharp';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

// docs/slices/P1-21.md, "The job": the worker's two lanes read images with one library in the memory of one small
// container, so no two runs of it are ever open at once. The library is stood in for by itself, with a count of the
// runs that are open.

const runs = vi.hoisted(() => ({ open: 0, most: 0, all: 0 }));

vi.mock('sharp', async (original) => {
  const { default: real } = await original<{ default: typeof Sharp }>();
  const counted = async (work: () => unknown): Promise<unknown> => {
    runs.open += 1;
    runs.all += 1;
    runs.most = Math.max(runs.most, runs.open);
    try {
      // Long enough for another run to begin beside it, if nothing holds it back.
      await new Promise((done) => setTimeout(done, 5));
      return await work();
    } finally {
      runs.open -= 1;
    }
  };
  const wrap = (instance: object): object => {
    const proxy: object = new Proxy(instance, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]): unknown => {
          const call = (): unknown => Reflect.apply(value, target, args);
          if (key === 'toBuffer' || key === 'metadata') return counted(call);
          const result = call();
          return result === target ? proxy : result;
        };
      },
    });
    return proxy;
  };
  const library = Object.assign(
    (...args: unknown[]) => wrap(Reflect.apply(real, undefined, args) as object),
    { cache: (kept: boolean) => real.cache(kept), strategy: real.strategy },
  );
  return { default: library };
});

const { originalKey } = await import('../src/assets.ts');
const { drawPicture, jpegCopy } = await import('../src/process.ts');
const { directoryStore } = await import('../src/store.ts');

const ID = '5eed00ff-0000-4000-8000-000000000001';
let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'media-turns-'));
});
afterAll(() => rm(root, { recursive: true, force: true }));

test('a drawing and the copy of a receipt never open an image at once', async () => {
  const real = await vi.importActual<{ default: typeof Sharp }>('sharp');
  const photo = await real
    .default({ create: { width: 400, height: 300, channels: 3, background: '#7aa7cc' } })
    .jpeg()
    .toBuffer();
  const store = directoryStore(root);
  await store.put(originalKey(ID), photo, 'image/jpeg');
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="20" height="20"/></svg>';
  const frame = { left: 0, top: 0, width: 300, height: 200 };
  const draw = (): Promise<Buffer> =>
    drawPicture({
      svg,
      width: 300,
      height: 200,
      photo: { bytes: photo, frame, clear: frame },
    });
  const copy = (): Promise<Buffer | null> =>
    jpegCopy(store, { id: ID, contentType: 'image/jpeg' }, 200);

  const [first, second, third] = await Promise.all([draw(), copy(), draw(), copy(), draw()]);
  expect(first.length).toBeGreaterThan(0);
  expect(second?.length).toBeGreaterThan(0);
  expect(third.equals(first)).toBe(true);
  // Three drawings and two copies, several runs each.
  expect(runs.all).toBeGreaterThan(8);
  expect(runs.most).toBe(1);
});

test('a run that fails lets the next one in', async () => {
  const frame = { left: 0, top: 0, width: 30, height: 20 };
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"/>';
  const failing = drawPicture({
    svg,
    width: 30,
    height: 20,
    photo: { bytes: Buffer.from('no image'), frame, clear: frame },
  });
  const next = drawPicture({ svg, width: 30, height: 20, photo: null });
  await expect(failing).rejects.toMatchObject({ code: 'decode' });
  expect((await next).length).toBeGreaterThan(0);
});
