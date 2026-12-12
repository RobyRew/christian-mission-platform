import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { TABLE_CLASSES } from '../../db/src/classes.ts';
import { migratedDatabase, type MigratedDatabase } from '../../db/test/support/database.ts';
import type { Definition, FormKind } from '../src/definition.ts';
import {
  currentPublished,
  discardDraft,
  getDefinition,
  listVersions,
  openDraft,
  publishDraft,
  saveDraft,
} from '../src/store.ts';
import {
  asApp,
  at,
  countRows,
  definitionOf,
  expectFormError,
  inTransaction,
  insertRaw,
  longText,
  optionKey,
  questionKey,
  refusal,
  rejectionOf,
  rowOf,
  seedPerson,
  seedSeason,
  shortText,
  singleChoice,
  sql,
  text,
} from './support/store.ts';

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_VIOLATION = '23514';
const NOT_NULL_VIOLATION = '23502';
const FOREIGN_KEY_VIOLATION = '23503';
const UNIQUE_VIOLATION = '23505';
// What `raise exception` gives without a code of its own.
const RAISED = 'P0001';
/** What PostgreSQL answers to a truncate of a table that another table's foreign key points to. */
const REFERENCED = '0A000';

let database: MigratedDatabase;
let person: string;
let otherPerson: string;

