/**
 * The day of a leader's own team as its page reads and changes it (src/components/events/team-day.ts; docs/slices/P1-22.md,
 * question 7; docs/slices/P1-24.md, rule 3), over the seeded database, with each person's roles read as a request reads
 * them: Nadia leads the north team, Radu the riverside one, Iris goes with the north. What the office's calendar holds for
 * whoever keeps the events of a season or of a region alone is read here too. Names are invented.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { PermissionKey } from '@platform/core/access/catalogue';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import { saveTeamHour } from '@platform/season/events/programme';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { performTeamDay } from '../src/components/events/actions.ts';
import { loadOfficeCalendar } from '../src/components/events/load.ts';
import { isSeen } from '../src/components/events/office.ts';
import {
  asLeader,
  keptInCalendar,
  loadTeamDay,
  teamPosted,
} from '../src/components/events/team-day.ts';

const LONG_TIMEOUT = 180_000;
const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NORTH = '5eed0203-0021-4000-8000-000000000001';
const RIVERSIDE = '5eed0203-0021-4000-8000-000000000002';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const RADU = '5eed0203-0001-4000-8000-000000000006';
const IRIS = '5eed0203-0001-4000-8000-000000000002';
const DAY = '2027-08-03';
const NOW = new Date('2027-05-01T09:00:00Z');

let database: MigratedDatabase;
let app: pg.Pool;

const admin = async <R>(text: string, values: unknown[] = []): Promise<R[]> =>
  withClient(database.urls.admin, async (client) => (await client.query(text, values)).rows as R[]);

/** The actor of `person`, read as a request reads it, with their second step done. */
async function actorOf(person: string): Promise<Actor> {
  const actor = await loadActor(app, person, { secondFactor: true });
  if (actor === undefined) throw new Error('The person has no actor');
  return actor;
}

/** An hour of the programme, for all who come or for one team. */
const hour = (title: string, from: string, team: string | null = null): Promise<unknown> =>
  admin(
    `insert into event (season_id, kind, visibility, team_id, title, starts_at, ends_at, time_zone)
     values ($1, 'programme', case when $2::uuid is null then 'season' else 'team' end, $2, $3,
             ($4 || 'T' || $5)::timestamp at time zone 'Europe/Bucharest',
             ($4 || 'T' || $5)::timestamp at time zone 'Europe/Bucharest' + interval '45 minutes', 'Europe/Bucharest')`,
    [SEASON, team, JSON.stringify({ en: title }), DAY, from],
  );

const event = (title: string, given: { visibility: string; season?: string; region?: string }) =>
  admin(
    `insert into event (kind, visibility, season_id, region_id, title, starts_at, ends_at, time_zone)
     values ('meeting', $1, $2, $3, $4, '2027-06-10T17:00Z', '2027-06-10T18:00Z', 'Europe/Bucharest')`,
    [given.visibility, given.season ?? null, given.region ?? null, JSON.stringify({ en: title })],
  );

/** Somebody of the staff with one role in one place. */
async function keeper(role: string, place: { season?: string; region?: string }): Promise<string> {
  const [person] = await admin<{ id: string }>(
    `insert into person (given_name, family_name, source) values ('Example', 'Keeper', 'staff')
     returning id::text as id`,
  );
  if (person === undefined) throw new Error('No person was added');
  await gives(person.id, role, place);
  return person.id;
}
const gives = (
  person: string,
  role: string,
  { season = null, region = null }: { season?: string | null; region?: string | null },
): Promise<unknown> =>
  admin(
    `insert into role_assignment (person_id, role, scope_type, season_id, region_id, starts_at, active)
     values ($1, $2, $3, $4, $5, now() - interval '1 day', true)`,
    [person, role, season === null ? 'region' : 'season', season, region],
  );

const opens = async (interval: string): Promise<void> => {
  await admin('delete from team_opening where season_id = $1', [SEASON]);
  await admin(
    `insert into team_opening (season_id, way, opens_at, version) values ($1, 'hour', now() + $2::interval, 1)`,
    [SEASON, interval],
  );
};

