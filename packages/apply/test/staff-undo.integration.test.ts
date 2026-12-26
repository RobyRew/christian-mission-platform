/**
 * An answer taken back within 30 seconds (docs/slices/P1-22.md, 3.1 "Undo" and item 1 of "What the database has
 * to learn"; packages/db/migrations/0085_answer_undone.sql). `undoStatus` against every move staff make: the
 * application, the roles, the place in a team, its tasks and the passes compared with what stood there before,
 * row for row; the email recalled; the history and the record of changes with a line each. What refuses it: half
 * a minute gone, an email the lane has taken, anything else changed since, another person, no permission. And
 * what stays closed to the service itself: the hour of a message, the kept row, and the moves the guards refuse.
 */
import { randomBytes } from 'node:crypto';

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withContext } from '../../db/src/context.ts';
import { claimPushes } from '../../email/src/notify/delivery.ts';
import { claimDue } from '../../email/src/outbox.ts';
import { withdrawApplication } from '../src/application.ts';
import {
  changeStatus,
  STAFF_MOVES,
  UNDO_SECONDS,
  type UndoRefusal,
  undoable,
  undoStatus,
} from '../src/staff/decide.ts';
import { readApplication } from '../src/staff/detail.ts';
import { insertRow, type Row, type RowsSeason, seedRowsSeason } from './staff-rows.ts';
import { asStaff, seedStaff, type Status } from './staff-support.ts';
import {
  CHECK_VIOLATION,
  INSUFFICIENT_PRIVILEGE,
  LONG_TIMEOUT,
  type World,
  adminCount,
  adminRow,
  adminRows,
  asAdmin,
  asApp,
  databaseRefusalOf,
  makeWorld,
  own,
  sendSettings,
} from './support.ts';

type Sent = Exclude<Status, 'draft'>;

let world: World;
let season: RowsSeason;
let otherSeason: RowsSeason;
/** A Coordinator of `season`; another of the same season; one of `otherSeason`. */
let coordinator: string;
let colleague: string;
let stranger: string;

