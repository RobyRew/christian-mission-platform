import { createRequire } from 'node:module';

import pg from 'pg';
import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  addressProblem,
  databaseOf,
  isLocalAddress,
  passwordOf,
  withDatabase,
} from '../src/address.ts';

// docs/slices/P0-03b.md, P-67: an address is read as the driver reads it. Each reading is compared with a
// client of the driver made for the same address, which connects to nothing until it is asked to.

afterEach(() => {
  vi.unstubAllEnvs();
});

const ELSEWHERE = 'db.example.com';

function client(address: string): pg.Client {
  return new pg.Client({ connectionString: address });
}

function leadsHere(host: string): boolean {
  return host.startsWith('/') || ['127.0.0.1', 'localhost', '::1'].includes(host);
}

describe('the reader of addresses', () => {
  test('is the copy the driver loads', () => {
    const here = createRequire(import.meta.url);
    const ofDriver = createRequire(here.resolve('pg'));

    expect(here.resolve('pg-connection-string')).toBe(ofDriver.resolve('pg-connection-string'));
  });
});

describe('isLocalAddress', () => {
  test.each([
    'postgres://migrator:pw@127.0.0.1:5440/platform',
    'postgres://migrator:pw@[::1]:5440/platform',
    'postgres://migrator:pw@localhost/platform',
    'postgres://postgres@/postgres?host=/tmp/mission-pg',
    'postgres:///postgres?host=/tmp/mission-pg&port=5440&user=postgres',
    // A host of the query counts before the one of the address, and the last of several counts.
    'postgres://postgres@db.example.com/postgres?host=/tmp/mission-pg',
    'postgres://postgres@db.example.com/postgres?host=10.0.0.5&host=/tmp/mission-pg',
    'postgres://postgres@db.example.com/postgres?host=localhost',
    'postgres://postgres@%2Ftmp%2Fmission-pg/postgres',
  ])(
    'takes %s for local, and the driver connects on this machine whatever its environment names',
    (address) => {
      vi.stubEnv('PGHOST', ELSEWHERE);

      expect(isLocalAddress(address)).toBe(true);
      expect(leadsHere(client(address).host)).toBe(true);
    },
  );

  test.each([
    ['postgres://postgres:pw@127.0.0.1:5440/platform?host=/tmp&host=db.example.com', ELSEWHERE],
    ['postgres://postgres:pw@127.0.0.1:5440/platform?host=db.example.com', ELSEWHERE],
    ['postgres://postgres:pw@localhost/platform?host=%2Ftmp&host=10.0.0.5', '10.0.0.5'],
    ['postgres://postgres:pw@[::1]/platform?host=localhost.example.com', 'localhost.example.com'],
    ['postgres://postgres:pw@db.example.com:5432/platform', ELSEWHERE],
  ])('takes %s for not local: the driver would connect to %s', (address, host) => {
    expect(isLocalAddress(address)).toBe(false);
    expect(client(address).host).toBe(host);
  });

  test.each(['postgres://postgres:pw@/platform', 'postgres://postgres:pw@/platform?host='])(
    'does not count %s, which names no host: the driver takes it from its environment',
    (address) => {
      vi.stubEnv('PGHOST', ELSEWHERE);

      expect(isLocalAddress(address)).toBe(false);
      expect(client(address).host).toBe(ELSEWHERE);
    },
  );

  test.each(['postgres://[::1', 'not an address', ''])(
    'does not count %j, which is no address',
    (text) => {
      expect(isLocalAddress(text)).toBe(false);
    },
  );
});

describe('addressProblem', () => {
  test('finds none in an address the driver reads', () => {
    expect(addressProblem('postgres://migrator:pw@127.0.0.1:5440/platform')).toBeUndefined();
    expect(
      addressProblem('postgres:///postgres?host=/tmp/mission-pg&user=postgres'),
    ).toBeUndefined();
  });

  test('says a text is no address, without the text', () => {
    const problem = addressProblem('postgres://postgres:S3cretAdmin@[::1');

    expect(problem).toBe('it is not an address the driver reads');
  });

  test('names the failure of a certificate file an address points to, without the address', () => {
    const address =
      'postgres://migrator:S3cretAdmin@127.0.0.1:5440/platform?sslrootcert=/no/such/directory/root.pem';

    const problem = addressProblem(address);

    expect(problem).toBe('a certificate file it names could not be opened (ENOENT)');
    // The helpers read nothing in it, so the tools refuse it by saying why.
    expect(isLocalAddress(address)).toBe(false);
    expect(passwordOf(address)).toBeUndefined();
    expect(databaseOf(address)).toBe('');
  });
});