let region = '';
let elsewhere = '';

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 4);
  // The role of a leader counts once their second step is done; here it is given as done.
  await admin(`alter table role_assignment disable trigger user`);
  await admin(`update role_assignment set active = true where role = 'team_leader'`);
  await admin(`alter table role_assignment enable trigger user`);
  [region = '', elsewhere = ''] = (
    await admin<{ id: string }>('select id::text as id from region order by position, id limit 2')
  ).map(({ id }) => id);
  await hour('Breakfast', '08:00');
  await hour('River walk', '11:00', RIVERSIDE);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('the day of a leader’s own team', () => {
  const dayOf = async (person: string, team?: string) =>
    loadTeamDay(app, await actorOf(person), { team, day: DAY }, NOW);
  const titles = async (person: string, team?: string): Promise<string[]> =>
    (await dayOf(person, team)).hours.map((each) => each.title.en);

  test('is nobody’s before the hour of the teams', async () => {
    await opens('1 day');
    expect(await dayOf(NADIA)).toMatchObject({ teams: [], team: undefined, hours: [] });
    await opens('-1 day');
    expect((await dayOf(NADIA)).teams.map(({ id }) => id)).toEqual([NORTH]);
  });

  test('is read and changed by its leader with the role they hold, and by nobody else', async () => {
    expect(await titles(NADIA)).toEqual(['Breakfast']);
    expect(await titles(RADU)).toEqual(['Breakfast', 'River walk']);
    expect(await dayOf(IRIS)).toMatchObject({ teams: [], hours: [] });

    const { team, hours } = await dayOf(NADIA);
    const [breakfast] = hours;
    if (team === undefined || breakfast === undefined) throw new Error('The day is empty');
    const form = new URLSearchParams({
      action: 'hour.save',
      hour: breakfast.id,
      expected: String(breakfast.version),
      'title.en': 'Late breakfast',
      startTime: '09:00',
      endTime: '09:30',
    });
    const nadia = await actorOf(NADIA);
    expect(
      await asLeader(app, nadia, (client) =>
        performTeamDay(client, { team: team.id, day: DAY }, form),
      ),
    ).toBe('hour.save');
    expect(await titles(NADIA)).toEqual(['Late breakfast']);
    expect(await titles(RADU)).toEqual(['Breakfast', 'River walk']);
  });

  test('of another team is not theirs, by the address or by the thing itself', async () => {
    const read = await dayOf(NADIA, RIVERSIDE);
    expect(read.team?.id).toBe(NORTH);
    // The post of a page that names another team is written in none.
    expect(() => teamPosted(read, RIVERSIDE)).toThrow(
      expect.objectContaining({ code: 'not_found' }),
    );
    expect(teamPosted(read, NORTH).id).toBe(NORTH);
    const walk = (await dayOf(RADU)).hours.find((each) => each.title.en === 'River walk');
    if (walk === undefined) throw new Error('The walk is missing');
    const nadia = await actorOf(NADIA);
    await expect(
      asLeader(app, nadia, (client) =>
        saveTeamHour(client, {
          team: RIVERSIDE,
          id: walk.id,
          expected: walk.version,
          values: {
            title: { en: 'Ours' },
            description: null,
            place: null,
            startTime: '10:00',
            endTime: '11:00',
          },
        }),
      ),
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  test('is every open team’s for a role made for it, and no team’s for anybody else', async () => {
    const holds = (permission: PermissionKey): Actor => ({
      person: IRIS,
      secondFactor: true,
      assignments: [
        {
          role: 'made_in_the_editor',
          staff: true,
          scope: { type: 'season', id: SEASON },
          grants: [{ permission, conditions: [], reach: 'scope' }],
        },
      ],
    });
    const teams = async (permission: PermissionKey): Promise<string[]> =>
      (await loadTeamDay(app, holds(permission), { team: undefined, day: DAY }, NOW)).teams.map(
        ({ id }) => id,
      );
    expect(await teams('programme.manage')).toEqual(expect.arrayContaining([NORTH, RIVERSIDE]));
    expect(await teams('content.manage')).toEqual([]);
  });

  test('is changed on its own page by a leader who keeps the events of a region or of another season', async () => {
    const { team } = await dayOf(RADU);
    await gives(RADU, 'regional_coordinator', { region });
    const radu = await actorOf(RADU);
    expect(keptInCalendar(radu, team)).toBe(false);
    // The leader's own context is taken, and not the one of the other role.
    expect(await titles(RADU)).toEqual(['Breakfast', 'River walk']);
    await gives(RADU, 'coordinator', { season: SEASON });
    expect(keptInCalendar(await actorOf(RADU), team)).toBe(true);
    expect(keptInCalendar(radu, undefined)).toBe(true);
  });
});

describe('the calendar of whoever keeps the events of one place alone', () => {
  const calendarOf = async (person: string) => {
    const span = { from: new Date('2027-06-01T00:00:00Z'), to: new Date('2027-07-01T00:00:00Z') };
    const { month, choices } = await loadOfficeCalendar(app, await actorOf(person), {
      season: SEASON,
      month: span,
      list: { from: span.from, to: null },
    });
    const events = month.filter((each) => !('date' in each));
    return {
      kept: events.filter((each) => !isSeen(each)).map((each) => each.title.en),
      seen: events.filter(isSeen).map((each) => each.title.en),
      choices,
    };
  };

  beforeAll(async () => {
    await event('Open evening', { visibility: 'public' });
    await event('Evening of the region', { visibility: 'region', region });
    await event('Evening of another region', { visibility: 'region', region: elsewhere });
  });

  test('has what everybody sees beside what they keep, and nothing that is not for them', async () => {
    const ofSeason = await calendarOf(await keeper('coordinator', { season: SEASON }));
    expect(ofSeason.seen).toContain('Open evening');
    expect(ofSeason.kept).not.toContain('Open evening');
    const ofRegion = await calendarOf(await keeper('regional_coordinator', { region }));
    expect(ofRegion.kept).toContain('Evening of the region');
    expect(ofRegion.seen).toContain('Open evening');
    for (const { kept, seen } of [ofSeason, ofRegion]) {
      expect([...kept, ...seen]).not.toContain('Evening of another region');
      expect(new Set([...kept, ...seen]).size).toBe(kept.length + seen.length);
    }
    expect(ofRegion.choices.regions.map(({ id }) => id)).toEqual([region]);
    expect(ofSeason.choices.seasons.map(({ id }) => id)).toEqual([SEASON]);
  });
});
