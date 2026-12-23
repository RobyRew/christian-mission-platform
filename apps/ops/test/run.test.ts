/**
 * The commands of apps/ops that need no database (docs/slices/P0-07.md, the piece "apps/ops", acceptance 3
 * and 5): the usage, the settings, and the refusal of an address that leads elsewhere, which comes before
 * anything is sent.
 *
 * A stand-in server on the loopback address counts the connections made to it and closes each at once: an
 * address the commands accept reaches it (the positive control), an address they refuse leaves its count at
 * 0. The address of another host is one of the documentation range (192.0.2.0/24), where nothing answers, so
 * a command that tried it would wait instead of answering at once.
 */
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { SECOND_FACTOR_PATH } from '../src/first-admin.ts';
import { EXIT_REFUSED, EXIT_USAGE, run } from '../src/run.ts';
import { Refusal, refuseElsewhere, targetOf } from '../src/settings.ts';

/** The host where nothing answers (TEST-NET-1, RFC 5737). */
const NOWHERE = '192.0.2.1';
const HOST = '127.0.0.1';
const DATABASE = 'platform_example';
/** Long enough to tell an answer given at once from one given after waiting on a connection. */
const AT_ONCE_MS = 2_000;
const MIGRATIONS_DIRECTORY = fileURLToPath(
  new URL('../../../packages/db/migrations/', import.meta.url),
);

interface StandIn {
  port: number;
  connections: () => number;
  close: () => Promise<void>;
}