beforeAll(async () => {
  world = await makeWorld();
  season = await seedRowsSeason(world, { name: 'Example Summer' });
  otherSeason = await seedRowsSeason(world, { name: 'Example Autumn' });
  coordinator = await seedStaff(world, [{ role: 'coordinator', season: season.id }]);
  colleague = await seedStaff(world, [{ role: 'coordinator', season: season.id }]);
  stranger = await seedStaff(world, [{ role: 'coordinator', season: otherSeason.id }]);
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

function decide(row: Row, to: Sent, by = coordinator, email = true): Promise<void> {
  return asStaff(world, by, 'applications.decide', (client) =>
    changeStatus(client, {
      application: row.id,
      to,
      expected: row.version,
      email,
      settings: sendSettings(),
    }),
  );
}

function undo(
  row: Row,
  by = coordinator,
  expected = row.version + 1,
): Promise<'undone' | UndoRefusal> {
  return asStaff(world, by, 'applications.decide', (client) =>
    undoStatus(client, { application: row.id, expected }),
  );
}

/** Everything a decision can touch of a person, as the superuser reads it, but the version. */
async function standing(row: Row): Promise<Record<string, unknown>> {
  return adminRow(
    world,
    `select to_jsonb(a) - 'version' as application,
            (select coalesce(jsonb_agg(to_jsonb(s) order by s.id), '[]') from role_assignment s
              where s.person_id = a.person_id
                 or s.delegated_from in (select o.id from role_assignment o where o.person_id = a.person_id))
              as roles,
            (select coalesce(jsonb_agg(to_jsonb(m)), '[]') from team_member m
              where m.person_id = a.person_id) as member,
            (select coalesce(jsonb_agg(to_jsonb(t) order by t.task_id), '[]') from task_assignee t
              where t.person_id = a.person_id) as tasks,
            (select coalesce(jsonb_agg(to_jsonb(p) order by p.id), '[]') from applicant_pass p
              where p.person_id = a.person_id) as passes,
            (select coalesce(jsonb_agg(to_jsonb(n) order by n.id), '[]') from notification n
              where n.person_id = a.person_id) as notices
       from application a where a.id = $1`,
    [row.id],
  );
}

interface Role {
  role: string;
  revoked_at: string | null;
}

/** The assignments a person holds of the role an acceptance gives. */
const missionary = (seen: Record<string, unknown>): Role[] =>
  (seen['roles'] as Role[]).filter((one) => one.role === 'missionary');

interface Mail extends Record<string, unknown> {
  id: string;
  state: string;
  act: string | null;
  subject: string | null;
  waits: number;
}

function mailsOf(row: Row): Promise<Mail[]> {
  return adminRows<Mail>(
    world,
    `select id::text as id, state, act::text as act, subject,
            extract(epoch from next_attempt_at - created_at)::float8 as waits
       from email_outbox where recipient = $1 order by created_at`,
    [row.email],
  );
}

const kept = (row: Row): Promise<number> =>
  adminCount(world, 'select count(*)::int as n from application_undo where application_id = $1', [
    row.id,
  ]);

/** How many times the history says that a decision was taken back. */
const undoneLines = (row: Row): Promise<number> =>
  adminCount(
    world,
    `select count(*)::int as n from application_event where application_id = $1 and kind = 'undone'`,
    [row.id],
  );

/** Moves the latest decision of an application into the past, as if it had been made then. */
async function ago(row: Row, seconds: number): Promise<void> {
  await asAdmin(world, async (client) => {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query('alter table application_event disable trigger user');
    await client.query(
      `update application_event e set created_at = e.created_at - make_interval(secs => $2)
         from application_undo u
        where u.application_id = $1 and e.application_id = $1 and e.created_at = u.decided_at`,
      [row.id, seconds],
    );
    await client.query(
      `update application_undo set decided_at = decided_at - make_interval(secs => $2)
        where application_id = $1`,
      [row.id, seconds],
    );
    await client.query(
      'alter table application_event enable always trigger application_event_guard',
    );
    await client.query(
      'alter table application_event enable always trigger application_event_guard_truncate',
    );
    await client.query('commit');
  });
}

/** A place in a published team as its leader, a task there, a delegation of the role, and a pass. */
async function place(row: Row): Promise<{ team: string; task: string; delegate: string }> {
  const delegate = await seedStaff(world, []);
  return asAdmin(world, async (client) => {
    const one = async (text: string, values: unknown[]): Promise<string> => {
      const { rows } = await client.query<{ id: string }>(text, values);
      const [first] = rows;
      if (first === undefined) throw new Error('nothing inserted');
      return first.id;
    };
    const location = await one(`insert into location (name) values ($1) returning id::text as id`, [
      `Example Village ${randomBytes(4).toString('hex')}`,
    ]);
    const team = await one(
      `insert into team (season_id, location_id, name) values ($1, $2, $3) returning id::text as id`,
      [season.id, location, `Example Team ${randomBytes(4).toString('hex')}`],
    );
    await client.query(
      `insert into team_opening (season_id, way, opens_at, set_by, version)
       values ($1, 'now', now() - interval '5 days', $2, 1) on conflict do nothing`,
      [season.id, coordinator],
    );
    await client.query(
      `insert into team_member (team_id, season_id, person_id, function, placed_by, opened_at, opened_how,
                                notified_at, created_at)
       values ($1, $2, $3, 'leader', $4, now() - interval '3 days', 'pressed', now() - interval '3 days',
               now() - interval '4 days')`,
      [team, season.id, row.person, coordinator],
    );
    // The role waits for the second factor of its person: this one has passed it.
    const role = await withContext(client, own(row.person), () =>
      one(
        `update role_assignment set active = true
          where person_id = $1 and role = 'team_leader' returning id::text as id`,
        [row.person],
      ),
    );
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, team_id, granted_by, delegated_from, reason,
                                    active, ends_at)
       values ($1, 'team_leader', 'team', $2, $3, $4, 'Away for a week', true, now() + interval '7 days')`,
      [delegate, team, row.person, role],
    );
    const task = await one(
      `insert into task (team_id, season_id, title) values ($1, $2, 'Buy paint') returning id::text as id`,
      [team, season.id],
    );
    await client.query(
      `insert into task_assignee (task_id, team_id, person_id) values ($1, $2, $3)`,
      [task, team, row.person],
    );
    return { team, task, delegate };
  });
}

async function givePass(row: Row): Promise<void> {
  await adminRows(world, `insert into applicant_pass (person_id, token_hash) values ($1, $2)`, [
    row.person,
    randomBytes(32),
  ]);
}

const MOVES = (Object.keys(STAFF_MOVES) as Sent[]).flatMap((from) =>
  STAFF_MOVES[from].map((to) => [from, to] as const),
);

// ---------------------------------------------------------------------------------------------------------

describe('an answer taken back', () => {
  test.each(MOVES)(
    'from %s to %s and back: everything stands as before, and the email is recalled',
    async (from, to) => {
      const row = await insertRow(world, {
        season,
        status: from,
        updatedAt: '2029-12-03T10:00:00Z',
      });
      if (from === 'accepted') {
        await adminRows(
          world,
          `insert into role_assignment (person_id, role, scope_type, season_id, active)
           values ($1, 'missionary', 'season', $2, true)`,
          [row.person, season.id],
        );
      }
      await givePass(row);
      const before = await standing(row);

      await decide(row, to);
      expect(await standing(row)).not.toEqual(before);
      expect(await undo(row)).toBe('undone');

      const after = await standing(row);
      if (to === 'accepted') {
        // The role the acceptance gave is revoked and not removed: an assignment never is.
        const roles = after['roles'] as Role[];
        const given = roles.filter((one) => one.role === 'missionary');
        expect(given).toHaveLength(1);
        expect(given[0]?.revoked_at).not.toBeNull();
        expect({ ...after, roles: roles.filter((one) => one.role !== 'missionary') }).toEqual(
          before,
        );
      } else {
        expect(after).toEqual(before);
      }
      expect(
        await adminRow(world, 'select version from application where id = $1', [row.id]),
      ).toEqual({ version: row.version + 2 });

      const mails = await mailsOf(row);
      // That the reading begins is sent to nobody (docs/slices/P1-24.md, 2.3, rule 10).
      const told = !(from === 'submitted' && to === 'in_review');
      expect(mails.map(({ state, subject }) => [state, subject])).toEqual(
        told ? [['recalled', null]] : [],
      );
      expect(
        await adminRows(
          world,
          `select kind, from_status, to_status, actor_person::text as actor
             from application_event where application_id = $1 order by created_at, id`,
          [row.id],
        ),
      ).toEqual([
        { kind: 'status', from_status: from, to_status: to, actor: coordinator },
        { kind: 'undone', from_status: to, to_status: from, actor: coordinator },
      ]);
      expect(
        await adminRows(
          world,
          `select action, fields, actor_person::text as actor from audit_event
            where entity = 'application' and entity_id = $1 order by occurred_at, id`,
          [row.id],
        ),
      ).toEqual(
        [1, 2].map(() => ({
          action: 'application.status',
          fields: ['status'],
          actor: coordinator,
        })),
      );
      expect(await kept(row)).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test.each(['withdrawn', 'in_review'] as const)(
    'an acceptance moved to %s and back: the team, the function, the roles, the delegation and the tasks',
    async (to) => {
      const row = await insertRow(world, { season, status: 'accepted' });
      await adminRows(
        world,
        `insert into role_assignment (person_id, role, scope_type, season_id, active)
         values ($1, 'missionary', 'season', $2, true)`,
        [row.person, season.id],
      );
      await place(row);
      const before = await standing(row);
      expect(before['member']).toHaveLength(1);
      expect(before['tasks']).toHaveLength(1);
      // The applicant's, the acceptance's, the leader's and the one the leader gave on.
      expect(before['roles']).toHaveLength(4);

      await decide(row, to);
      const between = await standing(row);
      expect(between).toMatchObject({ member: [], tasks: [] });
      expect(
        (between['roles'] as Role[])
          .filter((one) => one.revoked_at === null)
          .map((one) => one.role),
      ).toEqual(['applicant']);

      expect(await undo(row)).toBe('undone');
      expect(await standing(row)).toEqual(before);
      expect(
        await adminCount(
          world,
          `select count(*)::int as n from delegation_notice n
            where n.happened = 'ended' and n.assignment_id in (
              select s.id from role_assignment s where s.granted_by = $1)`,
          [row.person],
        ),
      ).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'a task of the team that went meanwhile stays gone, and the place comes back without it',
    async () => {
      const row = await insertRow(world, { season, status: 'accepted' });
      const { task } = await place(row);
      await decide(row, 'withdrawn');
      await adminRows(world, 'delete from task where id = $1', [task]);
      expect(await undo(row)).toBe('undone');
      const after = await standing(row);
      expect(after['member']).toHaveLength(1);
      expect(after['tasks']).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a role that ended before the decision does not come back with it',
    async () => {
      const row = await insertRow(world, { season, status: 'accepted' });
      await adminRows(
        world,
        `insert into role_assignment (person_id, role, scope_type, season_id, active, revoked_at, revoked_by)
         values ($1, 'missionary', 'season', $2, true, now() - interval '1 day', $3)`,
        [row.person, season.id, coordinator],
      );
      const before = await standing(row);
      await decide(row, 'in_review');
      expect(await undo(row)).toBe('undone');
      const roles = missionary(await standing(row));
      // Accepted again, they hold the role of an acceptance, as the trigger gives it, and the old one stays ended.
      expect(roles.filter((one) => one.revoked_at === null)).toHaveLength(1);
      expect(roles.filter((one) => one.revoked_at !== null)).toEqual(missionary(before));
    },
    LONG_TIMEOUT,
  );

  test(
    'with the email held back, Undo is the same and recalls nothing',
    async () => {
      const row = await insertRow(world, { season, status: 'in_review' });
      const before = await standing(row);
      await decide(row, 'declined', coordinator, false);
      expect(await undo(row)).toBe('undone');
      expect(await standing(row)).toEqual(before);
      expect(await mailsOf(row)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a second press takes nothing more back, and a new decision has an Undo of its own',
    async () => {
      const row = await insertRow(world, { season, status: 'in_review' });
      await decide(row, 'waitlisted');
      const waiting = await standing(row);
      await decide({ ...row, version: row.version + 1 }, 'declined');
      expect(await undo(row, coordinator, row.version + 2)).toBe('undone');
      expect((await standing(row))['application']).toEqual(waiting['application']);
      // The same press once more is told what the first one did; it is not a press on the decision before it.
      expect(await undo(row, coordinator, row.version + 2)).toBe('undone');
      expect(await undo(row, coordinator, row.version + 3)).toBe('none');
      expect(await undo(row, colleague, row.version + 2)).toBe('none');
      expect((await standing(row))['application']).toEqual(waiting['application']);
      expect(await undoneLines(row)).toBe(1);
      // The email of the first decision is its own and still waits.
      expect((await mailsOf(row)).map((mail) => mail.state)).toEqual(['queued', 'recalled']);
    },
    LONG_TIMEOUT,
  );

  test(
    'two presses at once: one puts it back, both are told so, and nothing is written twice',
    async () => {
      const row = await insertRow(world, { season, status: 'accepted' });
      await place(row);
      const before = await standing(row);
      await decide(row, 'withdrawn');
      expect(await Promise.all([undo(row), undo(row), undo(row)])).toEqual([
        'undone',
        'undone',
        'undone',
      ]);
      const after = await standing(row);
      expect(after['member']).toEqual(before['member']);
      expect(after['application']).toEqual(before['application']);
      expect(await undoneLines(row)).toBe(1);
      expect(
        await adminRow(world, 'select version from application where id = $1', [row.id]),
      ).toEqual({ version: row.version + 2 });
    },
    LONG_TIMEOUT,
  );

  test(
    'at the same moment as a colleague’s next decision, one of the two is done and the other refused',
    async () => {
      const row = await insertRow(world, { season, status: 'submitted' });
      await decide(row, 'waitlisted');
      const [undone, next] = await Promise.allSettled([
        undo(row),
        decide({ ...row, version: row.version + 1 }, 'declined', colleague),
      ]);
      const { status } = (await standing(row))['application'] as { status: string };
      if (next.status === 'fulfilled') {
        expect(undone).toMatchObject({ status: 'fulfilled', value: 'none' });
        expect(status).toBe('declined');
      } else {
        expect(undone).toMatchObject({ status: 'fulfilled', value: 'undone' });
        expect(next.reason).toMatchObject({ reason: 'stale' });
        expect(status).toBe('submitted');
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'the passes a withdrawal ended stay ended for somebody suspended since',
    async () => {
      const row = await insertRow(world, { season, status: 'in_review' });
      await givePass(row);
      await decide(row, 'withdrawn');
      const ended = (await standing(row))['passes'];
      await adminRows(
        world,
        'update person set suspended_at = now(), suspended_by = $2 where id = $1',
        [row.person, colleague],
      );
      expect(await undo(row)).toBe('undone');
      expect((await standing(row))['passes']).toEqual(ended);
    },
    LONG_TIMEOUT,
  );

  test(
    'the history tells the staff of the change taken back and of its email',
    async () => {
      const row = await insertRow(world, { season, status: 'in_review' });
      await decide(row, 'accepted');
      await undo(row);
      const detail = await asStaff(world, coordinator, 'applications.read', (client) =>
        readApplication(client, row.id),
      );
      expect(detail?.history.map(({ kind, from, to, mail }) => ({ kind, from, to, mail }))).toEqual(
        [
          { kind: 'undone', from: 'accepted', to: 'in_review', mail: null },
          { kind: 'status', from: 'in_review', to: 'accepted', mail: 'recalled' },
        ],
      );
    },
    LONG_TIMEOUT,
  );
});

describe('what is not taken back', () => {
  /** Refused for `why`, with everything as it stood after the decision. */
  async function refused(
    row: Row,
    why: UndoRefusal,
    by = coordinator,
    expected = row.version + 1,
  ): Promise<void> {
    const before = { standing: await standing(row), mails: await mailsOf(row) };
    expect(await undo(row, by, expected)).toBe(why);
    expect({ standing: await standing(row), mails: await mailsOf(row) }).toEqual(before);
    expect(
      await adminCount(
        world,
        'select count(*)::int as n from application_undo where undoing is not null',
        [],
      ),
    ).toBe(0);
  }

  test(
    'a decision of more than 30 seconds ago',
    async () => {
      expect(
        await adminRow(world, 'select extract(epoch from undo_time())::int as seconds', []),
      ).toEqual({
        seconds: UNDO_SECONDS,
      });
      const row = await insertRow(world, { season, status: 'in_review' });
      await decide(row, 'accepted');
      await ago(row, UNDO_SECONDS + 1);
      await refused(row, 'late');
      expect(
        await asStaff(world, coordinator, 'applications.decide', (client) =>
          undoable(client, row.id),
        ),
      ).toBeUndefined();
    },
    LONG_TIMEOUT,
  );

  test.each(['sending', 'sent', 'suppressed'] as const)(
    'one whose email is %s',
    async (state) => {
      const row = await insertRow(world, { season, status: 'in_review' });
      await decide(row, 'accepted');
      await adminRows(
        world,
        `update email_outbox
            set state = $2, locked_until = case when $2 = 'sending' then now() + interval '5 minutes' end,
                sent_at = case when $2 = 'sent' then now() end,
                provider_id = case when $2 = 'sent' then $3 end
          where recipient = $1`,
        [row.email, state, randomBytes(8).toString('hex')],
      );
      await refused(row, 'leaving');
    },
    LONG_TIMEOUT,
  );

  test(
    'one whose email was tried once and waits for the next try: it may have arrived',
    async () => {
      const row = await insertRow(world, { season, status: 'in_review' });
      await decide(row, 'accepted');
      await adminRows(world, 'update email_outbox set attempts = 1 where recipient = $1', [
        row.email,
      ]);
      await refused(row, 'leaving');
    },
    LONG_TIMEOUT,
  );

  test(
    'one the applicant, a colleague or a file has followed',
    async () => {
      const withdrawn = await insertRow(world, { season, status: 'in_review' });
      await decide(withdrawn, 'accepted');
      await asApp(world, own(withdrawn.person), (client) =>
        withdrawApplication(client, {
          person: withdrawn.person,
          application: withdrawn.id,
          // Their form does not know of the acceptance yet.
          version: withdrawn.version,
          settings: sendSettings(),
        }),
      );
      await refused(withdrawn, 'changed');
      await refused(withdrawn, 'changed', coordinator, withdrawn.version + 2);

      const moved = await insertRow(world, { season, status: 'submitted' });
      await decide(moved, 'waitlisted');
      await decide({ ...moved, version: moved.version + 1 }, 'declined', colleague);
      // The latest decision is the colleague's: the first person has none to take back.
      await refused(moved, 'none');
      await refused(moved, 'none', coordinator, moved.version + 2);

      const filed = await insertRow(world, { season, status: 'submitted' });
      await decide(filed, 'waitlisted');
      await asStaff(world, colleague, 'applications.decide', (client) =>
        client.query(
          `insert into application_event (application_id, kind) values ($1, 'document_added')`,
          [filed.id],
        ),
      );
      await refused(filed, 'changed');
    },
    LONG_TIMEOUT,
  );

  test(
    'an acceptance someone has built on: a place in a team, a journey, a contribution',
    async () => {
      const placed = await insertRow(world, { season, status: 'in_review' });
      await decide(placed, 'accepted');
      await asAdmin(world, async (client) => {
        await client.query(
          `with l as (insert into location (name) values ('Example Town') returning id),
                t as (insert into team (season_id, location_id, name)
                      select $1, l.id, 'Example Second' from l returning id)
           insert into team_member (team_id, season_id, person_id) select t.id, $1, $2 from t`,
          [season.id, placed.person],
        );
      });
      await refused(placed, 'changed');

      const travels = await insertRow(world, { season, status: 'in_review' });
      await decide(travels, 'accepted');
      await adminRows(
        world,
        `insert into travel_details (application_id, season_id, person_id, arrival_on, departure_on, transport,
                                     meeting)
         values ($1, $2, $3, '2030-03-15', '2030-03-25', 'bus', 'pickup')`,
        [travels.id, season.id, travels.person],
      );
      await refused(travels, 'changed');

      const pays = await insertRow(world, { season, status: 'in_review' });
      await decide(pays, 'accepted');
      await adminRows(
        world,
        `insert into contribution (application_id, season_id, state, set_by) values ($1, $2, 'paid', $3)`,
        [pays.id, season.id, coordinator],
      );
      await refused(pays, 'changed');
    },
    LONG_TIMEOUT,
  );

  test(
    'one of another person, of another place, of one’s own application, or in a season archived since',
    async () => {
      const row = await insertRow(world, { season, status: 'in_review' });
      await decide(row, 'accepted');
      await refused(row, 'none', colleague);
      await refused(row, 'none', stranger);
      await refused(row, 'changed', coordinator, row.version);
      expect(
        (
          await databaseRefusalOf(
            asStaff(world, coordinator, 'applications.read', (client) =>
              client.query('select application_undo_take($1, $2)', [row.id, row.version + 1]),
            ),
          )
        ).code,
      ).toBe(INSUFFICIENT_PRIVILEGE);
      for (const by of [colleague, stranger]) {
        expect(
          await asStaff(world, by, 'applications.decide', (client) => undoable(client, row.id)),
        ).toBeUndefined();
      }

      const last = await seedRowsSeason(world, { name: 'Example Past' });
      const closing = await seedStaff(world, [{ role: 'coordinator', season: last.id }]);
      const old = await insertRow(world, { season: last, status: 'in_review' });
      await decide(old, 'accepted', closing);
      await asAdmin(world, async (client) => {
        await client.query('alter table season disable trigger user');
        await client.query(`update season set state = 'archived' where id = $1`, [last.id]);
      });
      await refused(old, 'changed', closing);
    },
    LONG_TIMEOUT,
  );
});

describe('the email of a decision waits', () => {
  test(
    'for 30 seconds, with the act it tells of, and then leaves as any other',
    async () => {
      const row = await insertRow(world, { season, status: 'in_review' });
      await decide(row, 'accepted');
      const [mail] = await mailsOf(row);
      expect(mail).toMatchObject({ state: 'queued', waits: UNDO_SECONDS });
      expect(
        await adminRow(
          world,
          'select act::text as act from application_undo where application_id = $1',
          [row.id],
        ),
      ).toEqual({ act: mail?.act });
      expect(
        await asStaff(world, coordinator, 'applications.decide', (client) =>
          undoable(client, row.id),
        ),
      ).toMatchObject({
        givenName: 'Ana',
        from: 'in_review',
        to: 'accepted',
        version: row.version + 1,
        mailed: true,
      });

      const lane = new pg.Pool({ connectionString: world.database.urls.worker, max: 1 });
      try {
        const claimed = async (seconds: number): Promise<boolean> => {
          const rows = await withContext(lane, { system: 'mail-delivery' }, (client) =>
            claimDue(client, 200, new Date(Date.now() + seconds * 1000)),
          );
          return rows.some((one) => one.id === mail?.id);
        };
        expect(await claimed(UNDO_SECONDS - 10)).toBe(false);
        expect(await claimed(UNDO_SECONDS + 5)).toBe(true);
      } finally {
        await lane.end();
      }
      expect(await undo(row)).toBe('leaving');
    },
    LONG_TIMEOUT,
  );

  test(
    'and so does the push to a phone, which goes with neither once the decision is taken back',
    async () => {
      const row = await insertRow(world, { season, status: 'in_review' });
      const back = await insertRow(world, { season, status: 'in_review' });
      for (const each of [row, back]) {
        await adminRows(
          world,
          `insert into push_subscription (person_id, endpoint, p256dh, auth, locale)
           values ($1, $2, $3, $4, 'en')`,
          [
            each.person,
            `https://push.example.org/${randomBytes(8).toString('hex')}`,
            randomBytes(65).toString('base64url'),
            randomBytes(16).toString('base64url'),
          ],
        );
        await decide(each, 'accepted');
      }
      const noticeOf = async (each: Row): Promise<string | undefined> => {
        const rows = await adminRows<{ id: string }>(
          world,
          `select id::text as id from notification where person_id = $1 and kind = 'application_status'`,
          [each.person],
        );
        return rows[0]?.id;
      };
      const [stays, goes] = [await noticeOf(row), await noticeOf(back)];
      const job = new pg.Pool({ connectionString: world.database.urls.worker, max: 1 });
      try {
        const pushed = async (): Promise<string[]> =>
          (
            await withContext(job, { system: 'push-delivery' }, (client) =>
              claimPushes(client, new Date(), 500),
            )
          ).map((each) => each.notification);
        const soon = await pushed();
        expect(soon).not.toContain(stays);
        expect(soon).not.toContain(goes);
        expect(await undo(back)).toBe('undone');
        await adminRows(
          world,
          `update notification set created_at = created_at - interval '31 seconds' where id = $1`,
          [stays],
        );
        const later = await pushed();
        expect(later).toContain(stays);
        expect(later).not.toContain(goes);
      } finally {
        await job.end();
      }
    },
    LONG_TIMEOUT,
  );
});

