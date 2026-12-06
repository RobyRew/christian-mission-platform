/**
 * The bound of the wait for the database (docs/slices/P0-07.md decision 4; "After the review: part 1", 19):
 * each attempt ends when the wait ends, whatever the probe does, and the probe is given a limit of its own of
 * at most what is left of the wait and at most 5 seconds. A stand-in probe takes the place of the driver.
 */
import { describe, expect, test } from 'vitest';

import { ATTEMPT_LIMIT_MS, firstConnection, type Probe } from '../src/wait.ts';

const ADDRESS = 'postgres://migrator:example@db.example.org:5432/platform_example';

/** A probe that never settles, as a connection that is neither answered nor refused. */
const silent: Probe = () => new Promise<void>(() => undefined);

/** A refusal of the server: tried once, never again. */
function refused(): Error {
  return Object.assign(new Error('refused'), { code: '28P01' });
}

describe('firstConnection', () => {
  test(
    'a probe that never settles ends with a wait of 1 second, rejected within a few seconds',
    async () => {
      const started = performance.now();
      await expect(firstConnection(ADDRESS, 1, silent)).rejects.toThrow();
      expect(performance.now() - started).toBeLessThan(3_000);
    },
    // The test's own limit: an attempt left unbounded fails here instead of holding the run.
    6_000,
  );

  test(
    'with no wait, a probe that never settles ends at the attempt limit',
    async () => {
      const started = performance.now();
      await expect(firstConnection(ADDRESS, 0, silent)).rejects.toThrow();
      const elapsed = performance.now() - started;
      expect(elapsed).toBeGreaterThanOrEqual(ATTEMPT_LIMIT_MS - 50);
      expect(elapsed).toBeLessThan(ATTEMPT_LIMIT_MS + 2_000);
    },
    ATTEMPT_LIMIT_MS + 5_000,
  );

  test('the probe is given at most what is left of the wait', async () => {
    const limits: number[] = [];
    const probe: Probe = (_url, limit) => {
      limits.push(limit);
      return Promise.reject(refused());
    };
    await expect(firstConnection(ADDRESS, 1, probe)).rejects.toThrow('refused');
    expect(limits).toHaveLength(1);
    expect(limits[0]).toBeGreaterThan(0);
    expect(limits[0]).toBeLessThanOrEqual(1_000);
  });

  test('the probe is given at most 5 seconds when more of the wait is left', async () => {
    const limits: number[] = [];
    const probe: Probe = (_url, limit) => {
      limits.push(limit);
      return Promise.reject(refused());
    };
    await expect(firstConnection(ADDRESS, 60, probe)).rejects.toThrow('refused');
    expect(limits).toEqual([ATTEMPT_LIMIT_MS]);
    expect(ATTEMPT_LIMIT_MS).toBeLessThanOrEqual(5_000);
  });

  test('a probe that answers ends the wait at once', async () => {
    let calls = 0;
    const probe: Probe = () => {
      calls += 1;
      return Promise.resolve();
    };
    await firstConnection(ADDRESS, 60, probe);
    expect(calls).toBe(1);
  });
});
