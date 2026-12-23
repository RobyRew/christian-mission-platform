/**
 * The rules of P4-07 that live in the database (docs/hardening.md, "The rules their builders named", P4-07):
 * the reminder of an event, the notifications of a survey, the notices of a delegation, the notice of an
 * event to the newsletter, the shape of a campaign and the Alumni role given at a claim
 * (0058_more_gaps.sql, with the definitions of 0072 and 0080 that replaced parts of it). Each test is written
 * from the sentence of the rule and sets the control beside it: the same call by someone allowed, or on a row
 * the rule leaves alone. Every question runs on one connection as the superuser inside a transaction that is
 * rolled back: the rows are written outside every context, then a context is written by hand as
 * `withContext` writes one. Names and addresses are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { campaignsOn, setCampaigns } from '../../email/src/campaigns/choice.ts';
import { createPool, withClient } from '../src/client.ts';
import { withContext } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;

let database: MigratedDatabase;
let sequence = 0;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

interface Hand {
  person?: string;
  system?: string;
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
            set_config('platform.person', $1, true), set_config('platform.system', $2, true),
            set_config('platform.purpose', $3, true), set_config('platform.permissions', $4, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', $5, true),
            set_config('platform.teams', '', true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [
      hand.person ?? '',
      hand.system ?? '',
      hand.purpose ?? '',
      (hand.permissions ?? []).join(','),
      (hand.seasons ?? []).join(','),
    ],
  );
}

/** Makes the transaction one outside every context, as the seed's writes and a superuser's are. */
async function leaveContext(client: pg.Client): Promise<void> {
  await client.query(`select set_config('platform.at', '', true)`);
}

/** Runs `work` in one transaction of the superuser that is rolled back. */
async function rolledBack<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

