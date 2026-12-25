import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { withContext } from '../src/context.ts';
import { keepHeldForm, removeHeldForms, takeHeldForm } from '../src/held-forms.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/slices/P1-22.md, 3.1, "The second step", and item 3 of "What the database has to learn"
// (0087_held_form.sql): what was typed is held for 15 minutes at most, given once, five forms an account, reached
// through the three functions alone and removed by the worker under `retention`.

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_VIOLATION = '23514';

let database: MigratedDatabase;

beforeAll(async () => {
  database = await migratedDatabase();
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

const mark = (): Buffer => randomBytes(32);
const sealed = (text = 'example'): Buffer =>
  Buffer.concat([randomBytes(29), Buffer.from(text, 'utf8')]);

async function count(holderMark: Buffer): Promise<number> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ n: number }>(
      'select count(*)::int as n from held_form where holder_mark = $1',
      [holderMark],
    );
    return rows[0]?.n ?? 0;
  });
}

/** Moves the time of a row back, as if it had been held `minutes` ago. */
async function age(formMark: Buffer, minutes: number): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await client.query(
      `update held_form
          set created_at = created_at - make_interval(mins => $2),
              expires_at = expires_at - make_interval(mins => $2)
        where mark = $1`,
      [formMark, minutes],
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

describe('a held form', () => {
  test(
    'is given back as it was sealed, once, to its mark alone',
    async () => {
      await withClient(database.urls.app, async (client) => {
        const row = { mark: mark(), holderMark: mark(), sealed: sealed() };
        await keepHeldForm(client, row);
        expect(await takeHeldForm(client, mark())).toBeUndefined();
        expect(Buffer.from((await takeHeldForm(client, row.mark)) ?? [])).toEqual(row.sealed);
        expect(await takeHeldForm(client, row.mark)).toBeUndefined();
        expect(await count(row.holderMark)).toBe(0);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'is not given after its 15 minutes, and goes with the asking',
    async () => {
      await withClient(database.urls.app, async (client) => {
        const early = { mark: mark(), holderMark: mark(), sealed: sealed() };
        await keepHeldForm(client, early);
        await age(early.mark, 13);
        expect(await takeHeldForm(client, early.mark)).toBeDefined();

        const late = { mark: mark(), holderMark: mark(), sealed: sealed() };
        await keepHeldForm(client, late);
        await age(late.mark, 15);
        expect(await takeHeldForm(client, late.mark)).toBeUndefined();
        expect(await count(late.holderMark)).toBe(0);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'takes the place of the one before it on the same page, and an account holds the five latest',
    async () => {
      await withClient(database.urls.app, async (client) => {
        const holderMark = mark();
        const first = mark();
        await keepHeldForm(client, { mark: first, holderMark, sealed: sealed('one') });
        await keepHeldForm(client, { mark: first, holderMark, sealed: sealed('two') });
        expect(await count(holderMark)).toBe(1);

        const later = Array.from({ length: 5 }, mark);
        for (const each of later) {
          await keepHeldForm(client, { mark: each, holderMark, sealed: sealed() });
        }
        expect(await count(holderMark)).toBe(5);
        expect(await takeHeldForm(client, first)).toBeUndefined();
        for (const each of later) expect(await takeHeldForm(client, each)).toBeDefined();
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'is never held longer than 15 minutes, nor more than a form can hold',
    async () => {
      const longer = await refusal(() =>
        withClient(database.urls.admin, (client) =>
          client.query(
            `insert into held_form (mark, holder_mark, sealed, expires_at)
             values ($1, $2, $3, now() + interval '16 minutes')`,
            [mark(), mark(), sealed()],
          ),
        ),
      );
      expect(longer).toBe(CHECK_VIOLATION);
      const larger = await refusal(() =>
        withClient(database.urls.app, (client) =>
          keepHeldForm(client, {
            mark: mark(),
            holderMark: mark(),
            sealed: randomBytes(65_536 + 30),
          }),
        ),
      );
      expect(larger).toBe(CHECK_VIOLATION);
    },
    LONG_TIMEOUT,
  );
});

describe('who reaches a held form', () => {
  test.each(['app', 'web', 'worker'] as const)(
    'no service reads or writes the table itself: %s',
    async (service) => {
      for (const statement of [
        'select 1 from held_form',
        'delete from held_form',
        'update held_form set expires_at = now()',
      ]) {
        const refused = await refusal(() =>
          withClient(database.urls[service], (client) => client.query(statement)),
        );
        expect(refused, statement).toBe(INSUFFICIENT_PRIVILEGE);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'the site and the worker neither hold nor take a form, and the app removes none',
    async () => {
      for (const service of ['web', 'worker'] as const) {
        await withClient(database.urls[service], async (client) => {
          expect(await refusal(() => takeHeldForm(client, mark()))).toBe(INSUFFICIENT_PRIVILEGE);
          expect(
            await refusal(() =>
              keepHeldForm(client, { mark: mark(), holderMark: mark(), sealed: sealed() }),
            ),
          ).toBe(INSUFFICIENT_PRIVILEGE);
        });
      }
      await withClient(database.urls.app, async (client) => {
        expect(await refusal(() => removeHeldForms(client))).toBe(INSUFFICIENT_PRIVILEGE);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'the worker removes what is past its time, under retention alone, and leaves the rest',
    async () => {
      const holderMark = mark();
      const late = mark();
      const fresh = mark();
      await withClient(database.urls.app, async (client) => {
        await keepHeldForm(client, { mark: late, holderMark, sealed: sealed() });
        await keepHeldForm(client, { mark: fresh, holderMark, sealed: sealed() });
      });
      await age(late, 16);
      await withClient(database.urls.worker, async (client) => {
        expect(await refusal(() => removeHeldForms(client))).toBe(INSUFFICIENT_PRIVILEGE);
        expect(await count(holderMark)).toBe(2);
        const removed = await withContext(client, { system: 'retention' }, removeHeldForms);
        expect(removed).toBeGreaterThanOrEqual(1);
      });
      expect(await count(holderMark)).toBe(1);
      await withClient(database.urls.app, async (client) => {
        expect(await takeHeldForm(client, fresh)).toBeDefined();
      });
    },
    LONG_TIMEOUT,
  );
});
