/**
 * The rules of P3-02 that the database holds (docs/hardening.md, "The rules their builders named", P3-02):
 * who reads a receipt photograph or capture, what a join to an expense asks, the photograph's own file, the
 * six-photograph limit, the capture's photograph, and the merchant kept for a register (0051_receipts.sql,
 * with the receipt_file_guard 0073 gives a second time). Each is written from its sentence, beside the same
 * call by someone allowed.
 *
 * A question runs in one transaction that is rolled back: the superuser writes what it needs outside every
 * context, then the transaction becomes `app_rw` (or stays the superuser, where a column or a policy would
 * stand between the statement and the guard) in a context written by hand as `withContext` writes it. The
 * seed gives the featured season and its teams; Example Hill is given a leader here. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;

let database: MigratedDatabase;

interface Hand {
  person?: string;
  purpose?: string;
  permissions?: string[];
  seasons?: string[];
  teams?: string[];
}

interface Refusal {
  code: string | undefined;
  constraint: string | undefined;
}

async function adminRows<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  const [row] = await adminRows<{ value: T }>(text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

/** Writes the context `hand` into the transaction open on `client`, as `withContext` writes one. */
async function writeContext(client: pg.Client, hand: Hand): Promise<void> {
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', '', true),
            set_config('platform.purpose', $2, true), set_config('platform.permissions', $3, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', $4, true),
            set_config('platform.teams', $5, true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [
      hand.person ?? '',
      hand.purpose ?? '',
      (hand.permissions ?? []).join(','),
      (hand.seasons ?? []).join(','),
      (hand.teams ?? []).join(','),
    ],
  );
}

/**
 * Runs `prepare` as the superuser outside every context, then `work` as `role` (the superuser when null) in
 * the context `hand`, in one transaction that is rolled back.
 */
async function inContext<T, P = undefined>(
  hand: Hand,
  options: { prepare?: (client: pg.Client) => Promise<P>; role?: string | null },
  work: (client: pg.Client, prepared: P) => Promise<T>,
): Promise<T> {
  const role = options.role === undefined ? 'app_rw' : options.role;
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      const prepared = (await options.prepare?.(client)) as P;
      if (role !== null) await client.query(`set local role ${role}`);
      await writeContext(client, hand);
      return await work(client, prepared);
    } finally {
      await client.query('rollback');
    }
  });
}

