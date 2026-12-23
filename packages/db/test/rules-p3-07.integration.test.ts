/**
 * The seven rules of P3-07 that live in 0049_surveys.sql (docs/hardening.md, "The rules their builders named",
 * P3-07): `survey_guard`, the version a survey asks, `survey_assignment_guard`, `survey_response_guard`, the
 * policies `survey_response_read`, `survey_assigned`, `survey_assignment_own` and `survey_response_own`, and
 * `survey_audience`. The seed gives the featured season's three surveys (the check-in closed, the leader
 * evaluation open with notes per day, a draft). Each question runs on one connection in a transaction that is
 * rolled back: the superuser writes what it needs outside every context, then the statement under test runs as
 * `app_rw` in a context written by hand as `withContext` writes one (or as the superuser, for what no grant of
 * `app_rw` reaches). Each rule is asked with the call that must be refused and the same call that must pass.
 * Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SUMMER_CAMPS_2025 = '5eed0002-0000-4000-8000-000000000002';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const TEAM_NORTH = '5eed0203-0021-4000-8000-000000000001';

/** The people of the teams (teams.ts): Nadia is 1, Iris 2, Tomas 3, Radu 6. */
function teamPerson(number: number): string {
  return `5eed0203-0001-4000-8000-${String(number).padStart(12, '0')}`;
}
const NADIA = teamPerson(1);
const IRIS = teamPerson(2);
const TOMAS = teamPerson(3);
const RADU = teamPerson(6);
/** Accepted for the season with no team. */
const ACCEPTED_ALONE = '5eed0001-0000-4000-8000-00000000000a';
/** An applicant who only submitted: not a member of the season. */
const SUBMITTED = '5eed0001-0000-4000-8000-000000000008';

const CHECKIN_FORM = '5eed0307-0001-4000-8000-000000000001';
const LEADER_FORM = '5eed0307-0001-4000-8000-000000000002';
const APPLICATION_FORM = '5eed0008-0000-4000-8000-000000000001';
const CHECKIN_SURVEY = '5eed0307-0002-4000-8000-000000000001';
const LEADER_SURVEY = '5eed0307-0002-4000-8000-000000000002';
const FEEDBACK_SURVEY = '5eed0307-0002-4000-8000-000000000003';
/** Assignments of the seed: 1 is Nadia's of the check-in, 13 Nadia's and 14 Radu's of the evaluation. */
const NADIA_CHECKIN_ASSIGNMENT = '5eed0307-0003-4000-8000-000000000001';
const NADIA_ASSIGNMENT = '5eed0307-0003-4000-8000-000000000013';
/** Responses of the seed: Radu's is sent, Nadia's is a draft. */
const RADU_SENT = '5eed0307-0004-4000-8000-000000000009';
const NADIA_DRAFT = '5eed0307-0004-4000-8000-000000000010';

let database: MigratedDatabase;

interface Hand {
  person?: string;
  purpose?: string;
  permissions?: string[];
  seasons?: string[];
}

interface Refusal {
  code: string | undefined;
  constraint: string | undefined;
}

