/**
 * The holder of the key ring and the reading of its settings (docs/slices/P1-12.md, decision 17;
 * acceptance test 9). Written from the slice's text alone: `KeyRingHolder` and `readKeySettings` as "The
 * pieces" name them. No database: the pool is a stand-in that records each statement and answers the read
 * of the keys with no row, so that every load gives a ring of its own that holds no key.
 */
import { randomBytes } from 'node:crypto';

import { SettingsError } from '@platform/core/settings';
import { KeyRing, MasterKey } from '@platform/db/c3/core';
import { describe, expect, test } from 'vitest';

import { KeyRingHolder, isKeyRefusal, readKeySettings, writeSealed } from '../src/keys.ts';

const MINUTE = 60_000;
const START = Date.parse('2026-12-06T09:00:00.000Z');

/** A clock the test moves by hand. */
function clock(): { now: () => number; move: (ms: number) => void } {
  let at = START;
  return {
    now: () => at,
    move: (ms: number) => {
      at += ms;
    },
  };
}

interface StandIn {
  /** The statements that read the keys, in the order they came. */
  loads: string[];
  /** Every statement sent, a key read or not. */
  statements: string[];
  /** When set, the next reads of the keys are refused with this error. */
  failWith: Error | undefined;
  pool: never;
}

/**
 * A pool, and a client of it, that answer the read of `c3_key` with no row. Both the pool's own `query`
 * and a client from `connect` are offered, since a holder may read through either.
 */
