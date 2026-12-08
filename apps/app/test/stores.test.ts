import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SettingsError as SettingsErrorClass } from '@platform/core/settings';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import type { appStores as AppStores } from '../src/stores.ts';

// docs/slices/P1-01.md, part 2, ruling 34: one pair of file stores per process (src/stores.ts), each made
// from its setting at the first use of it, so a page that moves no picture reads no setting. A setting
// missing or out of form is thrown as the settings' error, which names the setting and not its value, and
// read again at the next use.
//
// src/stores.ts keeps its stores in the module, once per process. Each case therefore imports it afresh
// (`vi.resetModules`, then a dynamic import), so that no case finds a store another case made; the error's
// class is imported in the same graph, since the fresh module throws its own copy of it.

let files: string;
let privateDir: string;
let publicDir: string;

beforeAll(async () => {
  files = await mkdtemp(join(tmpdir(), 'app-stores-'));
  privateDir = join(files, 'private');
  publicDir = join(files, 'public');
  await mkdir(privateDir);
  await mkdir(publicDir);
});

afterAll(async () => {
  await rm(files, { recursive: true, force: true });
});

/** src/stores.ts and the settings' error, both of a module graph imported afresh. */
async function fresh(): Promise<{
  appStores: typeof AppStores;
  SettingsError: typeof SettingsErrorClass;
}> {
  vi.resetModules();
  const { appStores } = await import('../src/stores.ts');
  const { SettingsError } = await import('@platform/core/settings');
  return { appStores, SettingsError };
}

/** An environment of `values` that records each name read of it, and whether its names were listed. */
function watched(values: Record<string, string>): {
  env: Record<string, string | undefined>;
  reads: string[];
} {
  const reads: string[] = [];
  const env = new Proxy(values, {
    get(target, name, receiver) {
      reads.push(String(name));
      return Reflect.get(target, name, receiver) as unknown;
    },
    has(target, name) {
      reads.push(String(name));
      return Reflect.has(target, name);
    },
    ownKeys(target) {
      reads.push('(names listed)');
      return Reflect.ownKeys(target);
    },
    getOwnPropertyDescriptor(target, name) {
      reads.push(String(name));
      return Reflect.getOwnPropertyDescriptor(target, name);
    },
  });
  return { env, reads };
}

/** What `use` threw, or a failure of the test when it threw nothing. */
function thrownBy(use: () => unknown): unknown {
  try {
    use();
  } catch (error) {
    return error;
  }
  throw new Error('Nothing was thrown');
}

describe('34. appStores makes each store at the first use of it', () => {
  test('made over an environment that names neither directory, it throws nothing and reads nothing', async () => {
    const { appStores } = await fresh();
    const { env, reads } = watched({ EXAMPLE_OTHER_SETTING: 'example-value' });
    const stores = appStores(env);
    expect(stores).toBeDefined();
    expect(reads, 'the environment was read before any store was used').toEqual([]);
  });

  test('the private store, used over that environment, throws the settings error naming FILES_PRIVATE_DIR only', async () => {
    const { appStores, SettingsError } = await fresh();
    const stores = appStores({ EXAMPLE_OTHER_SETTING: 'example-value' });
    const error = thrownBy(() => stores.private);
    expect(error).toBeInstanceOf(SettingsError);
    expect((error as InstanceType<typeof SettingsError>).settings).toEqual(['FILES_PRIVATE_DIR']);
    expect((error as Error).message).toContain('FILES_PRIVATE_DIR');
    expect((error as Error).message).not.toContain('FILES_PUBLIC_DIR');
  });

  test('the public store, used over that environment, throws the settings error naming FILES_PUBLIC_DIR only', async () => {
    const { appStores, SettingsError } = await fresh();
    const stores = appStores({ EXAMPLE_OTHER_SETTING: 'example-value' });
    const error = thrownBy(() => stores.public);
    expect(error).toBeInstanceOf(SettingsError);
    expect((error as InstanceType<typeof SettingsError>).settings).toEqual(['FILES_PUBLIC_DIR']);
    expect((error as Error).message).toContain('FILES_PUBLIC_DIR');
    expect((error as Error).message).not.toContain('FILES_PRIVATE_DIR');
  });

  test('a directory out of form is named by its setting, and its value is not in the error', async () => {
    const { appStores, SettingsError } = await fresh();
    const outOfForm = 'relative/example-secret-directory';
    const stores = appStores({ FILES_PRIVATE_DIR: outOfForm, FILES_PUBLIC_DIR: outOfForm });
    for (const [use, setting] of [
      [() => stores.private, 'FILES_PRIVATE_DIR'],
      [() => stores.public, 'FILES_PUBLIC_DIR'],
    ] as const) {
      const error = thrownBy(use);
      expect(error).toBeInstanceOf(SettingsError);
      expect((error as InstanceType<typeof SettingsError>).settings).toEqual([setting]);
      expect((error as Error).message).not.toContain(outOfForm);
      expect((error as Error).message).not.toContain('example-secret-directory');
    }
  });

  test('the error is not kept: a later use over a complete environment gives each store on its directory', async () => {
    const { appStores } = await fresh();
    const empty = appStores({});
    expect(() => empty.private).toThrow(/FILES_PRIVATE_DIR/);
    expect(() => empty.public).toThrow(/FILES_PUBLIC_DIR/);

    const stores = appStores({ FILES_PRIVATE_DIR: privateDir, FILES_PUBLIC_DIR: publicDir });
    await stores.private.put('example/private.txt', Buffer.from('private'), 'text/plain');
    await stores.public.put('example-public.txt', Buffer.from('public'), 'text/plain');
    const privateFiles = await readdir(privateDir, { recursive: true });
    const publicFiles = await readdir(publicDir, { recursive: true });
    expect(privateFiles.some((name) => name.endsWith('private.txt'))).toBe(true);
    expect(privateFiles.some((name) => name.endsWith('example-public.txt'))).toBe(false);
    expect(publicFiles.some((name) => name.endsWith('example-public.txt'))).toBe(true);
    expect(publicFiles.some((name) => name.endsWith('private.txt'))).toBe(false);
  });

  test('each store is made once per process: a later appStores gives the same store, whatever it is given', async () => {
    const { appStores } = await fresh();
    const first = appStores({ FILES_PRIVATE_DIR: privateDir, FILES_PUBLIC_DIR: publicDir });
    const made = { private: first.private, public: first.public };
    const { env, reads } = watched({});
    const later = appStores(env);
    expect(later.private).toBe(made.private);
    expect(later.public).toBe(made.public);
    expect(reads, 'a store already made read the environment again').toEqual([]);
  });
});
