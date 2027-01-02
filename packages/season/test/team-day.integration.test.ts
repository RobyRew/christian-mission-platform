/**
 * The note of a day and the numbers of a team as the pages read and write them (src/teams/day.ts, src/teams/phones.ts;
 * docs/slices/P1-22.md, 3.11 and 3.13): why a save is refused, and what is written down of a change and of a reading.
 * The rules of the database are in packages/db/test/leader-day.integration.test.ts. One connection as the superuser
 * writes what a test needs, then becomes `app_rw` with a context as `withContext` writes it; everything is rolled back.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import {
  type DayForm,
  readOwnDays,
  readTeamDays,
  saveDayNote,
  type TeamDays,
} from '../src/teams/day.ts';
import { readTeamPhones } from '../src/teams/phones.ts';

const LONG_TIMEOUT = 180_000;

const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NORTH = '5eed0203-0021-4000-8000-000000000001';
const LEADER = '5eed0203-0001-4000-8000-000000000001';
const ASSISTANT = '5eed0203-0001-4000-8000-000000000002';
const HELPER = '5eed0203-0001-4000-8000-000000000004';

let database: MigratedDatabase;

interface Hand {
  purpose?: string;
  seasons?: string;
  teams?: string;
  conditions?: string;
}

async function become(client: pg.Client, person: string, hand: Hand = {}): Promise<void> {
  await client.query('reset role');
  await client.query('set local role app_rw');
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', '', true),
            set_config('platform.purpose', $2, true), set_config('platform.permissions', '', true),
            set_config('platform.regions', '', true), set_config('platform.seasons', $3, true),
            set_config('platform.teams', $4, true), set_config('platform.reason', '', true),
            set_config('platform.conditions', $5, true)`,
    [person, hand.purpose ?? '', hand.seasons ?? '', hand.teams ?? '', hand.conditions ?? ''],
  );
}

async function rows<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T[]> {
  await client.query('reset role');
  return (await client.query(text, values)).rows as T[];
}

/** The third day of the mission of the seed's season, whose teams are out and led, where it is nine in the evening. */
async function evening(client: pg.Client): Promise<void> {
  await client.query('alter table season disable trigger user');
  await client.query(
    `update season s
        set time_zone = z.zone, state = 'in_mission',
            registration_opens_on = date '2020-01-01', registration_closes_on = date '2020-01-02',
            training_day = null, answers_on = null, contribution_due_on = null, travel_due_on = null,
            evaluation_day = null,
            starts_on = (now() at time zone z.zone)::date - 2, ends_on = (now() at time zone z.zone)::date + 7
       from (
         select 'Etc/GMT' || case when h.off > 0 then '-' when h.off < 0 then '+' else '' end
                || case when h.off = 0 then '' else abs(h.off)::text end as zone
           from (
             select ((21 - extract(hour from now() at time zone 'UTC')::integer + 36) % 24) - 12 as off
           ) h
       ) z
      where s.id = $1`,
    [SEASON],
  );
  await client.query('alter table season enable trigger user');
  await client.query('delete from team_opening where season_id = $1', [SEASON]);
  await client.query(
    `insert into team_opening (season_id, participants, leaders, chosen_at)
     values ($1, 'placed', 'placed', now() - interval '1 day')`,
    [SEASON],
  );
  await standing(client, LEADER);
}

/** The role of a leader stands, as if they had passed the second step: the place alone gives nothing of the note. */
async function standing(client: pg.Client, person: string): Promise<void> {
  await client.query('select team_roles_sync($1, $2)', [person, SEASON]);
  await client.query('alter table role_assignment disable trigger user');
  await client.query(
    `update role_assignment set active = true where person_id = $1 and team_id = $2 and revoked_at is null`,
    [person, NORTH],
  );
  await client.query('alter table role_assignment enable trigger user');
}

async function thatEvening(work: (client: pg.Client) => Promise<void>): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await evening(client);
      await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