function standIn(): StandIn {
  const state: StandIn = {
    loads: [],
    statements: [],
    failWith: undefined,
    pool: undefined as never,
  };
  const query = (text: string): Promise<unknown> => {
    state.statements.push(text);
    if (/\bc3_key\b/.test(text)) {
      state.loads.push(text);
      if (state.failWith !== undefined) return Promise.reject(state.failWith);
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  };
  const client = { query, release: (): void => undefined };
  const pool = {
    query,
    connect: (): Promise<typeof client> => Promise.resolve(client),
    end: (): Promise<void> => Promise.resolve(),
  };
  state.pool = pool as never;
  return state;
}

function masterKey(): MasterKey {
  return new MasterKey('test-holder', new Uint8Array(randomBytes(32)));
}

describe('9. KeyRingHolder', () => {
  test('9. loads no ring before its first use', () => {
    const db = standIn();
    new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    expect(db.loads).toHaveLength(0);
  });

  test('9. loads once at first use and gives the same ring after', async () => {
    const db = standIn();
    const time = clock();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: time.now });
    const first = await holder.ring();
    expect(first).toBeInstanceOf(KeyRing);
    expect(db.loads).toHaveLength(1);
    time.move(MINUTE);
    const second = await holder.ring();
    expect(second).toBe(first);
    expect(db.loads).toHaveLength(1);
  });

  test('9. two calls at first use at once load one ring', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    const [one, other] = await Promise.all([holder.ring(), holder.ring()]);
    expect(one).toBe(other);
    expect(db.loads).toHaveLength(1);
  });

  test('9. by default keeps a ring for 10 minutes and loads it again once it is older', async () => {
    const db = standIn();
    const time = clock();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: time.now });
    const first = await holder.ring();

    time.move(10 * MINUTE - 1);
    expect(await holder.ring()).toBe(first);
    expect(db.loads).toHaveLength(1);

    time.move(2);
    const second = await holder.ring();
    expect(db.loads).toHaveLength(2);
    expect(second).toBeInstanceOf(KeyRing);
    expect(second).not.toBe(first);

    // The age counts from the second load.
    time.move(10 * MINUTE - 1);
    expect(await holder.ring()).toBe(second);
    expect(db.loads).toHaveLength(2);

    time.move(2);
    expect(await holder.ring()).not.toBe(second);
    expect(db.loads).toHaveLength(3);
  });

  test('9. a ring left for an hour is loaded again once, not once per 10 minutes passed', async () => {
    const db = standIn();
    const time = clock();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: time.now });
    await holder.ring();
    time.move(60 * MINUTE);
    await holder.ring();
    await holder.ring();
    expect(db.loads).toHaveLength(2);
  });

  test('9. maxAgeMs sets how long a ring is kept', async () => {
    const db = standIn();
    const time = clock();
    const holder = new KeyRingHolder(db.pool, masterKey(), { maxAgeMs: 1000, now: time.now });
    const first = await holder.ring();
    time.move(999);
    expect(await holder.ring()).toBe(first);
    expect(db.loads).toHaveLength(1);
    time.move(2);
    expect(await holder.ring()).not.toBe(first);
    expect(db.loads).toHaveLength(2);
  });

  test('9. reload after a refusal loads once more, and the ring after it is that one', async () => {
    const db = standIn();
    const time = clock();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: time.now });
    const first = await holder.ring();
    expect(db.loads).toHaveLength(1);

    time.move(MINUTE);
    const reloaded = await holder.reload();
    expect(reloaded).toBeInstanceOf(KeyRing);
    expect(reloaded).not.toBe(first);
    expect(db.loads).toHaveLength(2);

    expect(await holder.ring()).toBe(reloaded);
    expect(await holder.ring()).toBe(reloaded);
    expect(db.loads).toHaveLength(2);
  });

  test('9. a reload starts the 10 minutes again', async () => {
    const db = standIn();
    const time = clock();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: time.now });
    await holder.ring();
    time.move(9 * MINUTE);
    const reloaded = await holder.reload();
    time.move(9 * MINUTE);
    expect(await holder.ring()).toBe(reloaded);
    expect(db.loads).toHaveLength(2);
  });

  test('9. reload before any use loads one ring, which ring then gives', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    const reloaded = await holder.reload();
    expect(db.loads).toHaveLength(1);
    expect(await holder.ring()).toBe(reloaded);
    expect(db.loads).toHaveLength(1);
  });

  test('9. each reload loads exactly once: two reloads are two loads, not a loop', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    await holder.ring();
    await holder.reload();
    await holder.reload();
    expect(db.loads).toHaveLength(3);
  });

  test('9. a reload whose read is refused is refused after one read, not tried again', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    await holder.ring();
    db.failWith = new Error('the read of the keys was refused');
    await expect(holder.reload()).rejects.toThrow();
    expect(db.loads).toHaveLength(2);
  });

  test('9. a first use whose read is refused is refused after one read, not tried again', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    db.failWith = new Error('the read of the keys was refused');
    await expect(holder.ring()).rejects.toThrow();
    expect(db.loads).toHaveLength(1);
  });

  test('9. the keys are read for the master key it was given', async () => {
    const queries: unknown[][] = [];
    const recording = {
      query: (text: string, values?: unknown[]): Promise<unknown> => {
        if (/\bc3_key\b/.test(text)) queries.push(values ?? []);
        return Promise.resolve({ rows: [], rowCount: 0 });
      },
      release: (): void => undefined,
    };
    const pool = {
      query: recording.query,
      connect: (): Promise<typeof recording> => Promise.resolve(recording),
    };
    const holder = new KeyRingHolder(pool, masterKey(), { now: clock().now });
    await holder.ring();
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('test-holder');
  });
});

/** The refusal of `c3_key_current` as the driver gives it: a check violation under the trigger's name. */
function keyRefusal(): Error & { code: string; constraint: string } {
  return Object.assign(new Error('the key is not current'), {
    code: '23514',
    constraint: 'c3_key_current',
  });
}

/** A write that records the ring of each attempt and fails the first `refusals` attempts with `error`. */
function refusingWrite(
  refusals: number,
  error: () => Error = keyRefusal,
): { rings: KeyRing[]; write: (ring: KeyRing) => Promise<string> } {
  const rings: KeyRing[] = [];
  return {
    rings,
    write: (ring: KeyRing): Promise<string> => {
      rings.push(ring);
      return rings.length <= refusals ? Promise.reject(error()) : Promise.resolve('written');
    },
  };
}