async function standIn(): Promise<StandIn> {
  let count = 0;
  const server: Server = createServer((socket) => {
    count += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, HOST, resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('the stand-in has no port');
  return {
    port: address.port,
    connections: () => count,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}

let server: StandIn;
let other: StandIn;
let password: string;

beforeEach(async () => {
  server = await standIn();
  other = await standIn();
  password = `pw-${randomBytes(12).toString('hex')}`;
});

afterEach(async () => {
  await Promise.all([server.close(), other.close()]);
});

function address(
  user: string,
  options: { host?: string; port?: number; database?: string } = {},
): string {
  const host = options.host ?? HOST;
  const port = options.port ?? server.port;
  const database = options.database ?? DATABASE;
  return `postgres://${user}:${password}@${host}:${String(port)}/${database}`;
}

/** The settings of a server's step, every address on the stand-in. */
function settings(overrides: Record<string, string | undefined> = {}): Record<string, string> {
  const all: Record<string, string | undefined> = {
    // The superuser's address may name any database.
    DATABASE_ADMIN_URL: address('postgres', { database: 'postgres' }),
    DATABASE_MIGRATOR_URL: address('migrator'),
    DATABASE_WEB_URL: address('web_ro'),
    DATABASE_APP_URL: address('app_rw'),
    DATABASE_WORKER_URL: address('worker_rw'),
    DATABASE_BACKUP_URL: address('backup_ro'),
    PLATFORM_DB_ENVIRONMENT: 'staging',
    PLATFORM_DB_HOST: HOST,
    ...overrides,
  };
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(all)) if (value !== undefined) kept[name] = value;
  return kept;
}

interface Outcome {
  code: number;
  lines: string[];
  elapsed: number;
}

async function ops(
  argv: readonly string[],
  env: Record<string, string>,
  migrationsDirectory?: string,
): Promise<Outcome> {
  const lines: string[] = [];
  const started = performance.now();
  const code = await run({
    argv,
    env,
    write: (line: string) => {
      lines.push(line.replace(/\n$/, ''));
    },
    ...(migrationsDirectory === undefined ? {} : { migrationsDirectory }),
  });
  return { code, lines, elapsed: performance.now() - started };
}

/** No line holds the password of the addresses, a host or a whole address (P-185). */
function expectNothingSecret(lines: readonly string[]): void {
  for (const line of lines) {
    expect(line).not.toContain(password);
    expect(line).not.toContain(NOWHERE);
    expect(line).not.toContain('postgres://');
    expect(line).not.toContain(HOST);
  }
}

describe('usage', () => {
  test.each([[[]], [['frobnicate']], [['--wait', '5']]])(
    'no command or an unknown one (%j) prints the usage and exits 2',
    async (argv) => {
      const { code, lines } = await ops(argv, settings());
      expect(code).toBe(EXIT_USAGE);
      const text = lines.join('\n');
      for (const command of [
        'bootstrap',
        'migrate',
        'seed',
        'verify',
        'first-admin',
        'backup',
        'restore',
      ]) {
        expect(text).toContain(command);
      }
      expect(server.connections()).toBe(0);
    },
  );

  test.each([
    [['bootstrap', '--wait', 'soon']],
    [['bootstrap', '--wait', '-1']],
    [['bootstrap', '--wait']],
  ])('a wait that is not a number of seconds (%j) exits 2 before any connection', async (argv) => {
    const { code, lines } = await ops(argv, settings());
    expect(code).toBe(EXIT_USAGE);
    expect(lines.length).toBeGreaterThan(0);
    expect(server.connections()).toBe(0);
  });

  // `--keys` belongs to migrate alone, `--wait` to bootstrap and migrate (the usage line).
  test.each([
    [['bootstrap', '--keys']],
    [['seed', '--keys']],
    [['verify', '--keys']],
    [['seed', '--wait', '5']],
    [['verify', '--wait', '5']],
    [['backup', '--check']],
    [['backup', '20261223T031500Z']],
    [['restore']],
    [['restore', '--check']],
    [['restore', '--check', '--check', '20261223T031500Z']],
    [['restore', '20261223T031500Z', '20261222T031500Z']],
    [['restore', '/20261223T031500Z']],
    [['first-admin']],
    [['first-admin', 'acc_1', '--given-name', 'Ana', '--family-name', 'Example']],
  ])('an option the command does not take (%j) exits 2 before any connection', async (argv) => {
    const { code, lines } = await ops(argv, settings());
    expect(code).toBe(EXIT_USAGE);
    expect(lines).toHaveLength(1);
    expect(server.connections()).toBe(0);
  });
});

test.each(['latest', '../20261223T031500Z', '20261323T031500Z'])(
  'restore takes the name of a copy and nothing else (%s), and does not repeat what it was given',
  async (word) => {
    for (const argv of [
      ['restore', word],
      ['restore', '--check', word],
    ]) {
      const { code, lines } = await ops(argv, settings());
      expect(code).toBe(EXIT_USAGE);
      expect(lines).toEqual(['restore takes the name of a copy, as 20261223T031500Z']);
    }
  },
);

describe('settings', () => {
  test.each([
    ['bootstrap', 'DATABASE_ADMIN_URL'],
    ['bootstrap', 'DATABASE_MIGRATOR_URL'],
    ['bootstrap', 'PLATFORM_DB_ENVIRONMENT'],
    ['bootstrap', 'PLATFORM_DB_HOST'],
    ['migrate', 'DATABASE_MIGRATOR_URL'],
    ['seed', 'DATABASE_ADMIN_URL'],
    ['seed', 'DATABASE_MIGRATOR_URL'],
    ['seed', 'PLATFORM_DB_HOST'],
    ['verify', 'DATABASE_MIGRATOR_URL'],
    ['verify', 'DATABASE_WEB_URL'],
    ['verify', 'DATABASE_APP_URL'],
    ['verify', 'DATABASE_WORKER_URL'],
    ['verify', 'DATABASE_BACKUP_URL'],
    ['verify', 'PLATFORM_DB_ENVIRONMENT'],
    ['first-admin --account a --given-name b --family-name c', 'DATABASE_ADMIN_URL'],
    ['first-admin --account a --given-name b --family-name c', 'PLATFORM_DB_ENVIRONMENT'],
    ['backup', 'DATABASE_BACKUP_URL'],
    ['backup', 'BACKUP_DIR'],
    ['backup', 'FILES_PRIVATE_DIR'],
    ['backup', 'FILES_PUBLIC_DIR'],
    ['restore --check 20261223T031500Z', 'BACKUP_DIR'],
    ['restore --check 20261223T031500Z', 'DATABASE_ADMIN_URL'],
  ])('%s without %s prints one line naming it and exits 2', async (command, name) => {
    const { code, lines } = await ops(command.split(' '), settings({ [name]: undefined }));
    expect(code).toBe(EXIT_USAGE);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(name);
    expectNothingSecret(lines);
    expect(server.connections()).toBe(0);
  });

  test.each([['ci'], ['development'], ['prod'], ['Staging']])(
    'acceptance 3: bootstrap refuses PLATFORM_DB_ENVIRONMENT=%s with one line naming it and exit 2',
    async (value) => {
      const { code, lines } = await ops(
        ['bootstrap'],
        settings({ PLATFORM_DB_ENVIRONMENT: value }),
      );
      expect(code).toBe(EXIT_USAGE);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('PLATFORM_DB_ENVIRONMENT');
      expect(server.connections()).toBe(0);
    },
  );

  // Words every object carries by inheritance: a lookup that reads them through the prototype would take
  // one for an environment (docs/slices/P0-07.md, "After the review: part 1", 20).
  const inherited = ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf'];
  test.each(
    ['bootstrap', 'verify'].flatMap((command) => inherited.map((word) => [command, word] as const)),
  )(
    '%s refuses PLATFORM_DB_ENVIRONMENT=%s with one line naming it and exit 2, before any connection',
    async (command, word) => {
      const { code, lines } = await ops([command], settings({ PLATFORM_DB_ENVIRONMENT: word }));
      expect(code).toBe(EXIT_USAGE);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('PLATFORM_DB_ENVIRONMENT');
      expect(server.connections()).toBe(0);
      expectNothingSecret(lines);
    },
  );
});

describe('a setting counts as set only when it is not empty', () => {
  // `NAME=` in an environment file leaves the value empty: it is a setting that is not set, refused with
  // exit 2 before any connection, and not an empty host that every address is then compared with.
  test.each([['bootstrap'], ['seed'], ['verify']])(
    '%s with PLATFORM_DB_HOST empty prints one line naming it and exits 2',
    async (command) => {
      const { code, lines } = await ops([command], settings({ PLATFORM_DB_HOST: '' }));
      expect(code).toBe(EXIT_USAGE);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('PLATFORM_DB_HOST');
      expectNothingSecret(lines);
      expect(server.connections()).toBe(0);
    },
  );
});

describe('bootstrap refuses an address that holds no password', () => {
  // A role's password is set from its address: one without a password is a setting that cannot be used,
  // refused with exit 2 before any connection.
  test.each([
    ['DATABASE_MIGRATOR_URL', 'migrator'],
    ['DATABASE_APP_URL', 'app_rw'],
    ['DATABASE_BACKUP_URL', 'backup_ro'],
  ] as const)('%s without a password prints one line naming it and exits 2', async (name, user) => {
    const url = `postgres://${user}@${HOST}:${String(server.port)}/${DATABASE}`;
    const { code, lines } = await ops(['bootstrap'], settings({ [name]: url }));
    expect(code).toBe(EXIT_USAGE);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(name);
    expectNothingSecret(lines);
    expect(server.connections()).toBe(0);
  });
});

describe('an address that names no port', () => {
  const admin = (port: string): string =>
    `postgres://postgres:example@db.example.org${port}/postgres`;
  const migrator = (port: string): string =>
    `postgres://migrator:example@db.example.org${port}/${DATABASE}`;

  test('counts as port 5432 beside one that names 5432', () => {
    const target = targetOf('db.example.org', admin(''), migrator(':5432'));
    expect(() => {
      refuseElsewhere('DATABASE_MIGRATOR_URL', migrator(':5432'), target, { database: true });
    }).not.toThrow();
    const named = targetOf('db.example.org', admin(':5432'), migrator(''));
    expect(() => {
      refuseElsewhere('DATABASE_MIGRATOR_URL', migrator(''), named, { database: true });
    }).not.toThrow();
  });

  test('is refused beside one that names another port', () => {
    const target = targetOf('db.example.org', admin(''), migrator(':5433'));
    expect(() => {
      refuseElsewhere('DATABASE_MIGRATOR_URL', migrator(':5433'), target, { database: true });
    }).toThrow(Refusal);
  });
});

describe('the wait of bootstrap tries the connection again', () => {
  // The stand-in closes every connection without a SQLSTATE: a server that cannot be reached yet.
  test('without --wait the connection is tried once', async () => {
    const { code } = await ops(['bootstrap'], settings());
    expect(code).toBe(EXIT_REFUSED);
    expect(server.connections()).toBe(1);
  });

  test('with --wait 3 the connection is tried again after 2 seconds', async () => {
    const { code, lines } = await ops(['bootstrap', '--wait', '3'], settings());
    expect(code).toBe(EXIT_REFUSED);
    expect(server.connections()).toBeGreaterThanOrEqual(2);
    expect(lines).toHaveLength(1);
    expectNothingSecret(lines);
  }, 10_000);
});

describe('the wait of bootstrap ends with its last second', () => {
  /** Long enough for a wait of 2 seconds and the steps around it, far short of a connect left unbounded. */
  const WITHIN_MS = 8_000;

  test(
    'bootstrap --wait 2 against an address that never answers exits 1 within a few seconds',
    async () => {
      // Every address on the host that never answers, so that the checks of the addresses let it through
      // and the wait is what meets the silence.
      const nowhere = (user: string, database = DATABASE): string =>
        address(user, { host: NOWHERE, database });
      const { code, lines, elapsed } = await ops(
        ['bootstrap', '--wait', '2'],
        settings({
          DATABASE_ADMIN_URL: nowhere('postgres', 'postgres'),
          DATABASE_MIGRATOR_URL: nowhere('migrator'),
          DATABASE_WEB_URL: nowhere('web_ro'),
          DATABASE_APP_URL: nowhere('app_rw'),
          DATABASE_WORKER_URL: nowhere('worker_rw'),
          DATABASE_BACKUP_URL: nowhere('backup_ro'),
          PLATFORM_DB_HOST: NOWHERE,
        }),
      );
      expect(code).toBe(EXIT_REFUSED);
      expect(elapsed).toBeLessThan(WITHIN_MS);
      expect(lines).toHaveLength(1);
      expectNothingSecret(lines);
    },
    // The test's own limit: a wait that outlasts its bound fails here instead of holding the run.
    WITHIN_MS + 4_000,
  );
});

describe('acceptance 3: bootstrap refuses an address that leads elsewhere before any connection', () => {
  test('positive control: addresses of the right form reach the stand-in, even with the superuser on another database', async () => {
    const { code, lines } = await ops(['bootstrap'], settings());
    expect(server.connections()).toBeGreaterThan(0);
    expect(code).toBe(EXIT_REFUSED);
    expectNothingSecret(lines);
  });

  const roleSettings = [
    ['DATABASE_MIGRATOR_URL', 'migrator'],
    ['DATABASE_WEB_URL', 'web_ro'],
    ['DATABASE_APP_URL', 'app_rw'],
    ['DATABASE_WORKER_URL', 'worker_rw'],
    ['DATABASE_BACKUP_URL', 'backup_ro'],
  ] as const;

  test.each([...roleSettings, ['DATABASE_ADMIN_URL', 'postgres'] as const])(
    'another host in %s is refused with exit 1, at once',
    async (name, user) => {
      const { code, lines, elapsed } = await ops(
        ['bootstrap'],
        settings({ [name]: address(user, { host: NOWHERE }) }),
      );
      expect(code).toBe(EXIT_REFUSED);
      expect(elapsed).toBeLessThan(AT_ONCE_MS);
      expect(server.connections()).toBe(0);
      expect(lines.length).toBeGreaterThan(0);
      expectNothingSecret(lines);
    },
  );

  test.each(roleSettings)(
    'another port in %s is refused with exit 1 and neither port is reached',
    async (name, user) => {
      const { code, lines } = await ops(
        ['bootstrap'],
        settings({ [name]: address(user, { port: other.port }) }),
      );
      expect(code).toBe(EXIT_REFUSED);
      expect(server.connections()).toBe(0);
      expect(other.connections()).toBe(0);
      expectNothingSecret(lines);
    },
  );

  test.each(roleSettings.filter(([name]) => name !== 'DATABASE_MIGRATOR_URL'))(
    "another database in %s than the migrator's is refused with exit 1",
    async (name, user) => {
      const { code, lines } = await ops(
        ['bootstrap'],
        settings({ [name]: address(user, { database: 'elsewhere_example' }) }),
      );
      expect(code).toBe(EXIT_REFUSED);
      expect(server.connections()).toBe(0);
      expectNothingSecret(lines);
    },
  );

  test('a PLATFORM_DB_HOST that no address names is refused with exit 1', async () => {
    const { code, elapsed } = await ops(
      ['bootstrap'],
      settings({ PLATFORM_DB_HOST: 'db.example.org' }),
    );
    expect(code).toBe(EXIT_REFUSED);
    expect(elapsed).toBeLessThan(AT_ONCE_MS);
    expect(server.connections()).toBe(0);
  });
});

describe('acceptance 5: seed refuses an address that leads elsewhere before any connection', () => {
  test('positive control: addresses of the right form reach the stand-in', async () => {
    const { code, lines } = await ops(['seed'], settings());
    expect(server.connections()).toBeGreaterThan(0);
    expect(code).toBe(EXIT_REFUSED);
    expectNothingSecret(lines);
  });

  test.each([
    ['DATABASE_ADMIN_URL', 'postgres'],
    ['DATABASE_MIGRATOR_URL', 'migrator'],
  ] as const)('another host in %s is refused with exit 1, at once', async (name, user) => {
    const { code, lines, elapsed } = await ops(
      ['seed'],
      settings({ [name]: address(user, { host: NOWHERE }) }),
    );
    expect(code).toBe(EXIT_REFUSED);
    expect(elapsed).toBeLessThan(AT_ONCE_MS);
    expect(server.connections()).toBe(0);
    expectNothingSecret(lines);
  });
});

describe('migrate refuses a bundle that holds no migration before any connection', () => {
  test('positive control: with the migrations beside it, migrate reaches the stand-in', async () => {
    const { code } = await ops(['migrate'], settings(), MIGRATIONS_DIRECTORY);
    expect(code).toBe(EXIT_REFUSED);
    expect(server.connections()).toBeGreaterThan(0);
  });

  test('an empty directory of migrations exits 1 with one line and no connection', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'ops-migrations-'));
    try {
      const { code, lines } = await ops(['migrate'], settings(), empty);
      expect(code).toBe(EXIT_REFUSED);
      expect(lines).toHaveLength(1);
      expectNothingSecret(lines);
      expect(server.connections()).toBe(0);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe("verify refuses a role's address that leads elsewhere before any connection", () => {
  test('positive control: addresses of the right form reach the stand-in, one line per check', async () => {
    const { code, lines } = await ops(['verify'], settings());
    expect(server.connections()).toBeGreaterThan(0);
    expect(code).toBe(EXIT_REFUSED);
    expect(lines).toHaveLength(6);
    expectNothingSecret(lines);
  });

  const roleSettings = [
    ['DATABASE_MIGRATOR_URL', 'migrator'],
    ['DATABASE_WEB_URL', 'web_ro'],
    ['DATABASE_APP_URL', 'app_rw'],
    ['DATABASE_WORKER_URL', 'worker_rw'],
    ['DATABASE_BACKUP_URL', 'backup_ro'],
  ] as const;

  // `localhost` is another host than the one PLATFORM_DB_HOST names, and one that answers at once.
  test.each(roleSettings)(
    'another host in %s prints one line naming it, exits 1, and nothing is reached',
    async (name, user) => {
      const { code, lines } = await ops(
        ['verify'],
        settings({ [name]: address(user, { host: 'localhost' }) }),
      );
      expect(code).toBe(EXIT_REFUSED);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(name);
      expect(server.connections()).toBe(0);
    },
  );

  test.each(roleSettings)(
    'another port in %s prints one line naming it, exits 1, and neither port is reached',
    async (name, user) => {
      const { code, lines } = await ops(
        ['verify'],
        settings({ [name]: address(user, { port: other.port }) }),
      );
      expect(code).toBe(EXIT_REFUSED);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(name);
      expect(server.connections()).toBe(0);
      expect(other.connections()).toBe(0);
      expectNothingSecret(lines);
    },
  );

  test.each(roleSettings.filter(([name]) => name !== 'DATABASE_MIGRATOR_URL'))(
    "another database in %s than the migrator's prints one line naming it and exits 1",
    async (name, user) => {
      const { code, lines } = await ops(
        ['verify'],
        settings({ [name]: address(user, { database: 'elsewhere_example' }) }),
      );
      expect(code).toBe(EXIT_REFUSED);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(name);
      expect(server.connections()).toBe(0);
      expectNothingSecret(lines);
    },
  );
});

test('the page first-admin sends its person to is a route of app', () => {
  // Read as text: the routes import what only Vite resolves.
  const routes = readFileSync(new URL('../../app/src/routes.ts', import.meta.url), 'utf8');
  expect(routes).toContain(`'${SECOND_FACTOR_PATH}': {`);
});
