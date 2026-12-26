/**
 * The rules of P3-07 that live in the surveys of the season package (docs/hardening.md, "The rules their
 * builders named", P3-07): `openSurvey`, `remindSurvey`, `createSurvey` with a starter, `saveOwnResponse`,
 * `surveyResults` with a team, and the records of the reads of respondents and answers. Each runs on a seeded
 * database of its own, with rows written as the superuser, and the call made as the service makes it: as
 * `app_rw` in a context for `surveys.manage` (staff) or in the person's own context. Each refusal is asked
 * beside a call of the same kind that passes. Names and addresses are invented.
 */
import { leaderEvaluation } from '@platform/forms/starters';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { SEED_SURVEY_RESPONSES } from '../../db/src/seed/surveys.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { SurveyError, type SurveyErrorCode } from '../src/surveys/errors.ts';
import {
  readersTeams,
  readRespondents,
  respondentAnswers,
  resultsSheet,
  type SheetWords,
  surveyResults,
} from '../src/surveys/results.ts';
import { ownSurvey, saveOwnResponse } from '../src/surveys/own.ts';
import { createSurvey, openSurvey, remindSurvey } from '../src/surveys/surveys.ts';

const LONG_TIMEOUT = 90_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const LEADER_FORM = '5eed0307-0001-4000-8000-000000000002';
const CHECKIN_SURVEY = '5eed0307-0002-4000-8000-000000000001';
const LEADER_SURVEY = '5eed0307-0002-4000-8000-000000000002';
const TEAM_NORTH = '5eed0203-0021-4000-8000-000000000001';
const TEAM_RIVERSIDE = '5eed0203-0021-4000-8000-000000000002';

function teamPerson(number: number): string {
  return `5eed0203-0001-4000-8000-${String(number).padStart(12, '0')}`;
}

const SETTINGS = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org', 'https://www.example.org'],
  appOrigin: 'https://app.example.org',
};
const HREF = 'https://app.example.org/surveys/example';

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

function own(person: string): Context {
  return { actor: { person, permissions: [], regions: [], seasons: [], teams: [] } };
}

let database: MigratedDatabase;

function asManager<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client) => withContext(client, MANAGER, work));
}

function asPerson<T>(person: string, work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client) => withContext(client, own(person), work));
}

async function value<T>(text: string, values: unknown[] = []): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ value: T }>(text, values);
    const [row] = rows;
    if (row === undefined) throw new Error('The statement the test relies on returned no row');
    return row.value;
  });
}

async function admin(text: string, values: unknown[] = []): Promise<void> {
  await withClient(database.urls.admin, (client) => client.query(text, values));
}

/** The code a call is refused with, or null when it goes through. */
async function codeOf(work: Promise<unknown>): Promise<SurveyErrorCode | null> {
  try {
    await work;
    return null;
  } catch (error) {
    if (error instanceof SurveyError) return error.code;
    throw error;
  }
}

/** A new season with the survey questions `questions` published, or none, written as the superuser. */
async function season(questions: unknown[] | null): Promise<string> {
  const id = await value<string>(
    `insert into season (slug, name, time_zone)
     values ($1, '{"en":"Example Season"}', 'Europe/Bucharest') returning id::text as value`,
    [`example-${Math.random().toString(36).slice(2, 10)}`],
  );
  if (questions !== null) {
    await admin(
      `insert into form_definition (season_id, kind, version, status, schema, created_by, published_at, published_by)
       values ($1, 'survey', 1, 'published', $2::jsonb, $3, now(), $3)`,
      [id, JSON.stringify({ questions }), SAM],
    );
  }
  return id;
}

/** A draft survey of `seasonId` with a closing day `days` from today and the audience `audience`. */
async function draft(seasonId: string, audience: object, days: number | null): Promise<string> {
  return value<string>(
    `insert into survey (season_id, title, audience, closes_on)
     values ($1, '{"en":"Example survey"}', $2::jsonb, case when $3::int is null then null else current_date + $3::int end)
     returning id::text as value`,
    [seasonId, JSON.stringify(audience), days],
  );
}

async function versionOf(survey: string): Promise<number> {
  return value<number>(`select version as value from survey where id = $1`, [survey]);
}