describe('21. isKeyRefusal', () => {
  test('21. names the check violation of c3_key_current, and nothing else', () => {
    expect(isKeyRefusal(keyRefusal())).toBe(true);
    expect(isKeyRefusal({ code: '23514', constraint: 'application_status_check' })).toBe(false);
    expect(isKeyRefusal({ code: '23505', constraint: 'c3_key_current' })).toBe(false);
    expect(isKeyRefusal(new Error('c3_key_current'))).toBe(false);
    expect(isKeyRefusal(null)).toBe(false);
    expect(isKeyRefusal('23514')).toBe(false);
  });
});

describe('21. KeyRingHolder.withRing', () => {
  test('21. a write not refused runs once with the held ring, and loads nothing more', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    const held = await holder.ring();
    const attempt = refusingWrite(0);
    expect(await holder.withRing(attempt.write)).toBe('written');
    expect(attempt.rings).toEqual([held]);
    expect(db.loads).toHaveLength(1);
  });

  test('21. one refusal: the ring is loaded once more and the write tried once more with it', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    const held = await holder.ring();
    const attempt = refusingWrite(1);
    expect(await holder.withRing(attempt.write)).toBe('written');
    expect(db.loads).toHaveLength(2);
    expect(attempt.rings).toHaveLength(2);
    expect(attempt.rings[0]).toBe(held);
    expect(attempt.rings[1]).not.toBe(held);
    // The ring loaded for the retry is the one held after it.
    expect(await holder.ring()).toBe(attempt.rings[1]);
    expect(db.loads).toHaveLength(2);
  });

  test('21. two refusals: the second is thrown, after one reload and two attempts', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    await holder.ring();
    const attempt = refusingWrite(5);
    const refusal = await holder.withRing(attempt.write).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(isKeyRefusal(refusal)).toBe(true);
    expect(attempt.rings).toHaveLength(2);
    expect(db.loads).toHaveLength(2);
  });

  test('21. another error is thrown as it came, with no reload and no second attempt', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    await holder.ring();
    const other = Object.assign(new Error('another check'), {
      code: '23514',
      constraint: 'application_status_check',
    });
    const attempt = refusingWrite(5, () => other);
    await expect(holder.withRing(attempt.write)).rejects.toBe(other);
    expect(attempt.rings).toHaveLength(1);
    expect(db.loads).toHaveLength(1);
  });

  test('21. refusals at once share one reload, and both retries take the ring it loaded', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    const held = await holder.ring();
    const one = refusingWrite(1);
    const other = refusingWrite(1);
    const third = refusingWrite(1);
    expect(
      await Promise.all([
        holder.withRing(one.write),
        holder.withRing(other.write),
        holder.withRing(third.write),
      ]),
    ).toEqual(['written', 'written', 'written']);
    expect(db.loads).toHaveLength(2);
    const [, retried] = one.rings;
    expect(retried).not.toBe(held);
    expect(other.rings).toEqual([held, retried]);
    expect(third.rings).toEqual([held, retried]);
  });

  test('21. a refusal after another caller already reloaded takes that ring, with no load of its own', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    const held = await holder.ring();
    let reloaded: KeyRing | undefined;
    const rings: KeyRing[] = [];
    const result = await holder.withRing(async (ring) => {
      rings.push(ring);
      if (rings.length === 1) {
        reloaded = await holder.reload();
        throw keyRefusal();
      }
      return 'written';
    });
    expect(result).toBe('written');
    expect(db.loads).toHaveLength(2);
    expect(rings).toEqual([held, reloaded]);
  });
});

/** A client in a transaction that records each statement and fails the statements `failing` names. */
function recordingClient(failing: (text: string) => Error | undefined = () => undefined): {
  statements: string[];
  client: { query: (text: string) => Promise<unknown> };
} {
  const statements: string[] = [];
  return {
    statements,
    client: {
      query: (text: string): Promise<unknown> => {
        statements.push(text);
        const error = failing(text);
        return error === undefined ? Promise.resolve({ rows: [] }) : Promise.reject(error);
      },
    },
  };
}

