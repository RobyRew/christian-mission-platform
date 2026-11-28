import { describe, expect, test } from 'vitest';

import type { Queryable } from '../src/context.ts';
import { RecordError, recordAccess, recordChange } from '../src/records.ts';
import type { AccessFilter } from '../src/records.ts';

// A client that keeps what it is sent and answers nothing: a refusal must leave this list empty.
function recorder(): {
  client: Queryable;
  sent: { text: string; values: unknown[] | undefined }[];
} {
  const sent: { text: string; values: unknown[] | undefined }[] = [];
  const client: Queryable = {
    query(text, values) {
      sent.push({ text, values });
      return Promise.resolve(undefined);
    },
  };
  return { client, sent };
}

type Reason = RecordError['reason'];

// Runs the call, which may throw at once or reject, and hands back what it threw.
async function thrown(call: () => Promise<void>): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return error;
  }
  throw new Error('the call was not refused');
}

// Holds that the call is refused with the reason, that nothing reached the client and that the message
// carries none of the given values.
async function expectRefused(
  call: (client: Queryable) => Promise<void>,
  reason: Reason,
  values: string[],
): Promise<void> {
  const { client, sent } = recorder();
  const error = await thrown(() => call(client));
  expect(error).toBeInstanceOf(RecordError);
  if (!(error instanceof RecordError)) return;
  expect(error.reason).toBe(reason);
  for (const value of values) expect(error.message).not.toContain(value);
  expect(sent).toEqual([]);
}

// Holds that the call is accepted and sent at least one statement.
async function expectSent(call: (client: Queryable) => Promise<void>): Promise<void> {
  const { client, sent } = recorder();
  await call(client);
  expect(sent.length).toBeGreaterThan(0);
}

const UUID = '3f6c1e0a-5b0e-4d6a-8a53-0c2f6d6f7a11';
const GOOD_CHANGE = { action: 'person.update', entity: 'person' };

function change(overrides: Record<string, unknown>) {
  return { ...GOOD_CHANGE, ...overrides } as Parameters<typeof recordChange>[1];
}

function access(overrides: Record<string, unknown>) {
  return { kind: 'read', subject: 'person', rowCount: 1, ...overrides } as Parameters<
    typeof recordAccess
  >[1];
}

function names(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `field_${String(index)}`);
}

describe('recordChange', () => {
  test('sends a statement for a change with an action, an entity, an id and fields in form', async () => {
    await expectSent((client) =>
      recordChange(client, {
        action: 'person.update',
        entity: 'person',
        entityId: UUID,
        fields: ['given_name', 'family_name'],
      }),
    );
  });

  test('sends a statement for a change with neither an entity id nor fields', async () => {
    await expectSent((client) => recordChange(client, GOOD_CHANGE));
  });

  test.each([
    ['an upper-case letter', 'Person.update'],
    ['a space', 'person update'],
    ['a leading digit', '1person.update'],
    ['an empty segment', 'person..update'],
    ['a trailing dot', 'person.'],
    ['an empty text', ''],
    ['an address in it', 'person.update@example.org'],
    ['101 characters', `a${'b'.repeat(100)}`],
  ])('refuses an action with %s, with the reason action, and sends nothing', async (_, action) => {
    await expectRefused(
      (client) => recordChange(client, change({ action })),
      'action',
      [action].filter((value) => value !== ''),
    );
  });

  test('accepts an action of 100 characters', async () => {
    await expectSent((client) => recordChange(client, change({ action: `a${'b'.repeat(99)}` })));
  });

  test.each([
    ['an upper-case letter', 'Person'],
    ['a space', 'example person'],
    ['an empty text', ''],
    ['101 characters', `a${'b'.repeat(100)}`],
  ])('refuses an entity with %s, with the reason entity, and sends nothing', async (_, entity) => {
    await expectRefused(
      (client) => recordChange(client, change({ entity })),
      'entity',
      [entity].filter((value) => value !== ''),
    );
  });

  test('accepts an entity of 100 characters', async () => {
    await expectSent((client) => recordChange(client, change({ entity: `a${'b'.repeat(99)}` })));
  });

  test.each([
    ['a space', 'example id'],
    ['an @', 'example@example.org'],
    ['an empty text', ''],
    ['a negative number', '-5'],
    ['a number of 20 digits', '12345678901234567890'],
    ['a UUID with a letter out of range', '3f6c1e0a-5b0e-4d6a-8a53-0c2f6d6f7a1z'],
  ])(
    'refuses an entity id with %s, with the reason entity-id, and sends nothing',
    async (_, id) => {
      await expectRefused(
        (client) => recordChange(client, change({ entityId: id })),
        'entity-id',
        [id].filter((value) => value !== ''),
      );
    },
  );

  test.each([
    ['a UUID', UUID],
    ['a whole number', '42'],
    ['a whole number of 19 digits', '1234567890123456789'],
    ['a key', 'example.key_1'],
  ])('accepts %s as an entity id', async (_, id) => {
    await expectSent((client) => recordChange(client, change({ entityId: id })));
  });

  test.each([
    ['an upper-case letter', ['Given_name']],
    ['a leading digit', ['1name']],
    ['a space', ['given name']],
    ['a dot', ['person.name']],
    ['an empty name', ['']],
    ['64 characters', [`a${'b'.repeat(63)}`]],
  ])(
    'refuses a field name with %s, with the reason fields, and sends nothing',
    async (_, fields) => {
      await expectRefused(
        (client) => recordChange(client, change({ fields })),
        'fields',
        fields.filter((value) => value !== ''),
      );
    },
  );

  test('accepts a field name of 63 characters', async () => {
    await expectSent((client) => recordChange(client, change({ fields: [`a${'b'.repeat(62)}`] })));
  });

  test('refuses 101 fields with the reason fields, and sends nothing', async () => {
    await expectRefused(
      (client) => recordChange(client, change({ fields: names(101) })),
      'fields',
      ['field_100', 'field_0'],
    );
  });

  test('accepts 100 fields', async () => {
    await expectSent((client) => recordChange(client, change({ fields: names(100) })));
  });

  test('refuses a field named twice with the reason fields, and sends nothing', async () => {
    await expectRefused(
      (client) =>
        recordChange(client, change({ fields: ['given_name', 'family_name', 'given_name'] })),
      'fields',
      ['given_name', 'family_name'],
    );
  });
});

