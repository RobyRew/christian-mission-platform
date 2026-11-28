/**
 * The form of an address in code and in the database (docs/slices/P0-08.md, "After the review", ruling 1
 * and acceptance test 36): `MAIL_ADDRESS` and `is_mail_address` of migrations/0010_email.sql are one rule.
 * The database is asked about every address of a list, each character of ASCII and some beyond it in each
 * part of an address included, and its answers are compared with the code's.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '@platform/db/client';

import { isMailAddress, MAIL_ADDRESS, parseQueuedMessage } from '../src/message.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase | undefined;

beforeAll(async () => {
  database = await migratedDatabase();
}, LONG_TIMEOUT);

afterAll(async () => {
  await database?.drop();
}, LONG_TIMEOUT);

function db(): MigratedDatabase {
  if (database === undefined) throw new Error('The migrated database is missing.');
  return database;
}

/** The database's answer for each value, asked as `worker_rw`, which writes the outbox's rows. */
async function databaseAnswers(values: readonly string[]): Promise<boolean[]> {
  const result = await withClient(db().urls.worker, (client) =>
    client.query<{ ok: boolean }>(
      `select is_mail_address(value) as ok
         from unnest($1::text[]) with ordinality as listed(value, position)
        order by position`,
      [[...values]],
    ),
  );
  return result.rows.map((row) => row.ok);
}

/** Characters beyond ASCII: letters, a sign that lower-cases to an ASCII letter, spaces and a line end. */
const BEYOND_ASCII = ['é', 'ä', 'ß', 'İ', 'K', ' ', ' ', '﻿', '😀'];

/**
 * One address for each character in each place it could stand: inside, at the start and at the end of
 * the local part, and inside a label of the domain. U+0000 is left out: PostgreSQL's text cannot hold it.
 */
function oneOfEachCharacter(): string[] {
  const characters = [
    ...Array.from({ length: 127 }, (_, index) => String.fromCharCode(index + 1)),
    ...BEYOND_ASCII,
  ];
  return characters.flatMap((character) => [
    `a${character}b@example.org`,
    `${character}ab@example.org`,
    `ab${character}@example.org`,
    `ana@ex${character}ample.org`,
    `ana@example.or${character}`,
  ]);
}

const LISTED = [
  'ana@example.org',
  "o'brien+tag@example.org",
  "!#$%&'*+/=?^_`{|}~-@example.org",
  'a@b',
  'ab',
  '@b',
  'a@',
  'a@b@c',
  '',
  ' ana@example.org',
  'ana@example.org ',
  'Ana@example.org',
  'ana@Example.org',
  'ana@example.org(1)',
  '"Ana"ana@example.org',
  '"ana"@example.org',
  'group:ana@example.org;',
  'ana@[192.0.2.1]',
  'an\\a@example.org',
  '.ana@example.org',
  'ana.@example.org',
  'an..a@example.org',
  'ana@.example.org',
  'ana@example.org.',
  'ana@example..org',
  'ana@-example.org',
  'ana@0x7f.1',
  'ana@example.org\n',
  'ana@example.org\nbcc@example.org',
  `${'a'.repeat(254 - '@example.org'.length)}@example.org`,
  `${'a'.repeat(255 - '@example.org'.length)}@example.org`,
  `a@${'b'.repeat(252)}`,
  `a@${'b'.repeat(253)}`,
];

describe('MAIL_ADDRESS and is_mail_address', () => {
  test('give the same answer for every address of the list', async () => {
    const values = [...LISTED, ...oneOfEachCharacter()];
    const answers = await databaseAnswers(values);
    expect(answers).toHaveLength(values.length);
    const disagreements = values
      .map((value, index) => ({ value, code: MAIL_ADDRESS.test(value), database: answers[index] }))
      .filter((answer) => answer.code !== answer.database);
    expect(disagreements).toEqual([]);
    // Both answers occur, so the comparison is not of one answer to itself.
    expect(answers.filter((answer) => answer).length).toBeGreaterThan(20);
    expect(answers.filter((answer) => !answer).length).toBeGreaterThan(20);
  });

  test('take and refuse the addresses of acceptance test 36', async () => {
    const refused = [
      'ana@example.org(1)',
      '"Ana"ana@example.org',
      'group:ana@example.org',
      'ana@example.org;',
      'ana@[192.0.2.1]',
      'an\\a@example.org',
      'Ana@example.org',
      'ana@exämple.org',
    ];
    const taken = "o'brien+tag@example.org";
    expect(await databaseAnswers([...refused, taken])).toEqual([...refused.map(() => false), true]);
    expect(refused.map((value) => isMailAddress(value))).toEqual(refused.map(() => false));
    expect(isMailAddress(taken)).toBe(true);
  });

  test('every recipient parseQueuedMessage gives back is one the database takes', async () => {
    const given = ['  Ana@Example.ORG ', "O'Brien+Tag@example.org", 'x.Y-z@Mail-1.Example.org'];
    const stored = given.map(
      (recipient) =>
        parseQueuedMessage({
          priority: 'transactional',
          kind: 'test',
          recipient,
          locale: 'en',
          subject: 'A subject',
          text: 'A text part.',
          html: '<p>A text part.</p>',
        }).recipient,
    );
    expect(await databaseAnswers(stored)).toEqual(stored.map(() => true));
  });
});