const form = (days: TeamDays, over: Partial<DayForm> = {}): DayForm => ({
  team: NORTH,
  day: days.open ?? '',
  mood: 'good',
  words: '',
  version: 0,
  ...over,
});

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('the note of a day', () => {
  test('is written once and changed, and each is a change in the record, without its words', () =>
    thatEvening(async (client) => {
      await become(client, LEADER);
      const days = await readOwnDays(client, NORTH);
      expect(days).toEqual({ open: expect.any(String) as string, notes: [] });
      const words = 'Ana led the songs.\nBring more balls.';
      expect(await saveDayNote(client, form(days, { mood: 'mixed', words }))).toBeNull();
      expect((await readOwnDays(client, NORTH)).notes).toEqual([
        { day: days.open, mood: 'mixed', words, version: 1, at: expect.any(Date) as Date },
      ]);
      expect(await saveDayNote(client, form(days, { mood: 'hard', version: 1 }))).toBeNull();
      expect((await readOwnDays(client, NORTH)).notes).toEqual([
        { day: days.open, mood: 'hard', words: null, version: 2, at: expect.any(Date) as Date },
      ]);
      expect(
        await rows(
          client,
          `select entity, fields, actor_person::text as actor from audit_event
            where action = 'team_day_note.save'`,
        ),
      ).toEqual([
        { entity: 'team_day_note', fields: ['mood', 'words'], actor: LEADER },
        { entity: 'team_day_note', fields: ['mood', 'words'], actor: LEADER },
      ]);
    }));

  test('is refused with why: no choice, too many words, another day, and one that somebody changed', () =>
    thatEvening(async (client) => {
      await become(client, LEADER);
      const days = await readOwnDays(client, NORTH);
      const refused = (over: Partial<DayForm>) => saveDayNote(client, form(days, over));
      expect(await refused({ mood: undefined })).toBe('mood');
      expect(await refused({ mood: 'fine' })).toBe('mood');
      expect(await refused({ words: 'a'.repeat(501) })).toBe('words');
      expect(await refused({ day: '2020-01-01' })).toBe('closed');
      expect(await refused({ day: '' })).toBe('closed');
      expect(await refused({ team: 'north' })).toBe('closed');
      expect(await refused({ version: 1 })).toBe('changed');
      expect((await readOwnDays(client, NORTH)).notes).toEqual([]);
      expect(await refused({})).toBeNull();
      expect(await refused({ mood: 'hard' })).toBe('changed');
      expect(await refused({ mood: 'hard', version: 2 })).toBe('changed');
      expect((await readOwnDays(client, NORTH)).notes[0]?.mood).toBe('good');
    }));

  test('is nobody’s but the leader’s: a helper has no day to write of', () =>
    thatEvening(async (client) => {
      await become(client, LEADER);
      const days = await readOwnDays(client, NORTH);
      expect(await saveDayNote(client, form(days))).toBeNull();
      await become(client, HELPER);
      expect(await readOwnDays(client, NORTH)).toEqual({ open: null, notes: [] });
      expect(await saveDayNote(client, form(days, { version: 1 }))).toBe('closed');
    }));

  test('is read by the office, and that is recorded with the team; nothing is when there is none', () =>
    thatEvening(async (client) => {
      const reads = () =>
        rows(
          client,
          `select filter, row_count from data_access_event where subject = 'team_day_note'`,
        );
      const office = { purpose: 'teams.read', seasons: SEASON };
      const [{ person } = { person: '' }] = await rows<{ person: string }>(
        client,
        `insert into person (given_name, family_name, source) values ('Dana', 'Example', 'staff')
         returning id::text as person`,
      );
      await become(client, person, office);
      expect(await readTeamDays(client, NORTH)).toEqual([]);
      expect(await reads()).toEqual([]);
      await become(client, LEADER);
      expect(await saveDayNote(client, form(await readOwnDays(client, NORTH)))).toBeNull();
      expect(await reads()).toEqual([]);
      await become(client, person, office);
      expect(await readTeamDays(client, NORTH)).toHaveLength(1);
      expect(await reads()).toEqual([{ filter: { team_id: NORTH }, row_count: 1 }]);
    }));
});

describe('two leaders of a team', () => {
  test('write one note between them, and what one reads of the other is recorded', () =>
    thatEvening(async (client) => {
      await client.query('alter table team_member disable trigger user');
      await client.query(
        `update team_member set function = 'leader' where person_id = $1 and team_id = $2`,
        [ASSISTANT, NORTH],
      );
      await client.query('alter table team_member enable trigger user');
      await standing(client, ASSISTANT);
      const reads = () =>
        rows(
          client,
          `select actor_person::text as actor, row_count from data_access_event where subject = 'team_day_note'`,
        );
      await become(client, LEADER);
      const days = await readOwnDays(client, NORTH);
      expect(await saveDayNote(client, form(days))).toBeNull();
      expect((await readOwnDays(client, NORTH)).notes).toHaveLength(1);
      expect(await reads()).toEqual([]);
      // The other's form was drawn before that: theirs is not written over it.
      await become(client, ASSISTANT);
      expect(await saveDayNote(client, form(days, { mood: 'hard' }))).toBe('changed');
      expect((await readOwnDays(client, NORTH)).notes[0]?.mood).toBe('good');
      expect(await reads()).toEqual([{ actor: ASSISTANT, row_count: 1 }]);
    }));
});

describe('the numbers of a team', () => {
  test('are read by the person, and each reading is recorded; none is recorded when none is given', () =>
    thatEvening(async (client) => {
      await client.query(
        `insert into person_contact (person_id, email, verified_at, phone)
         values ($1, 'helper@example.test', now(), '+40722000004')
         on conflict (person_id) do update set phone = excluded.phone`,
        [HELPER],
      );
      await client.query('update person_contact set phone = null where person_id <> $1', [HELPER]);
      const reads = () =>
        rows(
          client,
          `select filter, row_count from data_access_event where subject = 'team_phones'`,
        );
      await become(client, HELPER);
      expect(await readTeamPhones(client, NORTH)).toEqual(new Map());
      expect(await reads()).toEqual([]);
      await become(client, LEADER, {
        purpose: 'applications.read',
        teams: NORTH,
        conditions: 'assignments_published',
      });
      expect(await readTeamPhones(client, NORTH)).toEqual(new Map([[HELPER, '+40722000004']]));
      expect(await reads()).toEqual([{ filter: { team_id: NORTH }, row_count: 1 }]);
    }));
});
