import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { MigrationError, readMigrations } from '../src/migrate.ts';

const directories: string[] = [];

// Makes a directory of its own for one test and fills it with the given files.
function directoryWith(files: Record<string, string | Buffer>): string {
  const directory = mkdtempSync(join(tmpdir(), 'migrations-'));
  directories.push(directory);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(directory, name), content);
  }
  return directory;
}

// Calls readMigrations and hands back the error it throws, so a test can look at its code.
function refusal(directory: string): unknown {
  try {
    readMigrations(directory);
  } catch (error) {
    return error;
  }
  throw new Error('readMigrations returned without an error');
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('readMigrations', () => {
  test('returns the files in the order of their numbers with the SHA-256 of their bytes', () => {
    // The bytes include a multi-byte character, so a checksum over decoded text would differ.
    const second = Buffer.from("CREATE TABLE b (note text DEFAULT 'é');\n", 'utf8');
    const first = Buffer.from('CREATE TABLE a (id integer);\n', 'utf8');
    const third = Buffer.from('CREATE TABLE c (id integer);\r\n', 'utf8');
    const directory = directoryWith({
      '0003_third.sql': third,
      '0001_first.sql': first,
      '0002_second.sql': second,
    });

    const migrations = readMigrations(directory);

    expect(migrations.map((migration) => migration.name)).toEqual([
      '0001_first',
      '0002_second',
      '0003_third',
    ]);
    expect(migrations.map((migration) => migration.sql)).toEqual([
      first.toString('utf8'),
      second.toString('utf8'),
      third.toString('utf8'),
    ]);
    expect(migrations.map((migration) => migration.checksum)).toEqual([
      sha256(first),
      sha256(second),
      sha256(third),
    ]);
    for (const migration of migrations) {
      expect(migration.checksum).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  test('passes over a file that is not .sql', () => {
    const directory = directoryWith({
      '0001_first.sql': 'SELECT 1;\n',
      'README.md': '# notes\n',
      'notes.txt': 'text\n',
      '0002_second.sql.bak': 'SELECT 2;\n',
      '.keep': '',
    });
    mkdirSync(join(directory, 'archive'));

    const migrations = readMigrations(directory);

    expect(migrations.map((migration) => migration.name)).toEqual(['0001_first']);
  });

  test.each([
    ['letters instead of a number', 'one_first.sql'],
    ['three digits', '001_first.sql'],
    ['five digits', '00001_first.sql'],
    ['no underscore after the number', '0002first.sql'],
    ['a hyphen instead of the underscore', '0002-first.sql'],
    ['an upper-case letter', '0002_Second.sql'],
    ['a space', '0002_second one.sql'],
    ['a dot inside the name', '0002_second.v2.sql'],
  ])('refuses a name out of form: %s', (_what, name) => {
    const directory = directoryWith({
      '0001_first.sql': 'SELECT 1;\n',
      [name]: 'SELECT 2;\n',
    });

    const error = refusal(directory);

    expect(error).toBeInstanceOf(MigrationError);
    expect((error as MigrationError).code).toBe('name');
  });

  test('refuses a repeated number', () => {
    const directory = directoryWith({
      '0001_first.sql': 'SELECT 1;\n',
      '0002_second.sql': 'SELECT 2;\n',
      '0002_other.sql': 'SELECT 3;\n',
    });

    const error = refusal(directory);

    expect(error).toBeInstanceOf(MigrationError);
    expect((error as MigrationError).code).toBe('name');
  });

  test('refuses a gap in the numbers', () => {
    const directory = directoryWith({
      '0001_first.sql': 'SELECT 1;\n',
      '0003_third.sql': 'SELECT 3;\n',
    });

    const error = refusal(directory);

    expect(error).toBeInstanceOf(MigrationError);
    expect((error as MigrationError).code).toBe('name');
  });

  test('refuses a first number other than 0001', () => {
    const directory = directoryWith({
      '0002_second.sql': 'SELECT 2;\n',
      '0003_third.sql': 'SELECT 3;\n',
    });

    const error = refusal(directory);

    expect(error).toBeInstanceOf(MigrationError);
    expect((error as MigrationError).code).toBe('name');
  });

  test('gives an empty list for a directory that does not exist', () => {
    const directory = join(tmpdir(), `migrations-missing-${Date.now()}-${Math.random()}`);

    expect(readMigrations(directory)).toEqual([]);
  });

  test('gives an empty list for a directory without .sql files', () => {
    const directory = directoryWith({ 'README.md': '# none yet\n' });

    expect(readMigrations(directory)).toEqual([]);
  });
});
