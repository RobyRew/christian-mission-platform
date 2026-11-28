/**
 * The queue's pure parts (docs/slices/P0-09.md, acceptance tests 1 to 8): backoff, slots, schedules, the
 * payload builder, the checks of `enqueue` before anything is sent, kinds, error summaries and the catalogue.
 */
import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import { SYSTEM_CONTEXTS } from '../src/context.ts';
import {
  JOB_KINDS,
  MEDIA_PROCESSING_JOB,
  QueueError,
  backoffSeconds,
  currentSlot,
  defineJob,
  defineSchedule,
  enqueue,
  errorSummary,
  field,
  jobPayload,
  slotOffsetSeconds,
} from '../src/queue.ts';

const UUID = '5eed0001-0000-4000-8000-000000000001';
const DAY = 86_400;
const SYSTEM_KIND = defineJob({ kind: 'test-system', runsAs: 'digest', payload: jobPayload({}) });
const PERSON_KIND = defineJob({ kind: 'test-person', runsAs: 'person', payload: jobPayload({}) });

// The error a call throws, or a failed test when it throws none.
function thrown(call: () => unknown): unknown {
  try {
    call();
  } catch (error) {
    return error;
  }
  throw new Error('the call did not throw');
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise resolved');
}

function expectQueueError(error: unknown, code: string): QueueError {
  expect(error).toBeInstanceOf(QueueError);
  const queueError = error as QueueError;
  expect(queueError.name).toBe('QueueError');
  expect(queueError.code).toBe(code);
  return queueError;
}

describe('backoffSeconds', () => {
  test('gives 30, 60, 120 and 240 seconds for attempts 1 to 4', () => {
    expect([1, 2, 3, 4].map(backoffSeconds)).toEqual([30, 60, 120, 240]);
  });

  test('never gives more than an hour', () => {
    expect(backoffSeconds(7)).toBe(1920);
    expect(backoffSeconds(8)).toBe(3600);
    for (let attempt = 1; attempt <= 1100; attempt += 1) {
      expect(backoffSeconds(attempt)).toBeLessThanOrEqual(3600);
      expect(backoffSeconds(attempt)).toBeGreaterThanOrEqual(30);
    }
  });
});

describe('currentSlot and slotOffsetSeconds', () => {
  test('without atUtc the slots are multiples of the interval since the epoch', () => {
    const schedule = defineSchedule({ name: 'every-thirty', kind: SYSTEM_KIND, everySeconds: 30 });
    expect(slotOffsetSeconds(schedule)).toBe(0);
    const now = new Date('2026-03-04T05:06:37.250Z');
    const slot = currentSlot(schedule, now);
    expect(slot.getTime() % 30_000).toBe(0);
    expect(slot.getTime()).toBeLessThanOrEqual(now.getTime());
    expect(now.getTime() - slot.getTime()).toBeLessThan(30_000);
    expect(slot.toISOString()).toBe('2026-03-04T05:06:30.000Z');
  });

  test('an instant exactly on a slot is that slot, and one millisecond before it is the slot before', () => {
    const schedule = defineSchedule({ name: 'every-minute', kind: SYSTEM_KIND, everySeconds: 60 });
    const on = new Date('2026-03-04T05:07:00.000Z');
    expect(currentSlot(schedule, on).toISOString()).toBe('2026-03-04T05:07:00.000Z');
    expect(currentSlot(schedule, new Date(on.getTime() - 1)).toISOString()).toBe(
      '2026-03-04T05:06:00.000Z',
    );
  });

  test('a daily schedule at 03:30 gives 03:30 UTC of the same day after that hour and of the day before until it', () => {
    const schedule = defineSchedule({
      name: 'daily-retention',
      kind: SYSTEM_KIND,
      everySeconds: DAY,
      atUtc: '03:30',
    });
    expect(slotOffsetSeconds(schedule)).toBe(3 * 3600 + 30 * 60);
    const slotAt = (now: string): string => currentSlot(schedule, new Date(now)).toISOString();
    expect(slotAt('2026-11-28T03:30:00.000Z')).toBe('2026-11-28T03:30:00.000Z');
    expect(slotAt('2026-11-28T03:30:00.001Z')).toBe('2026-11-28T03:30:00.000Z');
    expect(slotAt('2026-11-28T15:00:00.000Z')).toBe('2026-11-28T03:30:00.000Z');
    expect(slotAt('2026-11-28T23:59:59.999Z')).toBe('2026-11-28T03:30:00.000Z');
    expect(slotAt('2026-11-28T03:29:59.999Z')).toBe('2026-11-27T03:30:00.000Z');
    expect(slotAt('2026-11-28T00:00:00.000Z')).toBe('2026-11-27T03:30:00.000Z');
  });

  test('a daily schedule at 00:00 has no offset and a weekly one falls on Thursdays', () => {
    const midnight = defineSchedule({
      name: 'midnight',
      kind: SYSTEM_KIND,
      everySeconds: DAY,
      atUtc: '00:00',
    });
    expect(slotOffsetSeconds(midnight)).toBe(0);
    expect(currentSlot(midnight, new Date('2026-11-28T10:00:00Z')).toISOString()).toBe(
      '2026-11-28T00:00:00.000Z',
    );

    const weekly = defineSchedule({
      name: 'weekly',
      kind: SYSTEM_KIND,
      everySeconds: 7 * DAY,
      atUtc: '06:15',
    });
    for (const now of ['2026-11-28T10:00:00Z', '2026-12-03T06:14:59Z', '2027-02-10T23:00:00Z']) {
      const slot = currentSlot(weekly, new Date(now));
      expect(slot.getUTCDay()).toBe(4);
      expect(slot.getUTCHours()).toBe(6);
      expect(slot.getUTCMinutes()).toBe(15);
      expect(slot.getTime()).toBeLessThanOrEqual(new Date(now).getTime());
      expect(new Date(now).getTime() - slot.getTime()).toBeLessThan(7 * DAY * 1000);
    }
  });
});

