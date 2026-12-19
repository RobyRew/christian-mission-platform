import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import { SEED_ASSIGNMENTS, SEED_PEOPLE } from '../../packages/db/src/seed/data.ts';
import { SEED_TEAM_PEOPLE } from '../../packages/db/src/seed/teams.ts';
import { FAKE_IDP } from '../../tests/e2e/support/servers.ts';
import { bootstrap, databaseEnvironment, reset, seedLocal } from './local.ts';

// docs/slices/P0-03b.md, acceptance tests 6 to 9: the seed against the stand-in identity provider, the steps
// of the tool that refuse before connecting, and the workflow of CI read as text. Nothing here connects to a
// database.

/** Whether an optional column of a row holds a value. */
function present<T>(value: T | null | undefined): value is T {
  return value !== undefined && value !== null;
}

function personNamed(givenName: string): (typeof SEED_PEOPLE)[number] {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`No person named ${givenName} in the seed.`);
  return found;
}

/**
 * The stand-in's accounts that no person of the seed is linked to (tests/e2e/support/servers.ts;
 * docs/slices/P0-02c.md, part 2): Kit's, which has no email and no person, Lee's, an account of the
 * provider that a deployment does not list (the lead's ruling 1), and Ines's, which never signed in here and
 * accepts an invitation in the browser test of docs/slices/P1-S5.md.
 */
const STAND_IN_ACCOUNTS_WITHOUT_PERSON: readonly string[] = ['user-ines', 'user-kit', 'user-lee'];

describe('the accounts of the seed', () => {
  test('are accounts of the stand-in identity provider, and every one of its accounts with a person', () => {
    // The people of data.ts and the people of the teams (seed/teams.ts), whose leader has an account.
    const subs = [...SEED_PEOPLE, ...SEED_TEAM_PEOPLE].flatMap((row) =>
      !present(row.accountSub) ? [] : [row.accountSub],
    );
    const standIn = FAKE_IDP.users.map((user): string => user.id);

    // Every account the seed links to a person exists at the stand-in.
    for (const sub of subs) expect(standIn, sub).toContain(sub);
    // The accounts without a person are the stand-in's, and the seed links none of them.
    for (const id of STAND_IN_ACCOUNTS_WITHOUT_PERSON) {
      expect(standIn, id).toContain(id);
      expect(subs, id).not.toContain(id);
    }
    // Every other account of the stand-in has a seeded person, and the seed links it.
    expect([...subs].sort()).toEqual(
      standIn.filter((id) => !STAND_IN_ACCOUNTS_WITHOUT_PERSON.includes(id)).sort(),
    );
  });

  test('user-ana belongs to a system admin and user-sam to the coordinator', () => {
    const roleOf = (accountSub: string): string | undefined => {
      const holder = SEED_PEOPLE.find((row) => row.accountSub === accountSub);
      return SEED_ASSIGNMENTS.find((row) => row.personId === holder?.id)?.role;
    };

    expect(roleOf('user-ana')).toBe('system_admin');
    expect(roleOf('user-sam')).toBe('coordinator');
    expect(personNamed('Ana').accountSub).toBe('user-ana');
    expect(personNamed('Sam').accountSub).toBe('user-sam');
  });
});

describe('seedLocal', () => {
  const MIGRATOR_URL = 'postgres://migrator:pw@127.0.0.1:5440/platform';
  const REFUSED = 'The address of the superuser does not lead to this machine: the step is refused';

  test.each([
    'postgres://postgres:pw@db.example.com:5432/postgres',
    'postgres://postgres:pw@10.0.0.5:5432/postgres',
    'postgres://postgres:pw@localhost.example.com:5432/postgres',
    'postgres://postgres:pw@db.example.com/postgres?host=remote.example.com',
    // The driver counts the last of several hosts, and a host of the query before the one of the address.
    'postgres://postgres:pw@127.0.0.1:5440/postgres?host=/tmp&host=db.example.com',
    'postgres://postgres:pw@127.0.0.1:5440/postgres?host=db.example.com',
    'postgres://postgres:pw@localhost/postgres?host=%2Ftmp&host=10.0.0.5',
    // No host at all: the driver would take it from its environment.
    'postgres://postgres:pw@/postgres',
  ])('refuses the superuser address %s before connecting anywhere', async (adminUrl) => {
    const outcome = await seedLocal({ adminUrl, migratorUrl: MIGRATOR_URL }).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(outcome).toBeInstanceOf(Error);
    expect((outcome as Error).message).toBe(REFUSED);
  });

  test('refuses a migration address that names no database, before connecting', async () => {
    // Nothing listens on port 1: a call that connected would end with a connection error instead.
    const outcome = await seedLocal({
      adminUrl: 'postgres://postgres:pw@127.0.0.1:1/postgres',
      migratorUrl: 'postgres://migrator:pw@127.0.0.1:5440',
    }).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(outcome).toBeInstanceOf(Error);
    expect((outcome as Error).message).toMatch(/database/i);
    expect((outcome as Error).message).not.toMatch(/ECONNREFUSED|connect/i);
  });
});

describe('a step given an address the driver cannot read', () => {
  test('says so, with the reason and without the address', async () => {
    const outcome = await seedLocal({
      adminUrl:
        'postgres://postgres:S3cretAdmin@127.0.0.1:5440/postgres?sslrootcert=/no/such/directory/root.pem',
      migratorUrl: 'postgres://migrator:pw@127.0.0.1:5440/platform',
    }).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(outcome).toBeInstanceOf(Error);
    expect((outcome as Error).message).toBe(
      'The address of the superuser cannot be read: a certificate file it names could not be opened (ENOENT)',
    );
  });
});