describe('passwordOf', () => {
  test.each([
    ['postgres://migrator:secret@127.0.0.1:5440/platform', 'secret'],
    ['postgres://migrator:p%40ss%2Fw%3Ard@127.0.0.1:5440/platform', 'p@ss/w:rd'],
    // A password of the query counts before the one of the address, and the last of several counts.
    ['postgres://migrator:first@127.0.0.1/platform?password=second', 'second'],
    ['postgres://migrator:first@127.0.0.1/platform?password=second&password=third', 'third'],
    ['postgres:///postgres?host=/tmp/mission-pg&user=postgres&password=socket', 'socket'],
  ])('reads in %s the password the driver sends', (address, password) => {
    vi.stubEnv('PGPASSWORD', '');

    expect(passwordOf(address)).toBe(password);
    expect(client(address).password).toBe(password);
  });

  test.each([
    'postgres://migrator@127.0.0.1:5440/platform',
    'postgres:///postgres?host=/tmp/mission-pg&user=postgres',
    'postgres://[::1',
  ])('finds none in %s', (address) => {
    expect(passwordOf(address)).toBeUndefined();
  });
});

describe('databaseOf', () => {
  test.each([
    ['postgres://migrator:pw@127.0.0.1:5440/platform', 'platform'],
    ['postgres:///postgres?host=/tmp/mission-pg&user=postgres', 'postgres'],
    ['postgres://migrator:pw@127.0.0.1:5440/test_0a1b2c3d?sslmode=disable', 'test_0a1b2c3d'],
    ['postgres://migrator:pw@127.0.0.1:5440/with%20space', 'with space'],
  ])('reads in %s the database the driver connects to', (address, database) => {
    expect(databaseOf(address)).toBe(database);
    expect(client(address).database).toBe(database);
  });

  test.each(['postgres://migrator:pw@127.0.0.1:5440', 'postgres://migrator:pw@127.0.0.1:5440/'])(
    'finds none in %s',
    (address) => {
      expect(databaseOf(address)).toBe('');
    },
  );

  test('finds none in a text that is no address', () => {
    expect(databaseOf('postgres://[::1')).toBe('');
  });
});

describe('withDatabase', () => {
  test.each(['platform', 'test_0a1b2c3d', 'with space', 'Ünïcode'])(
    'writes the name %j so that the driver reads it back, and leaves the host as it was',
    (name) => {
      for (const address of [
        'postgres://migrator:pw@127.0.0.1:5440/postgres',
        'postgres:///postgres?host=/tmp/mission-pg&port=5440&user=postgres',
        'postgres://postgres@/postgres?host=/tmp/mission-pg',
      ]) {
        const written = withDatabase(address, name);

        expect(databaseOf(written)).toBe(name);
        expect(client(written).database).toBe(name);
        expect(client(written).host).toBe(client(address).host);
        expect(isLocalAddress(written)).toBe(true);
      }
    },
  );

  test.each(['a/b', 'a?b', 'a#b', ''])(
    'refuses the name %j, which the driver would read back as another',
    (name) => {
      expect(() => withDatabase('postgres://migrator:pw@127.0.0.1:5440/postgres', name)).toThrow(
        'The name of the database cannot be written into this address',
      );
    },
  );

  test.each([
    // The driver reads both; the URL standard, which writes the new name, does not.
    '/opt/socket-directory postgres',
    'postgres://postgres:S3cretAdmin@[/postgres?host=/opt/socket-directory&a=b c',
  ])('refuses %j, which it cannot take apart, without repeating it', (address) => {
    expect(isLocalAddress(address)).toBe(true);

    let thrown: unknown;
    try {
      withDatabase(address, 'platform');
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe(
      'The address of the database cannot be taken apart to write another into it',
    );
    // The error of the URL standard's reader carries the text it was given; this one carries nothing.
    expect(thrown).not.toHaveProperty('input');
    expect((thrown as Error).cause).toBeUndefined();
    expect(JSON.stringify(thrown, Object.getOwnPropertyNames(thrown as object))).not.toContain(
      'S3cretAdmin',
    );
  });

  test('refuses an address whose path is not its database', () => {
    // In this form the path is the socket directory and the database is a parameter.
    expect(() => withDatabase('socket:/tmp/mission-pg?db=platform', 'other')).toThrow(
      'The name of the database cannot be written into this address',
    );
  });
});
