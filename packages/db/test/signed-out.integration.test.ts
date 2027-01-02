import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { withContext } from '../src/context.ts';
import {
  forgetSignedOut,
  keepSignedOut,
  removeSignedOut,
  signedOutSince,
} from '../src/signed-out.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/hardening.md, "Hardening review H7" (0111_signed_out_everywhere.sql): the moment an account was signed out on
// every device, which refuses an authentication older than it; kept under a mark, reached through four functions alone,
// forgotten with its person, and removed by the worker under `retention` 30 days after it last refused one.

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_VIOLATION = '23514';
const DAY = 86_400_000;

let database: MigratedDatabase;

beforeAll(async () => {
  database = await migratedDatabase();
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

const mark = (): Buffer => randomBytes(32);

interface Row {
  at: Date;
  kept_until: Date;
}

async function rowOf(account: Buffer): Promise<Row | undefined> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<Row>(
      'select at, kept_until from signed_out_everywhere where account = $1',
      [account],
    );
    return rows[0];
  });
}

/** Moves a moment back, as if the button had been pressed `days` ago. */
async function age(account: Buffer, days: number): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await client.query(
      `update signed_out_everywhere
          set at = at - make_interval(days => $2), kept_until = kept_until - make_interval(days => $2)
        where account = $1`,
      [account, days],
    );
  });
}

/** The SQLSTATE a piece of work ends with; fails the test when it goes through. */
async function refusal(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
  } catch (error) {
    return (error as { code?: string }).code ?? 'none';
  }
  throw new Error('the statement was not refused');
}

describe('an account signed out on every device', () => {
  test(
    'refuses an authentication before the moment or of no known time, and none from its second on',
    async () => {
      await withClient(database.urls.app, async (client) => {
        const account = mark();
        expect(await signedOutSince(client, account, null)).toBe(false);
        expect(await signedOutSince(client, account, 0)).toBe(false);

        await keepSignedOut(client, account);
        const at = (await rowOf(account))?.at.getTime() ?? 0;
        const second = Math.floor(at / 1000) * 1000;
        expect(await signedOutSince(client, account, second - 1000)).toBe(true);
        expect(await signedOutSince(client, account, null)).toBe(true);
        // The sign-in service gives whole seconds: the one of the press is of whoever signed in again at once.
        expect(await signedOutSince(client, account, second)).toBe(false);
        expect(await signedOutSince(client, account, second + 1000)).toBe(false);
        // Another account is asked for nothing.
        expect(await signedOutSince(client, mark(), 0)).toBe(false);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'has the latest moment, and none once its person is erased',
    async () => {
      await withClient(database.urls.app, async (client) => {
        const account = mark();
        await keepSignedOut(client, account);
        await age(account, 2);
        const between = Date.now() - DAY;
        expect(await signedOutSince(client, account, between)).toBe(false);
        await keepSignedOut(client, account);
        expect(await signedOutSince(client, account, between)).toBe(true);

        const other = mark();
        await keepSignedOut(client, other);
        await forgetSignedOut(client, account);
        expect(await rowOf(account)).toBeUndefined();
        expect(await signedOutSince(client, account, 0)).toBe(false);
        expect(await signedOutSince(client, other, 0)).toBe(true);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'is kept for 30 days from the press or the last refusal, and removed by the worker under `retention` alone',
    async () => {
      const [late, refusing, fresh] = [mark(), mark(), mark()];
      await withClient(database.urls.app, async (client) => {
        for (const account of [late, refusing, fresh]) await keepSignedOut(client, account);
        await age(late, 31);
        await age(refusing, 29);
        await age(fresh, 29);
        // Somebody still holds an old session of this one.
        expect(await signedOutSince(client, refusing, Date.now() - 60 * DAY)).toBe(true);
        expect(await signedOutSince(client, fresh, Date.now())).toBe(false);
        await age(refusing, 2);

        expect(await refusal(() => client.query('select signed_out_remove()'))).toBe(
          INSUFFICIENT_PRIVILEGE,
        );
      });
      await withClient(database.urls.worker, async (client) => {
        expect(await refusal(() => removeSignedOut(client))).toBe(INSUFFICIENT_PRIVILEGE);
        expect(
          await refusal(() =>
            withContext(client, { system: 'reminders' }, (inner) => removeSignedOut(inner)),
          ),
        ).toBe(INSUFFICIENT_PRIVILEGE);
        const removed = await withContext(client, { system: 'retention' }, (inner) =>
          removeSignedOut(inner),
        );
        expect(removed).toBe(1);
      });
      expect(await rowOf(late)).toBeUndefined();
      expect(await rowOf(refusing)).toBeDefined();
      expect(await rowOf(fresh)).toBeDefined();
    },
    LONG_TIMEOUT,
  );

  test(
    'is reached by no service but through the functions, each by the role that needs it',
    async () => {
      const account = mark();
      await withClient(database.urls.app, (client) => keepSignedOut(client, account));
      for (const url of [database.urls.app, database.urls.worker, database.urls.web]) {
        await withClient(url, async (client) => {
          for (const text of [
            'select 1 from signed_out_everywhere',
            'delete from signed_out_everywhere',
            'update signed_out_everywhere set at = now()',
          ]) {
            expect(await refusal(() => client.query(text)), text).toBe(INSUFFICIENT_PRIVILEGE);
          }
        });
      }
      for (const url of [database.urls.worker, database.urls.web]) {
        await withClient(url, async (client) => {
          expect(await refusal(() => keepSignedOut(client, account))).toBe(INSUFFICIENT_PRIVILEGE);
          expect(await refusal(() => signedOutSince(client, account, 0))).toBe(
            INSUFFICIENT_PRIVILEGE,
          );
          expect(await refusal(() => forgetSignedOut(client, account))).toBe(
            INSUFFICIENT_PRIVILEGE,
          );
        });
      }
      await withClient(database.urls.web, async (client) => {
        expect(await refusal(() => removeSignedOut(client))).toBe(INSUFFICIENT_PRIVILEGE);
      });
      // A mark of another length is no mark.
      await withClient(database.urls.app, async (client) => {
        expect(await refusal(() => keepSignedOut(client, randomBytes(16)))).toBe(CHECK_VIOLATION);
      });
    },
    LONG_TIMEOUT,
  );
});