describe('reset, refused', () => {
  // Nothing listens on port 1: a reset that connected, to drop the database, would end with a connection
  // error instead of the refusal.
  const ADMIN = 'postgres://postgres:pw@127.0.0.1:1/postgres';
  const MIGRATOR = 'postgres://migrator:pw@127.0.0.1:1/platform';

  test.each([
    [
      'a migration address without a password',
      { migratorUrl: 'postgres://migrator@127.0.0.1:1/platform' },
      /holds no password/,
    ],
    [
      'a database name that cannot be written into an address',
      { migratorUrl: 'postgres://migrator:pw@127.0.0.1:1/plat;form' },
      /cannot be written into this address/,
    ],
    [
      'an environment the bootstrap does not write',
      { environment: 'staging' as unknown as 'ci' },
      /staging/,
    ],
    [
      'the address of a service without a password',
      { serviceUrls: { app_rw: 'postgres://app_rw@127.0.0.1:1/platform' } },
      /app_rw holds no password/,
    ],
  ] as const)('by %s, connects to nothing', async (_, changed, message) => {
    const outcome = await reset({
      adminUrl: ADMIN,
      migratorUrl: MIGRATOR,
      migrations: [],
      ...changed,
    }).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(outcome).toBeInstanceOf(Error);
    expect((outcome as Error).message).toMatch(message);
    expect((outcome as Error).message).not.toMatch(/ECONNREFUSED|connect/i);
  });
});

describe('databaseEnvironment', () => {
  test('gives development for a setting that is not there or is empty', () => {
    expect(databaseEnvironment({})).toBe('development');
    expect(databaseEnvironment({ PLATFORM_DB_ENVIRONMENT: '' })).toBe('development');
    expect(databaseEnvironment({ PLATFORM_DB_ENVIRONMENT: undefined })).toBe('development');
  });

  test('gives the two values it knows', () => {
    expect(databaseEnvironment({ PLATFORM_DB_ENVIRONMENT: 'ci' })).toBe('ci');
    expect(databaseEnvironment({ PLATFORM_DB_ENVIRONMENT: 'development' })).toBe('development');
  });

  test.each(['staging', 'production', 'CI', 'development '])(
    'refuses %j, naming the setting and the two values',
    (value) => {
      let thrown: unknown;
      try {
        databaseEnvironment({ PLATFORM_DB_ENVIRONMENT: value });
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(Error);
      const message = (thrown as Error).message;
      expect(message).toContain('PLATFORM_DB_ENVIRONMENT');
      expect(message).toContain('development');
      expect(message).toContain('ci');
    },
  );

  test('says for staging that the bootstrap of a server marks it', () => {
    expect(() => databaseEnvironment({ PLATFORM_DB_ENVIRONMENT: 'staging' })).toThrow(/server/);
  });
});

describe('bootstrap given an environment', () => {
  test('refuses staging, cast past the type, before connecting', async () => {
    // Nothing listens on port 1: a call that connected would end with a connection error instead.
    const outcome = await bootstrap({
      adminUrl: 'postgres://postgres:pw@127.0.0.1:1/postgres',
      migratorUrl: 'postgres://migrator:pw@127.0.0.1:5440/platform',
      environment: 'staging' as unknown as 'ci',
    }).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(outcome).toBeInstanceOf(Error);
    expect((outcome as Error).message).not.toMatch(/ECONNREFUSED|connect/i);
    expect((outcome as Error).message).toContain('staging');
  });
});

describe('the workflow of CI', () => {
  const workflow = readFileSync(
    fileURLToPath(new URL('../../.github/workflows/ci.yml', import.meta.url)),
    'utf8',
  );
  const lines = workflow.split('\n');

  // The lines of the job `check`: from its name at two spaces to the next job at two spaces.
  const start = lines.findIndex((line) => line === '  check:');
  const end = lines.findIndex((line, index) => index > start && /^ {2}[A-Za-z_-]+:\s*$/.test(line));
  const job = lines.slice(start, end === -1 ? undefined : end);

  const stepLine = (command: string): number[] =>
    job.flatMap((line, index) =>
      new RegExp(`^\\s*(- )?run: ${command}\\s*$`).test(line) ? [index] : [],
    );

  test('finds the job', () => {
    expect(start).toBeGreaterThanOrEqual(0);
    expect(job.length).toBeGreaterThan(10);
  });

  test('has the job env set PLATFORM_DB_ENVIRONMENT to ci', () => {
    const at = job.findIndex((line) => line === '    env:');
    expect(at).toBeGreaterThanOrEqual(0);
    const block: string[] = [];
    for (const line of job.slice(at + 1)) {
      if (!/^ {6}\S/.test(line)) break;
      block.push(line.trim());
    }

    expect(
      block.some((line) => /^PLATFORM_DB_ENVIRONMENT:\s*['"]?ci['"]?\s*(#.*)?$/.test(line)),
    ).toBe(true);
  });

  test('runs npm run db:seed once, after the migrations and before the integration tests', () => {
    const seeds = stepLine('npm run db:seed');
    const [migrate] = stepLine('npm run db:migrate');
    const [integration] = stepLine('npm run test:integration');

    expect(seeds).toHaveLength(1);
    expect(migrate).toBeDefined();
    expect(integration).toBeDefined();
    const [seeding] = seeds;
    expect(seeding).toBeGreaterThan(migrate ?? Infinity);
    expect(seeding).toBeLessThan(integration ?? -Infinity);
  });
});