/** The refusal `work` ends in, or null when it went through. Each statement runs in a savepoint of its own. */
async function refusalOf(client: pg.Client, work: () => Promise<unknown>): Promise<Refusal | null> {
  await client.query('savepoint attempt');
  try {
    await work();
    await client.query('release savepoint attempt');
    return null;
  } catch (error) {
    await client.query('rollback to savepoint attempt');
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

let season: string;
let hill: string;
let north: string;
let leader: string; // Example Hill's leader, the author of the expenses below
let helper: string; // a second person who enters expenses for Example Hill
let stranger: string; // a person with no reach over money

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  season = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2027'`,
  );
  const teamNamed = (name: string): Promise<string> =>
    adminValue<string>(`select id::text as value from team where season_id = $1 and name = $2`, [
      season,
      name,
    ]);
  hill = await teamNamed('Example Hill');
  north = await teamNamed('Example Village North');
  const free = await adminRows<{ id: string }>(
    `select a.person_id::text as id from application a
      where a.season_id = $1 and a.status = 'accepted'
        and not exists (select from team_member m where m.season_id = $1 and m.person_id = a.person_id)
      order by a.person_id limit 3`,
    [season],
  );
  const [first, second, third] = free.map((row) => row.id);
  if (first === undefined || second === undefined || third === undefined) {
    throw new Error('The seed gives fewer than three free accepted applicants');
  }
  [leader, helper, stranger] = [first, second, third];
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// Rows the tests write as the superuser
// ---------------------------------------------------------------------------------------------------------

/** The context of a person who enters expenses for Example Hill. */
const entering = (person: string): Hand => ({
  person,
  purpose: 'expenses.enter',
  teams: [hill],
});

/** An expense of `team` (Example Hill) by `author`, with a first revision naming `merchant`. */
async function addExpense(
  client: pg.Client,
  given: { state?: string; author?: string; team?: string; merchant?: string } = {},
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into expense (season_id, team_id, author_id, state) values ($1, $2, $3, $4)
     returning id::text as id`,
    [season, given.team ?? hill, given.author ?? leader, given.state ?? 'draft'],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('No expense written');
  const category = await client.query<{ id: string }>(
    `select id::text as id from expense_category limit 1`,
  );
  await client.query(
    `insert into expense_revision
       (expense_id, number, amount_minor, currency, spent_on, category_id, merchant, document, paid_from, written_by)
     values ($1, 1, 1000, 'MDL', '2026-07-10', $2, $3, 'invoice', 'own', $4)`,
    [id, category.rows[0]?.id, given.merchant ?? 'Example Shop', given.author ?? leader],
  );
  return id;
}

/** An image `person` uploaded and no row names. */
async function addAsset(client: pg.Client, person: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into media_asset (kind, content_type, hash, byte_size, state, uploaded_by)
     values ('image', 'image/png', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 1, 'pending', $1)
     returning id::text as id`,
    [person],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('No asset written');
  return id;
}

/** A photograph made by `person`, unjoined unless `expense` is given; outside every context. */
async function addFile(
  client: pg.Client,
  given: { person?: string; team?: string | null; expense?: string | null } = {},
): Promise<string> {
  const person = given.person ?? leader;
  const asset = await addAsset(client, person);
  const team = given.team === undefined ? hill : given.team;
  const { rows } = await client.query<{ id: string }>(
    `insert into receipt_file (season_id, team_id, expense_id, asset_id, added_by)
     values ($1, $2, $3, $4, $5) returning id::text as id`,
    [season, team, given.expense ?? null, asset, person],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('No photograph written');
  return id;
}

/** A capture by `person`; outside every context. */
async function addCapture(
  client: pg.Client,
  given: {
    person?: string;
    file?: string | null;
    register?: string | null;
    expense?: string | null;
  },
): Promise<string> {
  const fields =
    given.register === undefined || given.register === null
      ? null
      : JSON.stringify({
          link: `https://mev.sfs.md/receipt-verifier/${given.register}/10/RC1/2026-07-10`,
          register: given.register,
          receipt: 'RC1',
          amountMinor: 1000,
          spentOn: '2026-07-10',
        });
  const { rows } = await client.query<{ id: string }>(
    `insert into receipt_extraction (season_id, team_id, file_id, captured_by, code_text, code_fields, expense_id)
     values ($1, $2, $3, $4, 'example code text', $5::jsonb, $6) returning id::text as id`,
    [season, hill, given.file ?? null, given.person ?? leader, fields, given.expense ?? null],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('No capture written');
  return id;
}

const count = async (client: pg.Client, text: string, values: unknown[]): Promise<number> => {
  const { rows } = await client.query<{ n: number }>(text, values);
  return rows[0]?.n ?? -1;
};

// ---------------------------------------------------------------------------------------------------------
// Reach
// ---------------------------------------------------------------------------------------------------------

describe('an unjoined receipt_file or receipt_extraction is readable only by its maker; a joined one by whoever reads its expense', () => {
  const FILES = 'select count(*)::integer as n from receipt_file where id = $1';
  const CAPTURES = 'select count(*)::integer as n from receipt_extraction where id = $1';

  test('an unjoined photograph and capture are read by their maker and by nobody else, whatever their reach', async () => {
    const seen = await inContext(
      entering(helper),
      {
        prepare: async (client) => {
          const file = await addFile(client);
          return { file, capture: await addCapture(client, { file }) };
        },
      },
      async (client, ids) => ({
        file: await count(client, FILES, [ids.file]),
        capture: await count(client, CAPTURES, [ids.capture]),
      }),
    );
    expect(seen).toEqual({ file: 0, capture: 0 });

    const own = await inContext(
      entering(leader),
      {
        prepare: async (client) => {
          const file = await addFile(client);
          return { file, capture: await addCapture(client, { file }) };
        },
      },
      async (client, ids) => ({
        file: await count(client, FILES, [ids.file]),
        capture: await count(client, CAPTURES, [ids.capture]),
      }),
    );
    expect(own).toEqual({ file: 1, capture: 1 });
  });

  test('a joined photograph and capture are read by whoever reads the expense, and by no one who does not', async () => {
    const prepare = async (client: pg.Client): Promise<{ file: string; capture: string }> => {
      const expense = await addExpense(client);
      const file = await addFile(client, { expense });
      return { file, capture: await addCapture(client, { file, expense }) };
    };
    const reader = await inContext(entering(helper), { prepare }, async (client, ids) => ({
      file: await count(client, FILES, [ids.file]),
      capture: await count(client, CAPTURES, [ids.capture]),
    }));
    expect(reader).toEqual({ file: 1, capture: 1 });

    const outsider = await inContext(
      { person: stranger, purpose: 'expenses.enter', teams: [north] },
      { prepare },
      async (client, ids) => ({
        file: await count(client, FILES, [ids.file]),
        capture: await count(client, CAPTURES, [ids.capture]),
      }),
    );
    expect(outsider).toEqual({ file: 0, capture: 0 });
  });
});

// ---------------------------------------------------------------------------------------------------------
// Joining
// ---------------------------------------------------------------------------------------------------------

describe('joining is to the author’s own expense in draft, submitted or queried, of the same season and team; nothing else of either row changes', () => {
  const joinFile = (client: pg.Client, file: string, expense: string): Promise<unknown> =>
    client.query(`update receipt_file set expense_id = $2 where id = $1`, [file, expense]);

  test.each(['draft', 'submitted', 'queried'])(
    'an own expense in %s takes the photograph',
    async (state) => {
      const refusal = await inContext(
        entering(leader),
        {
          prepare: async (client) => ({
            file: await addFile(client),
            expense: await addExpense(client, { state }),
          }),
        },
        (client, ids) => refusalOf(client, () => joinFile(client, ids.file, ids.expense)),
      );
      expect(refusal).toBeNull();
    },
  );

  test.each(['accepted', 'rejected'])(
    'an expense in %s is refused expense_state',
    async (state) => {
      const refusal = await inContext(
        entering(leader),
        {
          prepare: async (client) => ({
            file: await addFile(client),
            expense: await addExpense(client, { state }),
          }),
        },
        (client, ids) => refusalOf(client, () => joinFile(client, ids.file, ids.expense)),
      );
      expect(refusal?.constraint).toBe('expense_state');
    },
  );

  test('an expense of another author is refused expense_author', async () => {
    const refusal = await inContext(
      entering(leader),
      {
        prepare: async (client) => ({
          file: await addFile(client),
          expense: await addExpense(client, { author: helper }),
        }),
      },
      (client, ids) => refusalOf(client, () => joinFile(client, ids.file, ids.expense)),
    );
    expect(refusal?.constraint).toBe('expense_author');
  });

  test('an expense of another team is refused receipt_place', async () => {
    const refusal = await inContext(
      { ...entering(leader), teams: [hill, north] },
      {
        prepare: async (client) => ({
          file: await addFile(client),
          expense: await addExpense(client, { team: north }),
        }),
      },
      (client, ids) => refusalOf(client, () => joinFile(client, ids.file, ids.expense)),
    );
    expect(refusal?.constraint).toBe('receipt_place');
  });

  test('a capture joins the same way: the own draft is taken, another author’s and a decided one refused', async () => {
    const joinCapture = (client: pg.Client, capture: string, expense: string): Promise<unknown> =>
      client.query(`update receipt_extraction set expense_id = $2 where id = $1`, [
        capture,
        expense,
      ]);
    const run = (given: { state?: string; author?: string }): Promise<Refusal | null> =>
      inContext(
        entering(leader),
        {
          prepare: async (client) => ({
            capture: await addCapture(client, {}),
            expense: await addExpense(client, given),
          }),
        },
        (client, ids) => refusalOf(client, () => joinCapture(client, ids.capture, ids.expense)),
      );
    expect(await run({})).toBeNull();
    expect((await run({ author: helper }))?.constraint).toBe('expense_author');
    expect((await run({ state: 'accepted' }))?.constraint).toBe('expense_state');
  });

  test('nothing else of a photograph changes: its team, or a photograph already joined', async () => {
    const moved = await inContext(
      entering(leader),
      {
        role: null,
        prepare: async (client) => ({ file: await addFile(client) }),
      },
      (client, ids) =>
        refusalOf(client, () =>
          client.query(`update receipt_file set team_id = $2 where id = $1`, [ids.file, north]),
        ),
    );
    expect(moved?.constraint).toBe('receipt_join');
    const rejoined = await inContext(
      entering(leader),
      {
        role: null,
        prepare: async (client) => {
          const expense = await addExpense(client);
          return {
            file: await addFile(client, { expense }),
            other: await addExpense(client),
          };
        },
      },
      (client, ids) =>
        refusalOf(client, () =>
          client.query(`update receipt_file set expense_id = $2 where id = $1`, [
            ids.file,
            ids.other,
          ]),
        ),
    );
    expect(rejoined?.constraint).toBe('receipt_join');
  });

  test('nothing else of a capture changes: the text it kept, or a capture already joined', async () => {
    const edited = await inContext(
      entering(leader),
      {
        role: null,
        prepare: async (client) => ({ capture: await addCapture(client, {}) }),
      },
      (client, ids) =>
        refusalOf(client, () =>
          client.query(`update receipt_extraction set code_text = 'changed' where id = $1`, [
            ids.capture,
          ]),
        ),
    );
    expect(edited?.constraint).toBe('receipt_join');
    const rejoined = await inContext(
      entering(leader),
      {
        role: null,
        prepare: async (client) => {
          const expense = await addExpense(client);
          return {
            capture: await addCapture(client, { expense }),
            other: await addExpense(client),
          };
        },
      },
      (client, ids) =>
        refusalOf(client, () =>
          client.query(`update receipt_extraction set expense_id = $2 where id = $1`, [
            ids.capture,
            ids.other,
          ]),
        ),
    );
    expect(rejoined?.constraint).toBe('receipt_join');
  });
});

// ---------------------------------------------------------------------------------------------------------
// The photograph's file
// ---------------------------------------------------------------------------------------------------------

describe('a receipt_file asset must be an image or PDF the context’s person uploaded', () => {
  const add = (client: pg.Client, asset: string): Promise<unknown> =>
    client.query(`insert into receipt_file (season_id, team_id, asset_id) values ($1, $2, $3)`, [
      season,
      hill,
      asset,
    ]);

  test('a file the person uploaded is taken; a file another person uploaded is refused receipt_file_asset', async () => {
    const results = await inContext(
      entering(leader),
      {
        prepare: async (client) => ({
          own: await addAsset(client, leader),
          theirs: await addAsset(client, helper),
        }),
      },
      async (client, ids) => ({
        own: await refusalOf(client, () => add(client, ids.own)),
        theirs: await refusalOf(client, () => add(client, ids.theirs)),
      }),
    );
    expect(results.own).toBeNull();
    expect(results.theirs?.constraint).toBe('receipt_file_asset');
  });

  test('a PDF the person uploaded is taken', async () => {
    const refusal = await inContext(
      entering(leader),
      {
        prepare: async (client) => {
          const { rows } = await client.query<{ id: string }>(
            `insert into media_asset (kind, content_type, hash, byte_size, state, uploaded_by)
             values ('pdf', 'application/pdf', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 1, 'ready', $1)
             returning id::text as id`,
            [leader],
          );
          return { pdf: rows[0]?.id ?? '' };
        },
      },
      (client, ids) => refusalOf(client, () => add(client, ids.pdf)),
    );
    expect(refusal).toBeNull();
  });
});

describe('an expense has at most six photographs (full)', () => {
  test('the sixth is taken, the seventh is refused receipt_file_count', async () => {
    const results = await inContext(
      entering(leader),
      {
        prepare: async (client) => {
          const assets: string[] = [];
          for (let each = 0; each < 7; each += 1) assets.push(await addAsset(client, leader));
          return { expense: await addExpense(client), assets };
        },
      },
      async (client, ids) => {
        const outcomes: (Refusal | null)[] = [];
        for (const asset of ids.assets) {
          outcomes.push(
            await refusalOf(client, () =>
              client.query(
                `insert into receipt_file (season_id, team_id, expense_id, asset_id) values ($1, $2, $3, $4)`,
                [season, hill, ids.expense, asset],
              ),
            ),
          );
        }
        return outcomes;
      },
    );
    expect(results.slice(0, 6)).toEqual([null, null, null, null, null, null]);
    expect(results[6]?.constraint).toBe('receipt_file_count');
  });
});

// ---------------------------------------------------------------------------------------------------------
// The capture's photograph
// ---------------------------------------------------------------------------------------------------------

describe('a capture’s photograph must be of its place and its capturer, and must join the same expense before the capture does', () => {
  const capture = (client: pg.Client, file: string, team: string): Promise<unknown> =>
    client.query(
      `insert into receipt_extraction (season_id, team_id, file_id, code_text) values ($1, $2, $3, 'example code text')`,
      [season, team, file],
    );

  test('a photograph of the capturer’s own and of the same place is taken', async () => {
    const refusal = await inContext(
      entering(leader),
      { prepare: async (client) => ({ file: await addFile(client) }) },
      (client, ids) => refusalOf(client, () => capture(client, ids.file, hill)),
    );
    expect(refusal).toBeNull();
  });

  test('a photograph of another place is refused receipt_place', async () => {
    const refusal = await inContext(
      { ...entering(leader), teams: [hill, north] },
      { prepare: async (client) => ({ file: await addFile(client) }) },
      (client, ids) => refusalOf(client, () => capture(client, ids.file, north)),
    );
    expect(refusal?.constraint).toBe('receipt_place');
  });

  test('a photograph another person made is refused receipt_place', async () => {
    const refusal = await inContext(
      entering(leader),
      { prepare: async (client) => ({ file: await addFile(client, { person: helper }) }) },
      (client, ids) => refusalOf(client, () => capture(client, ids.file, hill)),
    );
    expect(refusal?.constraint).toBe('receipt_place');
  });

  test('a capture joining an expense whose photograph has not joined it is refused; once the photograph has, it is taken', async () => {
    const join = (client: pg.Client, ids: { capture: string; expense: string }): Promise<unknown> =>
      client.query(`update receipt_extraction set expense_id = $2 where id = $1`, [
        ids.capture,
        ids.expense,
      ]);
    const before = await inContext(
      entering(leader),
      {
        prepare: async (client) => {
          const file = await addFile(client);
          return { capture: await addCapture(client, { file }), expense: await addExpense(client) };
        },
      },
      (client, ids) => refusalOf(client, () => join(client, ids)),
    );
    expect(before?.constraint).toBe('receipt_place');
    const after = await inContext(
      entering(leader),
      {
        prepare: async (client) => {
          const file = await addFile(client);
          return {
            file,
            capture: await addCapture(client, { file }),
            expense: await addExpense(client),
          };
        },
      },
      async (client, ids) => {
        await client.query(`update receipt_file set expense_id = $2 where id = $1`, [
          ids.file,
          ids.expense,
        ]);
        return refusalOf(client, () => join(client, ids));
      },
    );
    expect(after).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------
// The merchant of a register
// ---------------------------------------------------------------------------------------------------------

describe('joining a capture with a register and a merchant on revision 1 upserts register_merchant', () => {
  const join = (client: pg.Client, capture: string, expense: string): Promise<unknown> =>
    client.query(`update receipt_extraction set expense_id = $2 where id = $1`, [capture, expense]);
  const merchantsOf = async (client: pg.Client): Promise<string[]> => {
    const { rows } = await client.query<{ register: string; merchant: string }>(
      `select register, merchant from register_merchant where register like 'REGEX%' order by register`,
    );
    return rows.map((row) => `${row.register}=${row.merchant}`);
  };

  test('the merchant of the first revision is kept for the register, and a later join replaces it', async () => {
    const kept = await inContext(
      entering(leader),
      {
        prepare: async (client) => ({
          first: await addCapture(client, { register: 'REGEX1' }),
          second: await addCapture(client, { register: 'REGEX1' }),
          expenseOne: await addExpense(client, { merchant: 'Example Bakery' }),
          expenseTwo: await addExpense(client, { merchant: 'Example Market' }),
        }),
      },
      async (client, ids) => {
        await join(client, ids.first, ids.expenseOne);
        const afterFirst = await merchantsOf(client);
        await join(client, ids.second, ids.expenseTwo);
        return { afterFirst, afterSecond: await merchantsOf(client) };
      },
    );
    expect(kept.afterFirst).toEqual(['REGEX1=Example Bakery']);
    expect(kept.afterSecond).toEqual(['REGEX1=Example Market']);
  });

  test('a capture without a register keeps nothing', async () => {
    const kept = await inContext(
      entering(leader),
      {
        prepare: async (client) => ({
          capture: await addCapture(client, {}),
          expense: await addExpense(client),
        }),
      },
      async (client, ids) => {
        await join(client, ids.capture, ids.expense);
        return merchantsOf(client);
      },
    );
    expect(kept).toEqual([]);
  });

  test('a later revision does not decide the merchant: revision 1 does', async () => {
    const kept = await inContext(
      entering(leader),
      {
        prepare: async (client) => {
          const expense = await addExpense(client, { merchant: 'Example Bakery' });
          const category = await client.query<{ id: string }>(
            `select category_id::text as id from expense_revision where expense_id = $1`,
            [expense],
          );
          await client.query(
            `insert into expense_revision
               (expense_id, number, amount_minor, currency, spent_on, category_id, merchant, document, paid_from, written_by)
             values ($1, 2, 1000, 'MDL', '2026-07-10', $2, 'Example Market', 'invoice', 'own', $3)`,
            [expense, category.rows[0]?.id, leader],
          );
          return { capture: await addCapture(client, { register: 'REGEX2' }), expense };
        },
      },
      async (client, ids) => {
        await join(client, ids.capture, ids.expense);
        return merchantsOf(client);
      },
    );
    expect(kept).toEqual(['REGEX2=Example Bakery']);
  });
});
