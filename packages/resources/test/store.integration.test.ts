/**
 * Acceptance tests 8, 10 and 17 of docs/slices/P1-08.md, part 1 (decisions 11, 17 and 19): creating,
 * updating and moving a resource through the store, as `app_rw` inside a context made for
 * `content.manage` for the organisation; and the support letter of docs/slices/P1-07.md (ruling 19), which the
 * store treats as the other kinds. The truth of each row and audit entry is read by the superuser.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { ResourceError } from '../src/errors.ts';
import { createResource, listResources, moveResource, updateResource } from '../src/store.ts';

type Input = Parameters<typeof createResource>[1];

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';

/** The columns of `resource`: an audit entry names some of them and nothing else (P-150). */
const RESOURCE_COLUMNS = [
  'id',
  'kind',
  'title',
  'description',
  'position',
  'version',
  'created_at',
  'updated_at',
  'published_at',
];

let database: MigratedDatabase;
let person: string;

beforeAll(async () => {
  database = await migratedDatabase();
  person = await withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Ana', 'Example', 'staff') returning id`,
    );
    return rowOf(result.rows).id;
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------

function rowOf<R>(rows: R[]): R {
  const [row] = rows;
  if (row === undefined) throw new Error('no row');
  return row;
}

/** A context made for `content.manage` held for the whole organisation (decision 14). */
function contentManager(): Context {
  return {
    actor: {
      person,
      purpose: 'content.manage',
      permissions: ['content.manage'],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

function asManager<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client) => withContext(client, contentManager(), work));
}

function inputOf(kind: Input['kind'], en: string): Input {
  return {
    kind,
    title: { en, ro: 'Oaia pierdută' },
    description: { en: 'A lesson for the first morning.' },
  };
}

async function rejectionOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (error) {
    return error;
  }
  throw new Error('the work was not refused');
}

/** The code of the store's refusal of `work`; throws when the refusal is not a ResourceError. */
async function storeRefusalOf(work: Promise<unknown>): Promise<string> {
  const error = await rejectionOf(work);
  if (!(error instanceof ResourceError)) throw new Error('the refusal is not a ResourceError');
  return error.code;
}

interface ResourceRow {
  kind: string;
  title: Record<string, string>;
  description: Record<string, string> | null;
  position: number;
  version: number;
  published: boolean;
}

async function rowOfResource(id: string): Promise<ResourceRow> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<ResourceRow>(
      `select kind, title, description, position, version, published_at is not null as published
         from resource where id = $1`,
      [id],
    );
    return rowOf(result.rows);
  });
}

/** The highest place in `kind`, 0 when the kind is empty. */
async function lastPlace(kind: string): Promise<number> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ last: number }>(
      `select coalesce(max(position), 0)::int as last from resource where kind = $1`,
      [kind],
    );
    return rowOf(result.rows).last;
  });
}

interface AuditRow {
  action: string;
  fields: string[];
  actor_person: string | null;
}

async function auditOf(id: string): Promise<AuditRow[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<AuditRow>(
      `select action, fields, actor_person from audit_event
        where entity_id = $1 and action like 'resource.%' order by id`,
      [id],
    );
    return result.rows;
  });
}

/** Places within one kind held by more than one resource. */
async function sharedPlaces(): Promise<{ kind: string; position: number }[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ kind: string; position: number }>(
      `select kind, position from resource group by kind, position having count(*) > 1`,
    );
    return result.rows;
  });
}

/** The place and version of every resource of a kind other than `kind`. */
async function placesBeside(
  kind: string,
): Promise<{ id: string; position: number; version: number }[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string; position: number; version: number }>(
      `select id, position, version from resource where kind <> $1 order by id`,
      [kind],
    );
    return result.rows;
  });
}

// ---------------------------------------------------------------------------------------------------------
// Test 8
// ---------------------------------------------------------------------------------------------------------