describe('defineSchedule', () => {
  const base = { name: 'a-schedule', kind: SYSTEM_KIND, everySeconds: 60 } as const;

  // A positive control, so that each refusal below is owed to the one thing spoiled.
  test('accepts the bounds and a good definition', () => {
    const lowest = defineSchedule({ ...base, everySeconds: 10 });
    expect(lowest.name).toBe('a-schedule');
    expect(lowest.kind).toBe(SYSTEM_KIND);
    expect(lowest.everySeconds).toBe(10);
    expect(lowest.atUtc).toBeUndefined();
    expect(defineSchedule({ ...base, everySeconds: 604_800 }).everySeconds).toBe(604_800);
    expect(defineSchedule({ ...base, everySeconds: DAY, atUtc: '23:59' }).atUtc).toBe('23:59');
    expect(defineSchedule({ ...base, name: 'x'.repeat(60) }).name).toHaveLength(60);
  });

  test.each(['', 'Upper', '1-start', 'has space', 'under_score', `a${'b'.repeat(60)}`])(
    'refuses the name %j',
    (name) => {
      expectQueueError(
        thrown(() => defineSchedule({ ...base, name })),
        'schedule',
      );
    },
  );

  test.each([9, 0, -60, 604_801, 1_000_000, 30.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses everySeconds %j',
    (everySeconds) => {
      expectQueueError(
        thrown(() => defineSchedule({ ...base, everySeconds })),
        'schedule',
      );
    },
  );

  test.each(['24:00', '3:30', '03:60', '0330', '03:30:00', '', 'ab:cd', '-1:00', ' 03:30'])(
    'refuses atUtc %j',
    (atUtc) => {
      expectQueueError(
        thrown(() => defineSchedule({ ...base, everySeconds: DAY, atUtc })),
        'schedule',
      );
    },
  );

  test('refuses atUtc with an interval that is not a whole number of days', () => {
    for (const everySeconds of [60, 3600, DAY + 1, DAY - 1, 90_000]) {
      expectQueueError(
        thrown(() => defineSchedule({ ...base, everySeconds, atUtc: '03:30' })),
        'schedule',
      );
    }
  });

  test('refuses a kind that runs as a person', () => {
    expectQueueError(
      thrown(() => defineSchedule({ ...base, kind: PERSON_KIND })),
      'schedule',
    );
  });

  test('refuses a payload its kind refuses, and keeps one it accepts', () => {
    const kind = defineJob({
      kind: 'test-counted',
      runsAs: 'reminders',
      payload: jobPayload({ n: field.int({ min: 0, max: 5 }) }),
    });
    expectQueueError(
      thrown(() => defineSchedule({ ...base, kind, payload: { n: 9 } })),
      'schedule',
    );
    // The default payload is an empty object, which this kind refuses.
    expectQueueError(
      thrown(() => defineSchedule({ ...base, kind })),
      'schedule',
    );
    expect(defineSchedule({ ...base, kind, payload: { n: 3 } }).payload).toEqual({ n: 3 });
    expect(defineSchedule(base).payload).toEqual({});
  });
});

describe('jobPayload and field', () => {
  test('offers no field type for text', () => {
    expect(Object.keys(field).sort()).toEqual(['bool', 'date', 'instant', 'int', 'oneOf', 'uuid']);
  });

  test('an empty payload accepts only an empty object', () => {
    const schema = jobPayload({});
    expect(schema.safeParse({}).success).toBe(true);
    expect(schema.safeParse({ extra: 1 }).success).toBe(false);
  });

  test('refuses an unknown key and a value of the wrong type, and accepts a good payload', () => {
    const schema = jobPayload({ asset: field.uuid(), count: field.int({ min: 0, max: 9 }) });
    expect(schema.safeParse({ asset: UUID, count: 3 }).success).toBe(true);
    expect(schema.safeParse({ asset: UUID, count: 3, other: 'x' }).success).toBe(false);
    expect(schema.safeParse({ asset: UUID, count: '3' }).success).toBe(false);
    expect(schema.safeParse({ asset: 7, count: 3 }).success).toBe(false);
    expect(schema.safeParse({ asset: UUID }).success).toBe(false);
    expect(schema.safeParse('text').success).toBe(false);
    expect(schema.safeParse(null).success).toBe(false);
    expect(schema.safeParse([]).success).toBe(false);
  });

  test('a uuid field accepts a UUID and refuses a name', () => {
    const schema = jobPayload({ id: field.uuid() });
    expect(schema.safeParse({ id: UUID }).success).toBe(true);
    for (const value of ['Ana Example', 'not-a-uuid', '', `${UUID}0`, 12]) {
      expect(schema.safeParse({ id: value }).success).toBe(false);
    }
  });

  test('an int field holds its bounds and refuses fractions', () => {
    const schema = jobPayload({ n: field.int({ min: 2, max: 8 }) });
    for (const good of [2, 5, 8]) expect(schema.safeParse({ n: good }).success).toBe(true);
    for (const bad of [1, 9, 2.5, Number.NaN, '5', null]) {
      expect(schema.safeParse({ n: bad }).success).toBe(false);
    }
  });

  test('a bool field accepts booleans only', () => {
    const schema = jobPayload({ on: field.bool() });
    expect(schema.safeParse({ on: true }).success).toBe(true);
    expect(schema.safeParse({ on: false }).success).toBe(true);
    for (const bad of ['true', 1, 0, null])
      expect(schema.safeParse({ on: bad }).success).toBe(false);
  });

  test('a date field accepts YYYY-MM-DD and refuses an instant', () => {
    const schema = jobPayload({ day: field.date() });
    expect(schema.safeParse({ day: '2026-11-28' }).success).toBe(true);
    for (const bad of ['2026-11-28T10:00:00Z', '28-11-2026', '2026-1-5', '', 20_261_128]) {
      expect(schema.safeParse({ day: bad }).success).toBe(false);
    }
  });

  test('an instant field accepts an ISO instant ending in Z and refuses one without it', () => {
    const schema = jobPayload({ at: field.instant() });
    expect(schema.safeParse({ at: '2026-11-28T10:00:00Z' }).success).toBe(true);
    expect(schema.safeParse({ at: '2026-11-28T10:00:00.123Z' }).success).toBe(true);
    for (const bad of [
      '2026-11-28T10:00:00',
      '2026-11-28T10:00:00+01:00',
      '2026-11-28',
      'yesterday',
      '',
    ]) {
      expect(schema.safeParse({ at: bad }).success).toBe(false);
    }
  });

  test('a oneOf field accepts a listed key only', () => {
    const schema = jobPayload({ mode: field.oneOf(['daily', 'weekly']) });
    expect(schema.safeParse({ mode: 'daily' }).success).toBe(true);
    expect(schema.safeParse({ mode: 'weekly' }).success).toBe(true);
    for (const bad of ['monthly', '', 'Daily', 4]) {
      expect(schema.safeParse({ mode: bad }).success).toBe(false);
    }
  });

  test('a oneOf field refuses a list holding a key out of form', () => {
    for (const values of [['Has Space'], ['UPPER'], ['1start'], [''], [`a${'b'.repeat(60)}`]]) {
      expect(() => field.oneOf(values)).toThrow();
    }
    expect(() => field.oneOf(['good_key', 'also-good', 'x'])).not.toThrow();
  });

  test('optional leaves a field out', () => {
    const schema = jobPayload({
      id: field.uuid().optional(),
      n: field.int({ min: 0, max: 3 }).optional(),
      on: field.bool().optional(),
      day: field.date().optional(),
      at: field.instant().optional(),
      mode: field.oneOf(['a']).optional(),
    });
    expect(schema.safeParse({}).success).toBe(true);
    expect(schema.safeParse({ id: UUID, n: 1, on: true }).success).toBe(true);
    expect(schema.safeParse({ id: 'nope' }).success).toBe(false);
  });

  test('a field added to the object given, after the call, is no part of the payload', () => {
    const fields: Record<string, z.ZodType> = { id: field.uuid() };
    const schema = jobPayload(fields);

    fields['note'] = z.string();

    // Nothing has read the schema's shape before this parse.
    expect(schema.safeParse({ id: UUID, note: 'Ana Example' }).success).toBe(false);
    expect(schema.safeParse({ id: UUID }).success).toBe(true);
  });

  test("a field added to the schema's shape, after the call, is no part of the payload", () => {
    const schema = jobPayload({ id: field.uuid() });

    // Reflect.set answers false instead of throwing when the object refuses the key.
    Reflect.set(schema.shape, 'note', z.string());

    expect(schema.safeParse({ id: UUID, note: 'Ana Example' }).success).toBe(false);
    expect(schema.safeParse({ id: UUID }).success).toBe(true);
  });

  test('reads each field of the object given once, so the schema holds the field that was checked', () => {
    let reads = 0;
    const fields = {
      // A field for text, from the second read on.
      get note(): z.ZodType {
        reads += 1;
        return reads === 1 ? field.uuid() : z.string();
      },
    };
    const schema = jobPayload(fields);

    expect(schema.safeParse({ note: 'Ana Example' }).success).toBe(false);
    expect(schema.safeParse({ note: UUID }).success).toBe(true);
    expect(reads).toBe(1);
  });
});

describe('enqueue', () => {
  const counted = defineJob({
    kind: 'test-counted',
    runsAs: 'digest',
    payload: jobPayload({ asset: field.uuid() }),
  });
  // A payload as long as the builder allows: 88 UUIDs and a key from a list. A payload is built with
  // `jobPayload` alone ("After the review" 7), so its length is reached with many fields, not with text.
  // As JSON it is 8 + 45 × 88 + the key's length characters: 4,000 with a key of 32, 4,001 with one of 33.
  const UUID_FIELDS = 88;
  const SHORT_KEY = 'a'.repeat(32);
  const LONG_KEY = 'b'.repeat(33);
  const bulky = defineJob({
    kind: 'test-bulky',
    runsAs: 'digest',
    payload: jobPayload({
      ...Object.fromEntries(
        Array.from({ length: UUID_FIELDS }, (_, index) => [
          `u${String(index).padStart(2, '0')}`,
          field.uuid(),
        ]),
      ),
      p: field.oneOf([SHORT_KEY, LONG_KEY]),
    }),
  });

  function bulkyPayload(key: string): Record<string, string> {
    return {
      ...Object.fromEntries(
        Array.from({ length: UUID_FIELDS }, (_, index) => [
          `u${String(index).padStart(2, '0')}`,
          UUID,
        ]),
      ),
      p: key,
    };
  }

  // A connection that records what it is sent and answers as the table would for a first insert.
  function recorder(): {
    sent: string[];
    client: { query(text: string, values?: unknown[]): Promise<unknown> };
  } {
    const sent: string[] = [];
    return {
      sent,
      client: {
        query(text: string): Promise<unknown> {
          sent.push(text);
          return Promise.resolve({
            rows: [{ id: '1', actor_person: null, actor_system: 'digest' }],
            rowCount: 1,
          });
        },
      },
    };
  }

  test('sends the insert for a good payload', async () => {
    const { sent, client } = recorder();
    const result = await enqueue(client, counted, { asset: UUID });
    expect(sent.length).toBeGreaterThan(0);
    expect(result).toEqual({ id: '1', created: true });
  });

  test('refuses a payload its kind refuses with payload, before sending anything, naming the field and not the value', async () => {
    const { sent, client } = recorder();
    const secret = 'ana.example@invalid.example';
    const error = expectQueueError(
      await rejection(enqueue(client, counted, { asset: secret })),
      'payload',
    );
    expect(sent).toEqual([]);
    expect(error.kind).toBe('test-counted');
    expect(error.message).toContain('asset');
    expect(error.message).toContain('test-counted');
    expect(error.message).not.toContain(secret);
    expectQueueError(
      await rejection(enqueue(client, counted, { asset: UUID, extra: 1 } as never)),
      'payload',
    );
    expect(sent).toEqual([]);
  });

  test('refuses a payload longer than 4,000 characters as JSON, and accepts one of exactly 4,000', async () => {
    const exact = bulkyPayload(SHORT_KEY);
    expect(JSON.stringify(exact)).toHaveLength(4000);
    const accepted = recorder();
    await enqueue(accepted.client, bulky, exact);
    expect(accepted.sent.length).toBeGreaterThan(0);

    const { sent, client } = recorder();
    const over = bulkyPayload(LONG_KEY);
    expect(JSON.stringify(over)).toHaveLength(4001);
    const error = expectQueueError(await rejection(enqueue(client, bulky, over)), 'payload');
    expect(sent).toEqual([]);
    expect(error.message).not.toContain(LONG_KEY);
    expect(error.message).not.toContain(UUID);
  });

  test('accepts a dedupe key of ids, dates and the instant of a slot, up to 200 characters', async () => {
    for (const dedupeKey of [
      UUID,
      'retention:2026-11-28T03:30:00.000Z',
      '2026-11-28',
      'A_b.c-1',
      'k'.repeat(200),
    ]) {
      const { sent, client } = recorder();
      await expect(enqueue(client, counted, { asset: UUID }, { dedupeKey })).resolves.toEqual({
        id: '1',
        created: true,
      });
      expect(sent.length).toBeGreaterThan(0);
    }
  });

  test.each([
    ['with a space', 'Ana Example'],
    ['empty', ''],
    ['of 201 characters', 'k'.repeat(201)],
    ['with an at sign', 'ana.example@invalid.example'],
    ['with a slash', 'a/b'],
  ])(
    'refuses a dedupe key %s with dedupe, before sending anything, in a message without the key',
    async (_name, dedupeKey) => {
      const { sent, client } = recorder();
      const error = expectQueueError(
        await rejection(enqueue(client, counted, { asset: UUID }, { dedupeKey })),
        'dedupe',
      );
      expect(sent).toEqual([]);
      expect(error.kind).toBe('test-counted');
      if (dedupeKey !== '') expect(error.message).not.toContain(dedupeKey);
    },
  );
});

describe('defineJob', () => {
  const base = { kind: 'a-kind', runsAs: 'digest', payload: jobPayload({}) } as const;

  test('gives the defaults and keeps what it is given', () => {
    const plain = defineJob(base);
    expect(plain.kind).toBe('a-kind');
    expect(plain.runsAs).toBe('digest');
    expect(plain.permission).toBeUndefined();
    expect(plain.maxAttempts).toBe(5);
    expect(plain.leaseSeconds).toBe(300);
    expect(plain.transaction).toBe('job');
    const given = defineJob({
      ...base,
      maxAttempts: 20,
      leaseSeconds: 3600,
      transaction: 'own',
    });
    expect([given.maxAttempts, given.leaseSeconds, given.transaction]).toEqual([20, 3600, 'own']);
    expect(defineJob({ ...base, maxAttempts: 1, leaseSeconds: 10 }).maxAttempts).toBe(1);
    const person = defineJob({
      kind: 'a-person-kind',
      runsAs: 'person',
      payload: jobPayload({}),
      permission: 'person.read',
    });
    expect(person.permission).toBe('person.read');
    expect(defineJob({ ...base, kind: 'k'.repeat(60) }).kind).toHaveLength(60);
  });

  test.each(['', 'Upper', '1kind', 'has space', 'under_score', `a${'b'.repeat(60)}`])(
    'refuses the kind %j',
    (kind) => {
      expectQueueError(
        thrown(() => defineJob({ ...base, kind })),
        'kind',
      );
    },
  );

  test.each([0, 21, -1, 2.5, Number.NaN])('refuses maxAttempts %j', (maxAttempts) => {
    expectQueueError(
      thrown(() => defineJob({ ...base, maxAttempts })),
      'kind',
    );
  });

  test.each([9, 3601, 0, 30.5, Number.NaN])('refuses leaseSeconds %j', (leaseSeconds) => {
    expectQueueError(
      thrown(() => defineJob({ ...base, leaseSeconds })),
      'kind',
    );
  });

  test('refuses a runsAs that is neither person nor a system context', () => {
    for (const runsAs of ['nobody', 'Person', '', 'media_processing']) {
      expectQueueError(
        thrown(() => defineJob({ ...base, runsAs: runsAs as never })),
        'kind',
      );
    }
    for (const name of SYSTEM_CONTEXTS) {
      expect(defineJob({ ...base, runsAs: name }).runsAs).toBe(name);
    }
  });

  test('refuses a permission on a system kind and one out of form', () => {
    expectQueueError(
      thrown(() => defineJob({ ...base, permission: 'person.read' })),
      'kind',
    );
    for (const permission of ['Has Space', 'UPPER', '1start', '', 'a,b', `a${'b'.repeat(100)}`]) {
      expectQueueError(
        thrown(() => defineJob({ ...base, runsAs: 'person', permission })),
        'kind',
      );
    }
  });

  test('refuses a payload schema that jobPayload did not build', () => {
    const built = jobPayload({ asset: field.uuid() });
    const strict = z.strictObject({ asset: field.uuid() });
    const loose = z.object({ note: z.string() });
    const extended = built.extend({ note: z.string() });
    const extendedWithField = built.extend({ other: field.uuid() });
    for (const payload of [strict, loose, extended, extendedWithField, z.string(), z.unknown()]) {
      const error = expectQueueError(
        thrown(() => defineJob({ ...base, payload: payload as never })),
        'kind',
      );
      expect(error.kind).toBe('a-kind');
    }
    // A positive control: the schema jobPayload built is taken.
    expect(defineJob({ ...base, payload: built }).payload).toBe(built);
  });

  test("refuses transaction 'own' on a person kind", () => {
    expectQueueError(
      thrown(() => defineJob({ ...base, runsAs: 'person', transaction: 'own' })),
      'kind',
    );
  });
});

describe('errorSummary', () => {
  function named(name: string, message = 'a message', code?: unknown): Error {
    const error = new Error(message);
    error.name = name;
    if (code !== undefined) Object.assign(error, { code });
    return error;
  }

  test('gives the name, or name:code when the error has a code', () => {
    expect(errorSummary(named('ConnectionError'))).toBe('ConnectionError');
    expect(errorSummary(new TypeError('x'))).toBe('TypeError');
    expect(errorSummary(named('DatabaseError', 'x', '57P01'))).toBe('DatabaseError:57P01');
    expect(errorSummary(named('PendingError', 'x', 'in_transaction'))).toBe(
      'PendingError:in_transaction',
    );
  });

  test('gives Error for a name out of form and for a thrown value that is not an Error', () => {
    expect(errorSummary(named('has space'))).toBe('Error');
    expect(errorSummary(named('dash-ed'))).toBe('Error');
    expect(errorSummary(named('x'.repeat(61)))).toBe('Error');
    expect(errorSummary(named(''))).toBe('Error');
    expect(errorSummary(named('x'.repeat(60)))).toBe('x'.repeat(60));
    for (const value of ['a string', 42, null, undefined, { name: 'Fake', message: 'x' }, ['e']]) {
      expect(errorSummary(value)).toBe('Error');
    }
  });

  test('never holds a code out of form', () => {
    for (const code of [
      'has space',
      'a:b',
      'x'.repeat(61),
      '',
      57,
      null,
      { toString: () => 'X' },
    ]) {
      const summary = errorSummary(named('DatabaseError', 'x', code));
      expect(['DatabaseError', 'Error']).toContain(summary);
    }
  });

  test('never holds the error message, whatever it is', () => {
    const messages = [
      'ana.example@invalid.example',
      'duplicate key value violates unique constraint "person_pkey"',
      'DatabaseError',
      'ConnectionError:57P01',
      '57P01',
      'line one\nline two',
    ];
    for (const message of messages) {
      const summary = errorSummary(named('DatabaseError', message, '23505'));
      expect(summary).toBe('DatabaseError:23505');
      if (message !== 'DatabaseError' && message !== '57P01')
        expect(summary).not.toContain(message);
      expect(errorSummary(named('Failure', message))).toBe('Failure');
    }
    expect(errorSummary(new Error('ana.example@invalid.example'))).toBe('Error');
  });

  test('fits the table: a summary is of the characters last_error allows', () => {
    const allowed = /^[A-Za-z0-9_.:-]{1,200}$/;
    for (const error of [
      named('A'),
      named('DatabaseError', 'x', '23505'),
      named('bad name', 'x', 'bad code'),
      'text',
      undefined,
    ]) {
      expect(errorSummary(error)).toMatch(allowed);
    }
  });
});

describe('the catalogue of kinds', () => {
  test('SYSTEM_CONTEXTS holds eleven names, media-processing among them', () => {
    expect(SYSTEM_CONTEXTS).toHaveLength(11);
    expect(SYSTEM_CONTEXTS).toContain('media-processing');
    expect(new Set(SYSTEM_CONTEXTS).size).toBe(11);
  });

  test('JOB_KINDS holds each kind once, and the media kind among them', () => {
    const names = JOB_KINDS.map((kind) => kind.kind);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain('media-processing');
    expect(JOB_KINDS.filter((kind) => kind === MEDIA_PROCESSING_JOB)).toHaveLength(1);
  });

  test('every kind of JOB_KINDS is defined with a valid form', () => {
    for (const kind of JOB_KINDS) {
      expect(kind.kind).toMatch(/^[a-z][a-z0-9-]{0,59}$/);
      expect(kind.runsAs === 'person' || SYSTEM_CONTEXTS.some((name) => name === kind.runsAs)).toBe(
        true,
      );
      expect(kind.maxAttempts).toBeGreaterThanOrEqual(1);
      expect(kind.maxAttempts).toBeLessThanOrEqual(20);
      expect(kind.leaseSeconds).toBeGreaterThanOrEqual(10);
      expect(kind.leaseSeconds).toBeLessThanOrEqual(3600);
      if (kind.transaction === 'own') expect(kind.runsAs).not.toBe('person');
    }
  });

  test('MEDIA_PROCESSING_JOB runs as media-processing, in its own transactions, with one attempt', () => {
    expect(MEDIA_PROCESSING_JOB.kind).toBe('media-processing');
    expect(MEDIA_PROCESSING_JOB.runsAs).toBe('media-processing');
    expect(MEDIA_PROCESSING_JOB.transaction).toBe('own');
    expect(MEDIA_PROCESSING_JOB.maxAttempts).toBe(1);
    expect(MEDIA_PROCESSING_JOB.leaseSeconds).toBe(600);
    expect(MEDIA_PROCESSING_JOB.payload.safeParse({}).success).toBe(true);
    expect(MEDIA_PROCESSING_JOB.payload.safeParse({ extra: 1 }).success).toBe(false);
  });
});
