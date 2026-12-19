/**
 * The hardening review H4 (docs/hardening.md, "Hardening review H4"), findings P3-07.1, P3-07.2, P3-07.3,
 * P2-08.1, P2-08.2, P2-08.3 and P2-08.4, each as a test of 0069_surveys_campaigns.sql and of the campaigns'
 * delivery. The seed gives the featured season's surveys (the leader evaluation open for its two team
 * leaders, Nadia keeping a draft; a draft survey for the accepted people), its campaigns (the final logistics
 * scheduled for the summer with its twelve recipients waiting; a draft for the West region), its one regional
 * contact (East) and two announcements. Each question runs on one connection: the superuser first writes what
 * it needs outside any context (and archives the season, past `season_guard`, when the question asks), then
 * becomes `app_rw` or `worker_rw` with a context written by hand as `withContext` writes it; everything is
 * rolled back. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { scheduleCampaign } from '../../email/src/campaigns/campaigns.ts';
import { deliverCampaigns } from '../../email/src/campaigns/delivery.ts';
import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SUMMER_CAMPS_2025 = '5eed0002-0000-4000-8000-000000000002';
const EAST = '5eed0006-0000-4000-8000-000000000001';
const WEST = '5eed0006-0000-4000-8000-000000000002';
const SAM = '5eed0001-0000-4000-8000-000000000004';

/** The people of the teams (teams.ts): Nadia is 1, Iris 2, Tomas 3. */
function teamPerson(number: number): string {
  return `5eed0203-0001-4000-8000-${String(number).padStart(12, '0')}`;
}
const NADIA = teamPerson(1);
const IRIS = teamPerson(2);
const TOMAS = teamPerson(3);

const LEADER_FORM = '5eed0307-0001-4000-8000-000000000002';
const LEADER_SURVEY = '5eed0307-0002-4000-8000-000000000002';
const FEEDBACK_SURVEY = '5eed0307-0002-4000-8000-000000000003';
const NADIA_DRAFT = '5eed0307-0004-4000-8000-000000000010';

const LOGISTICS = '5eed0208-0002-4000-8000-000000000002';
const WEST_DRAFT = '5eed0208-0002-4000-8000-000000000003';
const ANNOUNCEMENT = '5eed0208-0005-4000-8000-000000000001';

const SETTINGS = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org', 'https://www.example.org'],
  appOrigin: 'https://app.example.org',
};

let database: MigratedDatabase;

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
  regions?: string[];
  seasons?: string[];
}

/** A refusal, as the driver gives it. */
interface Refusal {
  code: string | undefined;
  constraint: string | undefined;
}

/** Writes the context `hand` into the transaction open on `client`, as `withContext` writes one. */
async function writeContext(client: pg.Client, hand: Hand): Promise<void> {
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', $2, true),
            set_config('platform.purpose', $3, true), set_config('platform.permissions', $4, true),
            set_config('platform.regions', $5, true), set_config('platform.seasons', $6, true),
            set_config('platform.teams', '', true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [
      hand.person ?? '',
      hand.system ?? '',
      hand.purpose ?? '',
      (hand.permissions ?? []).join(','),
      (hand.regions ?? []).join(','),
      (hand.seasons ?? []).join(','),
    ],
  );
}

/**
 * Archives the featured season as the superuser, past `season_guard`, inside the open transaction: in Sam's
 * context for seasons, so that the transition's history row names him, as h1-season-erasure does it. The
 * question's own context is written after it.
 */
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

/**
 * Runs `setup` as the superuser outside every context, then `work` as `role` in the context `hand`, in one
 * transaction that is rolled back.
 */
async function inContext<T>(
  hand: Hand,
  work: (client: pg.Client) => Promise<T>,
  options: { role?: string; setup?: (client: pg.Client) => Promise<void> } = {},
): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await options.setup?.(client);
      await client.query(`set local role ${options.role ?? 'app_rw'}`);
      await writeContext(client, hand);
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

/** The refusal `work` ends in, or null when it went through. */
async function refusalOf(work: Promise<unknown>): Promise<Refusal | null> {
  try {
    await work;
    return null;
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

/** How many rows a statement changed. */
async function changed(client: pg.Client, text: string, values: unknown[]): Promise<number> {
  return (await client.query(text, values)).rowCount ?? 0;
}

const SURVEYS_MANAGER: Hand = {
  person: SAM,
  purpose: 'surveys.manage',
  permissions: ['surveys.manage'],
};

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
});

