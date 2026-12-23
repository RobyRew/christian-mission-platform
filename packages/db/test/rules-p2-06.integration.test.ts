/**
 * Rules of P2-06 (docs/hardening.md, "The rules their builders named", "P2-06 — checklists and the
 * acknowledgement of the rules") that the database holds: the policies and guards of `checklist_state` and
 * `rules_ack`, `rules_revision()` and `checklist_person_open` (0037, 0071). The seed gives the season
 * summer-camps-2027 (registration open) and summer-camps-2025 (archived), the published Rules page with its
 * checklist items, and sent applications of people who ticked items. Rows that stay are written as the
 * superuser outside any context; each question is asked as `app_rw` in a context made by hand, and every
 * statement that writes is rolled back. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;
const ROW_SECURITY = '42501';

// The people, the seasons and the Rules page of the seed (packages/db/src/seed).
const ANA = '5eed0001-0000-4000-8000-000000000001';
const LUCIA = '5eed0001-0000-4000-8000-000000000005';
const ELENA = '5eed0001-0000-4000-8000-000000000008';
const SOFIA = '5eed0001-0000-4000-8000-00000000000a';
const OPEN_SEASON = '5eed0002-0000-4000-8000-000000000001';
const ARCHIVED_SEASON = '5eed0002-0000-4000-8000-000000000002';
const RULES_REVISION = '5eed0005-0000-4000-8000-000000000004';
const HOME_REVISION = '5eed0005-0000-4000-8000-000000000001';

// Items of the seed's Rules page: packing and preparation cards are checklists, a `do` card is conduct.
const BRING_ITEM = 'iseedbr0002';
const NOTE_ITEM = 'iseednt0002';
const CONDUCT_ITEM = 'iseeddo0001';
const UNKNOWN_ITEM = 'izzzzzzzzzz';

let database: MigratedDatabase;
let app: pg.Pool;
/** A person with no application at all, who ticked an item and acknowledged the rules. */
let stranger: string;

type Answer =
  | { rows: number; first?: Record<string, unknown> | undefined }
  | { code: string | undefined; constraint: string | undefined };

async function adminRows<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

async function admin(text: string, values: unknown[] = []): Promise<void> {
  await withClient(database.urls.admin, (client) => client.query(text, values));
}

/** A context of `person` made for `purpose`, holding `permissions` for the organisation. */
function made(
  person: string,
  purpose: string | undefined,
  permissions: readonly string[],
  seasons: string[] = [],
): Context {
  return { actor: { person, purpose, permissions, regions: [], seasons, teams: [] } };
}

/** A person's context made for the checklists, reaching the seasons named. */
function ticking(person: string, seasons: string[]): Context {
  return made(person, 'checklists.use', [], seasons);
}

/** A staff context made for reading applications, reaching the seasons named. */
function reading(seasons: string[]): Context {
  return made(ANA, 'applications.read', [], seasons);
}

