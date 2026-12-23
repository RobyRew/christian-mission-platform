/**
 * What a copy is and which copies are kept (docs/slices/P1-20.md, "A copy" and choice 4), without a database:
 * the names, the manifest, the windows, and the environment a program of PostgreSQL is given.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import {
  copiesIn,
  countsLine,
  keptOf,
  type Manifest,
  momentOf,
  nameOf,
  parseManifest,
  sizeOf,
} from '../src/copies.ts';
import { programEnvironment } from '../src/postgres.ts';
import { requireDirectory, SettingFault } from '../src/settings.ts';
import { bytesOf, copyStore, filesIn, isEmptyStore, listOf } from '../src/stores.ts';

const DAY = 86_400_000;
const NOW = new Date('2026-12-23T03:15:00Z');
const SUM = 'a'.repeat(64);

function daysAgo(days: number, hours = 0): string {
  return nameOf(new Date(NOW.getTime() - days * DAY - hours * 3_600_000));
}

const MANIFEST: Manifest = {
  format: 1,
  taken: '2026-12-23T03:15:00Z',
  schema: '0078_address_by_link',
  commit: 'b'.repeat(40),
  mark: null,
  counts: { person: 1, application: 0, season: 2, files: 3 },
  parts: {
    'database.dump': { bytes: 10, sha256: SUM },
    'files-private': { bytes: 200, sha256: SUM },
    'files-public': { bytes: 3000, sha256: SUM },
  },
};

describe('the name of a copy', () => {
  test('is its UTC moment to the second, and is read back', () => {
    expect(nameOf(new Date('2026-12-23T03:15:00.987Z'))).toBe('20261223T031500Z');
    expect(momentOf('20261223T031500Z')).toEqual(NOW);
  });

  test.each([
    '20261323T031500Z',
    '20260231T031500Z',
    '20261223T031500',
    '.partial-20261223T031500Z',
    '../x',
    '',
  ])('%j is none', (name) => {
    expect(momentOf(name)).toBeUndefined();
  });
});

describe('the copies that are kept', () => {
  test('the newest of each of the last 30 days and of the last 12 months, by the calendar', () => {
    // A copy every night for two years.
    const names = Array.from({ length: 730 }, (_none, index) => daysAgo(index));
    const kept = keptOf(names, NOW);
    const daily = names.slice(0, 30);
    for (const name of daily) expect(kept.has(name)).toBe(true);
    const monthly = [...kept].filter((name) => !daily.includes(name)).sort();
    // November's newest is one of the 30 days; the ten months before it have one copy each, their last.
    expect(monthly).toEqual([
      '20260131T031500Z',
      '20260228T031500Z',
      '20260331T031500Z',
      '20260430T031500Z',
      '20260531T031500Z',
      '20260630T031500Z',
      '20260731T031500Z',
      '20260831T031500Z',
      '20260930T031500Z',
      '20261031T031500Z',
    ]);
    // Nothing is older than 12 months, which is what the privacy notice says of erased data.
    expect([...kept].sort()[0]).toBe('20260131T031500Z');
  });

  test('of two copies of one past day the newer stays', () => {
    const kept = keptOf([daysAgo(0), daysAgo(10, 1), daysAgo(10, 2)], NOW);
    expect(kept).toEqual(new Set([daysAgo(0), daysAgo(10, 1)]));
  });

  test('every copy of the last 24 hours stays, so one from before a deploy outlives the one after', () => {
    const early = [daysAgo(0), daysAgo(0, 1), daysAgo(0, 2), daysAgo(0, 23)];
    expect(keptOf(early, NOW)).toEqual(new Set(early));
    expect(keptOf([...early, daysAgo(1), daysAgo(1, 1)], NOW).has(daysAgo(1, 1))).toBe(false);
  });

  test('the newest is never removed, however old; one dated ahead of the clock is left to a person', () => {
    expect(keptOf([daysAgo(900), daysAgo(901)], NOW)).toEqual(new Set([daysAgo(900)]));
    expect(keptOf([daysAgo(-400), daysAgo(0), daysAgo(3)], NOW)).toEqual(
      new Set([daysAgo(-400), daysAgo(0), daysAgo(3)]),
    );
  });

  test('missed copies lengthen no window: the last 30 days hold what was made in them', () => {
    const kept = keptOf([daysAgo(0), daysAgo(29), daysAgo(30), daysAgo(31), daysAgo(400)], NOW);
    // 29 and 30 days before lie in November: the first is in the 30 days, and November's newest as well.
    expect(kept).toEqual(new Set([daysAgo(0), daysAgo(29)]));
  });
});

describe('the manifest', () => {
  test('is read back as it was written, and its size is that of its parts', () => {
    expect(parseManifest(JSON.stringify(MANIFEST))).toEqual(MANIFEST);
    expect(sizeOf(MANIFEST)).toBe(3210);
    expect(countsLine(MANIFEST.counts)).toBe('1 person, 0 applications, 2 seasons, 3 files');
  });

  test.each([
    ['cut short', JSON.stringify(MANIFEST).slice(0, -5)],
    ['of another format', JSON.stringify({ ...MANIFEST, format: 2 })],
    [
      'without a count',
      JSON.stringify({ ...MANIFEST, counts: { ...MANIFEST.counts, person: undefined } }),
    ],
    [
      'with a sum out of form',
      JSON.stringify({
        ...MANIFEST,
        parts: { ...MANIFEST.parts, 'files-public': { bytes: 1, sha256: 'x' } },
      }),
    ],
    ['with a schema that is a path', JSON.stringify({ ...MANIFEST, schema: '../0001' })],
    ['with no mark said', JSON.stringify({ ...MANIFEST, mark: undefined })],
    ['that is a list', '[]'],
  ])('%s is none', (_what, text) => {
    expect(parseManifest(text)).toBeUndefined();
  });
});

describe('the files of a store', () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'ops-store-'));
    mkdirSync(join(root, 'store', '.tmp'), { recursive: true });
    mkdirSync(join(root, 'store', '.types', 'a'), { recursive: true });
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  test('a copy leaves .tmp out, counts the keys without their types, and lists what it wrote', async () => {
    writeFileSync(join(root, 'store', '.tmp', 'half'), 'half');
    expect(await isEmptyStore(join(root, 'store'))).toBe(true);
    mkdirSync(join(root, 'store', 'a'));
    writeFileSync(join(root, 'store', 'a', 'one'), 'one');
    writeFileSync(join(root, 'store', '.types', 'a', 'one'), 'image/png\n');
    expect(await isEmptyStore(join(root, 'store'))).toBe(false);

    const copied = await copyStore(join(root, 'store'), join(root, 'copy'));
    expect(copied.keys).toBe(1);
    expect(copied.bytes).toBe(13);
    expect(copied.list).toMatch(/^[0-9a-f]{64} {2}\.types\/a\/one\n[0-9a-f]{64} {2}a\/one\n$/);
    expect(readFileSync(join(root, 'copy', 'a', 'one'), 'utf8')).toBe('one');
    expect(await listOf(join(root, 'copy'))).toEqual(copied);
  });

  test('the size of a store leaves out a file that went after its directory was read', async () => {
    writeFileSync(join(root, 'store', 'one'), 'one');
    writeFileSync(join(root, 'store', 'two'), 'gone');
    const paths = await filesIn(join(root, 'store'));
    expect(paths).toEqual(['one', 'two']);
    expect(await bytesOf(join(root, 'store'), paths)).toBe(7);
    rmSync(join(root, 'store', 'two'));
    expect(await bytesOf(join(root, 'store'), paths)).toBe(3);
  });

  test('a link, or a name that is no key, stops the walk instead of being passed over', async () => {
    symlinkSync('/etc/hosts', join(root, 'store', 'link'));
    await expect(filesIn(join(root, 'store'))).rejects.toThrow(/neither a file nor a directory/);
    rmSync(join(root, 'store', 'link'));
    writeFileSync(join(root, 'store', 'two\nlines'), '');
    await expect(filesIn(join(root, 'store'))).rejects.toThrow(/no key of a store/);
  });

  test('a manifest in a directory is what makes it a copy', async () => {
    for (const name of [
      '20261223T031500Z',
      '20261222T031500Z',
      '.partial-20261221T031500Z',
      'notes',
    ]) {
      mkdirSync(join(root, name));
      if (name !== '20261222T031500Z') {
        writeFileSync(join(root, name, 'manifest.json'), JSON.stringify(MANIFEST));
      }
    }
    expect((await copiesIn(root)).map((copy) => copy.name)).toEqual(['20261223T031500Z']);
  });
});

describe('what the programs of PostgreSQL are given', () => {
  test('where to connect and the password, and none of the other settings', () => {
    const given = programEnvironment(
      {
        PATH: '/bin',
        C3_MASTER_KEY: 'sealed',
        DATABASE_ADMIN_URL: 'postgres://postgres:other@db/x',
      },
      'postgres://backup_ro:p%40ss@db:5433/platform?sslmode=disable',
    );
    expect(given).toEqual({
      PATH: '/bin',
      LC_ALL: 'C',
      PGHOST: 'db',
      PGPORT: '5433',
      PGDATABASE: 'platform',
      PGUSER: 'backup_ro',
      PGPASSWORD: 'p@ss',
      PGSSLMODE: 'disable',
    });
  });
});

test.each(['relative', '/a/../b', '/', '/with space', ''])(
  '%j is no directory of a setting',
  (path) => {
    expect(() => {
      requireDirectory('BACKUP_DIR', path);
    }).toThrow(SettingFault);
  },
);