describe('P3-07.1: no response is written in an archived season', () => {
  test(
    'a draft of an open survey is not changed once its season is archived',
    async () => {
      const update = `update survey_response set answers = '{}'::jsonb where id = $1`;
      const live = await inContext({ person: NADIA }, (client) =>
        changed(client, update, [NADIA_DRAFT]),
      );
      expect(live).toBe(1);
      const archived = await inContext(
        { person: NADIA },
        (client) => refusalOf(client.query(update, [NADIA_DRAFT])),
        { setup: archive },
      );
      expect(archived).toEqual({ code: '23514', constraint: 'survey_response_closed' });
    },
    LONG_TIMEOUT,
  );

  test(
    'no response is started on an open survey once its season is archived',
    async () => {
      // Iris is given an assignment of the open leader evaluation outside every context, as the seed writes.
      let assignment = '';
      const assign = async (client: pg.Client) => {
        const { rows } = await client.query<{ id: string }>(
          `insert into survey_assignment (survey_id, season_id, person_id)
           values ($1, $2, $3) returning id::text as id`,
          [LEADER_SURVEY, SUMMER_CAMPS, IRIS],
        );
        assignment = rows[0]?.id ?? '';
      };
      const insert = (client: pg.Client) =>
        client.query(
          `insert into survey_response
             (survey_id, season_id, assignment_id, person_id, form_definition_id, answers, days, state)
           values ($1, $2, $3, $4, $5, '{}', '{}', 'draft')`,
          [LEADER_SURVEY, SUMMER_CAMPS, assignment, IRIS, LEADER_FORM],
        );
      const live = await inContext({ person: IRIS }, (client) => refusalOf(insert(client)), {
        setup: assign,
      });
      expect(live).toBeNull();
      const archived = await inContext({ person: IRIS }, (client) => refusalOf(insert(client)), {
        setup: async (client) => {
          await assign(client);
          await archive(client);
        },
      });
      expect(archived).toEqual({ code: '23514', constraint: 'survey_response_closed' });
    },
    LONG_TIMEOUT,
  );
});

describe('P3-07.2: a draft survey of an archived season is not removed', () => {
  const remove = `delete from survey where id = $1`;

  test(
    'staff remove a draft of a live season, and not one of an archived season',
    async () => {
      const live = await inContext(SURVEYS_MANAGER, (client) =>
        changed(client, remove, [FEEDBACK_SURVEY]),
      );
      expect(live).toBe(1);
      const archived = await inContext(
        SURVEYS_MANAGER,
        (client) => refusalOf(client.query(remove, [FEEDBACK_SURVEY])),
        { setup: archive },
      );
      expect(archived).toEqual({ code: '23514', constraint: 'survey_archived' });
    },
    LONG_TIMEOUT,
  );

  test(
    'the system value `retention`, written by hand as app_rw, does not pass the guard',
    async () => {
      const archived = await inContext(
        { ...SURVEYS_MANAGER, system: 'retention' },
        (client) => refusalOf(client.query(remove, [FEEDBACK_SURVEY])),
        { setup: archive },
      );
      expect(archived).toEqual({ code: '23514', constraint: 'survey_archived' });
    },
    LONG_TIMEOUT,
  );
});