describe('recordAccess', () => {
  test('sends a statement for a read with a subject, a filter and a count', async () => {
    await expectSent((client) =>
      recordAccess(client, {
        kind: 'read',
        subject: 'person',
        filter: { team: UUID },
        rowCount: 3,
      }),
    );
  });

  test('sends a statement for an export with no filter and a count of 0', async () => {
    await expectSent((client) =>
      recordAccess(client, { kind: 'export', subject: 'person', rowCount: 0 }),
    );
  });

  test.each([
    ['an upper-case letter', 'Person'],
    ['a space', 'example person'],
    ['an @', 'example@example.org'],
    ['101 characters', `a${'b'.repeat(100)}`],
  ])(
    'refuses a subject with %s, with the reason subject, and sends nothing',
    async (_, subject) => {
      await expectRefused((client) => recordAccess(client, access({ subject })), 'subject', [
        subject,
      ]);
    },
  );

  test.each([
    ['a free-text value', { name: 'Example Person wants a word' }, ['Example Person']],
    ['a value with an @', { mail: 'example@example.org' }, ['example@example.org']],
    ['a key of 61 characters', { code: `a${'b'.repeat(60)}` }, ['bbbbbbbbbbbbbbbbbbbb']],
    ['a nested object', { team: { id: UUID } }, [UUID]],
    ['a null', { team: null }, []],
    ['a fractional number', { age: 12.5 }, ['12.5']],
    ['a date with a time', { since: '2030-01-01T10:00:00Z' }, ['2030-01-01T10:00:00Z']],
    ['a list holding free text', { team: ['Example Person wants a word'] }, ['Example Person']],
    ['a list holding a list', { team: [[UUID]] }, [UUID]],
    ['a name out of form', { 'Bad Name': true }, ['Bad Name']],
  ])(
    'refuses a filter with %s, with the reason filter, and sends nothing',
    async (_, filter, values) => {
      await expectRefused((client) => recordAccess(client, access({ filter })), 'filter', values);
    },
  );

  test('refuses a filter of 21 entries with the reason filter, and sends nothing', async () => {
    const filter = Object.fromEntries(names(21).map((name) => [name, true]));
    await expectRefused((client) => recordAccess(client, access({ filter })), 'filter', [
      'field_20',
    ]);
  });

  test('accepts a filter of 20 entries', async () => {
    const filter = Object.fromEntries(names(20).map((name) => [name, true]));
    await expectSent((client) => recordAccess(client, access({ filter })));
  });

  test('refuses a list of 101 with the reason filter, and sends nothing', async () => {
    const team = Array.from({ length: 101 }, (_, index) => String(index));
    await expectRefused(
      (client) => recordAccess(client, access({ filter: { team } })),
      'filter',
      [],
    );
  });

  test('accepts a list of 100', async () => {
    const team = Array.from({ length: 100 }, (_, index) => String(index));
    await expectSent((client) => recordAccess(client, access({ filter: { team } })));
  });

  test('refuses a filter whose serialised form passes 4,000 characters, and sends nothing', async () => {
    // 20 entries of 100 UUIDs each: every part is in form, the whole is not.
    const filter = Object.fromEntries(
      names(20).map((name) => [name, Array.from({ length: 100 }, () => UUID)]),
    );
    await expectRefused((client) => recordAccess(client, access({ filter })), 'filter', [UUID]);
  });

  test.each<[string, AccessFilter]>([
    ['a UUID', { team: UUID }],
    ['a whole number', { age: 12 }],
    ['a boolean', { active: false }],
    ['a date', { since: '2030-01-31' }],
    ['a key', { status: 'accepted' }],
    ['a key of 60 characters', { status: `a${'b'.repeat(59)}` }],
    ['a list of those', { team: [UUID, 7, true, '2030-01-31', 'accepted'] }],
    ['a search that holds no words', { search: true }],
    ['no entry', {}],
  ])('accepts a filter holding %s', async (_, filter) => {
    await expectSent((client) => recordAccess(client, access({ filter })));
  });

  test.each([
    ['a negative count', -7919, '7919'],
    ['a fractional count', 12.5, '12.5'],
    ['a count that is not a number', Number.NaN, 'NaN'],
  ])('refuses %s with the reason row-count, and sends nothing', async (_, rowCount, shown) => {
    await expectRefused((client) => recordAccess(client, access({ rowCount })), 'row-count', [
      shown,
    ]);
  });

  test('accepts a count of 0', async () => {
    await expectSent((client) => recordAccess(client, access({ rowCount: 0 })));
  });
});
