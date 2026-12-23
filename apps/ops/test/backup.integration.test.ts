/**
 * `ops backup` and `ops restore` against the local cluster and directories of the machine's temporary one
 * (docs/slices/P1-20.md): a seeded database with files is copied, the copy restored into an empty database
 * and empty stores, and read there as `app_rw` in a person's context. Then each refusal, one at a time.
 */
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { cp, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { withContext } from '@platform/db/context';

import { directoryStore } from '../../../packages/media/src/store.ts';
import { BACKUP_LOCK, backupCommand, THIS_MACHINE } from '../src/backup.ts';
import { copiesIn, type Manifest, NOT_IN_A_COPY, parseManifest } from '../src/copies.ts';
import { CHECK_LOCK, RESTORE_LOCK, SCRATCH } from '../src/restore.ts';
import { EXIT_DONE, EXIT_REFUSED, EXIT_USAGE } from '../src/run.ts';
import { listOf } from '../src/stores.ts';
import {
  asApp,
  deploy,
  dropDatabase,
  inside,
  LONG_TIMEOUT,
  newDatabaseName,
  ops,
  places,
  type Places,
  printed,
  query,
  removePlaces,
  secrets,
  settingsFor,
} from './support.ts';

const TOLD = 'not in a copy: C3_MASTER_KEY';

/** The seeded database every test copies from; no test writes to it. */
const source = newDatabaseName();
/** The stores of that database and the one copy of it the restores read. */
let original: Places;
let taken: { name: string; manifest: Manifest };

/** A test's own directories, and the databases it makes. */
let here: Places;
let databases: string[] = [];

const KEYS = ['assets/one.jpg', 'assets/deep/two.pdf', 'receipts/three'] as const;

async function counts(database: string): Promise<Record<string, number> | undefined> {
  const [row] = await query<{ person: number; application: number; season: number }>(
    inside(database),
    `select (select count(*) from person)::int as person,
            (select count(*) from application)::int as application,
            (select count(*) from season)::int as season`,
  );
  return row;
}

async function emptyDatabase(environment: 'staging' | 'production' = 'staging'): Promise<string> {
  const database = newDatabaseName();
  databases.push(database);
  await deploy(database, environment, ['bootstrap']);
  return database;
}

async function relationsOf(database: string): Promise<number> {
  const [row] = await query<{ n: number }>(
    inside(database),
    `select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'`,
  );
  return row?.n ?? -1;
}

async function scratchDatabases(): Promise<string[]> {
  const rows = await query<{ datname: string }>(
    inside('postgres'),
    'select datname from pg_database where starts_with(datname, $1)',
    [SCRATCH],
  );
  return rows.map((row) => row.datname);
}

/**
 * A directory with both programs, of which `program` says that it began and then waits to be let go on: what
 * is there while it runs can then be looked at, and changed.
 */
function paused(program: 'pg_dump' | 'pg_restore'): {
  bin: string;
  began: () => Promise<void>;
  goOn: () => void;
} {
  const bin = join(here.root, 'bin');
  mkdirSync(bin);
  const real = settingsFor(source, 'staging')['PLATFORM_PGBIN'] ?? '';
  for (const name of ['pg_dump', 'pg_restore']) {
    const wait =
      name === program
        ? `touch '${bin}/began'; until [ -e '${bin}/go' ]; do sleep 0.05; done\n`
        : '';
    writeFileSync(join(bin, name), `#!/bin/sh\n${wait}exec '${join(real, name)}' "$@"\n`, {
      mode: 0o700,
    });
  }
  return {
    bin,
    began: () =>
      vi.waitFor(
        () => {
          expect(readdirSync(bin)).toContain('began');
        },
        { timeout: 20_000, interval: 50 },
      ),
    goOn: () => {
      writeFileSync(join(bin, 'go'), '');
    },
  };
}

/** Puts the one copy of the source under this test's own directory, where it may be changed. */
async function withCopy(): Promise<string> {
  const path = join(here.backups, taken.name);
  await cp(join(original.backups, taken.name), path, { recursive: true });
  return path;
}

beforeAll(async () => {
  await deploy(source, 'staging', ['bootstrap', 'migrate', 'seed']);
  original = places();
  const stores = {
    private: directoryStore(original.private),
    public: directoryStore(original.public),
  };
  await stores.private.put(KEYS[0], Buffer.from('an invented picture'), 'image/jpeg');
  await stores.private.put(KEYS[1], Buffer.from('an invented document'), 'application/pdf');
  await stores.public.put(KEYS[2], Buffer.alloc(200_000, 7), 'image/png');
  // A write in progress, which no copy holds.
  writeFileSync(join(original.private, '.tmp', 'half'), 'half');
  const { code, lines } = await ops(['backup'], settingsFor(source, 'staging', original.settings));
  if (code !== EXIT_DONE) throw new Error(lines.join(' | '));
  const [copy] = await copiesIn(original.backups);
  if (copy === undefined) throw new Error('the backup made no copy');
  taken = copy;
}, LONG_TIMEOUT);

afterAll(async () => {
  await dropDatabase(source);
  removePlaces(original);
}, LONG_TIMEOUT);

beforeEach(() => {
  here = places();
  databases = [];
});

afterEach(async () => {
  for (const database of databases) await dropDatabase(database);
  removePlaces(here);
}, LONG_TIMEOUT);

describe('a copy, restored', () => {
  test('holds the dump, the stores with their lists and a manifest that counts them', async () => {
    expect(readdirSync(original.backups)).toEqual([taken.name]);
    const at = join(original.backups, taken.name);
    expect(readdirSync(at).sort()).toEqual([
      'database.dump',
      'files-private',
      'files-private.sha256',
      'files-public',
      'files-public.sha256',
      'manifest.json',
    ]);
    const rows = await counts(source);
    expect(rows?.['person']).toBeGreaterThan(0);
    expect(rows?.['application']).toBeGreaterThan(0);
    expect(taken.manifest.counts).toEqual({ ...rows, files: 3 });
    expect(taken.manifest.mark).toBe('staging');
    expect(taken.manifest.commit).toBeNull();
    expect(readdirSync(join(at, 'files-private'))).not.toContain('.tmp');
    expect(readFileSync(join(at, 'files-private.sha256'), 'utf8')).toMatch(
      /^[0-9a-f]{64} {2}\.types\/assets\/deep\/two\.pdf\n/,
    );
  });

  test(
    'goes into an empty database and empty stores: the same counts, the files, and row security for app_rw',
    async () => {
      const database = await emptyDatabase();
      await withCopy();
      const env = settingsFor(database, 'staging', here.settings);
      const { code, lines } = await ops(['restore', taken.name], env);
      expect(lines.join('\n')).toContain('restored');
      expect(code).toBe(EXIT_DONE);
      expect(await counts(database)).toEqual(await counts(source));

      // What must follow is said, with the moment the erasures are counted from.
      expect(lines.some((line) => line.includes('migrate --keys, then verify'))).toBe(true);
      expect(
        lines.some((line) => line.includes('erasure') && line.includes(taken.manifest.taken)),
      ).toBe(true);
      expect(lines.at(-1)).toContain(TOLD);

      // The stores answer as the ones they are a copy of, the content type of each key included.
      for (const [store, key] of [
        ['private', KEYS[0]],
        ['private', KEYS[1]],
        ['public', KEYS[2]],
      ] as const) {
        const [was, is] = await Promise.all(
          [original, here].map(async (each) => {
            const file = await directoryStore(each[store]).get(key);
            if (file === null) return null;
            return {
              type: file.contentType,
              bytes: Buffer.from(await new Response(file.body).arrayBuffer()).toString('hex'),
            };
          }),
        );
        expect(is).not.toBeNull();
        expect(is).toEqual(was);
      }

      // As the service connects and as a page reads: a person sees their own row, and nobody without one.
      const [person] = await query<{ id: string }>(
        inside(database),
        'select id::text as id from person where account_sub is not null order by id limit 1',
      );
      const id = person?.id ?? '';
      const app = new pg.Client({ connectionString: asApp(database) });
      await app.connect();
      try {
        const own = await withContext(
          app,
          { actor: { person: id, permissions: [], regions: [], seasons: [], teams: [] } },
          async (client) =>
            (await client.query<{ id: string }>('select id::text as id from person')).rows,
        );
        expect(own).toEqual([{ id }]);
        expect((await app.query('select id from person')).rows).toEqual([]);
      } finally {
        await app.end();
      }

      // `migrate` finds nothing to do and `verify` finds a server's database, its connect rights included.
      expect((await ops(['migrate'], env)).lines.some((line) => line.startsWith('0 applied'))).toBe(
        true,
      );
      const verified = await ops(['verify'], env);
      expect(verified.lines.filter((line) => !line.endsWith(': ok'))).toEqual([]);
      expect(verified.code).toBe(EXIT_DONE);
      const [open] = await query<{ open: boolean }>(
        inside(database),
        `select has_database_privilege('public', current_database(), 'connect') as open`,
      );
      expect(open).toEqual({ open: false });
    },
    LONG_TIMEOUT,
  );

  test(
    '--check restores into a scratch database, prints one line and leaves no database behind',
    async () => {
      const { code, lines } = await ops(
        ['restore', '--check', taken.name],
        settingsFor(source, 'staging', { BACKUP_DIR: original.backups }),
      );
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(`copy ${taken.name} restores`);
      expect(lines[0]).toContain('3 files');
      expect(lines[0]).toContain(TOLD);
      expect(code).toBe(EXIT_DONE);
      expect(await scratchDatabases()).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

describe('while a copy is made or tried', () => {
  test(
    'the counts are those of the dump whatever is written meanwhile, and it is no copy before its end',
    async () => {
      const database = await emptyDatabase();
      await deploy(database, 'staging', ['migrate']);
      const write = (): Promise<unknown> =>
        query(
          inside(database),
          `insert into person (given_name, family_name, source) values ('Ilinca', 'Quorvalin', 'staff')`,
        );
      await write();
      const { bin, began, goOn } = paused('pg_dump');
      const env = settingsFor(database, 'staging', { ...here.settings, PLATFORM_PGBIN: bin });
      const running = ops(['backup'], env);
      await began();
      expect(readdirSync(here.backups).every((name) => name.startsWith('.partial-'))).toBe(true);
      await write();
      goOn();
      expect((await running).code).toBe(EXIT_DONE);
      const [copy] = await copiesIn(here.backups);
      expect(copy?.manifest.counts.person).toBe(1);
      const checked = await ops(['restore', '--check', copy?.name ?? ''], env);
      expect(checked.lines[0]).toContain('1 person,');
      expect(checked.code).toBe(EXIT_DONE);
    },
    LONG_TIMEOUT,
  );

  test(
    '--check lets no role of the platform into its scratch database, and drops one left behind',
    async () => {
      const left = `${SCRATCH}left_behind`;
      databases.push(left);
      await query(inside('postgres'), `create database ${left}`);
      const { bin, began, goOn } = paused('pg_restore');
      const running = ops(
        ['restore', '--check', taken.name],
        settingsFor(source, 'staging', { BACKUP_DIR: original.backups, PLATFORM_PGBIN: bin }),
      );
      await began();
      const open = await query<{ datname: string; open: boolean }>(
        inside('postgres'),
        `select d.datname, bool_or(has_database_privilege(r.name, d.oid, 'connect')) as open
           from pg_database d,
                unnest(array['migrator', 'web_ro', 'app_rw', 'worker_rw', 'backup_ro']) as r (name)
          where starts_with(d.datname, $1)
          group by d.datname`,
        [SCRATCH],
      );
      goOn();
      expect((await running).code).toBe(EXIT_DONE);
      expect(open.map((row) => row.open)).toEqual([false]);
      expect(open[0]?.datname).not.toBe(left);
      expect(await scratchDatabases()).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

describe('what restore refuses', () => {
  async function refused(database: string, pattern: RegExp, environment = 'staging' as const) {
    const { code, lines } = await ops(
      ['restore', taken.name],
      settingsFor(database, environment, here.settings),
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(pattern);
    expect(code).toBe(EXIT_REFUSED);
  }

  test(
    'a database that holds anything: a table, a function alone, or another schema',
    async () => {
      const database = await emptyDatabase();
      await withCopy();
      for (const [make, unmake] of [
        ['create table left_over ()', 'drop table left_over'],
        [
          `create function left_over() returns int language sql as 'select 1'`,
          'drop function left_over()',
        ],
        ['create schema left_over', 'drop schema left_over'],
      ] as const) {
        await query(inside(database), make);
        await refused(database, /not empty/);
        await query(inside(database), unmake);
      }
      expect(await relationsOf(database)).toBe(0);
      expect(readdirSync(here.private)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test.each(['private', 'public'] as const)(
    'a %s store that holds a file, which stays',
    async (store) => {
      const database = await emptyDatabase();
      await withCopy();
      mkdirSync(join(here[store], 'assets'));
      writeFileSync(join(here[store], 'assets', 'mine'), 'mine');
      await refused(database, new RegExp(`files-${store} holds files`));
      expect(readFileSync(join(here[store], 'assets', 'mine'), 'utf8')).toBe('mine');
      expect(await relationsOf(database)).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'a copy of another environment',
    async () => {
      const database = await emptyDatabase('production');
      await withCopy();
      const { code, lines } = await ops(
        ['restore', taken.name],
        settingsFor(database, 'production', here.settings),
      );
      expect(lines[0]).toMatch(/another environment/);
      expect(code).toBe(EXIT_REFUSED);
      expect(await relationsOf(database)).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'a copy of a later version than the image',
    async () => {
      const database = await emptyDatabase();
      const at = await withCopy();
      const manifest = { ...taken.manifest, schema: '9999_later' };
      writeFileSync(join(at, 'manifest.json'), JSON.stringify(manifest));
      await refused(database, /later version/);
      expect(await relationsOf(database)).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'a dump whose restore fails leaves the database and the stores empty',
    async () => {
      const database = await emptyDatabase();
      const at = await withCopy();
      // The sums agree and the dump does not read: only pg_restore can find it.
      const cut = readFileSync(join(at, 'database.dump')).subarray(0, 40_000);
      writeFileSync(join(at, 'database.dump'), cut);
      const manifest: Manifest = {
        ...taken.manifest,
        parts: {
          ...taken.manifest.parts,
          'database.dump': {
            bytes: cut.length,
            sha256: createHash('sha256').update(cut).digest('hex'),
          },
        },
      };
      writeFileSync(join(at, 'manifest.json'), JSON.stringify(manifest));
      await refused(database, /pg_restore ended with code/);
      expect(await relationsOf(database)).toBe(0);
      expect(readdirSync(here.private)).toEqual([]);
      expect(readdirSync(here.public)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test.each([
    [
      'the dump changed',
      'database.dump',
      (at: string) => {
        appendFileSync(join(at, 'database.dump'), 'x');
      },
    ],
    [
      'a file changed',
      'files-private',
      (at: string) => {
        writeFileSync(join(at, 'files-private', KEYS[0]), 'An invented picture');
      },
    ],
    [
      'a file missing',
      'files-private',
      (at: string) => {
        rmSync(join(at, 'files-private', KEYS[1]));
      },
    ],
    [
      'a file added',
      'files-public',
      (at: string) => {
        writeFileSync(join(at, 'files-public', 'more'), '');
      },
    ],
    [
      'a list changed',
      'files-public',
      (at: string) => {
        appendFileSync(join(at, 'files-public.sha256'), '\n');
      },
    ],
  ])(
    'a damaged copy, %s, by restore and by its check',
    async (_what, part, damage) => {
      const database = await emptyDatabase();
      damage(await withCopy());
      await refused(database, new RegExp(`damaged: ${part} `));
      expect(await relationsOf(database)).toBe(0);
      const checked = await ops(
        ['restore', '--check', taken.name],
        settingsFor(database, 'staging', here.settings),
      );
      expect(checked.lines[0]).toMatch(new RegExp(`damaged: ${part} `));
      expect(checked.code).toBe(EXIT_REFUSED);
    },
    LONG_TIMEOUT,
  );

  test('a directory without a manifest, and a name that is no copy, name the newest there is', async () => {
    const at = await withCopy();
    const other = join(here.backups, '20200101T000000Z');
    await cp(at, other, { recursive: true });
    rmSync(join(other, 'manifest.json'));
    const env = settingsFor(source, 'staging', here.settings);
    const { code, lines } = await ops(['restore', '20200101T000000Z'], env);
    expect(lines).toEqual([`no copy of that name; there are 1, the newest is ${taken.name}`]);
    expect(code).toBe(EXIT_REFUSED);
    expect((await ops(['restore', '../elsewhere'], env)).code).toBe(EXIT_USAGE);
  });

  test(
    '--check refuses a copy whose counts its dump does not hold, and drops the scratch database',
    async () => {
      const at = await withCopy();
      const manifest = {
        ...taken.manifest,
        counts: { ...taken.manifest.counts, person: taken.manifest.counts.person + 1 },
      };
      writeFileSync(join(at, 'manifest.json'), JSON.stringify(manifest));
      const { code, lines } = await ops(
        ['restore', '--check', taken.name],
        settingsFor(source, 'staging', here.settings),
      );
      expect(lines[0]).toMatch(/rows of person, the copy counted/);
      expect(code).toBe(EXIT_REFUSED);
      expect(await scratchDatabases()).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'counts its dump does not hold, in words that say the database and the stores are filled',
    async () => {
      const database = await emptyDatabase();
      const at = await withCopy();
      const manifest = {
        ...taken.manifest,
        counts: { ...taken.manifest.counts, person: taken.manifest.counts.person + 1 },
      };
      writeFileSync(join(at, 'manifest.json'), JSON.stringify(manifest));
      await refused(
        database,
        /rows of person, the copy counted .*; the database and the stores are filled/,
      );
      // What the line says is so: the dump was committed before the counts were compared.
      expect(await counts(database)).toEqual(await counts(source));
      expect((await listOf(here.private)).keys + (await listOf(here.public)).keys).toBe(3);
      await refused(database, /not empty/);
    },
    LONG_TIMEOUT,
  );

  test(
    'a copy that another one was put inside, by restore and by its check',
    async () => {
      const database = await emptyDatabase();
      const at = await withCopy();
      // `cp -R <copy> <volume>/<copy>`, when the volume holds that name already.
      const brought = join(at, taken.name);
      await cp(join(original.backups, taken.name), brought, { recursive: true });
      writeFileSync(join(brought, 'files-private', KEYS[0]), 'damaged on its way');
      await refused(database, /holds more than its parts/);
      expect(await relationsOf(database)).toBe(0);
      const checked = await ops(
        ['restore', '--check', taken.name],
        settingsFor(database, 'staging', here.settings),
      );
      expect(checked.lines).toHaveLength(1);
      expect(checked.lines[0]).toMatch(/holds more than its parts/);
      expect(checked.code).toBe(EXIT_REFUSED);
    },
    LONG_TIMEOUT,
  );

  test(
    'one restore at a time: the second writes nothing and empties nothing',
    async () => {
      const database = await emptyDatabase();
      await withCopy();
      const holder = new pg.Client({ connectionString: inside(database) });
      await holder.connect();
      try {
        await holder.query('select pg_advisory_lock($1::bigint)', [RESTORE_LOCK]);
        await refused(database, /^another restore is running$/);
        expect(await relationsOf(database)).toBe(0);
        expect(readdirSync(here.private)).toEqual([]);
        expect(readdirSync(here.public)).toEqual([]);
      } finally {
        await holder.end();
      }

      // The command holds that lock itself, from before its first file to its end.
      const { bin, began, goOn } = paused('pg_restore');
      const env = settingsFor(database, 'staging', { ...here.settings, PLATFORM_PGBIN: bin });
      const running = ops(['restore', taken.name], env);
      await began();
      const files = await listOf(here.private);
      await refused(database, /^another restore is running$/);
      expect(await listOf(here.private)).toEqual(files);
      goOn();
      expect((await running).code).toBe(EXIT_DONE);
      expect((await listOf(here.private)).keys + (await listOf(here.public)).keys).toBe(3);
    },
    LONG_TIMEOUT,
  );

  test(
    'one check at a time',
    async () => {
      const holder = new pg.Client({ connectionString: inside('postgres') });
      await holder.connect();
      try {
        await holder.query('select pg_advisory_lock($1::bigint)', [CHECK_LOCK]);
        const { code, lines } = await ops(
          ['restore', '--check', taken.name],
          settingsFor(source, 'staging', { BACKUP_DIR: original.backups }),
        );
        expect(lines).toEqual(['another check of a copy is running']);
        expect(code).toBe(EXIT_REFUSED);
      } finally {
        await holder.end();
      }
    },
    LONG_TIMEOUT,
  );
});

describe('what backup refuses, and what it leaves', () => {
  const env = (extra: Record<string, string> = {}): Record<string, string> =>
    settingsFor(source, 'staging', { ...here.settings, ...extra });

  /** What the database was told of the copies that ended, the oldest first. */
  const recorded = async (database = source): Promise<object[]> =>
    query(
      inside(database),
      `select ok, value::text as bytes, copy from system_probe
        where kind = 'backup' and target = 'platform' order by observed_at, id`,
    );

  test('it takes no other role than backup_ro, and nothing is written or recorded', async () => {
    await query(inside(source), `delete from system_probe where kind = 'backup'`);
    const { code, lines } = await ops(['backup'], env({ DATABASE_BACKUP_URL: inside(source) }));
    expect(lines).toEqual(['DATABASE_BACKUP_URL is not the address of backup_ro']);
    expect(code).toBe(EXIT_REFUSED);
    expect(readdirSync(here.backups)).toEqual([]);
    expect(await recorded()).toEqual([]);
  });

  test('a run that fails as another role than backup_ro records nothing', async () => {
    await query(inside(source), `delete from system_probe where kind = 'backup'`);
    // The store is looked at before the role is asked, so what refuses the run is no matter of the role.
    const { code } = await ops(
      ['backup'],
      env({ DATABASE_BACKUP_URL: inside(source), FILES_PUBLIC_DIR: join(here.root, 'none') }),
    );
    expect(code).toBe(EXIT_REFUSED);
    expect(await recorded()).toEqual([]);
  });

  test('an address of another host is refused before anything is sent', async () => {
    const { code, lines } = await ops(['backup'], env({ PLATFORM_DB_HOST: 'db.invalid' }));
    expect(lines).toEqual(['DATABASE_BACKUP_URL names another host than PLATFORM_DB_HOST']);
    expect(code).toBe(EXIT_REFUSED);
  });

  test('a store that is not mounted is refused by its setting', async () => {
    const { code, lines } = await ops(
      ['backup'],
      env({ FILES_PUBLIC_DIR: join(here.root, 'none') }),
    );
    expect(lines).toEqual(['FILES_PUBLIC_DIR is not a directory here']);
    expect(code).toBe(EXIT_REFUSED);
    expect(readdirSync(here.backups)).toEqual([]);
  });

  test(
    'without room for twice the last copy it begins nothing; with exactly that room it does',
    async () => {
      await withCopy();
      const size = Object.values(taken.manifest.parts).reduce((sum, part) => sum + part.bytes, 0);
      const lines: string[] = [];
      const run = (freeBytes: number): Promise<void> =>
        backupCommand(env(), (line) => lines.push(line), {
          ...THIS_MACHINE,
          freeBytes: () => Promise.resolve(freeBytes),
        });
      await expect(run(2 * size - 1)).rejects.toThrow(/not enough room: .* twice the last copy/);
      expect(lines).toEqual([]);
      expect(readdirSync(here.backups)).toEqual([taken.name]);
      await run(2 * size);
      expect(readdirSync(here.backups)).toHaveLength(2);
    },
    LONG_TIMEOUT,
  );

  test('the first copy asks for room for twice what there is to copy', async () => {
    writeFileSync(join(here.private, 'one'), Buffer.alloc(5_000_000));
    const [size] = await query<{ n: string }>(
      inside(source),
      'select pg_database_size(current_database())::text as n',
    );
    const free = 2 * (Number(size?.n) + 4_000_000);
    await expect(
      backupCommand(env(), () => undefined, {
        ...THIS_MACHINE,
        freeBytes: () => Promise.resolve(free),
      }),
    ).rejects.toThrow(/twice what there is to copy/);
    expect(readdirSync(here.backups)).toEqual([]);
  });

  test('one at a time', async () => {
    const holder = new pg.Client({ connectionString: inside(source) });
    await holder.connect();
    try {
      await holder.query('select pg_advisory_lock($1::bigint)', [BACKUP_LOCK]);
      expect(await ops(['backup'], env())).toEqual({
        code: EXIT_REFUSED,
        lines: ['another backup is running'],
      });
    } finally {
      await holder.end();
    }
  });

  test(
    'a run that fails leaves no directory, and the next removes what a killed one left',
    async () => {
      mkdirSync(join(here.backups, '.partial-20260101T000000Z'));
      writeFileSync(join(here.backups, '.partial-20260101T000000Z', 'database.dump'), 'half');
      mkdirSync(join(here.backups, '.removed-20250101T000000Z'));
      const failed = await ops(['backup'], env({ PLATFORM_PGBIN: here.root }));
      expect(failed.lines).toEqual(['pg_dump is not installed here']);
      expect(failed.code).toBe(EXIT_REFUSED);
      expect(readdirSync(here.backups)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'it keeps by the calendar, renames nothing that has no manifest, and says what it removed',
    async () => {
      const at = await withCopy();
      const old = ['20260301T031500Z', '20260302T031500Z', '20240101T031500Z'];
      for (const name of old) await cp(at, join(here.backups, name), { recursive: true });
      const bare = join(here.backups, '20230101T031500Z');
      mkdirSync(bare);
      const lines: string[] = [];
      const commit = 'a'.repeat(40);
      await backupCommand(env({ PLATFORM_COMMIT: commit }), (line) => lines.push(line), {
        ...THIS_MACHINE,
        now: () => new Date('2026-12-24T03:15:00Z'),
      });
      const left = readdirSync(here.backups);
      expect(left).toContain('20261224T031500Z');
      expect(left).toContain('20260302T031500Z');
      expect(left).toContain('20230101T031500Z');
      expect(left).not.toContain('20260301T031500Z');
      expect(left).not.toContain('20240101T031500Z');
      expect(left.filter((name) => name.startsWith('.'))).toEqual([]);
      expect(lines.some((line) => line.endsWith(', removed: 2'))).toBe(true);
      expect(lines.at(-1)).toBe(NOT_IN_A_COPY);
      const manifest = parseManifest(
        await readFile(join(here.backups, '20261224T031500Z', 'manifest.json'), 'utf8'),
      );
      expect(manifest?.commit).toBe(commit);
      expect(manifest?.taken).toBe('2026-12-24T03:15:00Z');
    },
    LONG_TIMEOUT,
  );

  test(
    'how a copy ended is recorded: a good one by its name and size, a failed one by its name',
    async () => {
      await query(inside(source), `delete from system_probe where kind = 'backup'`);
      expect((await ops(['backup'], env())).code).toBe(EXIT_DONE);
      const [copy] = await copiesIn(here.backups);
      const size = Object.values(copy?.manifest.parts ?? {}).reduce((sum, p) => sum + p.bytes, 0);
      const good = { ok: true, bytes: String(size), copy: copy?.name };
      expect(await recorded()).toEqual([good]);

      // It fails with the copy begun, then before it has a name.
      expect((await ops(['backup'], env({ PLATFORM_PGBIN: here.root }))).code).toBe(EXIT_REFUSED);
      const unmounted = env({ FILES_PUBLIC_DIR: join(here.root, 'none') });
      expect((await ops(['backup'], unmounted)).code).toBe(EXIT_REFUSED);
      expect(await recorded()).toEqual([
        good,
        { ok: false, bytes: null, copy: expect.stringMatching(/^\d{8}T\d{6}Z$/) as string },
        { ok: false, bytes: null, copy: null },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a copy that was made stays a good one when what follows it fails',
    async () => {
      await query(inside(source), `delete from system_probe where kind = 'backup'`);
      await withCopy();
      // The copy past its time cannot be put aside: a directory of that name is there, and holds a file.
      const old = '20240101T031500Z';
      await cp(join(here.backups, taken.name), join(here.backups, old), { recursive: true });
      const { bin, began, goOn } = paused('pg_dump');
      const running = ops(['backup'], env({ PLATFORM_PGBIN: bin }));
      await began();
      mkdirSync(join(here.backups, `.removed-${old}`));
      writeFileSync(join(here.backups, `.removed-${old}`, 'held'), 'held');
      goOn();
      expect((await running).code).toBe(EXIT_REFUSED);
      expect(await recorded()).toMatchObject([{ ok: true }]);
    },
    LONG_TIMEOUT,
  );

  test('a run that finds another one running records nothing of a copy', async () => {
    await query(inside(source), `delete from system_probe where kind = 'backup'`);
    const holder = new pg.Client({ connectionString: inside(source) });
    await holder.connect();
    try {
      await holder.query('select pg_advisory_lock($1::bigint)', [BACKUP_LOCK]);
      expect((await ops(['backup'], env())).code).toBe(EXIT_REFUSED);
    } finally {
      await holder.end();
    }
    expect(await recorded()).toEqual([]);
  });

  test(
    'a record that is refused is one line, and the copy is made and kept',
    async () => {
      const execute = 'execute on function record_backup(text, bigint, boolean)';
      await query(inside(source), `revoke ${execute} from backup_ro`);
      try {
        const { code, lines } = await ops(['backup'], env());
        expect(code).toBe(EXIT_DONE);
        expect(lines).toContain('the end of this copy is not recorded: code 42501');
        expect(lines.at(-1)).toBe(NOT_IN_A_COPY);
        expect(await copiesIn(here.backups)).toHaveLength(1);

        const failed = await ops(['backup'], env({ PLATFORM_PGBIN: here.root }));
        expect(failed.lines.at(-1)).toBe('pg_dump is not installed here');
      } finally {
        await query(inside(source), `grant ${execute} to backup_ro`);
      }
    },
    LONG_TIMEOUT,
  );
});

test('no line any command printed holds a password, an address or the host', () => {
  expect(printed.length).toBeGreaterThan(0);
  for (const line of printed) for (const secret of secrets()) expect(line).not.toContain(secret);
});
