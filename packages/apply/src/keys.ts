/**
 * The holder of a process's ring of data keys (docs/slices/P1-12.md, decision 17; P0-10 review, ruling 11:
 * "the service that holds a ring says how often it loads one").
 *
 * One `KeyRing` per process, loaded at first use and loaded again once it is 10 minutes old, so that a key
 * made by the key command is sealed under within 10 minutes. The tables of the kinds refuse a row sealed
 * under a retired key (`c3_key_current`); a write so refused loads the ring again once and is tried once
 * more (`withRing`), so a retired key stops sealing at once. Loads that overlap share one read of the keys.
 * A write in a transaction goes through `writeSealed`, which runs each attempt under a savepoint (ruling 21).
 */
import { KeyRing, type MasterKey, loadMasterKey } from '@platform/db/c3/core';
import type { Queryable } from '@platform/db/context';

/** How old a ring may grow before it is loaded again: 10 minutes. */
export const MAX_RING_AGE_MS = 600_000;

/**
 * The master key of the settings `C3_MASTER_KEY` (32 bytes as base64) and `C3_MASTER_KEY_ID`, read through
 * P0-10's `loadMasterKey`: a missing or malformed setting throws a `SettingsError` that names the setting,
 * never its value.
 */
export function readKeySettings(env: Record<string, string | undefined>): MasterKey {
  return loadMasterKey(env);
}

/**
 * Whether `error` is the refusal of `c3_key_current`: a value sealed under a key that is retired or of
 * another kind. PostgreSQL gives it as a check violation (23514) under the constraint's name.
 */
export function isKeyRefusal(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === '23514' && constraint === 'c3_key_current';
}

export class KeyRingHolder {
  readonly #pool: Queryable;
  readonly #master: MasterKey;
  readonly #maxAgeMs: number;
  readonly #now: () => number;
  #ring: KeyRing | undefined;
  #loadedAt = 0;
  #loading: Promise<KeyRing> | undefined;

  /**
   * `pool` reads `c3_key` (a service's role may); `options.maxAgeMs` is how old a ring may grow (10 minutes
   * by default) and `options.now` the clock in milliseconds (`Date.now` by default).
   */
  constructor(
    pool: Queryable,
    master: MasterKey,
    options?: { maxAgeMs?: number; now?: () => number },
  ) {
    const maxAgeMs = options?.maxAgeMs ?? MAX_RING_AGE_MS;
    if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) {
      throw new RangeError('The argument options.maxAgeMs is not a positive number');
    }
    this.#pool = pool;
    this.#master = master;
    this.#maxAgeMs = maxAgeMs;
    this.#now = options?.now ?? Date.now;
  }

  /** The ring: the one held while it is younger than the age allowed, else one loaded now. */
  async ring(): Promise<KeyRing> {
    if (this.#loading !== undefined) return this.#loading;
    if (this.#ring !== undefined && this.#now() - this.#loadedAt < this.#maxAgeMs)
      return this.#ring;
    return this.#load();
  }

  /**
   * A ring loaded now, whatever the age of the one held: after a write was refused by `c3_key_current`. A
   * load already under way is shared rather than started again.
   */
  async reload(): Promise<KeyRing> {
    if (this.#loading !== undefined) return this.#loading;
    return this.#load();
  }

  /**
   * Runs `write` with the ring; when the database refuses it by `c3_key_current`, loads the ring again once
   * and runs `write` once more with the new ring. A second refusal is thrown as it came: the ring is not
   * loaded in a loop. A write inside a transaction goes through `writeSealed`, which puts each attempt under
   * a savepoint, since a refused statement ends the transaction otherwise.
   */
  async withRing<T>(write: (ring: KeyRing) => Promise<T>): Promise<T> {
    const first = await this.ring();
    try {
      return await write(first);
    } catch (error) {
      if (!isKeyRefusal(error)) throw error;
    }
    // Another caller may have loaded a new ring meanwhile; only a ring that is still the refused one is
    // loaded again.
    const held = this.#loading ?? this.#ring;
    const next = held !== undefined && held !== first ? await held : await this.reload();
    return write(next);
  }

  #load(): Promise<KeyRing> {
    const loading = KeyRing.load(this.#pool, this.#master).then(
      (ring) => {
        this.#ring = ring;
        this.#loadedAt = this.#now();
        this.#loading = undefined;
        return ring;
      },
      (error: unknown) => {
        // A failed load is not kept: the next call reads the keys again.
        this.#loading = undefined;
        throw error;
      },
    );
    this.#loading = loading;
    return loading;
  }
}

/** Where a sealed write takes its ring from: a holder, which can load it again, or one ring as it is. */
export type RingSource = KeyRing | KeyRingHolder;

/** The savepoint each attempt of a sealed write runs under. */
const SAVEPOINT = 'sealed_write';

/**
 * Runs the sealed write `write` on `client`, a connection in a transaction (docs/slices/P1-12.md, ruling
 * 21). Each attempt runs under a savepoint: a refused statement would otherwise end the whole transaction,
 * and the retry could not be made in it. A refused attempt is rolled back to its savepoint and its error
 * thrown on. With a holder the write goes through `withRing`: a refusal by `c3_key_current` loads the ring
 * once more and tries once more, a second refusal or any other error is thrown. With one ring given as it
 * is there is nothing to load again, so its refusal is thrown after the one attempt.
 *
 * A rollback to the savepoint that fails is thrown in place of the write's error: the transaction can then
 * take no further statement, and is not retried.
 */
export async function writeSealed<T>(
  client: Queryable,
  source: RingSource,
  write: (ring: KeyRing) => Promise<T>,
): Promise<T> {
  const attempt = async (ring: KeyRing): Promise<T> => {
    await client.query(`savepoint ${SAVEPOINT}`);
    let result: T;
    try {
      result = await write(ring);
    } catch (error) {
      await client.query(`rollback to savepoint ${SAVEPOINT}`);
      throw error;
    }
    await client.query(`release savepoint ${SAVEPOINT}`);
    return result;
  };
  return source instanceof KeyRingHolder ? source.withRing(attempt) : attempt(source);
}
