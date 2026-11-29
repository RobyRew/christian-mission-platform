/**
 * The retry schedule and the daily budget of the outbox (docs/slices/P0-08.md, acceptance tests 9 and 10).
 * No clock, network or database: the moment and the random source are given. Also the refusal of a message
 * to a C3 address (docs/slices/P1-14.md, the review's ruling 6), on a client that records each statement.
 */
import { describe, expect, test } from 'vitest';

import { EmailError } from '../src/errors.ts';
import { MAX_ATTEMPTS, RETRY_MINUTES, budgetLeft, enqueue, nextAttemptAt } from '../src/outbox.ts';
import { renderDefault } from '../src/templates/render.ts';

const NOW = new Date('2026-12-01T10:00:00.000Z');
const MINUTE = 60_000;

describe('nextAttemptAt', () => {
  test('the constants are the schedule of the contract', () => {
    expect(RETRY_MINUTES).toEqual([1, 5, 15, 60, 240]);
    expect(MAX_ATTEMPTS).toBe(6);
  });

  test.each([
    [1, 1],
    [2, 5],
    [3, 15],
    [4, 60],
    [5, 240],
  ])(
    'after attempt %i the next attempt is %i minutes on when the random source gives 0',
    (attempts, minutes) => {
      const next = nextAttemptAt(attempts, NOW, () => 0);
      expect(next?.getTime()).toBe(NOW.getTime() + minutes * MINUTE);
    },
  );

  test.each([
    [1, 1],
    [2, 5],
    [3, 15],
    [4, 60],
    [5, 240],
  ])(
    'after attempt %i the random source adds at most a tenth of %i minutes',
    (attempts, minutes) => {
      const next = nextAttemptAt(attempts, NOW, () => 0.999999);
      const delay = (next?.getTime() ?? 0) - NOW.getTime();
      expect(delay).toBeGreaterThan(minutes * MINUTE);
      expect(delay).toBeLessThanOrEqual(minutes * MINUTE * 1.1);
    },
  );

  test('with the default random source the delay stays between the base and a tenth more', () => {
    for (let round = 0; round < 200; round += 1) {
      for (const [index, minutes] of RETRY_MINUTES.entries()) {
        const next = nextAttemptAt(index + 1, NOW);
        const delay = (next?.getTime() ?? 0) - NOW.getTime();
        expect(delay).toBeGreaterThanOrEqual(minutes * MINUTE);
        expect(delay).toBeLessThanOrEqual(minutes * MINUTE * 1.1);
      }
    }
  });

  test('after the sixth attempt there is no next attempt', () => {
    expect(nextAttemptAt(6, NOW, () => 0)).toBeUndefined();
  });

  test('past the sixth attempt there is still no next attempt', () => {
    expect(nextAttemptAt(7, NOW, () => 0)).toBeUndefined();
  });

  test('the given moment is not changed', () => {
    const before = NOW.getTime();
    nextAttemptAt(1, NOW, () => 0.5);
    expect(NOW.getTime()).toBe(before);
  });
});

describe('budgetLeft', () => {
  test('79 sent of a cap of 100 with a reserve of 20 leaves 1', () => {
    expect(budgetLeft(79, 100, 20)).toBe(1);
  });

  test('80 sent of a cap of 100 with a reserve of 20 leaves 0', () => {
    expect(budgetLeft(80, 100, 20)).toBe(0);
  });

  test('without a cap the budget is infinite', () => {
    expect(budgetLeft(500, undefined, 20)).toBe(Infinity);
  });

  test('past the cap the budget is 0, never below', () => {
    expect(budgetLeft(100, 100, 20)).toBe(0);
    expect(budgetLeft(250, 100, 20)).toBe(0);
  });

  test('a reserve at or above the cap leaves 0', () => {
    expect(budgetLeft(0, 20, 20)).toBe(0);
    expect(budgetLeft(0, 20, 50)).toBe(0);
  });

  test('nothing sent leaves the cap less the reserve', () => {
    expect(budgetLeft(0, 100, 20)).toBe(80);
    expect(budgetLeft(0, 100, 0)).toBe(100);
  });
});

describe('enqueue and a message to a C3 address (P1-14, ruling 6)', () => {
  const SETTINGS = {
    orgName: 'Example Mission',
    allowedOrigins: ['https://app.example.org'],
    appOrigin: 'https://app.example.org',
  };

  test("a guardian's message from renderDefault is refused at the recipient before any statement", async () => {
    const message = {
      ...renderDefault(
        'guardian.consent_request',
        'en',
        {
          guardianName: 'Ystrabel',
          applicantName: 'Pellinor',
          season: 'Summer Camp',
          organisation: 'Example Mission',
        },
        SETTINGS,
      ),
      recipient: 'guardian@example.org',
    };
    const statements: string[] = [];
    const client = {
      query(text: string): Promise<unknown> {
        statements.push(text);
        return Promise.resolve({ rows: [], rowCount: 1 });
      },
    };
    const error = await enqueue(client, message).then(
      () => undefined,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(EmailError);
    expect(error).toMatchObject({ code: 'invalid', field: 'recipient' });
    expect(statements).toEqual([]);
  });

  test('a kind outside the catalogue is not refused for it', async () => {
    const statements: string[] = [];
    const client = {
      query(text: string): Promise<unknown> {
        statements.push(text);
        return Promise.resolve({ rows: [], rowCount: 1 });
      },
    };
    await enqueue(client, {
      priority: 'transactional',
      kind: 'test',
      recipient: 'reader@example.org',
      locale: 'en',
      subject: 'A subject',
      text: 'A text part.',
      html: '<p>A text part.</p>',
    });
    expect(statements).toHaveLength(1);
  });
});