beforeAll(async () => {
  database = await migratedDatabase();
  person = await seedPerson(database);
  otherPerson = await seedPerson(database);
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

const EMPTY = '{"questions":[]}';

const sample = (): Definition =>
  definitionOf(
    shortText(1, { required: true }),
    singleChoice(2, { class: 'C3' }),
    longText(3, { hint: text('A hint', { ro: 'Un indiciu' }) }),
  );

/** A draft of the season and kind holding `definition`, published: the one published version it makes. */
async function publishVersion(
  seasonId: string,
  definition: Definition,
  kind: FormKind = 'application',
) {
  return asApp(database, async (client) => {
    const draft = await openDraft(client, { seasonId, kind, personId: person });
    await saveDraft(client, { id: draft.id, definition });
    return publishDraft(client, { id: draft.id, personId: person });
  });
}

describe('openDraft (33, 34)', () => {
  test('33: makes version 1 with no questions on a season without a definition', async () => {
    const seasonId = await seedSeason(database);
    const draft = await asApp(database, (client) =>
      openDraft(client, { seasonId, kind: 'application', personId: person }),
    );
    expect(draft).toMatchObject({
      seasonId,
      kind: 'application',
      version: 1,
      status: 'draft',
      createdBy: person,
      publishedAt: null,
      publishedBy: null,
    });
    expect(draft.definition).toEqual({ questions: [] });
    expect(draft.createdAt).toBeInstanceOf(Date);
    expect(draft.updatedAt).toBeInstanceOf(Date);
  });

  test('33: after publishing, makes version 2 holding version 1`s questions with the same keys', async () => {
    const seasonId = await seedSeason(database);
    const published = await publishVersion(seasonId, sample());
    expect(published.version).toBe(1);
    const next = await asApp(database, (client) =>
      openDraft(client, { seasonId, kind: 'application', personId: otherPerson }),
    );
    expect(next.id).not.toBe(published.id);
    expect(next.version).toBe(2);
    expect(next.status).toBe('draft');
    expect(next.createdBy).toBe(otherPerson);
    expect(next.definition).toEqual(sample());
    expect(next.definition.questions.map((question) => question.key)).toEqual([
      questionKey(1),
      questionKey(2),
      questionKey(3),
    ]);
    expect(next.definition.questions).toHaveLength(3);
    expect(at(next.definition.questions, 1)).toMatchObject({
      class: 'C3',
      options: [{ key: optionKey(1) }, { key: optionKey(2) }, { key: optionKey(3) }],
    });
  });

  test('33: versions count per kind: another kind starts at 1', async () => {
    const seasonId = await seedSeason(database);
    await publishVersion(seasonId, sample());
    const survey = await asApp(database, (client) =>
      openDraft(client, { seasonId, kind: 'survey', personId: person }),
    );
    expect(survey.version).toBe(1);
    expect(survey.definition).toEqual({ questions: [] });
  });

  test('34: a second openDraft returns the same draft', async () => {
    const seasonId = await seedSeason(database);
    const first = await asApp(database, (client) =>
      openDraft(client, { seasonId, kind: 'application', personId: person }),
    );
    const second = await asApp(database, (client) =>
      openDraft(client, { seasonId, kind: 'application', personId: otherPerson }),
    );
    expect(second).toEqual(first);
    expect(await countRows(database, seasonId)).toBe(1);
  });

  test('34: openDraft calls at once on several connections give one draft', async () => {
    const seasonId = await seedSeason(database);
    const drafts = await Promise.all(
      Array.from({ length: 5 }, () =>
        asApp(database, (client) =>
          openDraft(client, { seasonId, kind: 'application', personId: person }),
        ),
      ),
    );
    expect(new Set(drafts.map((draft) => draft.id)).size).toBe(1);
    expect(new Set(drafts.map((draft) => draft.version))).toEqual(new Set([1]));
    expect(await countRows(database, seasonId)).toBe(1);
  });

  test('34: openDraft calls at once after a published version give one version 2', async () => {
    const seasonId = await seedSeason(database);
    await publishVersion(seasonId, sample());
    const drafts = await Promise.all(
      Array.from({ length: 4 }, () =>
        asApp(database, (client) =>
          openDraft(client, { seasonId, kind: 'application', personId: person }),
        ),
      ),
    );
    expect(new Set(drafts.map((draft) => draft.id)).size).toBe(1);
    expect(at(drafts, 0).version).toBe(2);
    expect(await countRows(database, seasonId)).toBe(2);
  });

  test('34: publishDraft calls at once on one draft publish it once and refuse the other', async () => {
    const seasonId = await seedSeason(database);
    const draft = await asApp(database, (client) =>
      openDraft(client, { seasonId, kind: 'application', personId: person }),
    );
    const outcomes = await Promise.allSettled(
      Array.from({ length: 3 }, () =>
        asApp(database, (client) => publishDraft(client, { id: draft.id, personId: person })),
      ),
    );
    const done = outcomes.filter((outcome) => outcome.status === 'fulfilled');
    const refused = outcomes.filter((outcome) => outcome.status === 'rejected');
    expect(done).toHaveLength(1);
    expect(refused).toHaveLength(2);
    for (const outcome of refused) expectFormError(outcome.reason, 'not-a-draft');
    expect(await countRows(database, seasonId)).toBe(1);
  });

  test('34: two drafts for one season and kind, inserted directly, are refused by the database', async () => {
    const seasonId = await seedSeason(database);
    await insertRaw(database, { seasonId, createdBy: person, version: 1 });
    const second = await refusal(
      database.urls.admin,
      sql(
        `insert into form_definition (season_id, kind, version, schema, created_by)
         values ($1, 'application', 2, $2::jsonb, $3)`,
        seasonId,
        EMPTY,
        person,
      ),
    );
    expect(second.code).toBe(UNIQUE_VIOLATION);
    expect(second.constraint).toBe('form_definition_one_draft');
  });

  test('34: a second row of one season, kind and version is refused', async () => {
    const seasonId = await seedSeason(database);
    await insertRaw(database, { seasonId, createdBy: person, version: 1, status: 'published' });
    const second = await refusal(
      database.urls.admin,
      sql(
        `insert into form_definition (season_id, kind, version, schema, created_by)
         values ($1, 'application', 1, $2::jsonb, $3)`,
        seasonId,
        EMPTY,
        person,
      ),
    );
    expect(second.code).toBe(UNIQUE_VIOLATION);
    expect(second.constraint).toBe('form_definition_version');
  });
});

describe('publishDraft, currentPublished, listVersions (35)', () => {
  test('sets published_at and published_by and turns the draft into the published version', async () => {
    const seasonId = await seedSeason(database);
    const draft = await asApp(database, (client) =>
      openDraft(client, { seasonId, kind: 'application', personId: person }),
    );
    await asApp(database, (client) => saveDraft(client, { id: draft.id, definition: sample() }));
    const before = Date.now();
    const published = await asApp(database, (client) =>
      publishDraft(client, { id: draft.id, personId: otherPerson }),
    );
    expect(published).toMatchObject({
      id: draft.id,
      version: 1,
      status: 'published',
      publishedBy: otherPerson,
      createdBy: person,
    });
    expect(published.publishedAt).toBeInstanceOf(Date);
    expect(published.definition).toEqual(sample());
    // The database's clock and this one are on one machine.
    expect(Math.abs((published.publishedAt?.getTime() ?? 0) - before)).toBeLessThan(60_000);
    const row = (await rowOf(database, draft.id)) as Record<string, unknown>;
    expect(row['status']).toBe('published');
    expect(row['published_by']).toBe(otherPerson);
    expect(row['published_at']).not.toBeNull();
    expect(row['updated_at']).toBe(row['published_at']);
  });

  test('publishes the questions the draft holds', async () => {
    const seasonId = await seedSeason(database);
    const published = await publishVersion(seasonId, definitionOf(shortText(5)));
    const read = await asApp(database, (client) => getDefinition(client, published.id));
    expect(read?.definition).toEqual(definitionOf(shortText(5)));
    expect(read?.status).toBe('published');
  });

  test('currentPublished returns the highest published version and never a draft', async () => {
    const seasonId = await seedSeason(database);
    expect(
      await asApp(database, (client) => currentPublished(client, seasonId, 'application')),
    ).toBeNull();

    await asApp(database, (client) =>
      openDraft(client, { seasonId, kind: 'application', personId: person }),
    );
    expect(
      await asApp(database, (client) => currentPublished(client, seasonId, 'application')),
    ).toBeNull();

    // The draft above becomes version 1; version 2 is made from it.
    const first = await asApp(database, async (client) => {
      const draft = await openDraft(client, { seasonId, kind: 'application', personId: person });
      await saveDraft(client, { id: draft.id, definition: definitionOf(shortText(1)) });
      return publishDraft(client, { id: draft.id, personId: person });
    });
    const second = await publishVersion(seasonId, definitionOf(shortText(1), shortText(2)));
    expect(first.version).toBe(1);
    expect(second.version).toBe(2);

    const third = await asApp(database, (client) =>
      openDraft(client, { seasonId, kind: 'application', personId: person }),
    );
    expect(third.version).toBe(3);
    const current = await asApp(database, (client) =>
      currentPublished(client, seasonId, 'application'),
    );
    expect(current?.id).toBe(second.id);
    expect(current?.version).toBe(2);
    expect(current?.status).toBe('published');
    expect(current?.definition).toEqual(definitionOf(shortText(1), shortText(2)));
  });

  test('currentPublished is per season and per kind', async () => {
    const seasonId = await seedSeason(database);
    const otherSeason = await seedSeason(database);
    const published = await publishVersion(seasonId, sample());
    expect(
      await asApp(database, (client) => currentPublished(client, seasonId, 'survey')),
    ).toBeNull();
    expect(
      await asApp(database, (client) => currentPublished(client, otherSeason, 'application')),
    ).toBeNull();
    expect(
      (await asApp(database, (client) => currentPublished(client, seasonId, 'application')))?.id,
    ).toBe(published.id);
  });

  test('listVersions lists every row, highest version first', async () => {
    const seasonId = await seedSeason(database);
    const one = await publishVersion(seasonId, definitionOf(shortText(1)));
    const two = await publishVersion(seasonId, definitionOf(shortText(1), shortText(2)));
    const three = await asApp(database, (client) =>
      openDraft(client, { seasonId, kind: 'application', personId: person }),
    );
    await publishVersion(seasonId, sample(), 'survey');

    const versions = await asApp(database, (client) =>
      listVersions(client, seasonId, 'application'),
    );
    expect(versions.map((version) => version.version)).toEqual([3, 2, 1]);
    expect(versions.map((version) => version.id)).toEqual([three.id, two.id, one.id]);
    expect(versions.map((version) => version.status)).toEqual(['draft', 'published', 'published']);
    expect(at(versions, 0).publishedAt).toBeNull();
    expect(at(versions, 1).publishedAt).toBeInstanceOf(Date);
    expect(at(versions, 2).publishedAt).toBeInstanceOf(Date);
    expect(await asApp(database, (client) => listVersions(client, seasonId, 'travel'))).toEqual([]);
  });
});

describe('what the database holds fixed (36, 37)', () => {
  const PUBLISHED_SCHEMA = '{"questions":[]}';

  async function publishedRow(): Promise<{ id: string; seasonId: string }> {
    const seasonId = await seedSeason(database);
    const id = await insertRaw(database, {
      seasonId,
      createdBy: person,
      version: 1,
      status: 'published',
      schema: PUBLISHED_SCHEMA,
    });
    return { id, seasonId };
  }

  test.each(['app', 'migrator', 'admin'] as const)(
    '36: a published row cannot be updated through %s, and is as it was afterwards',
    async (role) => {
      const { id } = await publishedRow();
      const before = await rowOf(database, id);
      const refused = await refusal(
        database.urls[role],
        sql(`update form_definition set schema = '{"questions":[{}]}'::jsonb where id = $1`, id),
      );
      expect(refused.code).toBe(RAISED);
      expect(refused.message).toContain('form_definition');
      expect(await rowOf(database, id)).toEqual(before);
    },
  );

  test.each(['app', 'migrator', 'admin'] as const)(
    '36: a published row cannot be deleted through %s, and is as it was afterwards',
    async (role) => {
      const { id } = await publishedRow();
      const before = await rowOf(database, id);
      const refused = await refusal(
        database.urls[role],
        sql(`delete from form_definition where id = $1`, id),
      );
      expect(refused.code).toBe(RAISED);
      expect(await rowOf(database, id)).toEqual(before);
    },
  );

  test('36: a published row cannot be turned back into a draft through app_rw', async () => {
    const { id } = await publishedRow();
    const before = await rowOf(database, id);
    const refused = await refusal(
      database.urls.app,
      sql(
        `update form_definition set status = 'draft', published_at = null, published_by = null where id = $1`,
        id,
      ),
    );
    expect(refused.code).toBe(RAISED);
    expect(await rowOf(database, id)).toEqual(before);
  });

  test('36: the triggers also fire in a session that replays changes from elsewhere', async () => {
    const { id } = await publishedRow();
    const before = await rowOf(database, id);
    const replica = sql(`set session_replication_role = replica`);
    const update = await refusal(
      database.urls.admin,
      replica,
      sql(`update form_definition set schema = '{"questions":[{}]}'::jsonb where id = $1`, id),
    );
    expect(update.code).toBe(RAISED);
    const remove = await refusal(
      database.urls.admin,
      replica,
      sql(`delete from form_definition where id = $1`, id),
    );
    expect(remove.code).toBe(RAISED);
    // With `cascade`: since an application names the version it answers (docs/slices/P1-12.md), the
    // database itself refuses a plain truncate before any trigger is asked.
    const truncate = await refusal(
      database.urls.admin,
      replica,
      sql(`truncate form_definition cascade`),
    );
    expect(truncate.code).toBe(RAISED);
    expect(await rowOf(database, id)).toEqual(before);
  });

  test.each(['migrator', 'admin'] as const)('36: a truncate is refused for %s', async (role) => {
    const { id } = await publishedRow();
    const before = await rowOf(database, id);
    // A plain truncate is refused by the database for the table an application's row points to; with
    // `cascade` the trigger is what refuses it.
    const plain = await refusal(database.urls[role], sql(`truncate form_definition`));
    expect(plain.code).toBe(REFERENCED);
    const refused = await refusal(database.urls[role], sql(`truncate form_definition cascade`));
    expect(refused.code).toBe(RAISED);
    expect(refused.message).toContain('form_definition');
    expect(await rowOf(database, id)).toEqual(before);
  });

  test('36: a draft can be updated and deleted through app_rw', async () => {
    const seasonId = await seedSeason(database);
    const id = await insertRaw(database, { seasonId, createdBy: person });
    await inTransaction(database.urls.app, async (client) => {
      const updated = await client.query(
        `update form_definition set schema = $2::jsonb, updated_at = now() where id = $1`,
        [id, JSON.stringify(sample())],
      );
      expect(updated.rowCount).toBe(1);
    });
    const row = (await rowOf(database, id)) as { schema: unknown };
    expect(row.schema).toEqual(sample());
    await inTransaction(database.urls.app, async (client) => {
      const removed = await client.query(`delete from form_definition where id = $1`, [id]);
      expect(removed.rowCount).toBe(1);
    });
    expect(await rowOf(database, id)).toBeNull();
  });

  test('36: a draft can be updated and deleted through the superuser too', async () => {
    const seasonId = await seedSeason(database);
    const id = await insertRaw(database, { seasonId, createdBy: person });
    await withClient(database.urls.admin, async (client) => {
      const updated = await client.query(
        `update form_definition set schema = '{"questions":[]}'::jsonb, updated_at = now() where id = $1`,
        [id],
      );
      expect(updated.rowCount).toBe(1);
      const removed = await client.query(`delete from form_definition where id = $1`, [id]);
      expect(removed.rowCount).toBe(1);
    });
  });

  const IDENTITY_CHANGES: [string, string, () => unknown][] = [
    ['id', 'id = $2', () => randomUUID()],
    ['season_id', 'season_id = $2', () => 'SEASON'],
    ['kind', 'kind = $2', () => 'survey'],
    ['version', 'version = $2', () => 99],
    ['created_by', 'created_by = $2', () => 'PERSON'],
    ['created_at', `created_at = $2::timestamptz`, () => '2000-01-01T00:00:00Z'],
  ];

  test.each(IDENTITY_CHANGES)(
    '37: an update that changes the %s of a draft is refused for the superuser',
    async (_column, assignment, value) => {
      const seasonId = await seedSeason(database);
      const otherSeason = await seedSeason(database);
      const id = await insertRaw(database, { seasonId, createdBy: person });
      const before = await rowOf(database, id);
      const given = value();
      const parameter = given === 'SEASON' ? otherSeason : given === 'PERSON' ? otherPerson : given;
      const refused = await refusal(
        database.urls.admin,
        sql(`update form_definition set ${assignment} where id = $1`, id, parameter),
      );
      expect(refused.code).toBe(RAISED);
      expect(refused.message).toContain('form_definition');
      expect(await rowOf(database, id)).toEqual(before);
    },
  );

  test('37: the same changes are refused in a session that replays changes from elsewhere', async () => {
    const seasonId = await seedSeason(database);
    const id = await insertRaw(database, { seasonId, createdBy: person });
    const before = await rowOf(database, id);
    const refused = await refusal(
      database.urls.admin,
      sql(`set session_replication_role = replica`),
      sql(`update form_definition set version = 99 where id = $1`, id),
    );
    expect(refused.code).toBe(RAISED);
    expect(await rowOf(database, id)).toEqual(before);
  });

  test('37: turning a published row into a draft is refused for the superuser too', async () => {
    const { id } = await publishedRow();
    const before = await rowOf(database, id);
    const refused = await refusal(
      database.urls.admin,
      sql(
        `update form_definition set status = 'draft', published_at = null, published_by = null where id = $1`,
        id,
      ),
    );
    expect(refused.code).toBe(RAISED);
    expect(await rowOf(database, id)).toEqual(before);
  });

  test('37: an update of a draft that changes none of those columns is accepted for the superuser', async () => {
    const seasonId = await seedSeason(database);
    const id = await insertRaw(database, { seasonId, createdBy: person });
    await withClient(database.urls.admin, async (client) => {
      const result = await client.query(
        `update form_definition set schema = '{"questions":[]}'::jsonb, id = id, version = version where id = $1`,
        [id],
      );
      expect(result.rowCount).toBe(1);
    });
  });
});

describe('the constraints of the table (38)', () => {
  const questions = (count: number): string => JSON.stringify({ questions: Array(count).fill({}) });

  async function insertRefused(columns: {
    kind?: string;
    version?: number;
    status?: string;
    schema?: string | null;
    publishedAt?: string | null;
    publishedBy?: string | null;
    withPublisher?: boolean;
    seasonId?: string;
    createdBy?: string;
  }) {
    const seasonId = columns.seasonId ?? (await seedSeason(database));
    return refusal(
      database.urls.admin,
      sql(
        `insert into form_definition (season_id, kind, version, status, schema, created_by, published_at, published_by)
         values ($1, $2, $3, $4, $5::jsonb, $6, $7::timestamptz, $8)`,
        seasonId,
        columns.kind ?? 'application',
        columns.version ?? 1,
        columns.status ?? 'draft',
        columns.schema === undefined ? EMPTY : columns.schema,
        columns.createdBy ?? person,
        columns.publishedAt ?? null,
        columns.publishedBy ?? (columns.withPublisher === true ? person : null),
      ),
    );
  }

  const NOW = '2027-01-01T00:00:00Z';

  test.each([
    ['a kind outside the list', { kind: 'newsletter' }],
    ['a status outside the list', { status: 'archived' }],
    ['a version of 0', { version: 0 }],
    ['a negative version', { version: -1 }],
    ['a schema that is the JSON null', { schema: 'null' }],
    ['a schema that is a text', { schema: '"questions"' }],
    ['a schema that is an array', { schema: '[]' }],
    ['a schema without questions', { schema: '{}' }],
    ['a schema whose questions is not an array', { schema: '{"questions":"none"}' }],
    ['a schema whose questions is an object', { schema: '{"questions":{}}' }],
    ['a schema with 41 questions', { schema: JSON.stringify({ questions: Array(41).fill({}) }) }],
    [
      'a schema over 256 KiB',
      { schema: JSON.stringify({ questions: [], padding: 'x'.repeat(262_144) }) },
    ],
    ['a published row without published_at', { status: 'published', withPublisher: true }],
    ['a published row without published_by', { status: 'published', publishedAt: NOW }],
    ['a published row with neither', { status: 'published' }],
    ['a draft with published_at', { publishedAt: NOW }],
    ['a draft with published_by', { withPublisher: true }],
    ['a draft with both', { publishedAt: NOW, withPublisher: true }],
  ] as const)('refuses %s', async (_name, columns) => {
    const refused = await insertRefused({ ...columns });
    expect(refused.code).toBe(CHECK_VIOLATION);
  });

  test('refuses a missing schema', async () => {
    const refused = await insertRefused({ schema: null });
    expect(refused.code).toBe(NOT_NULL_VIOLATION);
  });

  test('refuses an unknown season by its foreign key', async () => {
    const refused = await insertRefused({ seasonId: randomUUID() });
    expect(refused.code).toBe(FOREIGN_KEY_VIOLATION);
  });

  test('refuses an unknown author and an unknown publisher by their foreign keys', async () => {
    expect((await insertRefused({ createdBy: randomUUID() })).code).toBe(FOREIGN_KEY_VIOLATION);
    expect(
      (await insertRefused({ status: 'published', publishedAt: NOW, publishedBy: randomUUID() }))
        .code,
    ).toBe(FOREIGN_KEY_VIOLATION);
  });

  test('accepts 40 questions, a schema just under 256 KiB and a published row with both columns', async () => {
    const seasonId = await seedSeason(database);
    await insertRaw(database, { seasonId, createdBy: person, version: 1, schema: questions(40) });
    await insertRaw(database, {
      seasonId,
      createdBy: person,
      version: 2,
      status: 'published',
      schema: JSON.stringify({ questions: [], padding: 'x'.repeat(262_000) }),
    });
    expect(await countRows(database, seasonId)).toBe(2);
  });
});

describe('the store`s refusals (39, 40)', () => {
  test('39: saveDraft refuses a definition that fails definitionSchema and leaves the row as it was', async () => {
    const seasonId = await seedSeason(database);
    const draft = await asApp(database, (client) =>
      openDraft(client, { seasonId, kind: 'application', personId: person }),
    );
    await asApp(database, (client) =>
      saveDraft(client, { id: draft.id, definition: definitionOf(shortText(1)) }),
    );
    const before = await rowOf(database, draft.id);

    const tooMany = definitionOf(...Array.from({ length: 41 }, (_, index) => shortText(index + 1)));
    const tooLong = definitionOf(shortText(1, { label: text('x'.repeat(201)) }));
    const twin = definitionOf(shortText(1), shortText(1));
    for (const definition of [tooMany, tooLong, twin]) {
      const error = await rejectionOf(
        asApp(database, (client) => saveDraft(client, { id: draft.id, definition })),
      );
      const formError = expectFormError(error, 'invalid');
      expect(formError.paths.length).toBeGreaterThan(0);
    }
    expect(await rowOf(database, draft.id)).toEqual(before);

    const read = await asApp(database, (client) => getDefinition(client, draft.id));
    expect(read?.definition).toEqual(definitionOf(shortText(1)));
  });

  test('39: saveDraft names the failing place and never holds the refused text', async () => {
    const seasonId = await seedSeason(database);
    const draft = await asApp(database, (client) =>
      openDraft(client, { seasonId, kind: 'application', personId: person }),
    );
    const secret = 'DISTINCTIVE-REFUSED-VALUE';
    const markup = definitionOf(shortText(1, { label: text(`<b>${secret}</b>`) }));
    const error = await rejectionOf(
      asApp(database, (client) => saveDraft(client, { id: draft.id, definition: markup })),
    );
    const formError = expectFormError(error, 'invalid');
    expect(formError.paths).toContain('questions.0.label.en');
    expect(formError.message).not.toContain(secret);
  });

  test('39: saveDraft writes the parsed output and moves updated_at', async () => {
    const seasonId = await seedSeason(database);
    const draft = await asApp(database, (client) =>
      openDraft(client, { seasonId, kind: 'application', personId: person }),
    );
    const padded = definitionOf(
      shortText(1, { label: text('  Padded  ', { ro: '   ', es: 'Relleno' }) }),
    );
    const saved = await asApp(database, (client) =>
      saveDraft(client, { id: draft.id, definition: padded }),
    );
    expect(saved.id).toBe(draft.id);
    expect(saved.status).toBe('draft');
    expect(saved.updatedAt.getTime()).toBeGreaterThanOrEqual(draft.updatedAt.getTime());
    expect(at(saved.definition.questions, 0).label).toEqual({ en: 'Padded', es: 'Relleno' });
    const row = (await rowOf(database, draft.id)) as { schema: Definition };
    expect(at(row.schema.questions, 0).label).toEqual({ en: 'Padded', es: 'Relleno' });
  });

  test('39: saveDraft, discardDraft and publishDraft on a published row give not-a-draft', async () => {
    const seasonId = await seedSeason(database);
    const published = await publishVersion(seasonId, sample());
    const before = await rowOf(database, published.id);
    const calls: ((client: Parameters<typeof saveDraft>[0]) => Promise<unknown>)[] = [
      (client: Parameters<typeof saveDraft>[0]) =>
        saveDraft(client, { id: published.id, definition: definitionOf() }),
      (client: Parameters<typeof saveDraft>[0]) => discardDraft(client, published.id),
      (client: Parameters<typeof saveDraft>[0]) =>
        publishDraft(client, { id: published.id, personId: person }),
    ];
    for (const call of calls) {
      expectFormError(await rejectionOf(asApp(database, call)), 'not-a-draft');
    }
    expect(await rowOf(database, published.id)).toEqual(before);
  });

  test('part 2, ruling 33: the three calls refuse a draft saved since it was read, and take it as read', async () => {
    const season = await seedSeason(database);
    const draft = await asApp(database, (client) =>
      openDraft(client, { seasonId: season, kind: 'application', personId: person }),
    );
    const read = draft.updatedAt;
    const saved = await asApp(database, (client) =>
      saveDraft(client, { id: draft.id, definition: definitionOf(shortText(1)), expected: read }),
    );
    expect(saved.updatedAt.getTime()).toBeGreaterThan(read.getTime());

    const calls: ((client: Parameters<typeof saveDraft>[0]) => Promise<unknown>)[] = [
      (client: Parameters<typeof saveDraft>[0]) =>
        saveDraft(client, { id: draft.id, definition: definitionOf(), expected: read }),
      (client: Parameters<typeof saveDraft>[0]) => discardDraft(client, draft.id, read),
      (client: Parameters<typeof saveDraft>[0]) =>
        publishDraft(client, { id: draft.id, personId: person, expected: read }),
    ];
    for (const call of calls) {
      expectFormError(await rejectionOf(asApp(database, call)), 'stale');
    }
    const kept = await asApp(database, (client) => getDefinition(client, draft.id));
    expect(kept).toEqual(saved);

    const published = await asApp(database, (client) =>
      publishDraft(client, { id: draft.id, personId: person, expected: saved.updatedAt }),
    );
    expect(published.status).toBe('published');
    // A published row says so before it says that it changed.
    expectFormError(
      await rejectionOf(asApp(database, (client) => discardDraft(client, draft.id, read))),
      'not-a-draft',
    );
  });

  test('39: the three calls on an unknown id give not-found', async () => {
    const id = randomUUID();
    const calls: ((client: Parameters<typeof saveDraft>[0]) => Promise<unknown>)[] = [
      (client: Parameters<typeof saveDraft>[0]) =>
        saveDraft(client, { id, definition: definitionOf() }),
      (client: Parameters<typeof saveDraft>[0]) => discardDraft(client, id),
      (client: Parameters<typeof saveDraft>[0]) => publishDraft(client, { id, personId: person }),
    ];
    for (const call of calls) {
      expectFormError(await rejectionOf(asApp(database, call)), 'not-found');
    }
  });

  test('39: getDefinition of an unknown id gives null', async () => {
    expect(await asApp(database, (client) => getDefinition(client, randomUUID()))).toBeNull();
  });

  test('39: openDraft on an unknown season gives not-found and makes no row', async () => {
    const seasonId = randomUUID();
    const before = await withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ n: string }>(`select count(*) as n from form_definition`);
      return Number(at(result.rows, 0).n);
    });
    const error = await rejectionOf(
      asApp(database, (client) =>
        openDraft(client, { seasonId, kind: 'application', personId: person }),
      ),
    );
    expectFormError(error, 'not-found');
    expect(await countRows(database, seasonId)).toBe(0);
    const after = await withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ n: string }>(`select count(*) as n from form_definition`);
      return Number(at(result.rows, 0).n);
    });
    expect(after).toBe(before);
  });

  test('39: discardDraft deletes a draft, and the next openDraft starts again from the published one', async () => {
    const seasonId = await seedSeason(database);
    await publishVersion(seasonId, sample());
    const draft = await asApp(database, (client) =>
      openDraft(client, { seasonId, kind: 'application', personId: person }),
    );
    await asApp(database, (client) =>
      saveDraft(client, { id: draft.id, definition: definitionOf(shortText(9)) }),
    );
    await asApp(database, (client) => discardDraft(client, draft.id));
    expect(await rowOf(database, draft.id)).toBeNull();
    const again = await asApp(database, (client) =>
      openDraft(client, { seasonId, kind: 'application', personId: person }),
    );
    expect(again.version).toBe(2);
    expect(again.definition).toEqual(sample());
  });

  test('39: publishDraft refuses a draft whose stored schema fails definitionSchema with invalid', async () => {
    const seasonId = await seedSeason(database);
    const id = await insertRaw(database, {
      seasonId,
      createdBy: person,
      schema: '{"questions":[{"key":"bad","type":"short_text"}]}',
    });
    expectFormError(
      await rejectionOf(
        asApp(database, (client) => publishDraft(client, { id, personId: person })),
      ),
      'invalid',
    );
    const row = (await rowOf(database, id)) as { status: string };
    expect(row.status).toBe('draft');
  });

  test('40: getDefinition of a row holding a schema that fails definitionSchema throws invalid', async () => {
    const seasonId = await seedSeason(database);
    const draftId = await insertRaw(database, {
      seasonId,
      createdBy: person,
      version: 1,
      schema: '{"questions":[{"key":"nope","type":"zzz"}]}',
    });
    const error = await rejectionOf(asApp(database, (client) => getDefinition(client, draftId)));
    expectFormError(error, 'invalid');
  });

  test('40: the same for a published row, read through getDefinition and currentPublished', async () => {
    const seasonId = await seedSeason(database);
    const id = await insertRaw(database, {
      seasonId,
      createdBy: person,
      version: 1,
      status: 'published',
      schema: '{"questions":[{"key":"nope","type":"zzz"}]}',
    });
    expectFormError(
      await rejectionOf(asApp(database, (client) => getDefinition(client, id))),
      'invalid',
    );
    expectFormError(
      await rejectionOf(
        asApp(database, (client) => currentPublished(client, seasonId, 'application')),
      ),
      'invalid',
    );
  });
});

