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

// Added after the review of the slice (docs/slices/P0-10.md, "After the review"): what is written is what
// was checked. A caller's object may answer differently each time it is read (a getter, a proxy) or carry
// a `toJSON` of its own; a record is built from one reading of it.
const PERSONAL = 'maria.lopez@example.org';

describe('recordAccess writes what it checked', () => {
  // The text of the filter as it reached the client.
  async function written(filter: unknown): Promise<string> {
    const { client, sent } = recorder();
    await recordAccess(client, {
      kind: 'read',
      subject: 'person',
      filter: filter as AccessFilter,
      rowCount: 1,
    });
    return String(sent[0]?.values?.[2]);
  }

  test('ignores a toJSON of the filter itself', async () => {
    const filter = { season: UUID, toJSON: undefined as unknown };
    Object.defineProperty(filter, 'toJSON', {
      enumerable: false,
      value: () => ({ mail: PERSONAL }),
    });
    const text = await written(filter);
    expect(text).not.toContain(PERSONAL);
    expect(JSON.parse(text)).toEqual({ season: UUID });
  });

  test('ignores a toJSON the filter inherits', async () => {
    const filter = Object.create({ toJSON: () => ({ mail: PERSONAL }) }) as Record<string, unknown>;
    filter['season'] = UUID;
    const text = await written(filter);
    expect(text).not.toContain(PERSONAL);
    expect(JSON.parse(text)).toEqual({ season: UUID });
  });

  test('ignores a toJSON of a list in the filter', async () => {
    const list = [UUID];
    Object.defineProperty(list, 'toJSON', { value: () => [PERSONAL] });
    const text = await written({ seasons: list });
    expect(text).not.toContain(PERSONAL);
    expect(JSON.parse(text)).toEqual({ seasons: [UUID] });
  });

  test('reads a value once: a getter that answers otherwise the second time changes nothing', async () => {
    let reads = 0;
    const filter = {
      get status(): string {
        reads += 1;
        return reads === 1 ? 'accepted' : PERSONAL;
      },
    };
    const text = await written(filter);
    expect(text).not.toContain(PERSONAL);
    expect(JSON.parse(text)).toEqual({ status: 'accepted' });
  });

  test('reads an item of a list once', async () => {
    const reads = new Map<string, number>();
    const list = new Proxy([UUID, UUID], {
      get(target, property, receiver) {
        if (property === '0' || property === '1') {
          const count = (reads.get(property) ?? 0) + 1;
          reads.set(property, count);
          return count === 1 ? UUID : PERSONAL;
        }
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    const text = await written({ seasons: list });
    expect(text).not.toContain(PERSONAL);
    expect(JSON.parse(text)).toEqual({ seasons: [UUID, UUID] });
  });

  test('refuses a kind that is neither read nor export, before any statement and without holding it', async () => {
    for (const kind of [PERSONAL, 'READ', 'delete', '', undefined, 1]) {
      await expectRefused(
        (client) =>
          recordAccess(client, {
            kind: kind as 'read',
            subject: 'person',
            rowCount: 1,
          }),
        'kind',
        [PERSONAL],
      );
    }
  });

  test('reads the kind, the subject and the row count once each', async () => {
    const counts = { kind: 0, subject: 0, rowCount: 0 };
    const access = {
      get kind(): 'read' {
        counts.kind += 1;
        return (counts.kind === 1 ? 'read' : PERSONAL) as 'read';
      },
      get subject(): string {
        counts.subject += 1;
        return counts.subject === 1 ? 'person' : PERSONAL;
      },
      get rowCount(): number {
        counts.rowCount += 1;
        return counts.rowCount === 1 ? 3 : -1;
      },
    };
    const { client, sent } = recorder();
    await recordAccess(client, access);
    expect(sent[0]?.values?.[0]).toBe('read');
    expect(sent[0]?.values?.[1]).toBe('person');
    expect(sent[0]?.values?.[3]).toBe(3);
  });
});

describe('recordChange writes what it checked', () => {
  test('reads a field name once: a list that answers otherwise the second time changes nothing', async () => {
    const reads = new Map<string, number>();
    const fields = new Proxy(['given_name', 'family_name'], {
      get(target, property, receiver) {
        if (property === '0' || property === '1') {
          const count = (reads.get(property) ?? 0) + 1;
          reads.set(property, count);
          return count === 1 ? (Reflect.get(target, property, receiver) as unknown) : PERSONAL;
        }
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    const { client, sent } = recorder();
    await recordChange(client, { ...GOOD_CHANGE, fields });
    expect(sent[0]?.values?.[3]).toEqual(['given_name', 'family_name']);
    expect(JSON.stringify(sent[0]?.values)).not.toContain(PERSONAL);
  });

  test("does not hand the caller's own list to the client", async () => {
    const fields = ['given_name'];
    const { client, sent } = recorder();
    await recordChange(client, { ...GOOD_CHANGE, fields });
    expect(sent[0]?.values?.[3]).toEqual(fields);
    expect(sent[0]?.values?.[3]).not.toBe(fields);
  });

  test('reads the action, the entity and the entity id once each', async () => {
    const counts = { action: 0, entity: 0, entityId: 0 };
    const change = {
      get action(): string {
        counts.action += 1;
        return counts.action === 1 ? 'person.update' : PERSONAL;
      },
      get entity(): string {
        counts.entity += 1;
        return counts.entity === 1 ? 'person' : PERSONAL;
      },
      get entityId(): string {
        counts.entityId += 1;
        return counts.entityId === 1 ? UUID : PERSONAL;
      },
    };
    const { client, sent } = recorder();
    await recordChange(client, change);
    expect(sent[0]?.values?.slice(0, 3)).toEqual(['person.update', 'person', UUID]);
  });
});
