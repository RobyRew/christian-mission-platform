/**
 * The rules of P3-07 that live in the code of `app` (docs/hardening.md, "The rules their builders named",
 * P3-07): the guard of the survey export (routes.ts), what `performPost` does with a draft of another kind or
 * season (components/form-builder/actions.ts) and how `questionsRequest` reads the survey's season
 * (components/form-builder/request.ts), over a migrated and seeded database of the file's own. The seed gives
 * Sam, Coordinator of the featured season, who reaches its surveys and no other season's. Every other row is
 * invented.
 */
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import { type Context, withContext } from '@platform/db/context';
import { FormError } from '@platform/forms/errors';
import { getSurvey } from '@platform/season/surveys/surveys';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { performPost } from '../src/components/form-builder/actions.ts';
import { questionsRequest } from '../src/components/form-builder/request.ts';
import { type Guard, routeOf } from '../src/routes.ts';

const LONG_TIMEOUT = 180_000;

const SAM = '5eed0001-0000-4000-8000-000000000004';
const LEADER_SURVEY = '5eed0307-0002-4000-8000-000000000002';

let database: MigratedDatabase;
let app: pg.Pool;

const MANAGER: Context = {
  actor: {
    person: SAM,
    purpose: 'surveys.manage',
    permissions: ['surveys.manage'],
    regions: [],
    seasons: [],
    teams: [],
  },
};

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ value: T }>(text, values);
    const [row] = rows;
    if (row === undefined) throw new Error('The statement the test relies on returned no row');
    return row.value;
  });
}

async function newSeason(): Promise<string> {
  return adminValue<string>(
    `insert into season (slug, name, time_zone)
     values ($1, '{"en":"Example Season"}', 'Europe/Bucharest') returning id::text as value`,
    [`example-${Math.random().toString(36).slice(2, 10)}`],
  );
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 4);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

function guardOf(path: string, method: string): Extract<Guard, { kind: 'permission' }> {
  const taken = (routeOf(path)?.methods as Record<string, Guard | undefined> | undefined)?.[method];
  if (taken?.kind !== 'permission') throw new Error(`${path} ${method} holds no permission guard.`);
  return taken;
}

describe('the export route asks a recent sign-in and surveys.manage held anywhere', () => {
  test('the file holds surveys.manage in any place and a recent sign-in, the pages beside it no recent sign-in', () => {
    const file = guardOf('/admin/surveys/[survey]/export', 'GET');
    expect(file.permission).toBe('surveys.manage');
    expect(file.anywhere).toBe(true);
    expect(file.recent).toBe(true);
    for (const path of [
      '/messages/surveys',
      '/messages/surveys/[survey]',
      '/admin/surveys/[survey]/results',
      '/admin/surveys/[survey]/responses',
      '/admin/surveys/[survey]/responses/[assignment]',
    ]) {
      const page = guardOf(path, 'GET');
      expect([path, page.permission, page.anywhere === true]).toEqual([
        path,
        'surveys.manage',
        true,
      ]);
      expect([path, page.recent === true]).toEqual([path, false]);
    }
  });
});

