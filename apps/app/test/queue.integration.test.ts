/**
 * What waits, against the seeded database (src/panel/queue/; docs/slices/P1-22.md, 3.3): each number is the number of
 * rows of the list its row opens, under the permission of that list, the rows by name are the first of those, no season
 * in the past is counted, and one opening of Today leaves one record of the names. The staff are the seed's: a System
 * Admin, the Director, the Treasurer and the season's Coordinator, and a Coordinator of one region this file adds.
 */
import { type Actor, authorize } from '@platform/core/access/authorize';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import { listAdvances } from '@platform/season/finance/advances';
import { listExpenses } from '@platform/season/finance/expenses';
import { listReviewQueue } from '@platform/season/finance/review';
import { cashOf } from '@platform/season/finance/summary';
import { listTasks } from '@platform/season/tasks/tasks';
import { listRequests } from '@platform/apply/portal/requests';
import { readSeasonContributions } from '@platform/apply/trip/contributions';
import { listTestimonials } from '@platform/showcase/testimonials';
import type { View } from '@platform/apply/staff/view';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { SEED_PEOPLE, SEED_REGIONS } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { loadTable, readNeighbours } from '../src/components/applications/load.ts';
import { groupsOf } from '../src/components/finance/contributions/groups.ts';
import { answerView } from '../src/components/today/waiting.ts';
import { placeOfPath, sees } from '../src/panel/nav.ts';
import { CONSENT_MISSING, TO_DECIDE } from '../src/panel/queue/counts.ts';
import { readCourse } from '../src/panel/queue/course.ts';
import { countQueue, QUEUE_KINDS, type QueueKind, readQueue } from '../src/panel/queue/queue.ts';
import { applicationRows, SHOWN } from '../src/panel/queue/rows.ts';
import { readBeside, readToday } from '../src/panel/queue/today.ts';
import { type FrameSeason, panelFrame } from '../src/panel/season.ts';
import { asStaff, asStaffHolding } from '../src/staff.ts';
import { whileSecret } from './support/secret.ts';

const LONG_TIMEOUT = 180_000;

/** The list of people as its page reads it, under `applications.read`. */
const readTable = (pool: pg.Pool, actor: Actor, asked: Parameters<typeof loadTable>[1]) =>
  asStaff(pool, actor, 'applications.read', (client) => loadTable(client, asked));
const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NAMES = ['Ana', 'Dan', 'Teo', 'Sam', 'Mara'] as const;

let database: MigratedDatabase;
let app: pg.Pool;
const staff = new Map<string, Actor>();

function idOf(name: string): string {
  const id = SEED_PEOPLE.find((person) => person.givenName === name)?.id;
  if (id === undefined) throw new Error(`The seed holds no ${name}`);
  return id;
}