describe('test 8: createResource', () => {
  test(
    'writes an unpublished resource last in its kind and one audit entry naming fields, no value',
    async () => {
      const before = await lastPlace('lesson');
      const first = await asManager((client) =>
        createResource(client, inputOf('lesson', 'The lost sheep')),
      );
      const second = await asManager((client) =>
        createResource(client, inputOf('lesson', 'The good shepherd')),
      );

      expect(first.position).toBe(before + 1);
      expect(second.position).toBe(before + 2);
      expect(first.publishedAt).toBeNull();
      expect(first.version).toBe(1);
      expect(first.kind).toBe('lesson');
      expect(first.title).toEqual({ en: 'The lost sheep', ro: 'Oaia pierdută' });
      expect(first.seasons).toEqual([]);
      expect(first.items).toEqual([]);

      expect(await rowOfResource(first.id)).toEqual({
        kind: 'lesson',
        title: { en: 'The lost sheep', ro: 'Oaia pierdută' },
        description: { en: 'A lesson for the first morning.' },
        position: before + 1,
        version: 1,
        published: false,
      });

      const entries = await auditOf(first.id);
      expect(entries.map((entry) => entry.action)).toEqual(['resource.create']);
      const entry = rowOf(entries);
      expect(entry.actor_person).toBe(person);
      expect(entry.fields).toEqual(expect.arrayContaining(['kind', 'title', 'description']));
      for (const field of entry.fields) expect(RESOURCE_COLUMNS).toContain(field);
      const written = entry.fields.join(',');
      for (const value of ['lesson', 'The lost sheep', 'Oaia', 'morning']) {
        expect(written).not.toContain(value);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'a resource of another kind starts at that kind’s last place',
    async () => {
      const before = await lastPlace('game');
      const game = await asManager((client) =>
        createResource(client, { kind: 'game', title: { en: 'Find the coin' }, description: null }),
      );
      expect(game.position).toBe(before + 1);
      expect(game.description).toBeNull();
      expect(await sharedPlaces()).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'app_rw cannot insert published_at or version',
    async () => {
      for (const [column, value] of [
        ['published_at', new Date()],
        ['version', 7],
      ] as const) {
        const error = await rejectionOf(
          withClient(database.urls.app, (client) =>
            client.query(
              `insert into resource (kind, title, position, ${column})
               values ('song', '{"en":"An example"}'::jsonb, 999, $1)`,
              [value],
            ),
          ),
        );
        expect([column, (error as { code?: unknown }).code]).toEqual([
          column,
          INSUFFICIENT_PRIVILEGE,
        ]);
      }
      expect(await lastPlace('song')).toBeLessThan(999);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// Test 10
// ---------------------------------------------------------------------------------------------------------

describe('test 10: updateResource', () => {
  test(
    'a stale expected is stale and changes nothing',
    async () => {
      const created = await asManager((client) =>
        createResource(client, inputOf('planning', 'The first week')),
      );
      const before = await rowOfResource(created.id);
      for (const expected of [created.version + 1, created.version - 1]) {
        const code = await storeRefusalOf(
          asManager((client) =>
            updateResource(client, {
              id: created.id,
              input: inputOf('planning', 'A changed title'),
              expected,
            }),
          ),
        );
        expect([expected, code]).toEqual([expected, 'stale']);
      }
      expect(await rowOfResource(created.id)).toEqual(before);
      expect((await auditOf(created.id)).map((entry) => entry.action)).toEqual(['resource.create']);
    },
    LONG_TIMEOUT,
  );

  test(
    'a right expected raises the version and writes one entry naming the changed field',
    async () => {
      const created = await asManager((client) =>
        createResource(client, inputOf('planning', 'The second week')),
      );
      const updated = await asManager((client) =>
        updateResource(client, {
          id: created.id,
          input: inputOf('planning', 'The second week, changed'),
          expected: created.version,
        }),
      );

      expect(updated.version).toBe(created.version + 1);
      expect(updated.title).toEqual({ en: 'The second week, changed', ro: 'Oaia pierdută' });
      expect(updated.position).toBe(created.position);
      const row = await rowOfResource(created.id);
      expect(row.version).toBe(created.version + 1);
      expect(row.title['en']).toBe('The second week, changed');
      expect(row.position).toBe(created.position);

      const entries = await auditOf(created.id);
      expect(entries.map((entry) => entry.action)).toEqual(['resource.create', 'resource.update']);
      const update = entries[1];
      expect(update?.actor_person).toBe(person);
      expect(update?.fields).toContain('title');
      for (const field of update?.fields ?? []) expect(RESOURCE_COLUMNS).toContain(field);
      expect((update?.fields ?? []).join(',')).not.toContain('second week');
    },
    LONG_TIMEOUT,
  );

  test(
    'a change of kind puts the resource last in its new kind',
    async () => {
      const created = await asManager((client) =>
        createResource(client, inputOf('planning', 'The third week')),
      );
      await asManager((client) =>
        createResource(client, {
          kind: 'song',
          title: { en: 'A morning song' },
          description: null,
        }),
      );
      const lastSong = await lastPlace('song');

      const moved = await asManager((client) =>
        updateResource(client, {
          id: created.id,
          input: inputOf('song', 'The third week'),
          expected: created.version,
        }),
      );

      expect(moved.kind).toBe('song');
      expect(moved.position).toBe(lastSong + 1);
      expect(moved.version).toBe(created.version + 1);
      const row = await rowOfResource(created.id);
      expect(row.kind).toBe('song');
      expect(row.position).toBe(lastSong + 1);
      expect(await sharedPlaces()).toEqual([]);
      const update = (await auditOf(created.id))[1];
      expect(update?.action).toBe('resource.update');
      expect(update?.fields).toEqual(expect.arrayContaining(['kind', 'position']));
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// Test 17
// ---------------------------------------------------------------------------------------------------------

describe('test 17: moveResource', () => {
  test(
    'swaps with the neighbour in its kind and raises both versions, nothing else touched',
    async () => {
      const a = await asManager((client) =>
        createResource(client, { kind: 'game', title: { en: 'Game A' }, description: null }),
      );
      const b = await asManager((client) =>
        createResource(client, { kind: 'game', title: { en: 'Game B' }, description: null }),
      );
      const c = await asManager((client) =>
        createResource(client, { kind: 'game', title: { en: 'Game C' }, description: null }),
      );
      const other = await asManager((client) =>
        createResource(client, { kind: 'lesson', title: { en: 'A lesson' }, description: null }),
      );
      const otherBefore = await rowOfResource(other.id);

      const moved = await asManager((client) =>
        moveResource(client, { id: c.id, direction: 'up', expected: c.version }),
      );

      expect(moved.position).toBe(b.position);
      expect(moved.version).toBe(c.version + 1);
      const rowB = await rowOfResource(b.id);
      const rowC = await rowOfResource(c.id);
      expect(rowC.position).toBe(b.position);
      expect(rowB.position).toBe(c.position);
      expect(rowC.version).toBe(c.version + 1);
      expect(rowB.version).toBe(b.version + 1);
      expect(await rowOfResource(a.id)).toMatchObject({ position: a.position, version: a.version });
      expect(await rowOfResource(other.id)).toEqual(otherBefore);
      expect(await sharedPlaces()).toEqual([]);
      const entries = await auditOf(c.id);
      expect(entries.map((entry) => entry.action)).toContain('resource.move');
      expect(entries.find((entry) => entry.action === 'resource.move')?.fields).toContain(
        'position',
      );

      // Down again: the two places come back.
      const back = await asManager((client) =>
        moveResource(client, { id: c.id, direction: 'down', expected: c.version + 1 }),
      );
      expect(back.position).toBe(c.position);
      expect((await rowOfResource(b.id)).position).toBe(b.position);
      expect((await rowOfResource(b.id)).version).toBe(b.version + 2);
      expect(await sharedPlaces()).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'at the first place up, or the last place down, nothing changes',
    async () => {
      const first = await withClient(database.urls.admin, async (client) => {
        const result = await client.query<{ id: string }>(
          `select id from resource where kind = 'game' order by position limit 1`,
        );
        return rowOf(result.rows).id;
      });
      const last = await asManager((client) =>
        createResource(client, { kind: 'game', title: { en: 'Game last' }, description: null }),
      );

      for (const [id, direction] of [
        [first, 'up'],
        [last.id, 'down'],
      ] as const) {
        const before = await rowOfResource(id);
        const entriesBefore = await auditOf(id);
        const result = await asManager((client) =>
          moveResource(client, { id, direction, expected: before.version }),
        );
        expect([direction, result.position, result.version]).toEqual([
          direction,
          before.position,
          before.version,
        ]);
        expect(await rowOfResource(id)).toEqual(before);
        expect(await auditOf(id)).toEqual(entriesBefore);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'the neighbour is the next resource of the kind even across a gap left by a change of kind',
    async () => {
      const d = await asManager((client) =>
        createResource(client, { kind: 'planning', title: { en: 'Plan D' }, description: null }),
      );
      const e = await asManager((client) =>
        createResource(client, { kind: 'planning', title: { en: 'Plan E' }, description: null }),
      );
      const f = await asManager((client) =>
        createResource(client, { kind: 'planning', title: { en: 'Plan F' }, description: null }),
      );
      await asManager((client) =>
        updateResource(client, {
          id: e.id,
          input: { kind: 'lesson', title: { en: 'Plan E' }, description: null },
          expected: e.version,
        }),
      );

      await asManager((client) =>
        moveResource(client, { id: f.id, direction: 'up', expected: f.version }),
      );

      expect((await rowOfResource(f.id)).position).toBe(d.position);
      expect((await rowOfResource(d.id)).position).toBe(f.position);
      expect(await sharedPlaces()).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a stale expected is stale and moves nothing',
    async () => {
      const g = await asManager((client) =>
        createResource(client, { kind: 'lesson', title: { en: 'Lesson G' }, description: null }),
      );
      const h = await asManager((client) =>
        createResource(client, { kind: 'lesson', title: { en: 'Lesson H' }, description: null }),
      );
      const code = await storeRefusalOf(
        asManager((client) =>
          moveResource(client, { id: h.id, direction: 'up', expected: h.version + 1 }),
        ),
      );
      expect(code).toBe('stale');
      expect(await rowOfResource(h.id)).toMatchObject({ position: h.position, version: h.version });
      expect(await rowOfResource(g.id)).toMatchObject({ position: g.position, version: g.version });
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The support letter (docs/slices/P1-07.md, ruling 19)
// ---------------------------------------------------------------------------------------------------------

describe('P1-07, ruling 19: a support letter in the store', () => {
  const letter = (en: string): Input => ({
    kind: 'support_letter',
    title: { en },
    description: null,
  });

  test(
    'is created last in its own kind, unpublished, and listed after the other kinds',
    async () => {
      expect(await lastPlace('support_letter')).toBe(0);
      const first = await asManager((client) => createResource(client, letter('Letter A')));
      const second = await asManager((client) => createResource(client, letter('Letter B')));
      const game = await asManager((client) =>
        createResource(client, { kind: 'game', title: { en: 'Game after' }, description: null }),
      );

      expect([first.kind, first.position, first.publishedAt]).toEqual(['support_letter', 1, null]);
      expect(second.position).toBe(2);
      expect((await rowOfResource(first.id)).kind).toBe('support_letter');

      const all = await asManager((client) => listResources(client));
      expect(all.slice(-2).map((resource) => resource.id)).toEqual([first.id, second.id]);
      expect(all.map((resource) => resource.id)).toContain(game.id);
      const letters = await asManager((client) =>
        listResources(client, { kind: 'support_letter' }),
      );
      expect(letters.map((resource) => resource.id)).toEqual([first.id, second.id]);
    },
    LONG_TIMEOUT,
  );

  test(
    'moves among the letters only',
    async () => {
      const above = await asManager((client) => createResource(client, letter('Letter C')));
      const below = await asManager((client) => createResource(client, letter('Letter D')));
      const others = await placesBeside('support_letter');

      const moved = await asManager((client) =>
        moveResource(client, { id: below.id, direction: 'up', expected: below.version }),
      );

      expect(moved.position).toBe(above.position);
      expect((await rowOfResource(above.id)).position).toBe(below.position);
      expect(await placesBeside('support_letter')).toEqual(others);
      expect(others.length).toBeGreaterThan(0);
      expect(await sharedPlaces()).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a planning document made a support letter goes last among the letters',
    async () => {
      const plan = await asManager((client) =>
        createResource(client, inputOf('planning', 'A letter filed as a plan')),
      );
      const last = await lastPlace('support_letter');

      const changed = await asManager((client) =>
        updateResource(client, {
          id: plan.id,
          input: letter('A letter filed as a letter'),
          expected: plan.version,
        }),
      );

      expect(changed.kind).toBe('support_letter');
      expect(changed.position).toBe(last + 1);
      expect(await rowOfResource(plan.id)).toMatchObject({
        kind: 'support_letter',
        position: last + 1,
      });
      expect(await sharedPlaces()).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});