describe('the rights of each role (41)', () => {
  let seasonId: string;
  let rowId: string;

  beforeAll(async () => {
    seasonId = await seedSeason(database);
    rowId = await insertRaw(database, { seasonId, createdBy: person });
  });

  const insertWith = (column: string, value: string) =>
    sql(
      `insert into form_definition (season_id, kind, version, schema, created_by, ${column})
       values ($1, 'survey', 7, '{"questions":[]}'::jsonb, $2, ${value})`,
      seasonId,
      person,
    );

  test('web_ro can read nothing of form_definition', async () => {
    const select = await refusal(database.urls.web, sql(`select count(*) from form_definition`));
    expect(select.code).toBe(INSUFFICIENT_PRIVILEGE);
    const column = await refusal(database.urls.web, sql(`select id from form_definition`));
    expect(column.code).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('worker_rw reads it', async () => {
    const rows = await withClient(
      database.urls.worker,
      async (client) =>
        (
          await client.query<{ id: string }>(`select id from form_definition where id = $1`, [
            rowId,
          ])
        ).rows,
    );
    expect(rows).toHaveLength(1);
  });

  test('worker_rw can insert, update and delete nothing', async () => {
    const insert = await refusal(
      database.urls.worker,
      sql(
        `insert into form_definition (season_id, kind, version, schema, created_by)
         values ($1, 'survey', 8, '{"questions":[]}'::jsonb, $2)`,
        seasonId,
        person,
      ),
    );
    expect(insert.code).toBe(INSUFFICIENT_PRIVILEGE);
    const update = await refusal(
      database.urls.worker,
      sql(`update form_definition set schema = '{"questions":[]}'::jsonb where id = $1`, rowId),
    );
    expect(update.code).toBe(INSUFFICIENT_PRIVILEGE);
    const remove = await refusal(
      database.urls.worker,
      sql(`delete from form_definition where id = $1`, rowId),
    );
    expect(remove.code).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await rowOf(database, rowId)).not.toBeNull();
  });

  test('backup_ro reads it', async () => {
    const rows = await withClient(
      database.urls.backup,
      async (client) =>
        (
          await client.query<{ id: string }>(`select id from form_definition where id = $1`, [
            rowId,
          ])
        ).rows,
    );
    expect(rows).toHaveLength(1);
  });

  test.each([
    ['status', `'published'`],
    ['published_at', `now()`],
    ['published_by', `'${randomUUID()}'`],
    ['id', `'${randomUUID()}'`],
    ['created_at', `now()`],
    ['updated_at', `now()`],
  ])('app_rw cannot insert a row with %s of its own', async (column, value) => {
    const refused = await refusal(database.urls.app, insertWith(column, value));
    expect(refused.code).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('app_rw inserts a row with its season, kind, version, schema and author', async () => {
    const id = await inTransaction(database.urls.app, async (client) => {
      const result = await client.query<{ id: string }>(
        `insert into form_definition (season_id, kind, version, schema, created_by)
         values ($1, 'testimonial', 1, '{"questions":[]}'::jsonb, $2) returning id`,
        [seasonId, person],
      );
      return at(result.rows, 0).id;
    });
    const row = (await rowOf(database, id)) as Record<string, unknown>;
    expect(row['status']).toBe('draft');
    expect(row['published_at']).toBeNull();
  });

  test.each([
    ['season_id', `'${randomUUID()}'`],
    ['kind', `'survey'`],
    ['version', '5'],
    ['created_by', `'${randomUUID()}'`],
    ['id', `'${randomUUID()}'`],
    ['created_at', `now()`],
  ])('app_rw cannot update %s', async (column, value) => {
    const refused = await refusal(
      database.urls.app,
      sql(`update form_definition set ${column} = ${value} where id = $1`, rowId),
    );
    expect(refused.code).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('app_rw reads', async () => {
    const rows = await inTransaction(
      database.urls.app,
      async (client) =>
        (
          await client.query<{ id: string }>(`select id from form_definition where id = $1`, [
            rowId,
          ])
        ).rows,
    );
    expect(rows).toHaveLength(1);
  });
});

describe('the table and its triggers (42)', () => {
  test('form_definition is in TABLE_CLASSES as C1', () => {
    expect(TABLE_CLASSES['form_definition']).toBe('C1');
  });

  test('the table has no row security', async () => {
    const rows = await withClient(
      database.urls.admin,
      async (client) =>
        (
          await client.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
            `select relrowsecurity, relforcerowsecurity from pg_class where oid = 'form_definition'::regclass`,
          )
        ).rows,
    );
    expect(rows).toEqual([{ relrowsecurity: false, relforcerowsecurity: false }]);
  });

  test('the row trigger and the truncate trigger are there, and fire always', async () => {
    const triggers = await withClient(
      database.urls.admin,
      async (client) =>
        (
          await client.query<{ name: string; enabled: string; type: number; fn: string }>(
            `select tgname as name, tgenabled as enabled, tgtype::int as type, tgfoid::regproc::text as fn
           from pg_trigger
           where tgrelid = 'form_definition'::regclass and not tgisinternal
           order by tgname`,
          )
        ).rows,
    );
    expect(triggers.map((trigger) => trigger.name)).toEqual([
      'form_definition_guard_row',
      'form_definition_guard_truncate',
    ]);
    // 'A' is "fires always"; 'O' would be "fires in the origin and local roles" only.
    expect(triggers.map((trigger) => trigger.enabled)).toEqual(['A', 'A']);
    expect(triggers.map((trigger) => trigger.fn)).toEqual([
      'form_definition_guard',
      'form_definition_guard',
    ]);
    // tgtype bits: 1 row, 2 before, 8 delete, 16 update, 32 truncate.
    const [row, truncate] = triggers.map((trigger) => trigger.type);
    expect((row ?? 0) & (1 | 2 | 8 | 16)).toBe(1 | 2 | 8 | 16);
    expect((row ?? 0) & 32).toBe(0);
    expect((truncate ?? 0) & (2 | 32)).toBe(2 | 32);
    expect((truncate ?? 0) & 1).toBe(0);
  });
});