const RATING = { key: 'qrating0001', type: 'rating', scale: 5, label: { en: 'Example rating' } };

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('openSurvey refuses a past or missing closing day, no published survey questions, a C3 or file question, an empty audience', () => {
  const open = async (survey: string) =>
    asManager(async (client) =>
      openSurvey(client, {
        id: survey,
        expected: await versionOf(survey),
        href: HREF,
        settings: SETTINGS,
      }),
    );

  test(
    'a missing closing day and a day before today in the season are refused',
    async () => {
      const missing = await draft(SUMMER_CAMPS, { statuses: ['waitlisted'] }, null);
      const past = await draft(SUMMER_CAMPS, { statuses: ['waitlisted'] }, -2);
      expect(await codeOf(open(missing))).toBe('invalid');
      expect(await codeOf(open(past))).toBe('invalid');
      // Today, in the season's time zone, passes the check and goes on to the next one.
      const today = await draft(SUMMER_CAMPS, { statuses: ['waitlisted'] }, 0);
      await admin(
        `update survey s set closes_on = (now() at time zone se.time_zone)::date from season se where se.id = s.season_id and s.id = $1`,
        [today],
      );
      expect(await codeOf(open(today))).toBe('no_audience');
    },
    LONG_TIMEOUT,
  );

  test(
    'a season without published survey questions is refused',
    async () => {
      const empty = await season(null);
      expect(await codeOf(open(await draft(empty, {}, 30)))).toBe('no_questions');
      const noQuestions = await season([]);
      expect(await codeOf(open(await draft(noQuestions, {}, 30)))).toBe('no_questions');
    },
    LONG_TIMEOUT,
  );

  test(
    'a file question and a C3 question are refused, the same questions as C2 text pass on to the audience',
    async () => {
      const withFile = await season([
        RATING,
        { key: 'qfile000001', type: 'file', kinds: ['image'], label: { en: 'Example file' } },
      ]);
      const withC3 = await season([
        RATING,
        { key: 'qsecret0001', type: 'short_text', class: 'C3', label: { en: 'Example secret' } },
      ]);
      const plain = await season([
        RATING,
        { key: 'qplain00001', type: 'short_text', class: 'C2', label: { en: 'Example words' } },
      ]);
      expect(await codeOf(open(await draft(withFile, {}, 30)))).toBe('unsupported_question');
      expect(await codeOf(open(await draft(withC3, {}, 30)))).toBe('unsupported_question');
      expect(await codeOf(open(await draft(plain, {}, 30)))).toBe('no_audience');
    },
    LONG_TIMEOUT,
  );

  test(
    'an audience that reaches nobody is refused',
    async () => {
      expect(await codeOf(open(await draft(SUMMER_CAMPS, { statuses: ['waitlisted'] }, 30)))).toBe(
        'no_audience',
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'an audience that reaches people fixes the version, the people and their team, and queues invitations to verified addresses only',
    async () => {
      const verified = teamPerson(3);
      const unverified = teamPerson(9);
      await admin(`delete from person_contact where person_id in ($1, $2)`, [verified, unverified]);
      await admin(
        `insert into person_contact (person_id, email, verified_at) values
         ($1, 'verified.example@example.org', now()), ($2, 'unverified.example@example.org', null)`,
        [verified, unverified],
      );
      const survey = await draft(SUMMER_CAMPS, { people: [verified, unverified] }, 30);
      const sent = await open(survey);
      expect(sent).toEqual({ people: 2, emailed: 1, unreachable: 1 });
      const row = await withClient(database.urls.admin, async (client) => {
        const { rows } = await client.query<{
          state: string;
          form_definition_id: string;
          person_id: string;
          team_id: string | null;
          invited: boolean;
        }>(
          `select s.state, s.form_definition_id::text, a.person_id::text, a.team_id::text, a.invited_at is not null as invited
           from survey s join survey_assignment a on a.survey_id = s.id where s.id = $1 order by a.person_id`,
          [survey],
        );
        return rows;
      });
      expect(row.map((each) => [each.state, each.person_id, each.team_id, each.invited])).toEqual([
        ['open', verified, TEAM_NORTH, true],
        ['open', unverified, null, false],
      ]);
      // The version of the season's survey questions that was published when it opened.
      expect(row.every((each) => each.form_definition_id === LEADER_FORM)).toBe(true);
      const queued = await value<string[]>(
        `select coalesce(array_agg(recipient order by recipient), '{}') as value from email_outbox
        where kind = 'survey.invitation' and recipient like '%.example@example.org'`,
      );
      expect(queued).toEqual(['verified.example@example.org']);
    },
    LONG_TIMEOUT,
  );
});

describe('remindSurvey: only an open, not-ended survey, at most once in 20 h, only to people without a sent response', () => {
  const remind = (survey: string, now?: Date) =>
    asManager(async (client) =>
      remindSurvey(client, {
        id: survey,
        expected: await versionOf(survey),
        href: HREF,
        settings: SETTINGS,
        ...(now === undefined ? {} : { now }),
      }),
    );

  async function person(name: string): Promise<string> {
    const id = await value<string>(
      `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff') returning id::text as value`,
      [name],
    );
    await admin(
      `insert into person_contact (person_id, email, verified_at) values ($1, $2, now())`,
      [id, `${name.toLowerCase()}@remind.example.org`],
    );
    return id;
  }

  async function openFor(state: string, closesIn: number, people: string[]): Promise<string> {
    const survey = await value<string>(
      `insert into survey (season_id, title, closes_on, state, form_definition_id, opened_at, closed_at)
       values ($1, '{"en":"Example survey"}', current_date + $2::int, $3, $4,
               case when $3 = 'draft' then null else now() - interval '3 days' end,
               case when $3 = 'closed' then now() else null end)
       returning id::text as value`,
      [SUMMER_CAMPS, closesIn, state, state === 'draft' ? null : LEADER_FORM],
    );
    for (const each of people) {
      await admin(
        `insert into survey_assignment (survey_id, season_id, person_id) values ($1, $2, $3)`,
        [survey, SUMMER_CAMPS, each],
      );
    }
    return survey;
  }

  test(
    'a draft, a closed survey and one past its closing day are refused',
    async () => {
      const [vera] = [await person('Vera')];
      expect(await codeOf(remind(await openFor('draft', 30, [])))).toBe('not_open');
      expect(await codeOf(remind(await openFor('closed', 30, [])))).toBe('not_open');
      expect(await codeOf(remind(await openFor('open', -2, [vera])))).toBe('closed');
      expect(await codeOf(remind(await openFor('open', 30, [vera])))).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'a reminder goes to the people without a sent response, and the next within 20 hours is refused',
    async () => {
      const sent = await person('Sofia');
      const waiting = await person('Willa');
      const survey = await openFor('open', 30, [sent, waiting]);
      await admin(
        `insert into survey_response (survey_id, season_id, assignment_id, person_id, form_definition_id, state, sent_at)
       select $1, $2, a.id, a.person_id, $3, 'sent', now() from survey_assignment a where a.survey_id = $1 and a.person_id = $4`,
        [survey, SUMMER_CAMPS, LEADER_FORM, sent],
      );
      const first = await remind(survey);
      expect(first).toEqual({ people: 1, emailed: 1, unreachable: 0 });
      const queued = await value<string[]>(
        `select coalesce(array_agg(recipient order by recipient), '{}') as value from email_outbox
        where kind = 'survey.reminder' and recipient in ('sofia@remind.example.org', 'willa@remind.example.org')`,
      );
      expect(queued).toEqual(['willa@remind.example.org']);
      const hour = 3_600_000;
      expect(await codeOf(remind(survey, new Date(Date.now() + 19 * hour)))).toBe('too_soon');
      expect(await codeOf(remind(survey, new Date(Date.now() + 21 * hour)))).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

describe("createSurvey with starter 'leader' fills the season's survey draft only when the season has no survey version", () => {
  const versionsOf = (seasonId: string) =>
    value<number>(
      `select count(*)::int as value from form_definition where kind = 'survey' and season_id = $1`,
      [seasonId],
    );
  const create = (seasonId: string, starter: string) =>
    asManager((client) =>
      createSurvey(client, { season: seasonId, title: 'Example evaluation', starter, person: SAM }),
    );

  test(
    'a season with no survey version gets one draft with the leader evaluation, once',
    async () => {
      const fresh = await season(null);
      await create(fresh, 'leader');
      expect(await versionsOf(fresh)).toBe(1);
      const saved = await value<{ questions: unknown[] }>(
        `select schema as value from form_definition where kind = 'survey' and season_id = $1`,
        [fresh],
      );
      expect(saved.questions).toHaveLength(leaderEvaluation().questions.length);
      // A second survey of the season finds a version and leaves the draft as it is.
      await create(fresh, 'leader');
      expect(await versionsOf(fresh)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'a season that has survey versions gets no other, and the blank starter fills nothing',
    async () => {
      const before = await versionsOf(SUMMER_CAMPS);
      await create(SUMMER_CAMPS, 'leader');
      expect(await versionsOf(SUMMER_CAMPS)).toBe(before);
      const blank = await season(null);
      await create(blank, 'blank');
      expect(await versionsOf(blank)).toBe(0);
    },
    LONG_TIMEOUT,
  );
});

describe('saveOwnResponse: draft validated as draft and send as submit; stale version, closed survey and sent response refused', () => {
  const NADIA = teamPerson(1);
  const RADU = teamPerson(6);
  const FIVE = teamPerson(5);
  const complete =
    SEED_SURVEY_RESPONSES.find((row) => row.surveyId === LEADER_SURVEY && row.personId === RADU)
      ?.answers ?? {};
  const save = (
    person: string,
    survey: string,
    options: { answers: unknown; send: boolean; expected: number | null },
  ) =>
    asPerson(person, (client) =>
      saveOwnResponse(client, { person, survey, notes: {}, ...options }),
    );

  test(
    'a draft is saved with part of the answers, a stale version is refused, a send needs the whole',
    async () => {
      const version = await value<number>(
        `select version as value from survey_response where person_id = $1 and survey_id = $2`,
        [NADIA, LEADER_SURVEY],
      );
      const stale = save(NADIA, LEADER_SURVEY, { answers: {}, send: false, expected: version + 5 });
      expect(await codeOf(stale)).toBe('stale');
      expect(
        await save(NADIA, LEADER_SURVEY, { answers: {}, send: false, expected: version }),
      ).toBe('saved');
      // The same part of the answers is refused as a send: the required questions are missing.
      expect(
        await codeOf(
          save(NADIA, LEADER_SURVEY, { answers: {}, send: true, expected: version + 1 }),
        ),
      ).toBe('answers');
      expect(
        await save(NADIA, LEADER_SURVEY, { answers: complete, send: true, expected: version + 1 }),
      ).toBe('sent');
    },
    LONG_TIMEOUT,
  );

  test(
    'a response that was sent is refused whatever it is given, and a closed survey takes none',
    async () => {
      expect(
        await codeOf(save(NADIA, LEADER_SURVEY, { answers: complete, send: true, expected: 99 })),
      ).toBe('sent');
      expect(
        await codeOf(save(RADU, LEADER_SURVEY, { answers: {}, send: false, expected: 1 })),
      ).toBe('sent');
      // The fifth person was sent the closed check-in and never answered it.
      expect(
        await codeOf(save(FIVE, CHECKIN_SURVEY, { answers: {}, send: false, expected: null })),
      ).toBe('closed');
      const page = await asPerson(FIVE, (client) => ownSurvey(client, FIVE, CHECKIN_SURVEY));
      expect(page.open).toBe(false);
    },
    LONG_TIMEOUT,
  );
});

const SHEET_WORDS: SheetWords = {
  sheet: 'Example',
  familyName: 'Family',
  givenName: 'Given',
  team: 'Team',
  stateHead: 'State',
  state: (state) => state,
  sentAt: 'Sent',
  day: (day) => day,
};

describe("surveyResults narrows only to a team present among the respondents ('none' for no team)", () => {
  const results = (team: string | null, ownTeams: readonly string[] = []) =>
    asManager((client) => surveyResults(client, CHECKIN_SURVEY, { team, locale: 'en', ownTeams }));

  test(
    'a team of the respondents and none narrow the responses, a team that is not there narrows nothing',
    async () => {
      const everyone = await results(null);
      expect(everyone).toMatchObject({ team: null, sent: 8 });
      const north = await results(TEAM_NORTH);
      expect(north).toMatchObject({ team: TEAM_NORTH, sent: 4 });
      const riverside = await results(TEAM_RIVERSIDE);
      expect(riverside).toMatchObject({ team: TEAM_RIVERSIDE, sent: 2 });
      const none = await results('none');
      expect(none).toMatchObject({ team: 'none', sent: 2 });
      const absent = await results('5eed0203-0021-4000-8000-0000000000ff');
      expect(absent).toMatchObject({ team: null, sent: 8 });
      // The per-team lines are over every response whatever the page is narrowed to.
      expect(north.teams.map((line) => line.people)).toEqual(
        everyone.teams.map((line) => line.people),
      );
    },
    LONG_TIMEOUT,
  );

  // docs/slices/P1-24.md, 2.3, rule 10.
  test(
    'whoever was in a team is given none of its answers: not in the sums, the texts, the page of one person, the sheet',
    async () => {
      const everyone = await results(null);
      const theirs = await results(null, [TEAM_RIVERSIDE]);
      expect(theirs.sent).toBe(everyone.sent - 2);
      const line = theirs.teams.find((each) => each.team === TEAM_RIVERSIDE);
      expect(line).toMatchObject({ own: true });
      expect(line?.averages.every((average) => average === null)).toBe(true);
      expect(theirs.teams.filter((each) => each.own)).toHaveLength(1);
      const own = new Set(
        theirs.respondents
          .filter((each) => each.team === TEAM_RIVERSIDE)
          .map((each) => each.assignment),
      );
      expect(own.size).toBeGreaterThan(0);
      const written = theirs.questions.flatMap((each) => (each.kind === 'text' ? each.texts : []));
      expect(written.filter((each) => own.has(each.assignment))).toEqual([]);
      // Asked for by its address the team is none of theirs to narrow to.
      expect(await results(TEAM_RIVERSIDE, [TEAM_RIVERSIDE])).toMatchObject({
        team: null,
        sent: everyone.sent - 2,
      });

      const [assignment = ''] = own;
      const answers = (ownTeams: readonly string[]) =>
        asManager((client) => respondentAnswers(client, CHECKIN_SURVEY, assignment, ownTeams));
      expect((await answers([])).own).toBe(false);
      expect(await answers([TEAM_RIVERSIDE])).toMatchObject({ own: true, response: null });

      const sheet = (ownTeams: readonly string[]) =>
        asManager((client) =>
          resultsSheet(client, CHECKIN_SURVEY, { locale: 'en', words: SHEET_WORDS, ownTeams }),
        );
      const answered = async (ownTeams: readonly string[]): Promise<number> =>
        (await sheet(ownTeams)).sheet.rows.filter((row) =>
          row.slice(5).some((cell) => cell !== null),
        ).length;
      expect(await answered([TEAM_RIVERSIDE])).toBe((await answered([])) - 2);
    },
    LONG_TIMEOUT,
  );

  test(
    'a question that fewer than three of a group answered has no average and no counts',
    async () => {
      const riverside = await results(TEAM_RIVERSIDE);
      expect(riverside.sent).toBe(2);
      const kinds = (page: typeof riverside) => new Set(page.questions.map((each) => each.kind));
      expect([...kinds(riverside)].filter((kind) => kind !== 'few' && kind !== 'text')).toEqual([]);
      expect(kinds(riverside)).toContain('few');
      expect(kinds(await results(TEAM_NORTH))).not.toContain('few');
      const line = riverside.teams.find((each) => each.team === TEAM_RIVERSIDE);
      expect(line?.averages.every((average) => average === null)).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    'the teams of the reader are read in their own context',
    async () => {
      expect(await asPerson(teamPerson(1), (client) => readersTeams(client))).toContain(TEAM_NORTH);
      expect(await asPerson(SAM, (client) => readersTeams(client))).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

describe('every read of respondents and answers is a data_access_event; the sheet is recorded as an export', () => {
  /** The events of `subject` after `since`, in order. */
  async function eventsAfter(
    since: number,
  ): Promise<{ kind: string; subject: string; row_count: number }[]> {
    return withClient(database.urls.admin, async (client) => {
      const { rows } = await client.query<{ kind: string; subject: string; row_count: number }>(
        `select kind, subject, row_count from data_access_event
          where id > $1 and actor_person = $2 order by id`,
        [since, SAM],
      );
      return rows;
    });
  }
  const last = () =>
    value<number>(`select coalesce(max(id), 0)::int as value from data_access_event`);

  test(
    'respondents, results and one respondent are reads, the sheet is an export',
    async () => {
      const start = await last();
      await asManager((client) => readRespondents(client, CHECKIN_SURVEY));
      expect(await eventsAfter(start)).toEqual([
        { kind: 'read', subject: 'survey_respondents', row_count: 12 },
      ]);

      const second = await last();
      await asManager((client) =>
        surveyResults(client, CHECKIN_SURVEY, { team: null, locale: 'en', ownTeams: [] }),
      );
      expect((await eventsAfter(second)).map((row) => [row.kind, row.subject])).toEqual([
        ['read', 'survey_respondents'],
        ['read', 'survey_response'],
      ]);

      const third = await last();
      await asManager((client) =>
        respondentAnswers(client, CHECKIN_SURVEY, '5eed0307-0003-4000-8000-000000000001', []),
      );
      expect((await eventsAfter(third)).map((row) => [row.kind, row.subject])).toEqual([
        ['read', 'survey_respondents'],
        ['read', 'survey_response'],
      ]);

      const fourth = await last();
      await asManager((client) =>
        resultsSheet(client, CHECKIN_SURVEY, { locale: 'en', words: SHEET_WORDS, ownTeams: [] }),
      );
      const events = await eventsAfter(fourth);
      expect(events.map((row) => [row.kind, row.subject])).toContainEqual([
        'export',
        'survey_response',
      ]);
      expect(events.filter((row) => row.kind === 'export')).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );
});