/** The refusal `work` ends in, or null when it went through; the transaction is left usable by a savepoint. */
async function refusalOf(client: pg.Client, work: () => Promise<unknown>): Promise<Refusal | null> {
  await client.query('savepoint refusal');
  try {
    await work();
    await client.query('release savepoint refusal');
    return null;
  } catch (error) {
    await client.query('rollback to savepoint refusal');
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

async function value<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T> {
  const { rows } = await client.query<{ value: T }>(text, values);
  const [row] = rows;
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

async function addPerson(client: pg.Client, givenName: string): Promise<string> {
  return value<string>(
    client,
    `insert into person (given_name, family_name, source, locale)
     values ($1, 'Example', 'staff', 'en') returning id::text as value`,
    [givenName],
  );
}

async function addSeason(client: pg.Client, state: string): Promise<string> {
  sequence += 1;
  return value<string>(
    client,
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ($1, jsonb_build_object('en', 'Example Season'), 'mission', 'Europe/Bucharest', $2,
             current_date - 10, current_date + 10, current_date + 60, current_date + 70)
     returning id::text as value`,
    [`example-p407-${String(sequence)}-${String(Math.floor(Math.random() * 1e9))}`, state],
  );
}

/** A live missionary role of the person in the season: a reader of its portal. */
async function addMissionary(client: pg.Client, person: string, season: string, by: string) {
  await client.query(
    `insert into role_assignment (person_id, role, scope_type, season_id, starts_at, granted_by)
     values ($1, 'missionary', 'season', $2, now() - interval '1 day', $3)`,
    [person, season, by],
  );
}

async function addContact(
  client: pg.Client,
  person: string,
  email: string,
  verified: boolean,
): Promise<void> {
  await client.query(
    `insert into person_contact (person_id, email, verified_at)
     values ($1, $2, case when $3 then now() end)`,
    [person, email, verified],
  );
}

/** Notifications of a kind about a subject, by person. */
async function toldOf(client: pg.Client, kind: string, subject: string): Promise<string[]> {
  const { rows } = await client.query<{ person: string }>(
    `select person_id::text as person from notification where kind = $1 and subject_id = $2 order by 1`,
    [kind, subject],
  );
  return rows.map((row) => row.person);
}

// ---------------------------------------------------------------------------------------------------------
// event_reminder_notices
// ---------------------------------------------------------------------------------------------------------

interface EventShape {
  season: string | null;
  starts: string;
  cancelled?: boolean;
  visibility?: 'public' | 'season' | 'role';
  role?: string;
  zone?: string;
}

/** An event starting `starts` from now (an interval text), lasting an hour. */
async function addEvent(client: pg.Client, shape: EventShape): Promise<string> {
  return value<string>(
    client,
    `insert into event (season_id, kind, visibility, role, title, starts_at, ends_at, time_zone, cancelled)
     values ($1, 'meeting', $2, $3, '{"en": "Example meeting"}', now() + $4::interval,
             now() + $4::interval + interval '1 hour', $5, $6)
     returning id::text as value`,
    [
      shape.season,
      shape.visibility ?? 'season',
      shape.role ?? null,
      shape.starts,
      shape.zone ?? 'Europe/Bucharest',
      shape.cancelled ?? false,
    ],
  );
}

describe('event_reminder_notices tells from the day before until the start, once a start, to the readers who may see it', () => {
  interface Told {
    told: number;
    byEvent: Record<string, string[]>;
  }

  /** Runs the job in the context `reminders` after `setup` wrote the rows; reads who was told of each event. */
  async function run(
    setup: (client: pg.Client, season: string, reader: string, actor: string) => Promise<string[]>,
    options: { state?: string } = {},
  ): Promise<Told & { reader: string; outsider: string }> {
    return rolledBack(async (client) => {
      const actor = await addPerson(client, 'Ilie');
      const reader = await addPerson(client, 'Mara');
      const outsider = await addPerson(client, 'Nobody');
      const season = await addSeason(client, options.state ?? 'preparation');
      await addMissionary(client, reader, season, actor);
      const events = await setup(client, season, reader, actor);
      await leaveContext(client);
      await writeContext(client, { system: 'reminders' });
      const told = await value<number>(client, 'select event_reminder_notices() as value');
      const byEvent: Record<string, string[]> = {};
      for (const event of events) byEvent[event] = await toldOf(client, 'event_reminder', event);
      return { told, byEvent, reader, outsider };
    });
  }

  test('an event inside its window is told to a reader of the season, and not to a person without a role', async () => {
    const result = await run(async (client, season) => [
      await addEvent(client, { season, starts: '3 hours' }),
    ]);
    const [event] = Object.keys(result.byEvent);
    expect(event).toBeDefined();
    expect(result.told).toBe(1);
    expect(result.byEvent[event ?? '']).toEqual([result.reader]);
  });

  test('an event whose window has not opened, one that began, and a cancelled one are not told; the control is told', async () => {
    const ids: Record<string, string> = {};
    const result = await run(async (client, season) => {
      ids['control'] = await addEvent(client, { season, starts: '3 hours' });
      ids['early'] = await addEvent(client, { season, starts: '4 days' });
      ids['begun'] = await addEvent(client, { season, starts: '-2 hours' });
      ids['cancelled'] = await addEvent(client, { season, starts: '3 hours', cancelled: true });
      return Object.values(ids);
    });
    expect(result.byEvent[ids['control'] ?? '']).toEqual([result.reader]);
    expect(result.byEvent[ids['early'] ?? '']).toEqual([]);
    expect(result.byEvent[ids['begun'] ?? '']).toEqual([]);
    expect(result.byEvent[ids['cancelled'] ?? '']).toEqual([]);
    expect(result.told).toBe(1);
  });

  test('an event is told from 08:00 local on the day before its first day, not before', async () => {
    // Two zones: one where it is 10:00 now (08:00 of today has passed) and one where it is 06:00 now (it has
    // not). Each event starts at 00:30 local tomorrow, so its window opens at 08:00 local today.
    const outcome = await rolledBack(async (client) => {
      const actor = await addPerson(client, 'Ilie');
      const reader = await addPerson(client, 'Mara');
      const season = await addSeason(client, 'preparation');
      await addMissionary(client, reader, season, actor);
      const zoneAt = (hour: number) =>
        value<string>(
          client,
          `select name as value from pg_timezone_names
            where name ~ '^Etc/GMT[+-][0-9]+$' and extract(hour from now() at time zone name) = $1 limit 1`,
          [hour],
        );
      const eventIn = async (zone: string) =>
        value<string>(
          client,
          `insert into event (season_id, kind, visibility, title, starts_at, ends_at, time_zone)
           values ($1, 'meeting', 'season', '{"en": "Example meeting"}',
                   (((now() at time zone $2)::date + 1 + time '00:30') at time zone $2),
                   (((now() at time zone $2)::date + 1 + time '01:30') at time zone $2), $2)
           returning id::text as value`,
          [season, zone],
        );
      const opened = await eventIn(await zoneAt(10));
      const notYet = await eventIn(await zoneAt(6));
      await leaveContext(client);
      await writeContext(client, { system: 'reminders' });
      await client.query('select event_reminder_notices()');
      return {
        opened: await toldOf(client, 'event_reminder', opened),
        notYet: await toldOf(client, 'event_reminder', notYet),
        reader,
      };
    });
    expect(outcome.opened).toEqual([outcome.reader]);
    expect(outcome.notYet).toEqual([]);
  });

  test('an event of a draft or an archived season is not told; the same event of a live season is', async () => {
    const ids: Record<string, string> = {};
    for (const state of ['draft', 'archived', 'preparation']) {
      const result = await run(
        async (client, season) => {
          ids[state] = await addEvent(client, { season, starts: '3 hours' });
          return [ids[state] ?? ''];
        },
        { state },
      );
      expect(result.byEvent[ids[state] ?? '']).toEqual(
        state === 'preparation' ? [result.reader] : [],
      );
    }
  });

  test('an event is told once for a start, and again when it is moved', async () => {
    const outcome = await rolledBack(async (client) => {
      const actor = await addPerson(client, 'Ilie');
      const reader = await addPerson(client, 'Mara');
      const season = await addSeason(client, 'preparation');
      await addMissionary(client, reader, season, actor);
      const event = await addEvent(client, { season, starts: '3 hours' });
      await leaveContext(client);
      await writeContext(client, { system: 'reminders' });
      const first = await value<number>(client, 'select event_reminder_notices() as value');
      const second = await value<number>(client, 'select event_reminder_notices() as value');
      await client.query('reset role');
      await leaveContext(client);
      await client.query(
        `update event set starts_at = starts_at + interval '1 hour',
                                           ends_at = ends_at + interval '1 hour' where id = $1`,
        [event],
      );
      await writeContext(client, { system: 'reminders' });
      const moved = await value<number>(client, 'select event_reminder_notices() as value');
      return { first, second, moved };
    });
    expect(outcome).toEqual({ first: 1, second: 0, moved: 1 });
  });

  test('a public event of the season is told to its portal readers, not to a reader of another season', async () => {
    const ids: Record<string, string> = {};
    let elsewhere = '';
    const result = await run(async (client, season, _reader, actor) => {
      ids['public'] = await addEvent(client, { season, starts: '3 hours', visibility: 'public' });
      elsewhere = await addPerson(client, 'Elsewhere');
      await addMissionary(client, elsewhere, await addSeason(client, 'preparation'), actor);
      return Object.values(ids);
    });
    expect(result.byEvent[ids['public'] ?? '']).toEqual([result.reader]);
    expect(elsewhere).not.toBe('');
  });

  test('only people who may see the event are told: a role-only event goes to its holders, not to the reader', async () => {
    const ids: Record<string, string> = {};
    const result = await run(async (client, season) => {
      ids['season'] = await addEvent(client, { season, starts: '3 hours' });
      // A role-only event for a role the reader does not hold in the season.
      ids['role'] = await addEvent(client, {
        season,
        starts: '3 hours',
        visibility: 'role',
        role: 'treasurer',
      });
      return Object.values(ids);
    });
    expect(result.byEvent[ids['season'] ?? '']).toEqual([result.reader]);
    expect(result.byEvent[ids['role'] ?? '']).toEqual([]);
  });
});

describe('event_reminder_notices and delegation_notices_due refuse any context but system reminders', () => {
  test.each(['select event_reminder_notices()', 'select * from delegation_notices_due()'])(
    '%s: refused with no context and in another system context, allowed in reminders',
    async (statement) => {
      const answers = await rolledBack(async (client) => {
        await leaveContext(client);
        const none = await refusalOf(client, () => client.query(statement));
        await writeContext(client, { system: 'retention' });
        const other = await refusalOf(client, () => client.query(statement));
        await writeContext(client, { person: await addPerson(client, 'Ilie') });
        const person = await refusalOf(client, () => client.query(statement));
        await writeContext(client, { system: 'reminders' });
        const allowed = await refusalOf(client, () => client.query(statement));
        return { none, other, person, allowed };
      });
      expect(answers.none?.code).toBe('42501');
      expect(answers.other?.code).toBe('42501');
      expect(answers.person?.code).toBe('42501');
      expect(answers.allowed).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// Surveys
// ---------------------------------------------------------------------------------------------------------

describe('a survey tells its people when it opens and when it is reminded', () => {
  interface World {
    actor: string;
    season: string;
    survey: string;
    form: string;
    people: string[];
  }

  async function world(client: pg.Client): Promise<World> {
    const actor = await addPerson(client, 'Ilie');
    const season = await addSeason(client, 'preparation');
    const people = [
      await addPerson(client, 'Mara'),
      await addPerson(client, 'Sorin'),
      await addPerson(client, 'Dana'),
    ];
    const form = await value<string>(
      client,
      `insert into form_definition (season_id, kind, version, status, schema, created_by, published_at,
                                    published_by)
       values ($1, 'survey', 1, 'published', '{"questions":[]}', $2, now(), $2) returning id::text as value`,
      [season, actor],
    );
    const survey = await value<string>(
      client,
      `insert into survey (season_id, title, state, form_definition_id, closes_on, opened_at)
       values ($1, '{"en":"Example survey"}', 'open', $2, current_date + 30, now())
       returning id::text as value`,
      [season, form],
    );
    await client.query('alter table survey_assignment disable trigger survey_assignment_guard');
    return { actor, season, survey, form, people };
  }

  const MANAGER = (actor: string, season: string): Hand => ({
    person: actor,
    purpose: 'surveys.manage',
    permissions: ['surveys.manage'],
    seasons: [season],
  });

  async function assign(client: pg.Client, w: World, person: string): Promise<string> {
    return value<string>(
      client,
      `insert into survey_assignment (survey_id, season_id, person_id) values ($1, $2, $3)
       returning id::text as value`,
      [w.survey, w.season, person],
    );
  }

  test('the opening tells an assignee in a live context, and not the person who acted, nor a write outside every context', async () => {
    const told = await rolledBack(async (client) => {
      const w = await world(client);
      const [mara, sorin, dana] = w.people;
      await leaveContext(client);
      // Outside every context: nothing is told.
      await assign(client, w, dana ?? '');
      const outside = await toldOf(client, 'survey_open', w.survey);
      // In the manager's context: Mara is told; the manager's own assignment tells nobody.
      await writeContext(client, MANAGER(w.actor, w.season));
      await assign(client, w, mara ?? '');
      await assign(client, w, w.actor);
      const live = await toldOf(client, 'survey_open', w.survey);
      return { outside, live, mara, sorin, dana };
    });
    expect(told.outside).toEqual([]);
    expect(told.live).toEqual([told.mara]);
  });

  test('a reminder (reminders grows) tells the assignees with no sent response, never the person who acted', async () => {
    const told = await rolledBack(async (client) => {
      const w = await world(client);
      const [mara, sorin, dana] = w.people;
      await leaveContext(client);
      const maraAssignment = await assign(client, w, mara ?? '');
      await assign(client, w, sorin ?? '');
      await assign(client, w, dana ?? '');
      await assign(client, w, w.actor);
      await client.query(
        `insert into survey_response
           (survey_id, season_id, assignment_id, person_id, form_definition_id, answers, days, state, sent_at)
         values ($1, $2, $3, $4, $5, '{}', '{}', 'sent', now())`,
        [w.survey, w.season, maraAssignment, mara, w.form],
      );
      await writeContext(client, MANAGER(w.actor, w.season));
      // An update that leaves `reminders` alone tells nobody.
      await client.query('update survey set reminders = reminders where id = $1', [w.survey]);
      const unchanged = await toldOf(client, 'survey_reminder', w.survey);
      await client.query('update survey set reminders = reminders + 1 where id = $1', [w.survey]);
      const grown = await toldOf(client, 'survey_reminder', w.survey);
      return { unchanged, grown, expected: [sorin, dana].sort() };
    });
    expect(told.unchanged).toEqual([]);
    expect(told.grown).toEqual(told.expected);
  });

  test('a reminder written outside every context tells nobody', async () => {
    const told = await rolledBack(async (client) => {
      const w = await world(client);
      await leaveContext(client);
      await assign(client, w, w.people[0] ?? '');
      await client.query('update survey set reminders = reminders + 1 where id = $1', [w.survey]);
      return toldOf(client, 'survey_reminder', w.survey);
    });
    expect(told).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Delegations
// ---------------------------------------------------------------------------------------------------------

describe('delegation_notify notes made, waiting and ended for delegations in a live context', () => {
  interface Lines {
    happened: string;
    assignment: string;
  }

  async function world(client: pg.Client) {
    const delegator = await addPerson(client, 'Dora');
    const delegate = await addPerson(client, 'Radu');
    const source = await value<string>(
      client,
      `insert into role_assignment (person_id, role, scope_type, starts_at, granted_by)
       values ($1, 'coordinator', 'org', now() - interval '10 days', $1) returning id::text as value`,
      [delegator],
    );
    return { delegator, delegate, source };
  }

  async function delegate(
    client: pg.Client,
    w: { delegator: string; delegate: string; source: string },
    active: boolean,
  ): Promise<string> {
    return value<string>(
      client,
      `insert into role_assignment (person_id, role, scope_type, active, delegated_from, granted_by, starts_at)
       values ($1, 'coordinator', 'org', $2, $3, $4, now()) returning id::text as value`,
      [w.delegate, active, w.source, w.delegator],
    );
  }

  async function notices(client: pg.Client): Promise<Lines[]> {
    const { rows } = await client.query<Lines>(
      `select happened, assignment_id::text as assignment from delegation_notice order by happened, assignment_id`,
    );
    return rows;
  }

  test('an active delegation is noted made, an inactive one waiting, and a plain assignment nothing', async () => {
    const result = await rolledBack(async (client) => {
      const w = await world(client);
      await leaveContext(client);
      await writeContext(client, { person: w.delegator });
      const active = await delegate(client, w, true);
      const waiting = await delegate(client, w, false);
      const plain = await value<string>(
        client,
        `insert into role_assignment (person_id, role, scope_type, starts_at, granted_by)
         values ($1, 'treasurer', 'org', now(), $2) returning id::text as value`,
        [w.delegate, w.delegator],
      );
      return { lines: await notices(client), active, waiting, plain };
    });
    expect(result.lines).toEqual(
      [
        { happened: 'made', assignment: result.active },
        { happened: 'waiting', assignment: result.waiting },
      ].sort((a, b) => a.happened.localeCompare(b.happened)),
    );
  });

  test('a delegation written outside every context is noted for nobody', async () => {
    const lines = await rolledBack(async (client) => {
      const w = await world(client);
      await leaveContext(client);
      await delegate(client, w, true);
      return notices(client);
    });
    expect(lines).toEqual([]);
  });

  test('the first revocation notes ended once, by whoever revokes', async () => {
    const result = await rolledBack(async (client) => {
      const w = await world(client);
      const granter = await addPerson(client, 'Ilie');
      await leaveContext(client);
      await writeContext(client, { person: w.delegator });
      const active = await delegate(client, w, true);
      const waiting = await delegate(client, w, false);
      await writeContext(client, { person: granter });
      await client.query(
        `update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1`,
        [active, granter],
      );
      const lines = await notices(client);
      return { lines, active, waiting };
    });
    expect(result.lines).toEqual([
      { happened: 'ended', assignment: result.active },
      { happened: 'made', assignment: result.active },
      { happened: 'waiting', assignment: result.waiting },
    ]);
  });

  test('the end of the source revokes its delegation, which is noted ended once', async () => {
    const result = await rolledBack(async (client) => {
      const w = await world(client);
      const granter = await addPerson(client, 'Ilie');
      await leaveContext(client);
      await writeContext(client, { person: w.delegator });
      const active = await delegate(client, w, true);
      await writeContext(client, { person: granter });
      await client.query(
        `update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1`,
        [w.source, granter],
      );
      return { lines: await notices(client), active };
    });
    expect(result.lines).toEqual([
      { happened: 'ended', assignment: result.active },
      { happened: 'made', assignment: result.active },
    ]);
  });
});

describe('delegation_notices_due notes the ends of the last two days and gives each side once', () => {
  interface Row {
    notice: string;
    happened: string;
    side: string;
    email: string;
    other_given_name: string;
    other_family_name: string;
  }

  /** Writes a delegation that ended `ended` ago (an interval text), with both sides' addresses as given. */
  async function pair(
    client: pg.Client,
    names: { delegator: string; delegate: string },
    options: {
      ended: string;
      revoked?: boolean;
      delegatorVerified?: boolean;
      delegateVerified?: boolean;
      delegatorSuspended?: boolean;
    },
  ): Promise<{ delegator: string; delegate: string; assignment: string }> {
    const delegator = await addPerson(client, names.delegator);
    const delegate = await addPerson(client, names.delegate);
    await addContact(
      client,
      delegator,
      `${names.delegator.toLowerCase()}@example.org`,
      options.delegatorVerified ?? true,
    );
    await addContact(
      client,
      delegate,
      `${names.delegate.toLowerCase()}@example.org`,
      options.delegateVerified ?? true,
    );
    const source = await value<string>(
      client,
      `insert into role_assignment (person_id, role, scope_type, starts_at, granted_by)
       values ($1, 'coordinator', 'org', now() - interval '30 days', $1) returning id::text as value`,
      [delegator],
    );
    const assignment = await value<string>(
      client,
      `insert into role_assignment (person_id, role, scope_type, delegated_from, granted_by, starts_at,
                                    ends_at, revoked_at, revoked_by)
       values ($1, 'coordinator', 'org', $2, $3, now() - interval '20 days', now() - $4::interval,
               case when $5 then now() - interval '25 hours' end, case when $5 then $3::uuid end)
       returning id::text as value`,
      [delegate, source, delegator, options.ended, options.revoked ?? false],
    );
    if (options.delegatorSuspended === true) {
      await client.query(
        `update person set suspended_at = now(), suspended_by = $2 where id = $1`,
        [delegator, delegate],
      );
    }
    return { delegator, delegate, assignment };
  }

  async function due(client: pg.Client): Promise<Row[]> {
    await leaveContext(client);
    await writeContext(client, { system: 'reminders' });
    const { rows } = await client.query<Row>(
      `select notice::text as notice, happened, side, email, other_given_name, other_family_name
         from delegation_notices_due() order by notice, side`,
    );
    return rows;
  }

  test('a delegation ended a day ago gives each side, with the other name, and is marked sent', async () => {
    const outcome = await rolledBack(async (client) => {
      await pair(client, { delegator: 'Dora', delegate: 'Radu' }, { ended: '1 day' });
      const first = await due(client);
      const second = await due(client);
      await client.query('reset role');
      const noticed = await value<number>(
        client,
        `select count(*)::int as value from delegation_notice where happened = 'ended'`,
      );
      return { first, second, noticed };
    });
    expect(
      outcome.first.map((row) => [row.happened, row.side, row.email, row.other_given_name]),
    ).toEqual([
      ['ended', 'delegate', 'radu@example.org', 'Dora'],
      ['ended', 'delegator', 'dora@example.org', 'Radu'],
    ]);
    expect(outcome.second).toEqual([]);
    expect(outcome.noticed).toBe(1);
  });

  test('a delegation ended three days ago, and one revoked before its end, are not noted ended by the end day', async () => {
    const rows = await rolledBack(async (client) => {
      await pair(client, { delegator: 'Dora', delegate: 'Radu' }, { ended: '3 days' });
      await pair(
        client,
        { delegator: 'Elena', delegate: 'Vlad' },
        { ended: '1 day', revoked: true },
      );
      return due(client);
    });
    expect(rows).toEqual([]);
  });

  test('a side without a verified address, and a suspended side, is left out; the other side stays', async () => {
    const rows = await rolledBack(async (client) => {
      await pair(
        client,
        { delegator: 'Dora', delegate: 'Radu' },
        { ended: '1 day', delegateVerified: false },
      );
      await pair(
        client,
        { delegator: 'Elena', delegate: 'Vlad' },
        { ended: '1 day', delegatorSuspended: true },
      );
      return due(client);
    });
    expect(rows.map((row) => `${row.side} ${row.email}`).sort()).toEqual([
      'delegate vlad@example.org',
      'delegator dora@example.org',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The notice of an event to the newsletter
// ---------------------------------------------------------------------------------------------------------

describe('newsletter_event_notice_request', () => {
  const MANAGER = (person: string, seasons: string[] = []): Hand => ({
    person,
    purpose: 'events.manage',
    permissions: ['events.manage'],
    seasons,
  });

  async function ask(client: pg.Client, event: string): Promise<string | null> {
    return value<string | null>(
      client,
      'select newsletter_event_notice_request($1)::text as value',
      [event],
    );
  }

  test('events.manage reaching the event gets a campaign, once; another context is refused 42501', async () => {
    const outcome = await rolledBack(async (client) => {
      const actor = await addPerson(client, 'Ilie');
      const season = await addSeason(client, 'preparation');
      const other = await addSeason(client, 'preparation');
      const event = await addEvent(client, { season, starts: '3 days', visibility: 'public' });
      await leaveContext(client);
      // A context made for events.manage that reaches another season only.
      await writeContext(client, { ...MANAGER(actor, [other]), permissions: [] });
      const outOfReach = await refusalOf(client, () => ask(client, event));
      // A context made for another purpose.
      await writeContext(client, {
        person: actor,
        purpose: 'seasons.manage',
        permissions: ['seasons.manage'],
      });
      const otherPurpose = await refusalOf(client, () => ask(client, event));
      // The permission is held, but the context is made for another purpose.
      await writeContext(client, {
        person: actor,
        purpose: 'seasons.manage',
        permissions: ['events.manage'],
      });
      const heldForOther = await refusalOf(client, () => ask(client, event));
      await writeContext(client, MANAGER(actor));
      const first = await ask(client, event);
      const second = await ask(client, event);
      const { rows } = await client.query<{
        kind: string;
        notice: string;
        season_id: string | null;
      }>(`select kind, notice, season_id::text from campaign where event_id = $1`, [event]);
      return { outOfReach, otherPurpose, heldForOther, first, second, rows };
    });
    expect(outcome.outOfReach?.code).toBe('42501');
    expect(outcome.otherPurpose?.code).toBe('42501');
    expect(outcome.heldForOther?.code).toBe('42501');
    expect(outcome.first).not.toBeNull();
    expect(outcome.second).toBeNull();
    expect(outcome.rows).toEqual([{ kind: 'newsletter', notice: 'event', season_id: null }]);
  });

  test('an event not in event_public, a cancelled one and one that began are refused 23514 newsletter_event_notice', async () => {
    const outcome = await rolledBack(async (client) => {
      const actor = await addPerson(client, 'Ilie');
      const season = await addSeason(client, 'preparation');
      const draftSeason = await addSeason(client, 'draft');
      const events = {
        notPublic: await addEvent(client, { season, starts: '3 days', visibility: 'season' }),
        cancelled: await addEvent(client, {
          season,
          starts: '3 days',
          visibility: 'public',
          cancelled: true,
        }),
        begun: await addEvent(client, { season, starts: '-1 hour', visibility: 'public' }),
        draftSeason: await addEvent(client, {
          season: draftSeason,
          starts: '3 days',
          visibility: 'public',
        }),
        control: await addEvent(client, { season, starts: '3 days', visibility: 'public' }),
      };
      await leaveContext(client);
      await writeContext(client, MANAGER(actor));
      const refused: Record<string, Refusal | null> = {};
      for (const [name, id] of Object.entries(events)) {
        refused[name] = await refusalOf(client, () => ask(client, id));
      }
      return refused;
    });
    const refusal = { code: '23514', constraint: 'newsletter_event_notice' };
    expect(outcome['notPublic']).toEqual(refusal);
    expect(outcome['cancelled']).toEqual(refusal);
    expect(outcome['begun']).toEqual(refusal);
    expect(outcome['draftSeason']).toEqual(refusal);
    expect(outcome['control']).toBeNull();
  });
});

describe('campaign_kind: an event notice has an event and no season; a season notice the reverse; the event never changes', () => {
  async function insert(
    client: pg.Client,
    shape: { notice: 'event' | 'announced'; event?: string | null; season?: string | null },
  ): Promise<string> {
    return value<string>(
      client,
      `insert into campaign (kind, name, notice, event_id, season_id, state, scheduled_at)
       values ('newsletter', 'notice', $1, $2, $3, 'scheduled', now()) returning id::text as value`,
      [shape.notice, shape.event ?? null, shape.season ?? null],
    );
  }

  test('each shape is refused by campaign_kind unless it is the pair the rule gives', async () => {
    const outcome = await rolledBack(async (client) => {
      const season = await addSeason(client, 'preparation');
      const event = await addEvent(client, { season, starts: '3 days', visibility: 'public' });
      const refuse = (shape: Parameters<typeof insert>[1]) =>
        refusalOf(client, () => insert(client, shape));
      return {
        eventOnly: await refuse({ notice: 'event', event }),
        eventWithSeason: await refuse({ notice: 'event', event, season }),
        eventWithNothing: await refuse({ notice: 'event' }),
        eventWithSeasonOnly: await refuse({ notice: 'event', season }),
        seasonOnly: await refuse({ notice: 'announced', season }),
        seasonWithEvent: await refuse({ notice: 'announced', season, event }),
        seasonWithNothing: await refuse({ notice: 'announced' }),
      };
    });
    const kind = { code: '23514', constraint: 'campaign_kind' };
    expect(outcome.eventOnly).toBeNull();
    expect(outcome.seasonOnly).toBeNull();
    expect(outcome.eventWithSeason).toEqual(kind);
    expect(outcome.eventWithNothing).toEqual(kind);
    expect(outcome.eventWithSeasonOnly).toEqual(kind);
    expect(outcome.seasonWithEvent).toEqual(kind);
    expect(outcome.seasonWithNothing).toEqual(kind);
  });

  test('event_id is refused a change by campaign_guard, while another field of a draft changes', async () => {
    const outcome = await rolledBack(async (client) => {
      const season = await addSeason(client, 'preparation');
      const event = await addEvent(client, { season, starts: '3 days', visibility: 'public' });
      const other = await addEvent(client, { season, starts: '4 days', visibility: 'public' });
      const id = await value<string>(
        client,
        `insert into campaign (kind, name, notice, event_id, state) values ('newsletter', 'notice', 'event', $1, 'draft')
         returning id::text as value`,
        [event],
      );
      const moved = await refusalOf(client, () =>
        client.query('update campaign set event_id = $2 where id = $1', [id, other]),
      );
      const renamed = await refusalOf(client, () =>
        client.query(`update campaign set name = 'renamed' where id = $1`, [id]),
      );
      return { moved, renamed };
    });
    expect(outcome.moved).toEqual({ code: '23514', constraint: 'campaign_guard' });
    expect(outcome.renamed).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------
// claim_person: the Alumni role
// ---------------------------------------------------------------------------------------------------------

describe('claim_person gives Alumni for the archived seasons of an imported record, never twice', () => {
  async function imported(client: pg.Client, email: string, source: string): Promise<string> {
    const person = await value<string>(
      client,
      `insert into person (given_name, family_name, source) values ('Iris', 'Example', $1)
       returning id::text as value`,
      [source],
    );
    await client.query('insert into person_contact (person_id, email) values ($1, $2)', [
      person,
      email,
    ]);
    return person;
  }

  async function took(client: pg.Client, person: string, season: string): Promise<void> {
    await client.query('insert into participation (person_id, season_id) values ($1, $2)', [
      person,
      season,
    ]);
  }

  async function roles(client: pg.Client, person: string): Promise<string[]> {
    const { rows } = await client.query<{ season: string }>(
      `select season_id::text as season from role_assignment where person_id = $1 and role = 'alumni'
        order by season_id`,
      [person],
    );
    return rows.map((row) => row.season);
  }

  test('an imported record gets Alumni for archived seasons only, and one of them held already stays one', async () => {
    const outcome = await rolledBack(async (client) => {
      const person = await imported(client, 'iris@example.org', 'imported');
      const archived = await addSeason(client, 'archived');
      const held = await addSeason(client, 'archived');
      const live = await addSeason(client, 'preparation');
      for (const season of [archived, held, live]) await took(client, person, season);
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, season_id, starts_at)
         values ($1, 'alumni', 'season', $2, now() - interval '1 day')`,
        [person, held],
      );
      await leaveContext(client);
      const claimed = await value<string>(
        client,
        `select claim_person('sub-iris', 'iris@example.org', 'Iris', 'Example', 'en')::text as value`,
      );
      return { claimed, person, roles: await roles(client, person), archived, held };
    });
    expect(outcome.claimed).toBe(outcome.person);
    expect(outcome.roles).toEqual([outcome.archived, outcome.held].sort());
  });

  test('a person made by the claim itself, not an imported record, gets no Alumni', async () => {
    const outcome = await rolledBack(async (client) => {
      const archived = await addSeason(client, 'archived');
      const person = await imported(client, 'staffer@example.org', 'staff');
      await took(client, person, archived);
      await leaveContext(client);
      const claimed = await value<string | null>(
        client,
        `select claim_person('sub-new', 'staffer@example.org', 'Nina', 'Example', 'en')::text as value`,
      );
      return { claimed, person, roles: await roles(client, person) };
    });
    expect(outcome.claimed).not.toBe(outcome.person);
    expect(outcome.roles).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The choice of campaign emails
// ---------------------------------------------------------------------------------------------------------

describe('campaignsOn reads true without a row; setCampaigns upserts in the person’s own context', () => {
  test(
    'no row reads on; off and on again are one row; another person’s choice is not touched',
    async () => {
      const pool = createPool(database.urls.app, 2);
      try {
        const [ana, bogdan] = await withClient(database.urls.admin, async (client) => [
          await addPerson(client, 'Ana'),
          await addPerson(client, 'Bogdan'),
        ]);
        const own = (person: string) => ({
          actor: {
            person,
            purpose: undefined,
            permissions: [],
            regions: [],
            seasons: [],
            teams: [],
          },
        });
        const read = (person: string) =>
          withContext(pool, own(person), (client) => campaignsOn(client, person));
        const write = (person: string, enabled: boolean) =>
          withContext(pool, own(person), (client) => setCampaigns(client, person, enabled));
        const rows = (person: string) =>
          withClient(database.urls.admin, async (client) => {
            const { rows: found } = await client.query<{ enabled: boolean }>(
              `select enabled from notification_pref where person_id = $1 and kind = 'campaigns'`,
              [person],
            );
            return found.map((row) => row.enabled);
          });

        expect(await read(ana)).toBe(true);
        expect(await rows(ana)).toEqual([]);

        await write(ana, false);
        expect(await read(ana)).toBe(false);
        expect(await read(bogdan)).toBe(true);

        await write(ana, true);
        expect(await read(ana)).toBe(true);
        expect(await rows(ana)).toEqual([true]);
        expect(await rows(bogdan)).toEqual([]);
      } finally {
        await pool.end();
      }
    },
    LONG_TIMEOUT,
  );
});