describe('21. writeSealed', () => {
  test('21. a write not refused runs under a savepoint, which is released', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    const tx = recordingClient();
    const attempt = refusingWrite(0);
    const result = await writeSealed(tx.client, holder, async (ring) => {
      tx.statements.push('write');
      return attempt.write(ring);
    });
    expect(result).toBe('written');
    expect(tx.statements).toEqual([
      'savepoint sealed_write',
      'write',
      'release savepoint sealed_write',
    ]);
  });

  test('21. a refused write is rolled back to its savepoint and tried once more under a new one with the reloaded ring', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    const held = await holder.ring();
    const tx = recordingClient();
    const attempt = refusingWrite(1);
    const result = await writeSealed(tx.client, holder, async (ring) => {
      tx.statements.push('write');
      return attempt.write(ring);
    });
    expect(result).toBe('written');
    expect(tx.statements).toEqual([
      'savepoint sealed_write',
      'write',
      'rollback to savepoint sealed_write',
      'savepoint sealed_write',
      'write',
      'release savepoint sealed_write',
    ]);
    expect(db.loads).toHaveLength(2);
    expect(attempt.rings[1]).not.toBe(held);
  });

  test('21. a second refusal is thrown, each attempt rolled back to its savepoint', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    const tx = recordingClient();
    const attempt = refusingWrite(5);
    const refusal = await writeSealed(tx.client, holder, attempt.write).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(isKeyRefusal(refusal)).toBe(true);
    expect(tx.statements).toEqual([
      'savepoint sealed_write',
      'rollback to savepoint sealed_write',
      'savepoint sealed_write',
      'rollback to savepoint sealed_write',
    ]);
  });

  test('21. another error is rolled back to its savepoint and thrown, with no reload', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    await holder.ring();
    const tx = recordingClient();
    const other = new Error('another error');
    await expect(writeSealed(tx.client, holder, refusingWrite(5, () => other).write)).rejects.toBe(
      other,
    );
    expect(tx.statements).toEqual(['savepoint sealed_write', 'rollback to savepoint sealed_write']);
    expect(db.loads).toHaveLength(1);
  });

  test('21. a rollback to the savepoint that fails is thrown in place of the refusal, and not retried', async () => {
    const db = standIn();
    const holder = new KeyRingHolder(db.pool, masterKey(), { now: clock().now });
    await holder.ring();
    const broken = new Error('the connection was lost');
    const tx = recordingClient((text) => (text.startsWith('rollback') ? broken : undefined));
    const attempt = refusingWrite(5);
    await expect(writeSealed(tx.client, holder, attempt.write)).rejects.toBe(broken);
    expect(attempt.rings).toHaveLength(1);
    expect(db.loads).toHaveLength(1);
  });

  test('21. with a ring given as it is, a refusal is thrown after one attempt: no holder to load from', async () => {
    const db = standIn();
    const ring = await new KeyRingHolder(db.pool, masterKey(), { now: clock().now }).ring();
    const tx = recordingClient();
    const attempt = refusingWrite(1);
    const refusal = await writeSealed(tx.client, ring, attempt.write).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(isKeyRefusal(refusal)).toBe(true);
    expect(attempt.rings).toEqual([ring]);
    expect(tx.statements).toEqual(['savepoint sealed_write', 'rollback to savepoint sealed_write']);
  });
});

/** 32 bytes of invented text, written as base64. */
const KEY = Buffer.from('example-master-key-of-32-bytes!!', 'utf8').toString('base64');
const ID = 'example-1';

function refusalOf(env: Record<string, string | undefined>): SettingsError {
  try {
    readKeySettings(env);
  } catch (error) {
    expect(error).toBeInstanceOf(SettingsError);
    if (error instanceof SettingsError) return error;
  }
  throw new Error('the settings were not refused');
}

/** Every text a refusal shows: its message, its list of settings, its stack and its fields as JSON. */
function shownBy(error: SettingsError): string {
  return [error.message, error.settings.join(','), error.stack ?? '', JSON.stringify(error)].join(
    '\n',
  );
}