describe('P3-07.3: an assignment names a person of the survey audience', () => {
  let survey = '';
  let outsider = '';
  // An open survey of the featured season for its accepted people, and a person with no tie to the season,
  // both written outside every context.
  const prepare = async (client: pg.Client) => {
    const made = await client.query<{ id: string }>(
      `insert into survey (season_id, title, audience, closes_on, state, form_definition_id, opened_at)
       values ($1, '{"en":"Example check"}', '{"statuses":["accepted"]}', '2027-08-20', 'open', $2, now())
       returning id::text as id`,
      [SUMMER_CAMPS, LEADER_FORM],
    );
    survey = made.rows[0]?.id ?? '';
    const person = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Quinn', 'Example', 'staff')
       returning id::text as id`,
    );
    outsider = person.rows[0]?.id ?? '';
  };
  const assign = (client: pg.Client, person: string) =>
    client.query(
      `insert into survey_assignment (survey_id, season_id, person_id) values ($1, $2, $3)`,
      [survey, SUMMER_CAMPS, person],
    );

  test(
    'a person of the audience is added, a person outside it is refused',
    async () => {
      const results = await inContext(
        SURVEYS_MANAGER,
        async (client) => ({
          member: await refusalOf(assign(client, TOMAS)),
          outsider: await refusalOf(assign(client, outsider)),
        }),
        { setup: prepare },
      );
      expect(results.member).toBeNull();
      expect(results.outsider).toEqual({
        code: '23514',
        constraint: 'survey_assignment_audience',
      });
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08.1: the delivery reads who stopped campaigns before each message', () => {
  test(
    'a person who stopped campaigns and an address suppressed since the schedule are skipped',
    async () => {
      const states = await inContext(
        { system: 'campaign-delivery' },
        async (client) => {
          await deliverCampaigns(client, SETTINGS, 100);
          const { rows } = await client.query<{
            person: string;
            state: string;
            skipped: string | null;
          }>(
            `select person_id::text as person, state, skipped from campaign_recipient
              where campaign_id = $1`,
            [LOGISTICS],
          );
          return rows;
        },
        {
          role: 'worker_rw',
          // The logistics campaign comes due now; after its schedule, Nadia stopped campaigns (an
          // unsubscribe link of another campaign) and Iris's address was put on the suppression list.
          setup: async (client) => {
            await client.query(
              `update campaign set scheduled_at = now() - interval '1 minute' where id = $1`,
              [LOGISTICS],
            );
            await client.query(
              `insert into notification_pref (person_id, kind, enabled) values ($1, 'campaigns', false)`,
              [NADIA],
            );
            await client.query(
              `insert into email_suppression (address, reason, source)
               values ('iris.example@example.org', 'hard_bounce', 'smtp')`,
            );
          },
        },
      );
      const of = (person: string) => states.find((row) => row.person === person);
      expect(of(NADIA)).toEqual({ person: NADIA, state: 'skipped', skipped: 'opted_out' });
      expect(of(IRIS)).toEqual({ person: IRIS, state: 'skipped', skipped: 'refused' });
      // The others went on as before: none of them waits, and some were queued.
      expect(states.filter((row) => row.state === 'waiting')).toEqual([]);
      expect(states.some((row) => row.state === 'queued')).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    'the answer is the job context alone',
    async () => {
      const answer = await inContext(
        { system: 'digest' },
        async (client) =>
          (
            await client.query<{ stop: string | null }>(
              `select campaign_recipient_stop(r.id) as stop from campaign_recipient r
                where r.campaign_id = $1 and r.person_id = $2`,
              [LOGISTICS, NADIA],
            )
          ).rows,
        {
          role: 'worker_rw',
          setup: async (client) => {
            await client.query(
              `insert into notification_pref (person_id, kind, enabled) values ($1, 'campaigns', false)`,
              [NADIA],
            );
          },
        },
      );
      // The digest's context reads no recipient: nothing to ask about.
      expect(answer.every((row) => row.stop === null)).toBe(true);
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08.2: recipients are written by the scheduling alone', () => {
  const SENDER: Hand = {
    person: SAM,
    purpose: 'campaigns.send',
    permissions: ['campaigns.send'],
  };
  const insert = (client: pg.Client, person: string, email: string) =>
    client.query(
      `insert into campaign_recipient (campaign_id, person_id, email, locale, region_key, given_name, state)
       values ($1, $2, $3, 'es', 'west', 'Tomas', 'waiting')`,
      [WEST_DRAFT, person, email],
    );

  test(
    'a hand-written recipient at another address, or outside the audience, is refused',
    async () => {
      const results = await inContext(SENDER, async (client) => ({
        address: await refusalOf(insert(client, TOMAS, 'someone.else@example.org')),
      }));
      expect(results.address).toEqual({
        code: '23514',
        constraint: 'campaign_recipient_scheduled',
      });
      const outside = await inContext(SENDER, (client) =>
        refusalOf(insert(client, SAM, 'sam.example@example.org')),
      );
      expect(outside).toEqual({ code: '23514', constraint: 'campaign_recipient_scheduled' });
    },
    LONG_TIMEOUT,
  );

  test(
    'the scheduling fixes the audience',
    async () => {
      const result = await inContext(SENDER, async (client) => {
        const scheduled = await scheduleCampaign(client, {
          id: WEST_DRAFT,
          expected: 2,
          at: null,
        });
        const { rows } = await client.query<{ count: number }>(
          `select count(*)::integer as count from campaign_recipient where campaign_id = $1`,
          [WEST_DRAFT],
        );
        return { scheduled, count: rows[0]?.count };
      });
      expect(result.scheduled.recipients).toBeGreaterThan(0);
      expect(result.count).toBe(result.scheduled.recipients);
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08.3: the contacts of a season the context reaches', () => {
  const contacts = (hand: Hand) =>
    inContext(hand, async (client) =>
      (
        await client.query<{ region_key: string }>(`select region_key from campaign_contacts($1)`, [
          SUMMER_CAMPS,
        ])
      ).rows.map((row) => row.region_key),
    );
  const sender = { person: SAM, purpose: 'campaigns.send' };

  test(
    'the organisation and the season read them; another season and another region read none',
    async () => {
      expect(await contacts({ ...sender, permissions: ['campaigns.send'] })).toEqual(['east']);
      expect(await contacts({ ...sender, seasons: [SUMMER_CAMPS] })).toEqual(['east']);
      expect(await contacts({ ...sender, regions: [EAST] })).toEqual(['east']);
      expect(await contacts({ ...sender, seasons: [SUMMER_CAMPS_2025] })).toEqual([]);
      expect(await contacts({ ...sender, regions: [WEST] })).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

describe('P2-08.4: an announcement of an archived season is not removed', () => {
  const WRITER: Hand = {
    person: SAM,
    purpose: 'announcements.write',
    seasons: [SUMMER_CAMPS],
  };
  const remove = `delete from announcement where id = $1`;

  test(
    'removed in a live season, kept in an archived one',
    async () => {
      expect(await inContext(WRITER, (client) => changed(client, remove, [ANNOUNCEMENT]))).toBe(1);
      expect(
        await inContext(WRITER, (client) => changed(client, remove, [ANNOUNCEMENT]), {
          setup: archive,
        }),
      ).toBe(0);
    },
    LONG_TIMEOUT,
  );
});
