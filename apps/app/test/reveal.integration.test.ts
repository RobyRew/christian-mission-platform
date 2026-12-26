/**
 * What the page of the team reads in each state of its season's door (src/components/reveal/load.ts; docs/slices/P1-24.md,
 * section 3), over the seeded database, in the person's own context: while the door is closed, ready or says that there
 * is no team, nothing of a team is asked for; once it is open, the page has the team of that season with its place, its
 * people and its days. Of the seed: who leads the north team, somebody else of it, and somebody accepted who is in none.
 */
import { createPool, withClient } from '@platform/db/client';
import { openOwnTeam } from '@platform/season/teams/opening';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { asOwn } from '../src/applicant.ts';
import { loadTeamDoor, type TeamPage } from '../src/components/reveal/load.ts';

const LONG_TIMEOUT = 180_000;

const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NORTH = '5eed0203-0021-4000-8000-000000000001';
const LEADER = '5eed0203-0001-4000-8000-000000000001';
const HELPER = '5eed0203-0001-4000-8000-000000000004';
const TEAMLESS = '5eed0203-0001-4000-8000-000000000009';

let database: MigratedDatabase;
let pool: pg.Pool;
/** What was asked of the database since the last reading began. */
let asked: string[] = [];

/** The season's opening, each value as SQL; nobody has opened a team. */
async function opening(set: Readonly<Record<string, string>>): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    await client.query(
      'update team_member set opened_at = null, opened_how = null, notified_at = null where season_id = $1',
      [SEASON],
    );
    await client.query('delete from team_opening where season_id = $1', [SEASON]);
    await client.query(
      `insert into team_opening (season_id, ${Object.keys(set).join(', ')})
       values ($1, ${Object.values(set).join(', ')})`,
      [SEASON],
    );
    await client.query('commit');
  });
}

const AHEAD = { way: `'hour'`, opens_at: `now() + interval '19 hours'`, countdown: 'true' };
const CAME = { way: `'now'`, opens_at: `now() - interval '1 hour'`, version: '1' };

async function read(person: string, named: string | null = null): Promise<TeamPage> {
  asked = [];
  return loadTeamDoor(pool, person, named, { more: true });
}

/** The readings that say more of a team than the state of its door. */
const ofATeam = (): string[] =>
  asked.filter((text) =>
    /team_roster|own_team_places|own_team_numbers|travel_details|event_occurrence/.test(text),
  );

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 2);
  pool.on('connect', (client) => {
    const query = client.query.bind(client) as (...given: unknown[]) => unknown;
    client.query = ((...given: unknown[]) => {
      const [first] = given;
      asked.push(typeof first === 'string' ? first : ((first as { text?: string }).text ?? ''));
      return query(...given);
    }) as typeof client.query;
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(() => {
  asked = [];
});

describe('the page of the team', () => {
  test(
    'closed: the hour where the office shows it, the server’s now, and nothing asked of a team',
    async () => {
      await opening(AHEAD);
      for (const person of [LEADER, HELPER, TEAMLESS]) {
        const page = await read(person);
        expect(page.door).toMatchObject({ id: SEASON, state: 'closed' });
        const { opensAt, now } = page.door ?? {};
        expect((opensAt?.getTime() ?? 0) - (now?.getTime() ?? 0)).toBeCloseTo(19 * 3_600_000, -4);
        expect(page.teams).toEqual([]);
        expect(page.meeting).toBeUndefined();
        expect(ofATeam()).toEqual([]);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'ready for whoever is placed, none for whoever is not, and still nothing asked of a team',
    async () => {
      await opening(CAME);
      expect((await read(HELPER)).door?.state).toBe('ready');
      expect(ofATeam()).toEqual([]);
      expect((await read(TEAMLESS)).door?.state).toBe('none');
      expect(ofATeam()).toEqual([]);
      expect(await asOwn(pool, TEAMLESS, (client) => openOwnTeam(client, SEASON))).toBe(false);
    },
    LONG_TIMEOUT,
  );

  test(
    'open after the press, for whoever pressed alone: the team, its place and its people',
    async () => {
      await opening(CAME);
      expect(await asOwn(pool, HELPER, (client) => openOwnTeam(client, SEASON))).toBe(true);
      const page = await read(HELPER);
      expect(page.door).toMatchObject({ id: SEASON, state: 'open', over: false });
      expect(page.teams.map(({ team, order, secret }) => ({ team, order, secret }))).toEqual([
        { team: NORTH, order: 0, secret: false },
      ]);
      expect(page.teams[0]?.roster.length).toBeGreaterThan(2);
      expect(ofATeam()).not.toEqual([]);
      // Whoever else is of the team opens it for themselves.
      expect((await read(LEADER)).door?.state).toBe('ready');
    },
    LONG_TIMEOUT,
  );

  test(
    'who leads and knows first reads how many, and no name but of who leads; the others still wait',
    async () => {
      await opening({ ...AHEAD, leaders: `'before'`, leaders_at: `now() - interval '1 hour'` });
      expect(await asOwn(pool, LEADER, (client) => openOwnTeam(client, SEASON))).toBe(true);
      const page = await read(LEADER);
      expect(page.door?.state).toBe('open');
      const [team] = page.teams;
      expect(team).toMatchObject({ team: NORTH, secret: true });
      expect(team?.numbers?.people).toBeGreaterThan(team?.roster.length ?? 0);
      expect(new Set(team?.roster.map((entry) => entry.function))).toEqual(
        new Set(['leader', 'assistant_leader']),
      );
      expect(page.travel.size).toBe(0);
      expect(page.meeting).toBeUndefined();
      expect((await read(HELPER)).door?.state).toBe('closed');
      expect(ofATeam()).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'an address that names a season the person does not go with leads to the season at hand',
    async () => {
      await opening(CAME);
      expect((await read(HELPER, 'a-season-of-nobody')).door?.id).toBe(SEASON);
    },
    LONG_TIMEOUT,
  );
});