describe('9. readKeySettings', () => {
  test('9. reads a key of 32 bytes in base64 and an id in form into a master key', () => {
    const master = readKeySettings({ C3_MASTER_KEY: KEY, C3_MASTER_KEY_ID: ID });
    expect(master).toBeInstanceOf(MasterKey);
    expect(master.id).toBe(ID);
  });

  test('9. the master key it gives shows no byte of the key', () => {
    const master = readKeySettings({ C3_MASTER_KEY: KEY, C3_MASTER_KEY_ID: ID });
    expect(JSON.stringify(master)).not.toContain(KEY);
  });

  test('9. a missing key is refused, naming C3_MASTER_KEY only', () => {
    const error = refusalOf({ C3_MASTER_KEY_ID: ID });
    expect(error.settings).toEqual(['C3_MASTER_KEY']);
    expect(error.message).toContain('C3_MASTER_KEY');
  });

  test('9. an empty key is refused, naming C3_MASTER_KEY only', () => {
    const error = refusalOf({ C3_MASTER_KEY: '', C3_MASTER_KEY_ID: ID });
    expect(error.settings).toEqual(['C3_MASTER_KEY']);
  });

  test('9. a missing id is refused, naming C3_MASTER_KEY_ID only, and shows no key', () => {
    const error = refusalOf({ C3_MASTER_KEY: KEY });
    expect(error.settings).toEqual(['C3_MASTER_KEY_ID']);
    expect(error.message).toContain('C3_MASTER_KEY_ID');
    expect(shownBy(error)).not.toContain(KEY);
  });

  test('9. both missing are refused, naming both', () => {
    const error = refusalOf({});
    expect([...error.settings].sort()).toEqual(['C3_MASTER_KEY', 'C3_MASTER_KEY_ID']);
  });

  const SHORT = randomBytes(31).toString('base64');
  const LONG = randomBytes(33).toString('base64');
  const MALFORMED_KEYS: readonly [string, string][] = [
    ['a key of 31 bytes', SHORT],
    ['a key of 33 bytes', LONG],
    ['a key in hex', randomBytes(32).toString('hex')],
    ['a key in base64url with its own characters', `${KEY.slice(0, 40)}-_${KEY.slice(42)}`],
    ['a key with a space inside', `${KEY.slice(0, 20)} ${KEY.slice(20)}`],
    ['a key with a line break after it', `${KEY}\n`],
    ['a key with text that is not base64', `${KEY.slice(0, 40)}!!!=`],
  ];

  test.each(MALFORMED_KEYS)(
    '9. %s is refused, naming C3_MASTER_KEY and never the value',
    (_, value) => {
      const error = refusalOf({ C3_MASTER_KEY: value, C3_MASTER_KEY_ID: ID });
      expect(error.settings).toEqual(['C3_MASTER_KEY']);
      const shown = shownBy(error);
      expect(shown).not.toContain(value.trim());
      expect(shown).not.toContain(value.trim().slice(0, 16));
    },
  );

  const MALFORMED_IDS: readonly [string, string][] = [
    ['an id with capitals', 'Example-Key'],
    ['an id with a space', 'example key'],
    ['an id of 33 characters', 'k'.repeat(33)],
    ['an id with a slash', 'example/1'],
    ['an id with a diacritic', 'cheie-ă'],
  ];

  test.each(MALFORMED_IDS)(
    '9. %s is refused, naming C3_MASTER_KEY_ID and never the value or the key',
    (_, value) => {
      const error = refusalOf({ C3_MASTER_KEY: KEY, C3_MASTER_KEY_ID: value });
      expect(error.settings).toEqual(['C3_MASTER_KEY_ID']);
      const shown = shownBy(error);
      expect(shown).not.toContain(value);
      expect(shown).not.toContain(KEY);
    },
  );

  test('9. a malformed key and a malformed id are both named, and neither value shown', () => {
    const error = refusalOf({ C3_MASTER_KEY: SHORT, C3_MASTER_KEY_ID: 'Example Key' });
    expect([...error.settings].sort()).toEqual(['C3_MASTER_KEY', 'C3_MASTER_KEY_ID']);
    const shown = shownBy(error);
    expect(shown).not.toContain(SHORT);
    expect(shown).not.toContain('Example Key');
  });
});