async function answerOf(
  work: () => Promise<{ rowCount: number | null; rows: Record<string, unknown>[] }>,
): Promise<Answer> {
  try {
    const result = await work();
    return { rows: result.rowCount ?? 0, first: result.rows[0] };
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

/** A statement of `app_rw` in `context`, rolled back whatever it answered. */
async function tryAsApp(context: Context, text: string, values: unknown[] = []): Promise<Answer> {
  const marker = new Error('roll back');
  let answer: Answer = { rows: -1 };
  await withContext(app, context, async (client) => {
    answer = await answerOf(() => client.query(text, values));
    throw marker;
  }).catch((error: unknown) => {
    if (error !== marker) throw error;
  });
  return answer;
}

/** The rows a read of `app_rw` gives in `context`. */
async function readAsApp<T>(context: Context, text: string, values: unknown[] = []): Promise<T[]> {
  return withContext(
    app,
    context,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

/** A statement of the superuser inside a context, rolled back whatever it answered. */
async function tryAsOwner(context: Context, text: string, values: unknown[] = []): Promise<Answer> {
  const marker = new Error('roll back');
  let answer: Answer = { rows: -1 };
  await withClient(database.urls.admin, async (client) => {
    await withContext(client, context, async (inner) => {
      answer = await answerOf(() => inner.query(text, values));
      throw marker;
    }).catch((error: unknown) => {
      if (error !== marker) throw error;
    });
  });
  return answer;
}

const INSERT_TICK = 'insert into checklist_state (season_id, item_key) values ($1, $2)';
const INSERT_ACK = 'insert into rules_ack (revision_id) values ($1)';

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 2);
  const [made1] = await adminRows<{ id: string }>(
    `insert into person (given_name, family_name, source) values ('Ilie', 'Example', 'staff')
     returning id::text as id`,
  );
  if (made1 === undefined) throw new Error('The person was not made');
  stranger = made1.id;
  // Outside every context the guards leave rows alone, as the seed writes them: a tick of an archived
  // season, and a tick and an acknowledgement of a person with a draft and of one with no application.
  await admin(
    `insert into checklist_state (person_id, season_id, item_key) values
       ($1, $2, 'iseedbr0001'), ($3, $4, 'iseedbr0003'), ($5, $4, 'iseedbr0003')`,
    [ELENA, ARCHIVED_SEASON, LUCIA, OPEN_SEASON, stranger],
  );
  await admin(`insert into rules_ack (person_id, revision_id) values ($1, $3), ($2, $3)`, [
    LUCIA,
    stranger,
    RULES_REVISION,
  ]);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('a tick needs a context made for checklists.use that reaches the season, and only its person', () => {
  test('the person ticks in a season their context reaches, and refused ones do not', async () => {
    const allowed = await tryAsApp(ticking(ELENA, [OPEN_SEASON]), INSERT_TICK, [
      OPEN_SEASON,
      NOTE_ITEM,
    ]);
    expect(allowed).toMatchObject({ rows: 1 });
    // The same call from a context made for no permission, or one that reaches another season only.
    const noPurpose = await tryAsApp(made(ELENA, undefined, [], [OPEN_SEASON]), INSERT_TICK, [
      OPEN_SEASON,
      NOTE_ITEM,
    ]);
    expect(noPurpose).toEqual({ code: ROW_SECURITY, constraint: undefined });
    const otherSeason = await tryAsApp(ticking(ELENA, [ARCHIVED_SEASON]), INSERT_TICK, [
      OPEN_SEASON,
      NOTE_ITEM,
    ]);
    expect(otherSeason).toEqual({ code: ROW_SECURITY, constraint: undefined });
  });

  test('a tick is written for the context person alone and cleared by them alone', async () => {
    const forOther = await tryAsApp(
      ticking(ELENA, [OPEN_SEASON]),
      'insert into checklist_state (person_id, season_id, item_key) values ($1, $2, $3)',
      [SOFIA, OPEN_SEASON, NOTE_ITEM],
    );
    expect(forOther).toMatchObject({ code: ROW_SECURITY });
    const clear = 'delete from checklist_state where season_id = $1 and item_key = $2';
    // Sofia and Elena both ticked iseedbr0001 of the open season: each clears only their own row.
    const clears = await tryAsApp(ticking(ELENA, [OPEN_SEASON]), clear, [
      OPEN_SEASON,
      'iseedbr0001',
    ]);
    expect(clears).toMatchObject({ rows: 1 });
    const seen = await readAsApp<{ person_id: string }>(
      ticking(ELENA, [OPEN_SEASON]),
      'select person_id::text from checklist_state',
    );
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen.map((row) => row.person_id))).toEqual(new Set([ELENA]));
    // A context that does not reach the season clears and reads nothing.
    const none = await tryAsApp(ticking(ELENA, [ARCHIVED_SEASON]), clear, [
      OPEN_SEASON,
      'iseedbr0001',
    ]);
    expect(none).toMatchObject({ rows: 0 });
  });
});

describe('a tick names an item of the current rules, and an archived season never changes', () => {
  test('an item of a conduct card, or none at all, is refused; packing and preparation pass', async () => {
    const context = ticking(ELENA, [OPEN_SEASON]);
    for (const item of [CONDUCT_ITEM, UNKNOWN_ITEM]) {
      const refused = await tryAsApp(context, INSERT_TICK, [OPEN_SEASON, item]);
      expect(refused).toEqual({ code: '23514', constraint: 'checklist_state_item' });
    }
    for (const item of [BRING_ITEM, NOTE_ITEM]) {
      expect(await tryAsApp(context, INSERT_TICK, [OPEN_SEASON, item])).toMatchObject({ rows: 1 });
    }
  });

  test('the item is checked for a context holding the permission for the organisation too', async () => {
    const context = made(ELENA, 'checklists.use', ['checklists.use']);
    const refused = await tryAsApp(context, INSERT_TICK, [OPEN_SEASON, UNKNOWN_ITEM]);
    expect(refused).toEqual({ code: '23514', constraint: 'checklist_state_item' });
    expect(await tryAsApp(context, INSERT_TICK, [OPEN_SEASON, BRING_ITEM])).toMatchObject({
      rows: 1,
    });
  });

  test('a tick is neither added nor cleared in an archived season', async () => {
    const context = ticking(ELENA, [ARCHIVED_SEASON, OPEN_SEASON]);
    const added = await tryAsApp(context, INSERT_TICK, [ARCHIVED_SEASON, BRING_ITEM]);
    expect(added).toEqual({ code: '23514', constraint: 'checklist_state_archived' });
    const cleared = await tryAsApp(
      context,
      'delete from checklist_state where season_id = $1 and item_key = $2',
      [ARCHIVED_SEASON, 'iseedbr0001'],
    );
    expect(cleared).toEqual({ code: '23514', constraint: 'checklist_state_archived' });
    // The control: the open season clears and ticks for the same context.
    expect(await tryAsApp(context, INSERT_TICK, [OPEN_SEASON, BRING_ITEM])).toMatchObject({
      rows: 1,
    });
  });
});

describe('a checklist_state row is only inserted or deleted', () => {
  test('an update is refused with or without a context', async () => {
    const update = `update checklist_state set checked_at = now() where person_id = $1 and season_id = $2`;
    const inContext = await tryAsOwner(ticking(SOFIA, [OPEN_SEASON]), update, [SOFIA, OPEN_SEASON]);
    expect(inContext).toEqual({ code: '23514', constraint: 'checklist_state_guard' });
    const bare = await withClient(database.urls.admin, (client) =>
      answerOf(() => client.query(update, [SOFIA, OPEN_SEASON])),
    );
    expect(bare).toEqual({ code: '23514', constraint: 'checklist_state_guard' });
    // The control: the same owner deletes the row without a context.
    const removed = await withClient(database.urls.admin, (client) =>
      answerOf(async () => {
        await client.query('begin');
        try {
          return await client.query(
            'delete from checklist_state where person_id = $1 and season_id = $2 and item_key = $3',
            [LUCIA, OPEN_SEASON, 'iseedbr0003'],
          );
        } finally {
          await client.query('rollback');
        }
      }),
    );
    expect(removed).toMatchObject({ rows: 1 });
  });
});

describe('an acknowledgement names the current rules, once a revision, and is kept', () => {
  test('only rules_revision() is acknowledged, and a second time is refused', async () => {
    const current = await tryAsApp(ticking(ELENA, [OPEN_SEASON]), INSERT_ACK, [RULES_REVISION]);
    expect(current).toMatchObject({ rows: 1 });
    const other = await tryAsApp(ticking(ELENA, [OPEN_SEASON]), INSERT_ACK, [HOME_REVISION]);
    expect(other).toEqual({ code: '23514', constraint: 'rules_ack_current' });
    const twice = await tryAsApp(ticking(SOFIA, [OPEN_SEASON]), INSERT_ACK, [RULES_REVISION]);
    expect(twice).toEqual({ code: '23505', constraint: 'rules_ack_once' });
  });

  test('an acknowledgement is neither updated nor deleted, but retention removes it', async () => {
    const context = ticking(SOFIA, [OPEN_SEASON]);
    const update = `update rules_ack set acknowledged_at = now() where person_id = $1`;
    const remove = `delete from rules_ack where person_id = $1`;
    expect(await tryAsOwner(context, update, [SOFIA])).toEqual({
      code: '23514',
      constraint: 'rules_ack_guard',
    });
    expect(await tryAsOwner(context, remove, [SOFIA])).toEqual({
      code: '23514',
      constraint: 'rules_ack_guard',
    });
    expect(await tryAsOwner({ system: 'retention' }, remove, [SOFIA])).toMatchObject({ rows: 1 });
  });

  test('text_ref is page:rules@ and the revision id', async () => {
    const rows = await adminRows<{ revision_id: string; text_ref: string }>(
      'select revision_id::text, text_ref from rules_ack',
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.text_ref).toBe(`page:rules@${row.revision_id}`);
  });
});

describe('staff read the ticks and acknowledgements of people with a sent application in reach', () => {
  const ticksOf = (context: Context) =>
    readAsApp<{ person_id: string }>(
      context,
      'select distinct person_id::text from checklist_state',
    );
  const acksOf = (context: Context) =>
    readAsApp<{ person_id: string }>(context, 'select distinct person_id::text from rules_ack');

  test('the ticks of sent applications of the season, never of a draft or of no application', async () => {
    const people = (await ticksOf(reading([OPEN_SEASON]))).map((row) => row.person_id);
    expect(people).toContain(SOFIA);
    expect(people).not.toContain(LUCIA);
    expect(people).not.toContain(stranger);
    // A context that reaches another season, and one made for no permission, read none of them.
    expect(await ticksOf(reading([ARCHIVED_SEASON]))).toEqual([]);
    expect(await ticksOf(made(ANA, undefined, [], [OPEN_SEASON]))).toEqual([]);
  });

  test('the acknowledgements of sent applications of the season, never of a draft or of no application', async () => {
    const people = (await acksOf(reading([OPEN_SEASON]))).map((row) => row.person_id);
    expect(people).toContain(SOFIA);
    expect(people).not.toContain(LUCIA);
    expect(people).not.toContain(stranger);
  });

  test('checklist_person_open is true for a sent application in reach and false for a draft', async () => {
    const open = (person: string, season: string) =>
      readAsApp<{ open: boolean }>(
        reading([OPEN_SEASON]),
        'select checklist_person_open($1, $2) as open',
        [person, season],
      );
    expect(await open(SOFIA, OPEN_SEASON)).toEqual([{ open: true }]);
    expect(await open(LUCIA, OPEN_SEASON)).toEqual([{ open: false }]);
    expect(await open(SOFIA, ARCHIVED_SEASON)).toEqual([{ open: false }]);
  });
});

describe('rules_revision() is the published revision of the Rules page with the highest number', () => {
  test('a later published revision wins over an earlier one and over a draft', async () => {
    await withClient(database.urls.admin, async (client) => {
      await client.query('begin');
      try {
        const [page] = (
          await client.query<{ id: string }>(`select id::text from page where key = 'rules'`)
        ).rows;
        if (page === undefined) throw new Error('The seed has no Rules page');
        const insert = `insert into page_revision (page_id, number, status, blocks, created_by, published_at, published_by)
                        values ($1, $2, $3, $4::jsonb, $5, $6, $7) returning id::text as id`;
        const [later] = (
          await client.query<{ id: string }>(insert, [
            page.id,
            2,
            'published',
            '[]',
            ANA,
            new Date(),
            ANA,
          ])
        ).rows;
        await client.query(insert, [page.id, 3, 'draft', '[]', ANA, null, null]);
        const current = (await client.query<{ id: string }>('select rules_revision()::text as id'))
          .rows[0];
        expect(later).toBeDefined();
        expect(current?.id).toBe(later?.id);
        // The public page draws the same revision.
        const shown = (
          await client.query<{ blocks: unknown }>(
            `select blocks from page_public where key = 'rules'`,
          )
        ).rows[0];
        expect(shown?.blocks).toEqual([]);
      } finally {
        await client.query('rollback');
      }
    });
    // The control: before that, the seed's one published revision is the current one.
    const [before] = await adminRows<{ id: string }>('select rules_revision()::text as id');
    expect(before?.id).toBe(RULES_REVISION);
  });
});