describe('what the service itself may not do', () => {
  test(
    'it names no hour, writes and reads no kept row, and its own statements stay under the guards',
    async () => {
      const row = await insertRow(world, { season, status: 'accepted' });
      const asCoordinator = (text: string, values: unknown[]) =>
        databaseRefusalOf(
          asStaff(world, coordinator, 'applications.decide', async (client) => {
            await client.query('select application_undo_keep($1)', [row.id]);
            await client.query(text, values);
          }),
        );
      for (const [text, values] of [
        ['select from application_undo', []],
        ['update application_undo set undoing = pg_current_xact_id()', []],
        [
          `insert into email_outbox (id, priority, kind, recipient, locale, subject, body_text, body_html,
                                     next_attempt_at)
           values (gen_random_uuid(), 0, 'example.kind', 'a@example.org', 'en', 'S', 'T', 'H', now())`,
          [],
        ],
        [`update email_outbox set state = 'recalled'`, []],
      ] as [string, unknown[]][]) {
        expect((await asCoordinator(text, values)).code, text).toBe(INSUFFICIENT_PRIVILEGE);
      }
      // The move Undo makes and no statement of a service's own does.
      expect(
        await asCoordinator(
          `update application set status = 'submitted', version = version + 1 where id = $1`,
          [row.id],
        ),
      ).toMatchObject({ code: CHECK_VIOLATION, constraint: 'application_guard' });
      expect(await kept(row)).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'nothing is kept for someone without the permission, or for one’s own application',
    async () => {
      const row = await insertRow(world, { season, status: 'submitted' });
      const mine = await insertRow(world, { season, person: coordinator, status: 'submitted' });
      for (const [by, application] of [
        [stranger, row.id],
        [coordinator, mine.id],
      ] as const) {
        expect(
          (
            await databaseRefusalOf(
              asStaff(world, by, 'applications.decide', (client) =>
                client.query('select application_undo_keep($1)', [application]),
              ),
            )
          ).code,
        ).toBe(INSUFFICIENT_PRIVILEGE);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'what can no longer be taken back goes with the next decision',
    async () => {
      const old = await insertRow(world, { season, status: 'in_review' });
      await decide(old, 'accepted');
      await ago(old, 120);
      expect(await kept(old)).toBe(1);
      const next = await insertRow(world, { season, status: 'in_review' });
      await decide(next, 'accepted');
      expect(await kept(old)).toBe(0);
      expect(await kept(next)).toBe(1);
    },
    LONG_TIMEOUT,
  );
});
