/**
 * What the page of a survey posts, over a migrated and seeded database of the file's own
 * (`src/components/surveys/actions.ts`; docs/slices/P1-22.md, 3.7): a draft is changed one part at a time and keeps the
 * rest; sending publishes the season's draft of its questions in the same transaction, and refuses questions that were
 * changed since the person was asked; and what was said to a survey that takes answers is read, and recorded, only when
 * the page is asked for it (`load.ts`). The seed gives Sam, who holds `surveys.manage`. Every other row is invented.
 */
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import { type Context, withContext } from '@platform/db/context';
import { SurveyError } from '@platform/season/surveys/errors';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { performPost } from '../src/components/form-builder/actions.ts';
import { loadQuestions } from '../src/components/form-builder/load.ts';
import { performSurveyAction } from '../src/components/surveys/actions.ts';
import { askingOf } from '../src/components/surveys/asking.ts';
import { loadSurvey } from '../src/components/surveys/load.ts';

const LONG_TIMEOUT = 180_000;

const SAM = '5eed0001-0000-4000-8000-000000000004';
const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
/** The evaluation of the leaders, which takes answers in the seed. */
const LEADER_SURVEY = '5eed0307-0002-4000-8000-000000000002';
/** Two people of the season's teams (packages/db/src/seed/teams.ts). */
const PEOPLE = ['5eed0203-0001-4000-8000-000000000003', '5eed0203-0001-4000-8000-000000000004'];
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
const SETTINGS = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org', 'https://www.example.org'],
  appOrigin: 'https://app.example.org',
};

let database: MigratedDatabase;
let app: pg.Pool;

const asManager = <T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> =>
  withContext<T, pg.PoolClient>(app, MANAGER, work);

async function admin<T>(text: string, values: unknown[] = []): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ value: T }>(text, values);
    return rows[0]?.value as T;
  });
}

const draftSurvey = (): Promise<string> =>
  admin<string>(
    `insert into survey (season_id, title, intro, audience, closes_on)
     values ($1, '{"en":"Example survey","ro":"Chestionar exemplu"}', '{"en":"Example words"}', $2::jsonb, current_date + 30)
     returning id::text as value`,
    [SUMMER_CAMPS, JSON.stringify({ people: PEOPLE })],
  );

interface Row {
  title: Record<string, string>;
  intro: Record<string, string>;
  audience: { people?: string[]; statuses?: string[] };
  daily_notes: boolean;
  closes_in: number | null;
  state: string;
  form: string | null;
  version: number;
}
const rowOf = (survey: string): Promise<Row> =>
  admin<Row>(
    `select json_build_object('title', title, 'intro', intro, 'audience', audience, 'daily_notes', daily_notes,
       'closes_in', closes_on - current_date, 'state', state, 'form', form_definition_id, 'version', version) as value
     from survey where id = $1`,
    [survey],
  );

async function post(survey: string, fields: Record<string, string>) {
  const { version } = await rowOf(survey);
  return asManager((client) =>
    performSurveyAction(client, {
      id: survey,
      form: new URLSearchParams({ expected: String(version), ...fields }),
      person: SAM,
      href: `https://app.example.org/surveys/${survey}`,
      settings: SETTINGS,
    }),
  );
}
const codeOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => 'went through',
    (error: unknown) => (error instanceof SurveyError ? error.code : String(error)),
  );

/** The season's draft of its questions with another first label, and the name the page would send it by. */
async function changedQuestions(label: string): Promise<{ draft: string; names: string }> {
  await asManager((client) =>
    performPost(client, {
      season: SUMMER_CAMPS,
      form: new URLSearchParams({ action: 'open-draft' }),
      personId: SAM,
      kind: 'survey',
    }),
  );
  await admin(
    `update form_definition set schema = jsonb_set(schema, '{questions,0,label,en}', to_jsonb($2::text)),
        updated_at = clock_timestamp()
      where season_id = $1 and kind = 'survey' and status = 'draft'`,
    [SUMMER_CAMPS, label],
  );
  return asManager(async (client) => {
    const page = await loadQuestions(client, SUMMER_CAMPS, 'survey');
    const asking = page === null ? null : askingOf(page);
    const draft = page?.draft ?? null;
    if (draft === null || asking === null) throw new Error('The season has a draft');
    expect(asking.drafted).toBe(true);
    return { draft: draft.id, names: asking.names };
  });
}