describe('performPost with a kind: a draft of another kind or season is not-found', () => {
  const post = (
    client: pg.PoolClient,
    season: string,
    form: Record<string, string>,
    kind?: 'survey',
  ) =>
    performPost(client, {
      season,
      form: new URLSearchParams(form),
      personId: SAM,
      ...(kind === undefined ? {} : { kind }),
    });

  test(
    'a survey draft is discarded as a survey draft of its own season, and as no other',
    async () => {
      const seasonA = await newSeason();
      const seasonB = await newSeason();
      const result = await withContext<
        { refused: string[]; draftsAfterRefusals: number; control: unknown },
        pg.PoolClient
      >(app, MANAGER, async (client) => {
        await post(client, seasonA, { action: 'open-draft' }, 'survey');
        const draft = await client.query<{ id: string }>(
          `select id::text as id from form_definition where season_id = $1 and kind = 'survey'`,
          [seasonA],
        );
        const id = draft.rows[0]?.id ?? '';
        const stored = await client.query<{ updated_at: Date }>(
          `select updated_at from form_definition where id = $1`,
          [id],
        );
        const expected = String(stored.rows[0]?.updated_at.getTime());
        const form = { action: 'discard', draft: id, expected, confirm: 'yes' };
        const refused: string[] = [];
        const attempt = async (season: string, kind?: 'survey') => {
          await client.query('savepoint attempt');
          try {
            await post(client, season, form, kind);
            refused.push('went through');
          } catch (error) {
            refused.push(error instanceof FormError ? error.code : 'other');
            await client.query('rollback to savepoint attempt');
          }
        };
        // The draft is a survey's, asked as an application's, and asked under another season.
        await attempt(seasonA);
        await attempt(seasonB, 'survey');
        const left = await client.query(`select 1 from form_definition where id = $1`, [id]);
        const control = await post(client, seasonA, form, 'survey');
        return { refused, draftsAfterRefusals: left.rowCount ?? 0, control };
      });
      expect(result.refused).toEqual(['not-found', 'not-found']);
      expect(result.draftsAfterRefusals).toBe(1);
      expect(result.control).toEqual({ done: 'discard' });
    },
    LONG_TIMEOUT,
  );
});

describe('questionsRequest resolves the season inside each transaction; a survey not reached is 404', () => {
  const where = { requestId: 'example-request', page: 'survey.questions' };
  const url = new URL(`https://app.example.org/admin/surveys/${LEADER_SURVEY}/questions`);

  async function ask(survey: string, method: 'GET' | 'POST', action = 'open-draft') {
    const actor = await loadActor(app, SAM, { secondFactor: true });
    if (actor === undefined) throw new Error('The seed holds no Sam');
    const seen: (string | undefined)[] = [];
    const body = new URLSearchParams({ action }).toString();
    const request = new Request(url, {
      method,
      ...(method === 'POST'
        ? {
            body,
            headers: {
              'content-type': 'application/x-www-form-urlencoded',
              'content-length': String(body.length),
            },
          }
        : {}),
    });
    const answer = await questionsRequest({
      request,
      url,
      pool: app,
      actor,
      permission: 'surveys.manage',
      kind: 'survey',
      base: url.pathname,
      where,
      season: async (client) => {
        const person = await client.query<{ person: string }>(
          `select current_setting('platform.person', true) as person`,
        );
        seen.push(person.rows[0]?.person);
        const found = await getSurvey(client, survey);
        return found?.season ?? null;
      },
    });
    return { answer, seen };
  }

  test(
    "a survey of the reader's season is read in the transaction of each step and its page is drawn",
    async () => {
      const read = await ask(LEADER_SURVEY, 'GET');
      expect(read.seen).toEqual([SAM]);
      expect(read.answer.page).not.toBeNull();
      expect(read.answer.status).toBeUndefined();

      // A post that is refused is followed by the page's own transaction: the season is read in each.
      const refused = await ask(LEADER_SURVEY, 'POST', 'remove');
      expect(refused.seen).toEqual([SAM, SAM]);
      expect(refused.answer.page).not.toBeNull();
      expect(refused.answer.seeOther).toBeUndefined();

      const done = await ask(LEADER_SURVEY, 'POST');
      expect(done.seen).toEqual([SAM]);
      expect(done.answer.seeOther).toBeDefined();
    },
    LONG_TIMEOUT,
  );

  test(
    'a survey of a season the reader does not reach is 404, and a post to it writes nothing',
    async () => {
      const other = await newSeason();
      const survey = await adminValue<string>(
        `insert into survey (season_id, title) values ($1, '{"en":"Example survey"}') returning id::text as value`,
        [other],
      );
      const read = await ask(survey, 'GET');
      expect(read.answer.page).toBeNull();
      expect(read.answer.status).toBe(404);
      const posted = await ask(survey, 'POST');
      expect(posted.answer.status).toBe(404);
      expect(posted.answer.seeOther).toBeUndefined();
      const drafts = await adminValue<number>(
        `select count(*)::int as value from form_definition where season_id = $1`,
        [other],
      );
      expect(drafts).toBe(0);
    },
    LONG_TIMEOUT,
  );
});
