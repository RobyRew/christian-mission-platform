/**
 * What a leader opens of the health of their team (docs/plan/03-data-and-permissions.md, note 1; 0100_leader_day.sql;
 * docs/slices/P1-22.md, question 4): through `readTeamHealth`, in the contexts the leader's own roles make
 * (`contextsFor`), and what is written down of it. The rules of the database are read one by one in
 * packages/db/test/leader-day.integration.test.ts. Names and answers are invented.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { contextsFor } from '../../core/src/access/authorize.ts';
import { withContext } from '../../db/src/context.ts';
import { readHealth, readTeamHealth, type TeamHealth } from '../src/staff/sensitive.ts';
import {
  accessDuring,
  actorNow,
  seasonIn,
  seedApplication,
  type Seeded,
  seedStaff,
  type StaffSeason,
} from './staff-support.ts';
import {
  adminRow,
  adminRows,
  insertSealed,
  LONG_TIMEOUT,
  makeWorld,
  SEALED_TABLES,
  withAppPool,
  type World,
} from './support.ts';

const NEARLY = 'season_in_preparation_or_mission';

let world: World;
let season: StaffSeason;
let director: string;
let team: string;
let elsewhere: string;
let leader: Seeded;
let assistant: Seeded;
let nuts: Seeded;
let fine: Seeded;
let silent: Seeded;
let other: Seeded;

async function teamAt(name: string): Promise<string> {
  const { id } = await adminRow<{ id: string }>(
    world,
    `with place as (insert into location (name) values ($2) returning id)
     insert into team (season_id, location_id, name) select $1, id, $2 from place returning id::text as id`,
    [season.id, name],
  );
  return id;
}

async function placed(
  where: string,
  as: string,
  answers?: Record<string, string | boolean>,
): Promise<Seeded> {
  const applicant = await seedApplication(world, { season, status: 'accepted' });
  await adminRows(
    world,
    `insert into team_member (team_id, season_id, person_id, function, placed_by) values ($1, $2, $3, $5, $4)`,
    [where, season.id, applicant.person, director, as],
  );
  if (answers !== undefined) {
    await insertSealed(world, SEALED_TABLES.medical, applicant.id, answers, { complete: true });
  }
  return applicant;
}

/** The roles of the teams stand, or wait for the second step of their people. */
async function step(passed: boolean): Promise<void> {
  await adminRows(world, 'alter table role_assignment disable trigger user');
  await adminRows(world, `update role_assignment set active = $1 where scope_type = 'team'`, [
    passed,
  ]);
  await adminRows(world, 'alter table role_assignment enable trigger user');
}

async function opened(everybody: boolean): Promise<void> {
  await adminRows(
    world,
    `insert into team_opening (season_id, participants, leaders, chosen_at)
     values ($1, $2, 'placed', now() - interval '1 day')
     on conflict (season_id) do update set participants = excluded.participants`,
    [season.id, everybody ? 'placed' : 'secret'],
  );
}

/** What a person reads of a team in each context their roles make for the health answers, one after the other. */
async function reads(person: string, of = team): Promise<TeamHealth[]> {
  const actor = await actorNow(world, person);
  const found: TeamHealth[] = [];
  await withAppPool(world, async (pool) => {
    for (const context of contextsFor(actor, 'applications.read_medical')) {
      found.push(
        ...(await withContext(pool, { actor: context }, (client) =>
          readTeamHealth(client, world.ring, of),
        )),
      );
    }
  });
  return found;
}

beforeAll(async () => {
  world = await makeWorld();
  season = await seasonIn(world, 'preparation', 'Example Season');
  director = await seedStaff(world, [{ role: 'director' }]);
  team = await teamAt('Example Village');
  elsewhere = await teamAt('Another Village');
  await opened(true);
  leader = await placed(team, 'leader', { hasNeeds: true, needs: 'The leader’s own words' });
  assistant = await placed(team, 'assistant_leader', { hasNeeds: false });
  nuts = await placed(team, 'helper', {
    hasNeeds: true,
    allergies: 'Peanuts, carries an injector',
  });
  fine = await placed(team, 'teacher', { hasNeeds: false });
  silent = await placed(team, 'helper');
  other = await placed(elsewhere, 'leader', { hasNeeds: true, diet: 'No milk' });
  await step(true);
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

describe('the leader of a team', () => {
  test('opens what its people wrote, but their own, and who has not answered is said', async () => {
    const found = new Map((await reads(leader.person)).map((each) => [each.person, each.answers]));
    expect(found.get(nuts.person)).toEqual({
      hasNeeds: true,
      allergies: 'Peanuts, carries an injector',
    });
    expect(found.get(fine.person)).toEqual({ hasNeeds: false });
    expect(found.get(assistant.person)).toEqual({ hasNeeds: false });
    expect(found.get(silent.person)).toBeNull();
    expect(found.size).toBe(4);
    expect(found.has(leader.person)).toBe(false);
    expect(found.has(other.person)).toBe(false);
  });

  test('leaves one line in the record of reads for each person whose answers were opened', async () => {
    const rows = await accessDuring(world, () => reads(leader.person));
    const ids = await adminRows<{ id: string }>(
      world,
      `select id::text as id from application_medical where application_id = any ($1::uuid[]) order by 1`,
      [[assistant.id, nuts.id, fine.id]],
    );
    expect(rows.map((row) => [row.actor, row.subject, row.row_count])).toEqual(
      ids.map(() => [leader.person, 'application_medical', 1]),
    );
    expect(rows.map((row) => String(row.filter['id'])).sort()).toEqual(ids.map((row) => row.id));
    expect(JSON.stringify(rows)).not.toContain('Peanuts');
  });

  test('opens nobody of another team, and nobody through the page of an application', async () => {
    const rows = await accessDuring(world, async () => {
      expect(await reads(leader.person, elsewhere)).toEqual([]);
      const actor = await actorNow(world, leader.person);
      await withAppPool(world, async (pool) => {
        for (const context of contextsFor(actor, 'applications.read_medical')) {
          expect(context.conditions).toEqual([NEARLY]);
          expect(
            await withContext(pool, { actor: context }, (client) =>
              readHealth(client, world.ring, other.id),
            ),
          ).toBeNull();
        }
      });
    });
    expect(rows).toEqual([]);
  });
});

describe('nobody else, and nothing is written down', () => {
  const nothing = async (person: string): Promise<void> => {
    const rows = await accessDuring(world, async () => {
      expect(await reads(person)).toEqual([]);
    });
    expect(rows).toEqual([]);
  };

  test('an assistant, a helper, the leader of another team', async () => {
    await nothing(assistant.person);
    await nothing(nuts.person);
    await nothing(other.person);
  });

  test('a leader whose role waits for the second step', async () => {
    await step(false);
    await nothing(leader.person);
    await step(true);
  });

  test('a leader while the team is a secret for the others', async () => {
    await opened(false);
    await nothing(leader.person);
    await opened(true);
    await step(true);
  });

  test('a leader once the season says thanks', async () => {
    await adminRows(world, 'alter table season disable trigger user');
    await adminRows(world, `update season set state = 'thanks' where id = $1`, [season.id]);
    await nothing(leader.person);
    await adminRows(world, `update season set state = 'preparation' where id = $1`, [season.id]);
    await adminRows(world, 'alter table season enable trigger user');
  });
});