function actorNamed(name: string): Actor {
  const actor = staff.get(name);
  if (actor === undefined) throw new Error(`${name} was not loaded`);
  return actor;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  const region = SEED_REGIONS[0]?.id;
  if (region === undefined) throw new Error('The seed holds no region');
  // Mara, a System Admin of the seed, becomes the Coordinator of one region and nothing else.
  await withClient(database.urls.admin, async (client) => {
    await client.query(
      `update role_assignment set revoked_at = now(), revoked_by = $2
        where person_id = $1 and revoked_at is null`,
      [idOf('Mara'), idOf('Ana')],
    );
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, region_id, granted_by, reason, active)
       values ($1, 'regional_coordinator', 'region', $2, $3, 'Example', true)`,
      [idOf('Mara'), region, idOf('Ana')],
    );
  });
  app = createPool(database.urls.app, 6);
  for (const name of NAMES) {
    const actor = await loadActor(app, idOf(name), { secondFactor: true });
    if (actor === undefined) throw new Error(`${name} of the seed is missing`);
    staff.set(name, actor);
  }
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

/** What Today has for `name` of the season of this summer. */
const queueOf = async (name: string) =>
  (await readQueue(app, actorNamed(name), SEASON, 'example-request')).queue;

/** How many of `kind` the queue says, once it was asked and did not fail. */
function numberOf(queue: Awaited<ReturnType<typeof queueOf>>, kind: QueueKind): number {
  const read = queue[kind];
  if (read === 'failed') throw new Error(`${kind} was not read`);
  return read?.count ?? 0;
}

describe('each number is the number of rows of the list its row opens', () => {
  test.each(NAMES)(
    'for %s: applications to answer and parents who have not agreed',
    async (name) => {
      const actor = actorNamed(name);
      const queue = await queueOf(name);
      if (!sees(actor, '/admin/applications', {})) {
        expect(queue.applications).toBeUndefined();
        expect(queue.parents).toBeUndefined();
        return;
      }
      const listed = async (view: View): Promise<number> =>
        (await readTable(app, actor, { view: { ...view, season: SEASON }, locale: 'en' })).total;
      const decides = authorize(actor, 'applications.decide', { season: SEASON }).allowed;
      expect(numberOf(queue, 'applications')).toBe(decides ? await listed(TO_DECIDE) : 0);
      expect(numberOf(queue, 'parents')).toBe(await listed(CONSENT_MISSING));
    },
  );

  test.each(NAMES)('for %s: expenses, cash, requests, testimonials and tasks', async (name) => {
    const actor = actorNamed(name);
    const queue = await queueOf(name);
    const expected: Partial<Record<QueueKind, number>> = {};
    if (sees(actor, '/admin/money/review', {})) {
      expected.expenses = await asStaffHolding(
        app,
        actor,
        'expenses.review',
        ['entered_by_treasurer'],
        async (client) => (await listReviewQueue(client, SEASON, actor.person)).length,
      );
    }
    if (sees(actor, '/money', {})) {
      const advances = await asStaff(app, actor, 'money.view', (client) =>
        listAdvances(client, SEASON),
      );
      expected.cash = advances.filter(
        (each) => each.confirmedAt === null && each.voidedAt === null,
      ).length;
    }
    if (sees(actor, '/admin/requests', {})) {
      const requests = await asStaff(app, actor, 'exports.people', listRequests);
      expected.requests = requests.filter((each) => each.state === 'open').length;
    }
    if (sees(actor, '/website/testimonials', {})) {
      const waiting = await asStaff(app, actor, 'testimonials.moderate', (client) =>
        listTestimonials(client, 'pending'),
      );
      expected.testimonials = waiting.length;
    }
    if (sees(actor, '/admin/seasons/[season]/tasks', { season: SEASON })) {
      const tasks = await asStaff(app, actor, 'tasks.manage', (client) =>
        listTasks(client, { season: SEASON }, actor.person),
      );
      expected.tasks = tasks.filter((task) => task.overdue).length;
    }
    for (const kind of ['expenses', 'cash', 'requests', 'testimonials', 'tasks'] as const) {
      expect(numberOf(queue, kind), kind).toBe(expected[kind] ?? 0);
    }
  });

  test('a Coordinator of one region has the parents of that region, and no answer to give', async () => {
    const region = await queueOf('Mara');
    const actor = actorNamed('Mara');
    const table = await readTable(app, actor, {
      view: { ...CONSENT_MISSING, season: SEASON },
      locale: 'en',
    });
    expect(numberOf(region, 'parents')).toBe(table.total);
    const regions = await withClient(database.urls.admin, async (client) =>
      (
        await client.query<{ region: string }>(
          `select distinct region_id::text as region from application where id = any ($1::uuid[])`,
          [table.rows.map(({ id }) => id)],
        )
      ).rows.map(({ region: id }) => id),
    );
    expect(regions).toEqual(table.total === 0 ? [] : [SEED_REGIONS[0]?.id]);
    // The control: there are applications to answer in her reach, for whoever may.
    const reached = await readTable(app, actor, {
      view: { ...TO_DECIDE, season: SEASON },
      locale: 'en',
    });
    expect(reached.total).toBeGreaterThan(0);
    for (const kind of ['applications', 'expenses', 'cash', 'requests', 'jobs'] as const) {
      expect(region[kind], kind).toBeUndefined();
    }
  });
});

describe('the teams that nobody has opened', () => {
  /** Moves the season and every date of it so that it starts on `day`, without its triggers, which ask for a context. */
  const startOn = (day: string): Promise<void> =>
    withClient(database.urls.admin, async (client) => {
      await client.query('alter table season disable trigger user');
      try {
        await client.query(
          `update season s
              set registration_opens_on = s.registration_opens_on + by.days,
                  registration_closes_on = s.registration_closes_on + by.days,
                  answers_on = s.answers_on + by.days,
                  travel_due_on = s.travel_due_on + by.days,
                  contribution_due_on = s.contribution_due_on + by.days,
                  starts_on = s.starts_on + by.days,
                  ends_on = s.ends_on + by.days
             from (select id, $2::date - starts_on as days from season) by
            where s.id = $1 and by.id = s.id`,
          [SEASON, day],
        );
      } finally {
        await client.query('alter table season enable trigger user');
      }
    });
  const admin = async <Row extends object>(text: string, values: unknown[] = []): Promise<Row[]> =>
    withClient(
      database.urls.admin,
      async (client) => (await client.query<Row>(text, [SEASON, ...values])).rows,
    );
  /** What the office has planned: an hour, or nothing. */
  const plan = (hour: string | null) =>
    admin(
      `insert into team_opening (season_id, way, opens_at)
       values ($1, case when $2::text is null then null else 'hour' end, $2::timestamptz)
       on conflict (season_id) do update set way = excluded.way, opens_at = excluded.opens_at`,
      [hour],
    );
  /** What Ana is told of the teams when the first day is `days` ahead by the clock of the season. */
  const told = async (days: number): Promise<unknown> => {
    const [first] = await admin<{ day: string }>(
      `select ((now() at time zone time_zone)::date + $2::integer)::text as day from season where id = $1`,
      [days],
    );
    await startOn(first?.day ?? '');
    return (await queueOf('Ana')).opening;
  };

  test('are said from a week before the first day until the last, unless an hour in time is set', async () => {
    const [before] = await admin<{ day: string; hour: string | null }>(
      `select s.starts_on::text as day, o.opens_at::text as hour
         from season s left join team_opening o on o.season_id = s.id where s.id = $1`,
    );
    try {
      await plan(null);
      expect(await told(8)).toBeUndefined();
      expect(await told(7)).toMatchObject({
        part: { startsOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as unknown, begun: false },
      });
      expect(await told(0)).toMatchObject({ count: 1, part: { begun: false } });
      // The morning after the first day opens nothing that the office has not opened: it is told of until the last day.
      expect(await told(-2)).toMatchObject({ count: 1, part: { begun: true } });
      expect(await told(-60)).toBeUndefined();
      expect(await told(3)).toMatchObject({ count: 1 });
      await plan(new Date(Date.now() + 3_600_000).toISOString());
      expect((await queueOf('Ana')).opening).toBeUndefined();
      // An hour after the first day opens nothing in time: a year typed wrong is told of.
      const ahead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
      await plan(ahead(365));
      expect(await told(3)).toMatchObject({ count: 1 });
      expect(await told(-1)).toMatchObject({ count: 1, part: { begun: true } });
      await plan(ahead(3));
      expect(await told(4)).toBeUndefined();
      // Of a season that has begun, tomorrow is an answer.
      await plan(ahead(1));
      expect(await told(-1)).toBeUndefined();
    } finally {
      await plan(before?.hour ?? null);
      await startOn(before?.day ?? '');
    }
  });
});

describe('the rows by name', () => {
  test('are the first of those counted, three at most, and never more than there are', async () => {
    const queue = await queueOf('Ana');
    for (const kind of QUEUE_KINDS) {
      const read = queue[kind];
      if (read === undefined || read === 'failed') continue;
      if (Array.isArray(read.part)) {
        expect(read.part, kind).toHaveLength(Math.min(read.count, SHOWN));
      }
    }
    // The seed has something of each of these, so the rules above are read on rows.
    for (const kind of ['applications', 'expenses', 'tasks', 'travel', 'unplaced'] as const) {
      expect(numberOf(queue, kind), kind).toBeGreaterThan(0);
    }
  });

  test('of the applications follow the list a record is opened in: the longest waiting first', async () => {
    const queue = await queueOf('Ana');
    if (queue.applications === undefined || queue.applications === 'failed') {
      throw new Error('The applications were not read');
    }
    const table = await readTable(app, actorNamed('Ana'), {
      view: answerView(SEASON),
      locale: 'en',
    });
    expect(queue.applications.part.map(({ id }) => id)).toEqual(
      table.rows.slice(0, SHOWN).map(({ id }) => id),
    );
  });

  test('hold the application open beside them wherever it stands, and nothing that does not wait', async () => {
    const ana = actorNamed('Ana');
    const read = (open?: string) =>
      asStaff(app, ana, 'applications.read', (client) => applicationRows(client, SEASON, open));
    // More of them wait for this test alone, and what they were is put back at its end.
    const before = await withClient(database.urls.admin, async (client) => {
      const { rows } = await client.query<{ id: string; status: string }>(
        `select id::text as id, status from application
          where season_id = $1 and status in ('accepted', 'declined', 'waitlisted') and submitted_at is not null`,
        [SEASON],
      );
      await client.query('alter table application disable trigger user');
      await client.query(
        `update application set status = 'submitted' where id = any ($1::uuid[])`,
        [rows.map(({ id }) => id)],
      );
      return rows;
    });
    try {
      const { rows } = await readTable(app, ana, { view: answerView(SEASON), locale: 'en' });
      const waiting = rows.map(({ id }) => id);
      expect(waiting.length).toBeGreaterThan(SHOWN + 1);
      const first = waiting.slice(0, SHOWN);
      const last = waiting.at(-1) ?? '';
      const ids = async (open?: string) => (await read(open)).map(({ id }) => id);
      expect(await ids()).toEqual(first);
      expect(await ids(first[1])).toEqual(first);
      expect(await ids(last)).toEqual([...first, last]);
      expect(await ids(last.toUpperCase())).toEqual([...first, last]);
      await withClient(database.urls.admin, (client) =>
        client.query(`update application set status = 'accepted' where id = $1`, [last]),
      );
      expect(await ids(last)).toEqual(first);
      expect(await ids('not-an-id')).toEqual(first);
    } finally {
      await withClient(database.urls.admin, async (client) => {
        for (const { id, status } of before) {
          await client.query('update application set status = $2 where id = $1', [id, status]);
        }
        await client.query('alter table application enable trigger user');
      });
    }
  });

  test('have whom the page has under To pay, with the sum and the version, and never the reader’s own', async () => {
    const teo = actorNamed('Teo');
    const listed = async (actor: Actor) =>
      groupsOf(
        await asStaff(app, actor, 'contributions.set', (client) =>
          readSeasonContributions(client, SEASON),
        ),
      ).pending;
    const read = async (actor: Actor) => {
      const { queue } = await readQueue(app, actor, SEASON, 'example-request');
      if (queue.contributions === undefined || queue.contributions === 'failed') {
        throw new Error('The contributions were not read');
      }
      return queue.contributions;
    };
    const all = await listed(teo);
    const { count, part } = await read(teo);
    expect(count).toBe(all.length);
    expect([...part.applications].sort()).toEqual(all.map(({ application }) => application).sort());
    expect(part.people).toHaveLength(Math.min(SHOWN, all.length));
    for (const person of part.people) {
      const row = all.find(({ application }) => application === person.id);
      expect([person.sum, person.version]).toEqual([row?.expected, row?.version]);
    }
    // Somebody who still has to pay and holds the role: another marks theirs.
    const [first] = all;
    if (first === undefined) throw new Error('In the seed nobody still has to pay');
    const own = await read({ ...teo, person: first.person });
    expect(own.count).toBe(all.length - 1);
    expect(own.part.applications).not.toContain(first.application);
  });

  test('name the people a reminder would name, and those of nobody else', async () => {
    const queue = await queueOf('Ana');
    for (const kind of ['parents', 'travel', 'contributions'] as const) {
      const read = queue[kind];
      if (read === undefined || read === 'failed') throw new Error(`${kind} was not read`);
      expect(read.part.applications, kind).toHaveLength(read.count);
      for (const { id } of read.part.people) expect(read.part.applications).toContain(id);
    }
  });
});

describe('the numbers beside the views of Money', () => {
  test.each(NAMES)('for %s are those of the kinds they open', async (name) => {
    const queue = await queueOf(name);
    const { money } = await countQueue(app, actorNamed(name));
    for (const kind of ['expenses', 'contributions'] as const) {
      expect(money?.[kind].get(SEASON) ?? 0, kind).toBe(numberOf(queue, kind));
    }
  });

  test('are read on an expense that waits', async () => {
    const { money } = await countQueue(app, actorNamed('Ana'));
    expect(money?.expenses.get(SEASON)).toBeGreaterThan(0);
  });
});

describe('the seasons', () => {
  test('of the past are counted by no number and asked for by no row', async () => {
    // The season of the seed is archived for this test alone, and put back at its end.
    const ana = actorNamed('Ana');
    const before = await countQueue(app, ana);
    expect(before.seasons.get(SEASON)).toBeGreaterThan(0);
    await withClient(database.urls.admin, async (client) => {
      await client.query('alter table season disable trigger user');
      await client.query(`update season set state = 'archived', featured = false where id = $1`, [
        SEASON,
      ]);
    });
    try {
      const after = await countQueue(app, ana);
      expect(after.seasons.get(SEASON)).toBeUndefined();
      expect(after.organisation).toBe(before.organisation);
    } finally {
      await withClient(database.urls.admin, async (client) => {
        await client.query(
          `update season set state = 'registration_open', featured = true where id = $1`,
          [SEASON],
        );
        await client.query('alter table season enable trigger user');
      });
    }
  });
});

/** The season of the frame of Today, as its page has it. */
async function seasonFor(name: string) {
  const url = new URL('https://app.example.org/admin');
  const place = placeOfPath(url.pathname);
  if (place === undefined) throw new Error('Today is no page of the panel');
  const locals = {
    requestId: 'example-request',
    services: () => ({ pool: app }),
  } as unknown as App.Locals;
  return (await panelFrame(locals, actorNamed(name), place, url)).season;
}

describe('one opening of Today', () => {
  /** The readings of names the database holds of `name`, the newest last. */
  const recorded = (name: string): Promise<{ rows: number; season: string | null }[]> =>
    withClient(
      database.urls.admin,
      async (client) =>
        (
          await client.query<{ rows: number; season: string | null }>(
            `select row_count as rows, filter ->> 'season_id' as season from data_access_event
              where subject = 'waiting' and actor_person = $1 order by id`,
            [idOf(name)],
          )
        ).rows,
    );

  test('leaves one record of the names that were read, with their number', async () => {
    const season = await seasonFor('Dan');
    const before = await recorded('Dan');
    const today = await readToday(app, actorNamed('Dan'), season, 'example-request');
    expect(today).toBeDefined();
    const after = await recorded('Dan');
    expect(after).toHaveLength(before.length + 1);
    const { queue } = await readQueue(app, actorNamed('Dan'), SEASON, 'example-request');
    const read = queue.applications;
    if (read === undefined || read === 'failed') throw new Error('The applications were not read');
    expect(after.at(-1)?.season).toBe(SEASON);
    expect(after.at(-1)?.rows).toBeGreaterThan(read.part.length);
  });

  test('beside an open record leaves one of its own, and the numbers alone leave none', async () => {
    const season = await seasonFor('Dan');
    const before = await recorded('Dan');
    await countQueue(app, actorNamed('Dan'));
    expect(await recorded('Dan')).toHaveLength(before.length);
    await readBeside(app, actorNamed('Dan'), season, 'example-request', 'not-an-id');
    expect(await recorded('Dan')).toHaveLength(before.length + 1);
  });
});

describe('what stands beside what waits', () => {
  /** The season of the frame, with `days` and `state` in the place of its own. */
  const frame = async (more: Partial<FrameSeason> = {}): Promise<FrameSeason> => {
    const season = await seasonFor('Ana');
    if (season === undefined) throw new Error('The seed has a season');
    return { ...season, ...more };
  };

  test('is for each only what their roles open', async () => {
    const season = await frame();
    const ana = await readCourse(app, actorNamed('Ana'), season, 'example-request');
    if (typeof ana.coming !== 'object') throw new Error('The teams were not read');
    expect(ana.coming.coming).toBeGreaterThan(0);
    expect(ana.coming.placed).toBe(ana.coming.teams.reduce((sum, { people }) => sum + people, 0));
    expect(ana.coming.placed).toBeLessThanOrEqual(ana.coming.coming);
    expect(ana.named).toBe(ana.coming.teams.filter(({ leader }) => leader !== null).length);
    expect(ana.money).toMatchObject({ total: { currency: 'USD' } });
    expect(ana.facts).toMatchObject({ season: { id: SEASON } });
    // A Treasurer sees the money and no second table of the teams.
    const teo = await readCourse(app, actorNamed('Teo'), season, 'example-request');
    expect(teo).toMatchObject({ coming: undefined, events: undefined, facts: undefined, named: 0 });
    expect(teo.money).toEqual(ana.money);
    // A Coordinator of one region sees no money.
    const mara = await readCourse(app, actorNamed('Mara'), season, 'example-request');
    expect(mara.money).toBeUndefined();
  });

  // docs/slices/P1-24.md, 2.3, rule 5.
  test('while the teams are a secret names no team and no leader, on a mission day either, and counts who still need one', async () => {
    const season = await frame();
    const open = await readCourse(app, actorNamed('Ana'), season, 'example-request');
    if (typeof open.coming !== 'object') throw new Error('The teams were not read');
    const without = open.coming.teams.filter(({ leader }) => leader === null).length;
    expect(open.coming.leaderless).toBe(0);
    const today = season.today;
    const camp = await frame({
      state: 'in_mission',
      days: { ...season.days, starts_on: today, ends_on: today },
    });
    const secret = await whileSecret(database.urls.admin, async () => [
      await readCourse(app, actorNamed('Ana'), season, 'example-request'),
      await readCourse(app, actorNamed('Ana'), camp, 'example-request'),
    ]);
    for (const { coming, camp: day } of secret) {
      expect(coming).toEqual({
        coming: open.coming.coming,
        placed: open.coming.placed,
        teams: [],
        leaderless: without,
      });
      expect(typeof day === 'object' ? day.phones.size : 0).toBe(0);
    }
  });

  test('on a mission day has each team with its leader’s telephone, late tasks and cash', async () => {
    const season = await frame();
    const today = season.today;
    const camp = await frame({
      state: 'in_mission',
      days: { ...season.days, starts_on: today, ends_on: today },
    });
    const ana = await readCourse(app, actorNamed('Ana'), camp, 'example-request');
    if (ana.camp === undefined) throw new Error('The day was not read');
    const { late, cash, now, phones } = ana.camp;
    expect(now).toBeInstanceOf(Map);
    const inQueue = (await queueOf('Ana')).tasks;
    if (typeof late !== 'object' || inQueue === undefined || inQueue === 'failed') {
      throw new Error('The late tasks were not read');
    }
    const total = [...late.values()].reduce((sum, each) => sum + each.count, 0);
    expect(total).toBe(inQueue.count);
    // The cash is what each leader confirmed, less what was paid from it, as the page of a team's money counts it.
    if (typeof cash !== 'object') throw new Error('The cash was not read');
    expect(cash.size).toBeGreaterThan(0);
    const teams = typeof ana.coming === 'object' ? ana.coming.teams : [];
    for (const { id, name } of teams) {
      const held = await asStaff(app, actorNamed('Ana'), 'money.view', async (client) =>
        cashOf(
          await listAdvances(client, SEASON, id),
          await listExpenses(client, SEASON, { team: id }),
        ),
      );
      const shown = (cash.get(id) ?? []).map(
        ({ currency, amountMinor }) => `${currency} ${String(amountMinor)}`,
      );
      const left = held.filter(({ leftMinor }) => leftMinor !== 0);
      expect(new Set(shown), name).toEqual(
        new Set(left.map(({ currency, leftMinor }) => `${currency} ${String(leftMinor)}`)),
      );
    }
    for (const phone of phones.values()) expect(phone).toMatch(/^\+\d/);
    // Neither the day before nor a season that is not in mission has it.
    const before = await frame({ days: { ...season.days, starts_on: today, ends_on: today } });
    expect(
      (await readCourse(app, actorNamed('Ana'), before, 'example-request')).camp,
    ).toBeUndefined();
  });
});

describe('the applications before and after one in its list (readNeighbours)', () => {
  const where = { requestId: 'example-request', page: 'applications.detail' };

  test('follow the order of the view, and none is outside the reader’s reach', async () => {
    const actor = actorNamed('Mara');
    const view: View = { ...TO_DECIDE, status: [], season: SEASON };
    const { rows } = await readTable(app, actor, { view, locale: 'en' });
    const ids = rows.map((row) => row.id);
    expect(ids.length).toBeGreaterThan(2);
    for (const [index, id] of ids.entries()) {
      expect(await readNeighbours(app, actor, { id, view, locale: 'en', where })).toEqual({
        previous: ids[index - 1] ?? null,
        next: ids[index + 1] ?? null,
        place: index + 1,
        total: ids.length,
      });
    }
  });

  test('are none for an application the view does not hold, or an id that is none', async () => {
    const actor = actorNamed('Ana');
    const accepted: View = { ...TO_DECIDE, status: ['accepted'] };
    const { rows } = await readTable(app, actor, { view: TO_DECIDE, locale: 'en' });
    const id = rows[0]?.id ?? '';
    expect(await readNeighbours(app, actor, { id, view: accepted, locale: 'en', where })).toBe(
      undefined,
    );
    expect(
      await readNeighbours(app, actor, { id: 'not-an-id', view: accepted, locale: 'en', where }),
    ).toBe(undefined);
  });
});
