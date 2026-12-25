/**
 * The hardening review H6 (docs/hardening.md, "Hardening review H6"), findings X-suspended.1 to .9 and .12,
 * as tests of 0076_suspended_people.sql: a suspended person is left out of the chat's roster, of every list
 * that mails or notes a season's people, of the pushes, and of a grant. One season holds a suspended person
 * (Xena, also a Coordinator and the only Director) beside a live one (Yan), both accepted and on a published
 * team; the System Admins Ari and Gus are live. Rows are written as the superuser; names and addresses are
 * invented.
 *
 * A writer that only notes (a task given, a decision on an application) holds the rule in two layers: its own
 * condition and the trigger `notification_suspended`. Its test takes the trigger out inside the transaction,
 * so that it fails with the writer's condition taken out alone; the trigger has a test of its own.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { claimPushes } from '../../email/src/notify/delivery.ts';
import { loadActor } from '../src/actor.ts';
import { createPool, withClient } from '../src/client.ts';
import { withContext } from '../src/context.ts';
import { grantRole, RoleError } from '../src/roles.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;

const S = '11111111-1111-4111-8111-111111111111';
const X = '22222222-2222-4222-8222-222222222222';
const Y = '33333333-3333-4333-8333-333333333333';
const T = '44444444-4444-4444-8444-444444444444';
const A = '66666666-6666-4666-8666-666666666666';
const G = '77777777-7777-4777-8777-777777777777';
const APP_X = '88888888-8888-4888-8888-888888888881';
const APP_Y = '88888888-8888-4888-8888-888888888882';

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
}

/** Writes the context `hand` into the transaction open on `client`, as `withContext` writes one. */
async function writeContext(client: pg.ClientBase, hand: Hand): Promise<void> {
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', $2, true),
            set_config('platform.purpose', $3, true), set_config('platform.permissions', $4, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', '', true),
            set_config('platform.teams', '', true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [hand.person ?? '', hand.system ?? '', hand.purpose ?? '', (hand.permissions ?? []).join(',')],
  );
}

/** Takes the context out of the transaction open on `client`. */
async function clearContext(client: pg.ClientBase): Promise<void> {
  await client.query(
    `select set_config('platform.at', '', true), set_config('platform.person', '', true),
            set_config('platform.system', '', true), set_config('platform.purpose', '', true),
            set_config('platform.permissions', '', true)`,
  );
}

/** Runs `work` as the superuser in one transaction that is rolled back. */
async function rolledBack<T>(url: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(url, async (client) => {
    await client.query('begin');
    try {
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

/** The given names of the rows `sql` gives. */
async function names(
  client: pg.ClientBase,
  sql: string,
  values: unknown[] = [],
): Promise<string[]> {
  const { rows } = await client.query<{ given_name: string }>(sql, values);
  return rows.map((row) => row.given_name).sort();
}

/** The notifications written in the open transaction for `person`. */
async function noticesNow(client: pg.ClientBase, person: string): Promise<number> {
  const { rows } = await client.query<{ count: number }>(
    `select count(*)::integer as count from notification where person_id = $1 and created_at = now()`,
    [person],
  );
  return rows[0]?.count ?? -1;
}

/** Lifts Xena's suspension in the open transaction. */
async function lift(client: pg.ClientBase): Promise<void> {
  await client.query(`update person set suspended_at = null, suspended_by = null where id = $1`, [
    X,
  ]);
}

/**
 * Runs `work` with the triggers of `tables` (their guards among them) off and the foreign keys unchecked,
 * then gives every trigger back the state it had, `enable always` included. In the transaction open on
 * `client`.
 */
async function withoutTriggers(
  client: pg.ClientBase,
  tables: readonly string[],
  work: () => Promise<void>,
): Promise<void> {
  const { rows } = await client.query<{ tab: string; name: string; state: string }>(
    `select c.relname as tab, t.tgname as name, t.tgenabled as state
       from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where not t.tgisinternal and c.relname = any ($1::text[])`,
    [tables],
  );
  await client.query('set local session_replication_role = replica');
  for (const table of tables) await client.query(`alter table ${table} disable trigger user`);
  await work();
  const how: Record<string, string> = {
    O: 'enable',
    A: 'enable always',
    R: 'enable replica',
    D: 'disable',
  };
  for (const row of rows) {
    await client.query(`alter table ${row.tab} ${how[row.state] ?? 'enable'} trigger ${row.name}`);
  }
  await client.query('set local session_replication_role = origin');
}

/** The tables the fixture writes, `notification` not among them: its trigger is under test. */
const FIXTURE_TABLES = [
  'season',
  'person',
  'person_contact',
  'team',
  'application',
  'team_member',
  'team_opening',
  'role_assignment',
  'push_subscription',
];

let db: MigratedDatabase;

beforeAll(async () => {
  db = await migratedDatabase();
  await withClient(db.urls.admin, async (client) => {
    await client.query('begin');
    await withoutTriggers(client, FIXTURE_TABLES, async () => {
      await client.query(
        `insert into season (id, slug, name, time_zone, state, registration_opens_on, registration_closes_on,
         starts_on, ends_on)
       values ($1, 's1', '{"en":"Season one"}', 'Europe/Madrid', 'preparation', current_date - 60,
         current_date - 30, current_date + 10, current_date + 20)`,
        [S],
      );
      await client.query(
        `insert into person (id, given_name, family_name, source, account_sub)
       values ($1, 'Xena', 'Example', 'self', 'sub-x'), ($2, 'Yan', 'Example', 'self', 'sub-y'),
              ($3, 'Ari', 'Example', 'self', 'sub-a'), ($4, 'Gus', 'Example', 'self', 'sub-g')`,
        [X, Y, A, G],
      );
      await client.query(
        `insert into person_contact (person_id, email, verified_at)
       values ($1, 'xena@example.test', now()), ($2, 'yan@example.test', now()),
              ($3, 'ari@example.test', now()), ($4, 'gus@example.test', now())`,
        [X, Y, A, G],
      );
      await client.query(
        `insert into team (id, season_id, location_id, name) values ($1, $2, gen_random_uuid(), 'Team A')`,
        [T, S],
      );
      await client.query(
        `insert into application (id, season_id, person_id, form_definition_id, status, submitted_at,
         idempotency_key)
       values ($1, $3, $4, gen_random_uuid(), 'accepted', now(), gen_random_uuid()),
              ($2, $3, $5, gen_random_uuid(), 'accepted', now(), gen_random_uuid())`,
        [APP_X, APP_Y, S, X, Y],
      );
      await client.query(
        `insert into team_member (team_id, season_id, person_id) values ($1, $2, $3), ($1, $2, $4)`,
        [T, S, X, Y],
      );
      await client.query(
        `insert into team_opening (season_id, participants, chosen_at)
       values ($1, 'placed', now() - interval '1 day')`,
        [S],
      );
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, season_id, active)
       values ($1, 'coordinator', 'season', $2, true)`,
        [X, S],
      );
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, active)
       values ($1, 'director', 'org', true), ($2, 'system_admin', 'org', true),
              ($3, 'system_admin', 'org', true)`,
        [X, A, G],
      );
      await client.query(
        `insert into push_subscription (person_id, endpoint, p256dh, auth, locale)
       values ($1, 'https://push.example.test/xena', repeat('A', 87), repeat('A', 22), 'en'),
              ($2, 'https://push.example.test/yan', repeat('B', 87), repeat('B', 22), 'en')`,
        [X, Y],
      );
      // A notice of each, written before the suspension, for the push job.
      await client.query(
        `insert into notification (person_id, kind, season_id) values ($1, 'announcement', $3),
              ($2, 'announcement', $3)`,
        [X, Y, S],
      );
      await client.query(
        `update person set suspended_at = now(), suspended_by = $2 where id = $1`,
        [X, G],
      );
    });
    await client.query('commit');
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await db.drop();
}, LONG_TIMEOUT);

describe('X-suspended.1: the chat', () => {
  test('chat_roster leaves a suspended person out, and lifting the suspension brings them back', async () => {
    await rolledBack(db.urls.admin, async (client) => {
      await writeContext(client, { system: 'chat-service' });
      // Ari and Gus are System Admins, in every season's chat.
      expect(await names(client, `select given_name from chat_roster($1)`, [S])).toEqual([
        'Ari',
        'Gus',
        'Yan',
      ]);
      const asked = await client.query<{ x: boolean; y: boolean }>(
        `select chat_in_roster($1) as x, chat_in_roster($2) as y`,
        [X, Y],
      );
      expect(asked.rows[0]).toEqual({ x: false, y: true });
      await lift(client);
      const back = await client.query<{ given_name: string; staff: string | null }>(
        `select given_name, staff from chat_roster($1) order by given_name`,
        [S],
      );
      expect(back.rows).toEqual([
        { given_name: 'Ari', staff: 'system_admin' },
        { given_name: 'Gus', staff: 'system_admin' },
        { given_name: 'Xena', staff: 'director' },
        { given_name: 'Yan', staff: null },
      ]);
    });
  });
});

describe('X-suspended.2: announcements', () => {
  test('announcement_recipients names no suspended person, and the announcement notes them nothing', async () => {
    await rolledBack(db.urls.admin, async (client) => {
      await writeContext(client, {
        person: G,
        purpose: 'announcements.write',
        permissions: ['announcements.write'],
      });
      expect(
        await names(client, `select given_name from announcement_recipients($1)`, [S]),
      ).not.toContain('Xena');
      expect(
        await names(client, `select given_name from announcement_recipients($1)`, [S]),
      ).toContain('Yan');
      // announcement_notify reads the list: without the trigger of the notification table, it notes the
      // live person and not the suspended one.
      await client.query('alter table notification disable trigger notification_suspended');
      await client.query(
        `insert into announcement (season_id, title, body)
         values ($1, '{"en":"Invented title"}', '{"en":"An invented body."}')`,
        [S],
      );
      expect(await noticesNow(client, X)).toBe(0);
      expect(await noticesNow(client, Y)).toBe(1);
    });
  });
});

describe('X-suspended.3: the notice of a sensitive-access reason', () => {
  test('a suspended Director is not told, and the live System Admins are', async () => {
    await rolledBack(db.urls.admin, async (client) => {
      await writeContext(client, { person: G });
      await client.query(
        `insert into c3_access_reason (person_id, application_id, reason)
         values ($1, $2, 'An invented reason for the test.')`,
        [G, APP_Y],
      );
      expect(await names(client, `select given_name from c3_reason_recipients()`)).toEqual(['Ari']);
    });
  });
});

describe('X-suspended.4: campaigns', () => {
  test('campaign_audience leaves a suspended person out', async () => {
    await rolledBack(db.urls.admin, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `insert into campaign (name, season_id) values ('Invented campaign', $1) returning id`,
        [S],
      );
      await writeContext(client, {
        person: G,
        purpose: 'campaigns.send',
        permissions: ['campaigns.send'],
      });
      const audience = await names(client, `select given_name from campaign_audience($1)`, [
        rows[0]?.id,
      ]);
      expect(audience).toContain('Yan');
      expect(audience).not.toContain('Xena');
    });
  });

  test('campaign_recipient_stop stops the delivery to a person suspended since the scheduling', async () => {
    await rolledBack(db.urls.admin, async (client) => {
      const campaign = await client.query<{ id: string }>(
        `insert into campaign (name, season_id) values ('Invented campaign', $1) returning id`,
        [S],
      );
      const id = campaign.rows[0]?.id;
      const written = await client.query<{ id: string; person_id: string }>(
        `insert into campaign_recipient (campaign_id, person_id, email, locale, state)
         values ($1, $2, 'xena@example.test', 'en', 'waiting'), ($1, $3, 'yan@example.test', 'en', 'waiting')
         returning id, person_id`,
        [id, X, Y],
      );
      const of = (person: string): string | undefined =>
        written.rows.find((row) => row.person_id === person)?.id;
      await writeContext(client, { system: 'campaign-delivery' });
      const { rows } = await client.query<{ x: string | null; y: string | null }>(
        `select campaign_recipient_stop($1) as x, campaign_recipient_stop($2) as y`,
        [of(X), of(Y)],
      );
      expect(rows[0]).toEqual({ x: 'refused', y: null });
    });
  });
});

describe('X-suspended.5: surveys', () => {
  /** An open survey of the season, opened eight days ago, with Xena and Yan as its people. */
  async function openSurvey(client: pg.ClientBase): Promise<string> {
    let id: string | undefined;
    await withoutTriggers(client, ['survey', 'survey_assignment'], async () => {
      const { rows } = await client.query<{ id: string }>(
        `insert into survey (season_id, title, state, form_definition_id, closes_on, opened_at, updated_at)
         values ($1, '{"en":"Invented survey"}', 'open', gen_random_uuid(), current_date + 10,
           now() - interval '8 days', now() - interval '8 days')
         returning id`,
        [S],
      );
      id = rows[0]?.id;
      await client.query(
        `insert into survey_assignment (survey_id, season_id, person_id)
         values ($1, $2, $3), ($1, $2, $4)`,
        [id, S, X, Y],
      );
    });
    if (id === undefined) throw new Error('No survey was written.');
    return id;
  }

  test('survey_season_members, and so the audience, leaves a suspended person out', async () => {
    await rolledBack(db.urls.admin, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `select survey_season_members($1) as id`,
        [S],
      );
      const members = rows.map((row) => row.id);
      expect(members).toContain(Y);
      expect(members).not.toContain(X);
    });
  });

  test('survey_reminder_recipients names no suspended person', async () => {
    await rolledBack(db.urls.admin, async (client) => {
      const survey = await openSurvey(client);
      await writeContext(client, {
        person: G,
        purpose: 'surveys.manage',
        permissions: ['surveys.manage'],
      });
      expect(
        await names(client, `select given_name from survey_reminder_recipients($1)`, [survey]),
      ).toEqual(['Yan']);
    });
  });

  test('survey_reminders_due mails no suspended person and marks them not reminded', async () => {
    await rolledBack(db.urls.admin, async (client) => {
      const survey = await openSurvey(client);
      // The survey names no published questions: its guard and its foreign key, not under test, would
      // refuse the job's mark.
      await client.query('alter table survey disable trigger survey_guard');
      await client.query('set local session_replication_role = replica');
      await writeContext(client, { system: 'reminders' });
      expect(await names(client, `select given_name from survey_reminders_due()`)).toEqual(['Yan']);
      const { rows } = await client.query<{ person_id: string; reminded: boolean }>(
        `select person_id::text, reminded_at is not null as reminded
           from survey_assignment where survey_id = $1 order by person_id`,
        [survey],
      );
      expect(rows).toEqual([
        { person_id: X, reminded: false },
        { person_id: Y, reminded: true },
      ]);
    });
  });
});

describe('X-suspended.6: the opening of the teams', () => {
  test('team_openings_tell tells no suspended member', async () => {
    await rolledBack(db.urls.admin, async (client) => {
      // Placed the day before: what was done in the last thirty seconds is told by nobody yet.
      await client.query(`update team_member set updated_at = now() - interval '1 day'`);
      await writeContext(client, { system: 'team-opening' });
      expect(await names(client, `select given_name from team_openings_tell()`)).toEqual(['Yan']);
    });
  });
});

describe('X-suspended.7: tasks', () => {
  /** A task of the team due today. */
  async function dueTask(client: pg.ClientBase): Promise<string> {
    const { rows } = await client.query<{ id: string }>(
      `insert into task (team_id, season_id, title, due_on) values ($1, $2, 'Invented task', current_date)
       returning id`,
      [T, S],
    );
    const id = rows[0]?.id;
    if (id === undefined) throw new Error('No task was written.');
    return id;
  }

  test('task_people offers no suspended member', async () => {
    await rolledBack(db.urls.admin, async (client) => {
      await writeContext(client, { person: Y });
      expect(await names(client, `select given_name from task_people($1)`, [T])).toEqual(['Yan']);
    });
  });

  test('task_assignee_notify notes no task for a suspended assignee', async () => {
    await rolledBack(db.urls.admin, async (client) => {
      // The writer's own condition, without the trigger of the notification table.
      await client.query('alter table notification disable trigger notification_suspended');
      const task = await dueTask(client);
      await writeContext(client, { person: G });
      await client.query(
        `insert into task_assignee (task_id, team_id, person_id) values ($1, $2, $3), ($1, $2, $4)`,
        [task, T, X, Y],
      );
      expect(await noticesNow(client, X)).toBe(0);
      expect(await noticesNow(client, Y)).toBe(1);
    });
  });

  test('task_due_notices tells no suspended assignee, and leaves them not told', async () => {
    await rolledBack(db.urls.admin, async (client) => {
      const task = await dueTask(client);
      await client.query('set local session_replication_role = replica');
      await client.query(
        `insert into task_assignee (task_id, team_id, person_id) values ($1, $2, $3), ($1, $2, $4)`,
        [task, T, X, Y],
      );
      await client.query('set local session_replication_role = origin');
      await writeContext(client, { system: 'reminders' });
      const told = await client.query<{ told: number }>(`select task_due_notices() as told`);
      expect(told.rows[0]?.told).toBe(1);
      const { rows } = await client.query<{ person_id: string; told: boolean }>(
        `select person_id::text, due_told_on is not null as told
           from task_assignee where task_id = $1 order by person_id`,
        [task],
      );
      expect(rows).toEqual([
        { person_id: X, told: false },
        { person_id: Y, told: true },
      ]);
    });
  });
});

describe('X-suspended.8: a decision on an application', () => {
  test('application_status_notify notes no decision for a suspended person', async () => {
    await rolledBack(db.urls.admin, async (client) => {
      // The writer's own condition, without the trigger of the notification table.
      await client.query('alter table notification disable trigger notification_suspended');
      // The guards of the application's changes are not under test here: only the trigger that notes.
      await client.query('alter table application disable trigger all');
      await client.query('alter table application enable trigger application_status_notify');
      await writeContext(client, { person: G });
      await client.query(`update application set status = 'waitlisted' where id in ($1, $2)`, [
        APP_X,
        APP_Y,
      ]);
      expect(await noticesNow(client, X)).toBe(0);
      expect(await noticesNow(client, Y)).toBe(1);
    });
  });
});

describe('X-suspended.5 to .8: no notification row for a suspended person', () => {
  test('notification_add and a plain insert write no row for a suspended person, and the statement goes on', async () => {
    await rolledBack(db.urls.admin, async (client) => {
      await client.query(
        `select notification_add($1, 'announcement', $3, null, null),
                notification_add($2, 'announcement', $3, null, null)`,
        [X, Y, S],
      );
      await client.query(
        `insert into notification (person_id, kind, season_id) values ($1, 'task_due', $3),
                ($2, 'task_due', $3)`,
        [X, Y, S],
      );
      expect(await noticesNow(client, X)).toBe(0);
      expect(await noticesNow(client, Y)).toBe(2);
      await lift(client);
      await client.query(`select notification_add($1, 'announcement', $2, null, null)`, [X, S]);
      expect(await noticesNow(client, X)).toBe(1);
    });
  });
});

describe('X-suspended.9: pushes', () => {
  test('claimPushes gives no push to a suspended person, and keeps their devices', async () => {
    const pool = createPool(db.urls.worker, 2);
    try {
      const pushes = await withContext(pool, { system: 'push-delivery' }, (client) =>
        claimPushes(client, new Date()),
      );
      expect(pushes.map((push) => push.endpoint)).toEqual(['https://push.example.test/yan']);
    } finally {
      await pool.end();
    }
    await withClient(db.urls.admin, async (client) => {
      const { rows } = await client.query<{ pushed: boolean; devices: number }>(
        `select bool_and(n.pushed_at is not null) as pushed,
                (select count(*)::integer from push_subscription s where s.person_id = $1) as devices
           from notification n where n.person_id = $1`,
        [X],
      );
      expect(rows[0]).toEqual({ pushed: true, devices: 1 });
    });
  });
});

describe('X-suspended.12: a grant', () => {
  test('grantRole refuses a grant to a suspended person by name, and grants to a live one', async () => {
    const pool = createPool(db.urls.app, 2);
    try {
      const actor = await loadActor(pool, G, { secondFactor: true });
      if (actor === undefined) throw new Error('No actor was read.');
      const request = { role: 'treasurer', scope: { type: 'season', id: S } as const };
      const refused = await grantRole(pool, actor, { ...request, to: X, secondFactor: false }).then(
        () => null,
        (error: unknown) => error,
      );
      expect(refused).toBeInstanceOf(RoleError);
      expect((refused as RoleError).reason).toBe('suspended');
      const granted = await grantRole(pool, actor, { ...request, to: A, secondFactor: true });
      expect(granted.active).toBe(true);
    } finally {
      await pool.end();
    }
  });

  test('the guard refuses a grant by a person to a suspended person, and passes a role the database gives', async () => {
    await rolledBack(db.urls.admin, async (client) => {
      await client.query('savepoint before');
      const refused = await client
        .query(
          `insert into role_assignment (person_id, role, scope_type, season_id, granted_by)
           values ($1, 'missionary', 'season', $2, $3)`,
          [X, S, G],
        )
        .then(
          () => null,
          (error: unknown) => error as { code?: string; constraint?: string },
        );
      expect(refused).toMatchObject({ code: '23514', constraint: 'role_assignment_suspended' });
      await client.query('rollback to savepoint before');
      await clearContext(client);
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, season_id)
         values ($1, 'missionary', 'season', $2)`,
        [X, S],
      );
    });
  });
});
