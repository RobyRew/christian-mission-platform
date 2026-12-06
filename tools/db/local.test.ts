import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  type BootstrapOptions as SharedBootstrapOptions,
  planBootstrap,
} from '../../packages/db/src/bootstrap.ts';
import {
  bootstrap,
  isLocalAddress,
  localSettings,
  mergeEnv,
  reset,
  withDatabase,
  writeEnvFile,
} from './local.ts';

const directories: string[] = [];

function scratchDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'local-env-'));
  directories.push(directory);
  return directory;
}

function linesOf(text: string): string[] {
  return text.split('\n').filter((line) => line !== '');
}

function namesOf(text: string): string[] {
  return linesOf(text)
    .filter((line) => !line.startsWith('#') && line.includes('='))
    .map((line) => line.slice(0, line.indexOf('=')));
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('the .env writer', () => {
  test('adds the entries that are missing at the end, one NAME=value per line', () => {
    const existing = 'A=1\nB=2\n';

    const merged = mergeEnv(existing, { C: '3', D: 'four=4' });

    expect(merged.startsWith(existing)).toBe(true);
    expect(linesOf(merged)).toEqual(['A=1', 'B=2', 'C=3', 'D=four=4']);
  });

  test('keeps the lines that are there, comments and order too', () => {
    const existing = '# the database\nZ=last-name-first\n\n# a note\nA=1\n  # indented note\nM=3\n';

    const merged = mergeEnv(existing, { N: '4' });

    expect(merged.startsWith(existing)).toBe(true);
    expect(merged.slice(existing.length)).toBe('N=4\n');
  });

  test('writes no entry twice and leaves the value that is there', () => {
    const existing = 'A=1\nB=kept\n';

    const merged = mergeEnv(existing, { A: 'other', B: 'changed', C: '3' });

    expect(merged.startsWith(existing)).toBe(true);
    expect(namesOf(merged)).toEqual(['A', 'B', 'C']);
    expect(merged).not.toContain('other');
    expect(merged).not.toContain('changed');
    expect(mergeEnv(merged, { A: 'other', B: 'changed', C: 'again' })).toBe(merged);
  });

  test('puts an entry on its own line after a text that does not end with a newline', () => {
    const merged = mergeEnv('A=1', { B: '2' });

    expect(linesOf(merged)).toEqual(['A=1', 'B=2']);
  });

  test('starts a file from the entries when nothing is there', () => {
    const merged = mergeEnv('', { A: '1', B: '2' });

    expect(linesOf(merged)).toEqual(['A=1', 'B=2']);
  });

  test('creates the file readable by its owner only', () => {
    const path = join(scratchDirectory(), '.env');

    writeEnvFile(path, { A: '1', B: '2' });

    expect(readFileSync(path, 'utf8')).toBe(mergeEnv('', { A: '1', B: '2' }));
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  test('merges into a file that is there, keeps its lines and narrows its mode to the owner', () => {
    const path = join(scratchDirectory(), '.env');
    const existing = '# local settings\nB=2\nA=1\n';
    writeFileSync(path, existing);
    chmodSync(path, 0o644);

    writeEnvFile(path, { A: 'other', C: '3' });

    const text = readFileSync(path, 'utf8');
    expect(text.startsWith(existing)).toBe(true);
    expect(namesOf(text)).toEqual(['B', 'A', 'C']);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  test('writes no entry twice when it runs again', () => {
    const path = join(scratchDirectory(), '.env');

    writeEnvFile(path, { A: '1', B: '2' });
    const once = readFileSync(path, 'utf8');
    writeEnvFile(path, { A: '1', B: '2', C: '3' });
    writeEnvFile(path, { A: '1', B: '2', C: '3' });

    const text = readFileSync(path, 'utf8');
    expect(text.startsWith(once)).toBe(true);
    expect(namesOf(text)).toEqual(['A', 'B', 'C']);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });
});

describe('the address of a database', () => {
  test('is derived from another address by replacing the database name and nothing else', () => {
    const address =
      'postgres://migrator:p%40ss%2Fword@127.0.0.1:5440/platform?sslmode=disable&application_name=tools';

    const derived = withDatabase(address, 'test_other');

    expect(derived).toBe(
      'postgres://migrator:p%40ss%2Fword@127.0.0.1:5440/test_other?sslmode=disable&application_name=tools',
    );
    const before = new URL(address);
    const after = new URL(derived);
    expect(after.pathname).toBe('/test_other');
    expect(after.username).toBe(before.username);
    expect(after.password).toBe(before.password);
    expect(after.host).toBe(before.host);
    expect(after.search).toBe(before.search);
  });

  test('keeps the socket directory of an address that names one', () => {
    const address = 'postgres://postgres@/postgres?host=/tmp/mission-pg';

    const derived = withDatabase(address, 'test_other');

    // An address without a host is not one the URL standard reads, so the text itself is compared.
    expect(derived).toBe('postgres://postgres@/test_other?host=/tmp/mission-pg');
  });

  test('gives back the original address when the name is put back', () => {
    const address = 'postgres://migrator:secret@localhost:5440/platform';

    expect(withDatabase(withDatabase(address, 'test_other'), 'platform')).toBe(address);
  });
});

describe('isLocalAddress', () => {
  test.each([
    'postgres://migrator:pw@127.0.0.1:5440/platform',
    'postgres://migrator:pw@[::1]:5440/platform',
    'postgres://migrator:pw@localhost:5440/platform',
    'postgres://migrator:pw@localhost/platform',
    'postgres://postgres@/postgres?host=/tmp/mission-pg',
    'postgres://postgres@localhost/postgres?host=/opt/homebrew/var/mission-platform-postgres',
  ])('takes %s for local', (address) => {
    expect(isLocalAddress(address)).toBe(true);
  });

  test.each([
    'postgres://migrator:pw@db.example.com:5432/platform',
    'postgres://migrator:pw@10.0.0.5:5432/platform',
    'postgres://migrator:pw@192.168.1.20:5440/platform',
    'postgres://migrator:pw@localhost.example.com:5440/platform',
    'postgres://migrator:pw@127.0.0.1.example.com:5440/platform',
    'postgres://migrator:pw@0.0.0.0:5440/platform',
    'postgres://migrator:pw@db.example.com/platform?host=remote.example.com',
    // The driver counts a host of the query before the one of the address, and the last of several.
    'postgres://migrator:pw@127.0.0.1:5440/platform?host=db.example.com',
    'postgres://migrator:pw@127.0.0.1:5440/platform?host=/tmp&host=db.example.com',
    // No host: the driver would take one from its environment.
    'postgres://migrator:pw@/platform',
  ])('takes %s for not local', (address) => {
    expect(isLocalAddress(address)).toBe(false);
  });
});

describe('reset', () => {
  test.each([
    'postgres://migrator:pw@db.example.com:5432/platform',
    'postgres://migrator:pw@10.0.0.5:5432/platform',
    'postgres://migrator:pw@localhost.example.com:5440/platform',
  ])(
    'refuses an address whose host is not the loopback address or a socket: %s',
    async (migratorUrl) => {
      // The superuser address points at a port nothing listens on, so a reset that went on would fail
      // with a connection error instead of the refusal.
      const outcome = await reset({
        adminUrl: 'postgres://postgres@127.0.0.1:1/postgres',
        migratorUrl,
        migrations: [],
      }).then(
        () => undefined,
        (error: unknown) => error,
      );

      expect(outcome).toBeInstanceOf(Error);
      const message = (outcome as Error).message;
      expect(message).not.toMatch(/ECONNREFUSED/);
      expect(message).not.toContain('pw@');
    },
  );
});

describe('the settings of the local server', () => {
  test('take the defaults when nothing is set', () => {
    expect(localSettings({})).toMatchObject({
      data: '/opt/homebrew/var/mission-platform-postgres',
      bin: '/opt/homebrew/opt/postgresql@19/bin',
      port: 5440,
    });
  });

  // The data directory reaches a shell through pg_ctl, and an address; the programs' directory is run from.
  test.each([
    'relative/data',
    '/tmp/data with a space',
    '/tmp/$(id)',
    '/tmp/`id`',
    '/tmp/a;b',
    '/tmp/a,b',
    '/tmp/a|b',
    '/tmp/a>b',
    "/tmp/a'b",
    '/tmp/a"b',
    '/tmp/${IFS}x',
    '',
  ])('refuse the path %j for the data and for the programs', (path) => {
    expect(() => localSettings({ PLATFORM_PGDATA: path })).toThrow(/PLATFORM_PGDATA/);
    expect(() => localSettings({ PLATFORM_PGBIN: path })).toThrow(/PLATFORM_PGBIN/);
  });

  test('take a path of letters, digits and the marks a path needs', () => {
    const settings = localSettings({
      PLATFORM_PGDATA: '/Users/someone/pg-data_19/main.d',
      PLATFORM_PGBIN: '/opt/homebrew/opt/postgresql@19/bin',
    });

    expect(settings.data).toBe('/Users/someone/pg-data_19/main.d');
  });

  test.each(['0', '80', '70000', '5440.5', 'port'])('refuse the port %j', (port) => {
    expect(() => localSettings({ PLATFORM_PGPORT: port })).toThrow(/PLATFORM_PGPORT/);
  });
});

describe('the steps that act as the superuser', () => {
  const LOCAL_MIGRATOR = 'postgres://migrator:pw@127.0.0.1:1/platform';
  const REMOTE_ADMIN = 'postgres://postgres:pw@db.example.org:5432/postgres';

  // Port 1 answers nothing: a step that went on would fail with a connection error instead.
  test('bootstrap refuses a superuser address that does not lead to this machine', async () => {
    await expect(
      bootstrap({ adminUrl: REMOTE_ADMIN, migratorUrl: LOCAL_MIGRATOR }),
    ).rejects.toThrow(/does not lead to this machine/);
  });

  // The superuser's address leads to this machine, so a step that let the other address through would
  // connect and fail with a connection error instead of the refusal.
  test('bootstrap refuses a migrator address that does not lead to this machine', async () => {
    await expect(
      bootstrap({
        adminUrl: 'postgres://postgres@127.0.0.1:1/postgres',
        migratorUrl: 'postgres://migrator:pw@db.example.org:5432/platform',
      }),
    ).rejects.toThrow(/does not lead to this machine/);
  });

  test.each(['web_ro', 'app_rw', 'worker_rw', 'backup_ro'] as const)(
    'bootstrap refuses an address of %s that does not lead to this machine',
    async (role) => {
      await expect(
        bootstrap({
          adminUrl: 'postgres://postgres@127.0.0.1:1/postgres',
          migratorUrl: LOCAL_MIGRATOR,
          serviceUrls: { [role]: `postgres://${role}:pw@db.example.org:5432/platform` },
        }),
      ).rejects.toThrow(/does not lead to this machine/);
    },
  );

  test('reset refuses a superuser address that does not lead to this machine', async () => {
    await expect(
      reset({ adminUrl: REMOTE_ADMIN, migratorUrl: LOCAL_MIGRATOR, migrations: [] }),
    ).rejects.toThrow(/does not lead to this machine/);
  });
});

describe('the plan of the shared bootstrap (packages/db/src/bootstrap.ts)', () => {
  // The superuser's address names another database than the migrator's, so that it and the superuser's
  // address for the platform's database are two addresses.
  const ADMIN = 'postgres://postgres:pw@db.example.org:5432/postgres';
  const MIGRATOR = 'postgres://migrator:pw@db.example.org:5432/platform';
  const INSIDE = 'postgres://postgres:pw@db.example.org:5432/platform';
  const SERVICES = {
    web_ro: 'postgres://web_ro:pw@db.example.org:5432/platform',
    app_rw: 'postgres://app_rw:pw@db.example.org:5432/platform',
    worker_rw: 'postgres://worker_rw:pw@db.example.org:5432/platform',
    backup_ro: 'postgres://backup_ro:pw@db.example.org:5432/platform',
  };

  function options(
    checkAddress: SharedBootstrapOptions['checkAddress'],
    mark: string | null = 'staging',
  ): SharedBootstrapOptions {
    return { adminUrl: ADMIN, migratorUrl: MIGRATOR, serviceUrls: SERVICES, mark, checkAddress };
  }

  test('asks the check of an address about every address it is given and the one it connects to inside', () => {
    const asked: string[] = [];
    planBootstrap(
      options((url) => {
        asked.push(url);
      }),
    );
    expect([...asked].sort()).toEqual([ADMIN, MIGRATOR, INSIDE, ...Object.values(SERVICES)].sort());
  });

  test.each([
    ['the superuser', ADMIN],
    ['the migration step', MIGRATOR],
    ['the platform database', INSIDE],
    ...Object.entries(SERVICES),
  ])('refuses when the check refuses the address of %s', (_which, refused) => {
    const refusal = new Error('refused by the test');
    expect(() =>
      planBootstrap(
        options((url) => {
          if (url === refused) throw refusal;
        }),
      ),
    ).toThrow(refusal);
  });

  test('refuses an empty mark and takes a mark or none', () => {
    const accept = (): void => undefined;
    expect(() => planBootstrap(options(accept, ''))).toThrow();
    expect(planBootstrap(options(accept, 'staging')).mark).toBe('staging');
    expect(planBootstrap(options(accept, null)).mark).toBeNull();
  });
});