/** Writes the context `hand` into the open transaction, as `withContext` writes one. */
async function writeContext(client: pg.Client, hand: Hand): Promise<void> {
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', '', true),
            set_config('platform.purpose', $2, true), set_config('platform.permissions', $3, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', $4, true),
            set_config('platform.teams', '', true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [
      hand.person ?? '',
      hand.purpose ?? '',
      (hand.permissions ?? []).join(','),
      (hand.seasons ?? []).join(','),
    ],
  );
}

/**
 * Runs `setup` as the superuser outside every context, then `work` as `role` (the superuser itself when
 * `role` is null) in the context `hand`, in one transaction that is rolled back.
 */
async function inContext<T>(
  hand: Hand,
  work: (client: pg.Client) => Promise<T>,
  options: { role?: string | null; setup?: (client: pg.Client) => Promise<void> } = {},
): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await options.setup?.(client);
      const role = options.role === undefined ? 'app_rw' : options.role;
      if (role !== null) await client.query(`set local role ${role}`);
      await writeContext(client, hand);
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

/** The refusal `work` ends in, or null when it went through. */
async function refusalOf(
  client: pg.Client,
  text: string,
  values: unknown[],
): Promise<Refusal | null> {
  await client.query('savepoint attempt');
  try {
    await client.query(text, values);
    await client.query('release savepoint attempt');
    return null;
  } catch (error) {
    await client.query('rollback to savepoint attempt');
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

async function column<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T[]> {
  const { rows } = await client.query<{ value: T }>(text, values);
  return rows.map((row) => row.value);
}

const MANAGER: Hand = { person: SAM, purpose: 'surveys.manage', permissions: ['surveys.manage'] };

/** The statement of `survey_guard` and of the checks beside it. */
function refused(constraint: string): Refusal {
  return { code: '23514', constraint };
}

/** Archives the featured season past `season_guard`, in Sam's context for seasons, as h4's tests do. */
async function archive(client: pg.Client): Promise<void> {
  await writeContext(client, {
    person: SAM,
    purpose: 'seasons.manage',
    permissions: ['seasons.manage'],
  });
  await client.query('alter table season disable trigger season_guard');
  await client.query(`update season set state = 'archived', featured = false where id = $1`, [
    SUMMER_CAMPS,
  ]);
  await client.query('alter table season enable always trigger season_guard');
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
});

describe('survey_guard: words, audience, notes change only while draft; states only draft to open to closed; only a draft is removed; nothing of an archived season changes', () => {
  test(
    'the words, the audience and the notes of a draft change, those of an open survey do not',
    async () => {
      const results = await inContext(MANAGER, async (client) => {
        const edits: [string, string][] = [
          ['title', `title = '{"en":"Example renamed"}'`],
          ['intro', `intro = '{"en":"Example intro"}'`],
          ['audience', `audience = '{"statuses":["accepted"]}'`],
          ['daily_notes', `daily_notes = not daily_notes`],
        ];
        const draft: Record<string, Refusal | null> = {};
        const open: Record<string, Refusal | null> = {};
        for (const [name, set] of edits) {
          draft[name] = await refusalOf(client, `update survey set ${set} where id = $1`, [
            FEEDBACK_SURVEY,
          ]);
          open[name] = await refusalOf(client, `update survey set ${set} where id = $1`, [
            LEADER_SURVEY,
          ]);
        }
        // What an open survey may still change: its reminder count.
        const reminders = await refusalOf(client, `update survey set reminders = 1 where id = $1`, [
          LEADER_SURVEY,
        ]);
        return { draft, open, reminders };
      });
      expect(results.draft).toEqual({
        title: null,
        intro: null,
        audience: null,
        daily_notes: null,
      });
      expect(results.open).toEqual({
        title: refused('survey_fixed'),
        intro: refused('survey_fixed'),
        audience: refused('survey_fixed'),
        daily_notes: refused('survey_fixed'),
      });
      expect(results.reminders).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'a closed survey keeps its words as well',
    async () => {
      const results = await inContext(MANAGER, async (client) => ({
        refused: await refusalOf(
          client,
          `update survey set title = '{"en":"Example renamed"}' where id = $1`,
          [CHECKIN_SURVEY],
        ),
      }));
      expect(results.refused).toEqual(refused('survey_fixed'));
    },
    LONG_TIMEOUT,
  );

  test(
    'the states go draft to open to closed and no other way',
    async () => {
      const results = await inContext(MANAGER, async (client) => {
        const toClosedFromDraft = await refusalOf(
          client,
          `update survey set state = 'closed' where id = $1`,
          [FEEDBACK_SURVEY],
        );
        const toDraftFromOpen = await refusalOf(
          client,
          `update survey set state = 'draft' where id = $1`,
          [LEADER_SURVEY],
        );
        const toOpenFromClosed = await refusalOf(
          client,
          `update survey set state = 'open' where id = $1`,
          [CHECKIN_SURVEY],
        );
        const opening = await refusalOf(
          client,
          `update survey set state = 'open', closes_on = '2027-08-20', form_definition_id = $2 where id = $1`,
          [FEEDBACK_SURVEY, LEADER_FORM],
        );
        const closing = await refusalOf(
          client,
          `update survey set state = 'closed' where id = $1`,
          [LEADER_SURVEY],
        );
        return { toClosedFromDraft, toDraftFromOpen, toOpenFromClosed, opening, closing };
      });
      expect(results.toClosedFromDraft).toEqual(refused('survey_state'));
      expect(results.toDraftFromOpen).toEqual(refused('survey_state'));
      expect(results.toOpenFromClosed).toEqual(refused('survey_state'));
      expect(results.opening).toBeNull();
      expect(results.closing).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'only a draft is removed',
    async () => {
      const results = await inContext(MANAGER, async (client) => ({
        open: await refusalOf(client, `delete from survey where id = $1`, [LEADER_SURVEY]),
        closed: await refusalOf(client, `delete from survey where id = $1`, [CHECKIN_SURVEY]),
        draft: await refusalOf(client, `delete from survey where id = $1`, [FEEDBACK_SURVEY]),
      }));
      expect(results.open).toEqual(refused('survey_not_draft'));
      expect(results.closed).toEqual(refused('survey_not_draft'));
      expect(results.draft).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'a draft of an archived season keeps its words',
    async () => {
      const edit = `update survey set title = '{"en":"Example renamed"}' where id = $1`;
      const live = await inContext(MANAGER, (client) => refusalOf(client, edit, [FEEDBACK_SURVEY]));
      const archived = await inContext(
        MANAGER,
        (client) => refusalOf(client, edit, [FEEDBACK_SURVEY]),
        {
          setup: archive,
        },
      );
      expect(live).toBeNull();
      expect(archived).toEqual(refused('survey_archived'));
    },
    LONG_TIMEOUT,
  );
});

describe("survey_guard: form_definition_id must be a published 'survey' definition of the same season", () => {
  test(
    'a published survey version of the season is taken, another kind, a draft and another season are refused',
    async () => {
      const set = `update survey set form_definition_id = $2 where id = $1`;
      const results = await inContext(
        MANAGER,
        async (client) => {
          const draftVersion = await column<string>(
            client,
            `select id::text as value from form_definition where kind = 'survey' and status = 'draft' and season_id = $1`,
            [SUMMER_CAMPS],
          );
          const otherSeason = await column<string>(
            client,
            `select id::text as value from form_definition where kind = 'survey' and season_id = $1`,
            [SUMMER_CAMPS_2025],
          );
          return {
            published: await refusalOf(client, set, [FEEDBACK_SURVEY, CHECKIN_FORM]),
            application: await refusalOf(client, set, [FEEDBACK_SURVEY, APPLICATION_FORM]),
            draft: await refusalOf(client, set, [FEEDBACK_SURVEY, draftVersion[0]]),
            other: await refusalOf(client, set, [FEEDBACK_SURVEY, otherSeason[0]]),
          };
        },
        {
          setup: async (client) => {
            // A draft survey version of the season and a published one of the earlier season, by the
            // superuser, which the form guards let a context-free statement write.
            await client.query(
              `insert into form_definition (season_id, kind, version, status, schema, created_by, published_at, published_by)
               values ($1, 'survey', 9, 'draft', '{"questions":[]}'::jsonb, $3, null, null),
                      ($2, 'survey', 1, 'published', '{"questions":[]}'::jsonb, $3, now(), $3)`,
              [SUMMER_CAMPS, SUMMER_CAMPS_2025, SAM],
            );
          },
        },
      );
      expect(results.published).toBeNull();
      expect(results.application).toEqual(refused('survey_questions'));
      expect(results.draft).toEqual(refused('survey_questions'));
      expect(results.other).toEqual(refused('survey_questions'));
    },
    LONG_TIMEOUT,
  );
});

/** An open survey of the season for its accepted people, written by the superuser. */
async function openSurvey(client: pg.Client, dailyNotes: boolean): Promise<string> {
  const made = await client.query<{ id: string }>(
    `insert into survey (season_id, title, audience, daily_notes, closes_on, state, form_definition_id, opened_at)
     values ($1, '{"en":"Example check"}', '{"statuses":["accepted"]}', $2, '2027-08-20', 'open', $3, now())
     returning id::text as id`,
    [SUMMER_CAMPS, dailyNotes, LEADER_FORM],
  );
  return made.rows[0]?.id ?? '';
}

describe('survey_assignment_guard: inserted only while the survey is open; survey, person and team never change except team going null', () => {
  test(
    'people are added to an open survey, not to a draft or a closed one',
    async () => {
      let open = '';
      const results = await inContext(
        MANAGER,
        async (client) => {
          const add = `insert into survey_assignment (survey_id, season_id, person_id) values ($1, $2, $3)`;
          return {
            open: await refusalOf(client, add, [open, SUMMER_CAMPS, TOMAS]),
            draft: await refusalOf(client, add, [FEEDBACK_SURVEY, SUMMER_CAMPS, TOMAS]),
            closed: await refusalOf(client, add, [CHECKIN_SURVEY, SUMMER_CAMPS, IRIS]),
          };
        },
        {
          setup: async (client) => {
            open = await openSurvey(client, false);
          },
        },
      );
      expect(results.open).toBeNull();
      expect(results.draft).toEqual(refused('survey_assignment_open'));
      expect(results.closed).toEqual(refused('survey_assignment_open'));
    },
    LONG_TIMEOUT,
  );

  test(
    'the survey, the person and the team of an assignment do not change, the team may go to null',
    async () => {
      const results = await inContext(
        MANAGER,
        async (client) => {
          const update = (set: string) =>
            refusalOf(client, `update survey_assignment set ${set} where id = $1`, [
              NADIA_ASSIGNMENT,
            ]);
          return {
            person: await update(`person_id = '${IRIS}'`),
            survey: await update(`survey_id = '${FEEDBACK_SURVEY}'`),
            team: await update(`team_id = '5eed0203-0021-4000-8000-000000000002'`),
            nullTeam: await update(`team_id = null`),
            invited: await update(`invited_at = now()`),
          };
        },
        { role: null },
      );
      expect(results.person).toEqual(refused('survey_assignment_fixed'));
      expect(results.survey).toEqual(refused('survey_assignment_fixed'));
      expect(results.team).toEqual(refused('survey_assignment_fixed'));
      expect(results.nullTeam).toBeNull();
      expect(results.invited).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

describe('survey_response_guard', () => {
  const answer = `update survey_response set answers = '{}'::jsonb where id = $1`;

  /** Gives Iris an assignment of the open evaluation, which has no response yet. */
  async function assignIris(client: pg.Client): Promise<void> {
    await client.query(
      `insert into survey_assignment (id, survey_id, season_id, person_id) values ($1, $2, $3, $4)`,
      ['5eed0307-0003-4000-8000-0000000000f1', LEADER_SURVEY, SUMMER_CAMPS, IRIS],
    );
  }
  const IRIS_ASSIGNMENT = '5eed0307-0003-4000-8000-0000000000f1';
  const start = (person: string, form: string) =>
    `insert into survey_response (survey_id, season_id, assignment_id, person_id, form_definition_id)
     values ('${LEADER_SURVEY}', '${SUMMER_CAMPS}', '${IRIS_ASSIGNMENT}', '${person}', '${form}')`;

  test(
    "a response is the person's own assignment",
    async () => {
      const results = await inContext(
        // A context that reads every assignment of the season, so that the guard, not row security, is what
        // answers: Tomas writes a response under Iris's assignment, in his own name.
        { person: TOMAS, purpose: 'surveys.manage', permissions: ['surveys.manage'] },
        async (client) => ({
          other: await refusalOf(client, start(TOMAS, LEADER_FORM), []),
        }),
        { setup: assignIris },
      );
      expect(results.other).toEqual(refused('survey_response_assignment'));
      const own = await inContext(
        { person: IRIS },
        (client) => refusalOf(client, start(IRIS, LEADER_FORM), []),
        {
          setup: assignIris,
        },
      );
      expect(own).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    "the version of a response equals the survey's",
    async () => {
      const wrong = await inContext(
        { person: IRIS },
        (client) => refusalOf(client, start(IRIS, CHECKIN_FORM), []),
        {
          setup: assignIris,
        },
      );
      expect(wrong).toEqual(refused('survey_response_version'));
    },
    LONG_TIMEOUT,
  );

  test(
    "a response is taken while the survey is open and its closing day has not passed in the season's time zone",
    async () => {
      // The closing day set to today, then to yesterday, in the season's own time zone.
      const closeOn = (offset: number) => async (client: pg.Client) => {
        await client.query(
          `update survey set closes_on = ((now() at time zone (select time_zone from season where id = $1))::date + $2::int)
            where id = $3`,
          [SUMMER_CAMPS, offset, LEADER_SURVEY],
        );
      };
      const onTheDay = await inContext(
        { person: NADIA },
        (client) => refusalOf(client, answer, [NADIA_DRAFT]),
        {
          setup: closeOn(0),
        },
      );
      const afterTheDay = await inContext(
        { person: NADIA },
        (client) => refusalOf(client, answer, [NADIA_DRAFT]),
        {
          setup: closeOn(-1),
        },
      );
      const closed = await inContext(
        { person: NADIA },
        (client) => refusalOf(client, answer, [NADIA_DRAFT]),
        {
          setup: async (client) => {
            await client.query(
              `update survey set state = 'closed', closed_at = now() where id = $1`,
              [LEADER_SURVEY],
            );
          },
        },
      );
      expect(onTheDay).toBeNull();
      expect(afterTheDay).toEqual(refused('survey_response_closed'));
      expect(closed).toEqual(refused('survey_response_closed'));
    },
    LONG_TIMEOUT,
  );

  test(
    "the closing day is read in the season's time zone, not in UTC",
    async () => {
      // One zone far ahead of UTC and one far behind: at any moment one of them is on another date than UTC.
      for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
        const closeOn = (offset: number) => async (client: pg.Client) => {
          await client.query('alter table season disable trigger season_guard');
          await client.query(`update season set time_zone = $2 where id = $1`, [
            SUMMER_CAMPS,
            zone,
          ]);
          await client.query('alter table season enable always trigger season_guard');
          await client.query(
            `update survey set closes_on = ((now() at time zone $2)::date + $3::int) where id = $1`,
            [LEADER_SURVEY, zone, offset],
          );
        };
        const today = await inContext(
          { person: NADIA },
          (client) => refusalOf(client, answer, [NADIA_DRAFT]),
          { setup: closeOn(0) },
        );
        const yesterday = await inContext(
          { person: NADIA },
          (client) => refusalOf(client, answer, [NADIA_DRAFT]),
          { setup: closeOn(-1) },
        );
        expect([zone, today]).toEqual([zone, null]);
        expect([zone, yesterday]).toEqual([zone, refused('survey_response_closed')]);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'notes are for the mission days of a survey that takes daily notes',
    async () => {
      const notes = (day: string) =>
        `update survey_response set days = '{"${day}":"Example note"}'::jsonb where id = $1`;
      const results = await inContext({ person: NADIA }, async (client) => ({
        inside: await refusalOf(client, notes('2027-08-05'), [NADIA_DRAFT]),
        before: await refusalOf(client, notes('2027-07-20'), [NADIA_DRAFT]),
        after: await refusalOf(client, notes('2027-09-30'), [NADIA_DRAFT]),
      }));
      expect(results.inside).toBeNull();
      expect(results.before).toEqual(refused('survey_response_days'));
      expect(results.after).toEqual(refused('survey_response_days'));

      // A survey that takes no daily notes refuses a note on a mission day.
      let plain = '';
      let plainAssignment = '';
      const withoutNotes = await inContext(
        { person: TOMAS },
        async (client) => {
          const insert = (days: string) =>
            `insert into survey_response (survey_id, season_id, assignment_id, person_id, form_definition_id, days)
             values ('${plain}', '${SUMMER_CAMPS}', '${plainAssignment}', '${TOMAS}', '${LEADER_FORM}', '${days}'::jsonb)`;
          return {
            note: await refusalOf(client, insert('{"2027-08-05":"Example note"}'), []),
            none: await refusalOf(client, insert('{}'), []),
          };
        },
        {
          setup: async (client) => {
            plain = await openSurvey(client, false);
            const made = await client.query<{ id: string }>(
              `insert into survey_assignment (survey_id, season_id, person_id) values ($1, $2, $3) returning id::text as id`,
              [plain, SUMMER_CAMPS, TOMAS],
            );
            plainAssignment = made.rows[0]?.id ?? '';
          },
        },
      );
      expect(withoutNotes.note).toEqual(refused('survey_response_days'));
      expect(withoutNotes.none).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'a sent response never changes, a draft does',
    async () => {
      const results = await inContext({ person: RADU }, async (client) => ({
        sent: await refusalOf(client, answer, [RADU_SENT]),
      }));
      expect(results.sent).toEqual(refused('survey_response_sent'));
      const draft = await inContext({ person: NADIA }, (client) =>
        refusalOf(client, answer, [NADIA_DRAFT]),
      );
      expect(draft).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'a response is never deleted, whoever deletes it',
    async () => {
      const results = await inContext(
        {},
        async (client) => ({
          sent: await refusalOf(client, `delete from survey_response where id = $1`, [RADU_SENT]),
          draft: await refusalOf(client, `delete from survey_response where id = $1`, [
            NADIA_DRAFT,
          ]),
        }),
        { role: null },
      );
      expect(results.sent).toEqual(refused('survey_response_kept'));
      expect(results.draft).toEqual(refused('survey_response_kept'));
    },
    LONG_TIMEOUT,
  );
});

describe('survey_response_read: staff read only sent responses, only in seasons reached for surveys.manage', () => {
  const read = `select id::text as value from survey_response order by id`;

  test(
    'staff of the season see the sent responses and not the drafts',
    async () => {
      const ids = await inContext(MANAGER, (client) => column<string>(client, read));
      expect(ids).toContain(RADU_SENT);
      expect(ids).not.toContain(NADIA_DRAFT);
      const drafts = await inContext(MANAGER, (client) =>
        column<string>(
          client,
          `select id::text as value from survey_response where state = 'draft'`,
        ),
      );
      expect(drafts).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a context made for surveys.manage that reaches another season sees none, one that reaches this season sees them',
    async () => {
      const scoped = (seasons: string[]): Hand => ({
        person: SAM,
        purpose: 'surveys.manage',
        seasons,
      });
      const reached = await inContext(scoped([SUMMER_CAMPS]), (client) =>
        column<string>(client, read),
      );
      const elsewhere = await inContext(scoped([SUMMER_CAMPS_2025]), (client) =>
        column<string>(client, read),
      );
      const other = await inContext(
        { person: SAM, purpose: 'newsletter.manage', seasons: [SUMMER_CAMPS] },
        (client) => column<string>(client, read),
      );
      expect(reached).toContain(RADU_SENT);
      expect(elsewhere).toEqual([]);
      expect(other).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

describe('survey_assigned, survey_assignment_own, survey_response_own: a person reads their own, writes their own response in a context with no purpose', () => {
  const surveys = `select id::text as value from survey order by id`;

  test(
    'a person reads the non-draft surveys sent to them and not a draft sent to them',
    async () => {
      const seen = await inContext({ person: NADIA }, (client) => column<string>(client, surveys), {
        setup: async (client) => {
          // The draft survey sent to Nadia by a statement outside every context.
          await client.query(
            `insert into survey_assignment (survey_id, season_id, person_id) values ($1, $2, $3)`,
            [FEEDBACK_SURVEY, SUMMER_CAMPS, NADIA],
          );
        },
      });
      expect(seen).toEqual([CHECKIN_SURVEY, LEADER_SURVEY]);
      const withPurpose = await inContext(
        { person: NADIA, purpose: 'newsletter.manage' },
        (client) => column<string>(client, surveys),
      );
      expect(withPurpose).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a person reads their own assignments and responses, in a context with no purpose',
    async () => {
      const assignments = `select id::text as value from survey_assignment order by id`;
      const responses = `select id::text as value from survey_response order by id`;
      const own = await inContext({ person: NADIA }, async (client) => ({
        assignments: await column<string>(client, assignments),
        responses: await column<string>(client, responses),
      }));
      expect(own.assignments).toEqual([NADIA_CHECKIN_ASSIGNMENT, NADIA_ASSIGNMENT]);
      expect(own.responses).toContain(NADIA_DRAFT);
      expect(own.responses).not.toContain(RADU_SENT);
      const withPurpose = await inContext(
        { person: NADIA, purpose: 'newsletter.manage' },
        async (client) => ({
          assignments: await column<string>(client, assignments),
          responses: await column<string>(client, responses),
        }),
      );
      expect(withPurpose).toEqual({ assignments: [], responses: [] });
    },
    LONG_TIMEOUT,
  );

  test(
    'a person writes their own response in a context with no purpose and not in one made for a purpose',
    async () => {
      const answer = `update survey_response set answers = '{}'::jsonb where id = $1`;
      const plain = await inContext(
        { person: NADIA },
        async (client) => (await client.query(answer, [NADIA_DRAFT])).rowCount,
      );
      const purposed = await inContext(
        { person: NADIA, purpose: 'newsletter.manage' },
        async (client) => (await client.query(answer, [NADIA_DRAFT])).rowCount,
      );
      const someoneElse = await inContext(
        { person: IRIS },
        async (client) => (await client.query(answer, [NADIA_DRAFT])).rowCount,
      );
      expect(plain).toBe(1);
      expect(purposed).toBe(0);
      expect(someoneElse).toBe(0);
    },
    LONG_TIMEOUT,
  );
});

describe('survey_audience', () => {
  /** The people the audience `audience` reaches, for a draft written by the superuser, asked as `hand`. */
  async function reached(audience: object, hand: Hand = MANAGER): Promise<string[]> {
    let survey = '';
    return inContext(
      hand,
      (client) =>
        column<string>(
          client,
          `select person::text as value from survey_audience($1) order by person`,
          [survey],
        ),
      {
        setup: async (client) => {
          const made = await client.query<{ id: string }>(
            `insert into survey (season_id, title, audience) values ($1, '{"en":"Example"}', $2::jsonb)
             returning id::text as id`,
            [SUMMER_CAMPS, JSON.stringify(audience)],
          );
          survey = made.rows[0]?.id ?? '';
        },
      },
    );
  }

  test(
    'with nothing named it is everyone in the season, an applicant who is not accepted excluded',
    async () => {
      const everyone = await reached({});
      expect(everyone).toContain(NADIA);
      expect(everyone).toContain(RADU);
      expect(everyone).toContain(ACCEPTED_ALONE);
      expect(everyone).not.toContain(SUBMITTED);
    },
    LONG_TIMEOUT,
  );

  test(
    'every list named narrows it, and the picked people are added to it',
    async () => {
      const north = await reached({ statuses: ['accepted'], teams: [TEAM_NORTH] });
      expect(north).toContain(NADIA);
      expect(north).toContain(TOMAS);
      expect(north).not.toContain(RADU);
      expect(north).not.toContain(ACCEPTED_ALONE);

      // A list that nobody passes alongside another one that is passed: the lists are met together.
      const none = await reached({ statuses: ['waitlisted'], teams: [TEAM_NORTH] });
      expect(none).toEqual([]);

      const withPicked = await reached({
        statuses: ['accepted'],
        teams: [TEAM_NORTH],
        people: [ACCEPTED_ALONE],
      });
      expect(withPicked).toEqual([...north, ACCEPTED_ALONE].sort());

      const leaders = await reached({ roles: ['team_leader'] });
      expect(leaders).toContain(RADU);
      expect(leaders).not.toContain(TOMAS);
    },
    LONG_TIMEOUT,
  );

  test(
    'with only picked people named it is those people, and a picked person outside the season is not added',
    async () => {
      expect(await reached({ people: [RADU, TOMAS] })).toEqual([TOMAS, RADU].sort());
      expect(await reached({ people: [SUBMITTED] })).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a context that does not reach the season for surveys.manage is given nobody',
    async () => {
      expect(
        await reached({}, { person: SAM, purpose: 'newsletter.manage', seasons: [SUMMER_CAMPS] }),
      ).toEqual([]);
      expect(
        await reached({}, { person: SAM, purpose: 'surveys.manage', seasons: [SUMMER_CAMPS_2025] }),
      ).toEqual([]);
      expect(
        (await reached({}, { person: SAM, purpose: 'surveys.manage', seasons: [SUMMER_CAMPS] }))
          .length,
      ).toBeGreaterThan(0);
    },
    LONG_TIMEOUT,
  );
});