const statusOf = (definition: string): Promise<string> =>
  admin<string>(`select status as value from form_definition where id = $1`, [definition]);

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 4);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('a draft is changed one part at a time', () => {
  test(
    'and what the post does not name stays as it is saved',
    async () => {
      const survey = await draftSurvey();
      const before = await rowOf(survey);
      const words = { 'title.en': 'New name', 'title.ro': '', 'title.es': '', 'intro.en': '' };
      await post(survey, { action: 'survey.save', part: 'words', ...words });
      expect(await rowOf(survey)).toMatchObject({
        title: { en: 'New name' },
        audience: before.audience,
        daily_notes: false,
        closes_in: 30,
      });
      await post(survey, { action: 'survey.save', part: 'notes', dailyNotes: 'yes' });
      await post(survey, { action: 'survey.save', part: 'day', closesOn: '' });
      await post(survey, { action: 'survey.save', part: 'who', statuses: 'accepted' });
      const after = await rowOf(survey);
      expect(after).toMatchObject({
        title: { en: 'New name' },
        daily_notes: true,
        closes_in: null,
        state: 'draft',
      });
      expect(after.audience.statuses).toEqual(['accepted']);
      expect(after.audience.people ?? []).toEqual([]);
      expect(await rowOf(survey)).not.toHaveProperty('title.ro');
    },
    LONG_TIMEOUT,
  );

  test(
    'and a part of no name changes nothing',
    async () => {
      const survey = await draftSurvey();
      const before = await rowOf(survey);
      await expect(post(survey, { action: 'survey.save', part: 'state' })).rejects.toThrow();
      await expect(post(survey, { action: 'survey.save' })).rejects.toThrow();
      expect(await rowOf(survey)).toEqual(before);
    },
    LONG_TIMEOUT,
  );
});

describe('sending', () => {
  test(
    'asks first; with questions changed since it asked it sends nothing and publishes nothing',
    async () => {
      const survey = await draftSurvey();
      const seen = await changedQuestions('First words');
      expect(await post(survey, { action: 'survey.open' })).toEqual({ confirm: 'open' });
      expect((await rowOf(survey)).state).toBe('draft');
      expect(await statusOf(seen.draft)).toBe('draft');

      const later = await changedQuestions('Other words');
      expect(later.names).not.toBe(seen.names);
      const answer = { action: 'survey.open', confirm: 'yes' };
      expect(await codeOf(post(survey, { ...answer, questions: seen.names }))).toBe('stale');
      expect(await codeOf(post(survey, answer))).toBe('stale');
      expect((await rowOf(survey)).state).toBe('draft');
      expect(await statusOf(seen.draft)).toBe('draft');

      // The control, the questions as they stand: they are published, and they are what the survey asks.
      const sent = await post(survey, { ...answer, questions: later.names });
      expect(sent).toMatchObject({ done: 'open', counts: { people: 2 } });
      expect(await rowOf(survey)).toMatchObject({ state: 'open', form: later.draft });
      expect(await statusOf(later.draft)).toBe('published');
    },
    LONG_TIMEOUT,
  );

  test(
    'that is refused after its questions were published leaves them a draft',
    async () => {
      const survey = await draftSurvey();
      const { draft, names } = await changedQuestions('Words of a refusal');
      await admin(`update survey set closes_on = null where id = $1`, [survey]);
      const answer = { action: 'survey.open', confirm: 'yes', questions: names };
      expect(await codeOf(post(survey, answer))).toBe('invalid');
      expect(await statusOf(draft)).toBe('draft');
    },
    LONG_TIMEOUT,
  );

  test(
    'leaves its words, its people and its notes as they were sent',
    async () => {
      const survey = await draftSurvey();
      const names = await asManager(async (client) => {
        const page = await loadQuestions(client, SUMMER_CAMPS, 'survey');
        return page === null ? '' : (askingOf(page)?.names ?? '');
      });
      await post(survey, { action: 'survey.open', confirm: 'yes', questions: names });
      const save = { action: 'survey.save', part: 'notes', dailyNotes: 'yes' };
      expect(await codeOf(post(survey, save))).toBe('not_draft');
      const moved = await post(survey, { action: 'survey.extend', closesOn: '2099-01-01' });
      expect(moved).toMatchObject({ done: 'extend' });
    },
    LONG_TIMEOUT,
  );
});

describe('what was said to a survey that takes answers', () => {
  const read = async (asked: { said: boolean; answer?: string }) => {
    const actor = await loadActor(app, SAM, { secondFactor: true });
    if (actor === undefined) throw new Error('The seed holds no Sam');
    const recorded = (): Promise<string[]> =>
      admin<string[]>(
        `select coalesce(array_agg(subject order by id), '{}') as value from data_access_event
          where actor_person = $1`,
        [SAM],
      );
    const before = (await recorded()).length;
    const page = await loadSurvey(app, actor, LEADER_SURVEY, {
      locale: 'en',
      said: asked.said,
      team: undefined,
      answer: asked.answer,
    });
    return { page, recorded: (await recorded()).slice(before) };
  };

  test(
    'is read, and recorded, only when it is asked for',
    async () => {
      const seen = await read({ said: false });
      expect(seen.page.survey.state).toBe('open');
      expect(seen.page.respondents.length).toBeGreaterThan(0);
      expect(seen.page.results).toBeUndefined();
      expect(seen.recorded).toEqual(['survey_respondents']);

      const said = await read({ said: true });
      expect(said.page.results?.respondents).toEqual(seen.page.respondents);
      expect(said.recorded).toContain('survey_response');

      const [one] = seen.page.respondents.filter((person) => person.state === 'sent');
      if (one === undefined) throw new Error('Somebody answered in the seed');
      const answer = await read({ said: false, answer: one.assignment });
      expect(answer.page.answer?.respondent.person).toBe(one.person);
      expect(answer.page.results).toBeUndefined();
    },
    LONG_TIMEOUT,
  );
});
