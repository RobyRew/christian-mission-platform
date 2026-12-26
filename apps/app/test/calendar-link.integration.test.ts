/**
 * A person's calendar link as the bytes of its file (docs/slices/P1-24.md, section 6; docs/slices/P2-07.md, choice 7),
 * over the database: whether somebody is in a team, and in which, is not to be read from it while the teams are a
 * secret; an event of a team is its kind and its hours once they are open; the calendar in the app holds the same
 * entries; and a link that opens nothing answers one file, whatever the reason. The route is called as the server
 * calls it. Rows are written as the superuser. Names and places are invented.
 */
import { randomBytes } from 'node:crypto';

import { createPool, withClient } from '@platform/db/client';
import {
  type FeedLink,
  issueFeedLink,
  readFeedLinks,
  stopFeedLink,
} from '@platform/season/events/feed';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { asOwn } from '../src/applicant.ts';
import { loadCalendarPage } from '../src/components/events/load.ts';
import { GET } from '../src/pages/feeds/[token].ics.ts';
import { SHELL_SETTINGS } from './support/shell-world.ts';

const LONG_TIMEOUT = 180_000;
const DAY = 86_400_000;

/** What only somebody of the team may read, and nothing of it from a link. */
const SECRETS = {
  team: 'Example Swallows',
  village: 'Example Village North',
  title: 'Swallows sing at the well',
  words: 'Bring the lamp of the north',
  place: 'The barn by the well',
};

let database: MigratedDatabase;
let app: pg.Pool;
let season: string;
let north: string;
let south: string;
const people: Record<string, string> = {};
const tokens: Record<string, string> = {};

async function value(text: string, values: unknown[] = []): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ value: string }>(text, values);
    const [row] = rows;
    if (row === undefined) throw new Error('The statement the test relies on returned no row');
    return row.value;
  });
}

/** A statement as the owner with the triggers of `table` off: the state a test starts from. */
async function set(table: string, text: string, values: unknown[]): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    const { rows } = await client.query<{ name: string; how: string }>(
      `select tgname as name, tgenabled as how from pg_trigger
        where tgrelid = $1::regclass and not tgisinternal and tgenabled <> 'D'`,
      [table],
    );
    for (const { name } of rows) await client.query(`alter table ${table} disable trigger ${name}`);
    await client.query(`set local session_replication_role = 'replica'`);
    await client.query(text, values);
    for (const { name, how } of rows) {
      await client.query(
        `alter table ${table} enable ${how === 'A' ? 'always ' : ''}trigger ${name}`,
      );
    }
    await client.query('commit');
  });
}

async function newTeam(name: string, village: string): Promise<string> {
  const location = await value(
    `insert into location (name) values ($1) returning id::text as value`,
    [village],
  );
  return value(
    `insert into team (season_id, location_id, name) values ($1, $2, $3) returning id::text as value`,
    [season, location, name],
  );
}

async function newEvent(visibility: 'season' | 'team', team: string | null, words: object) {
  await value(
    `insert into event (season_id, team_id, kind, visibility, title, description, place, starts_at, ends_at,
                        time_zone)
     values ($1, $2, 'meeting', $3, $4, $5, $6, now() + interval '5 days',
             now() + interval '5 days 1 hour', 'Europe/Bucharest')
     returning id::text as value`,
    [
      season,
      team,
      visibility,
      JSON.stringify({ en: (words as { title: string }).title }),
      JSON.stringify({ en: (words as { words: string }).words }),
      (words as { place: string }).place,
    ],
  );
}

/** Somebody who goes with the season, in a team or in none. */
async function goer(name: string, team?: string, as = 'helper'): Promise<string> {
  const person = await value(
    `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
     returning id::text as value`,
    [name],
  );
  await set(
    'application',
    `insert into application (season_id, person_id, form_definition_id, status, submitted_at, idempotency_key)
     values ($1, $2, gen_random_uuid(), 'accepted', now(), gen_random_uuid())`,
    [season, person],
  );
  await value(
    `insert into role_assignment (person_id, role, scope_type, season_id, starts_at, active)
     values ($1, 'missionary', 'season', $2, now() - interval '1 day', true) returning id::text as value`,
    [person, season],
  );
  if (team !== undefined) {
    await set(
      'team_member',
      `insert into team_member (team_id, season_id, person_id, function) values ($1, $2, $3, $4)`,
      [team, season, person, as],
    );
  }
  people[name] = person;
  tokens[name] = await asOwn(app, person, (client) => issueFeedLink(client, 'google'));
  return person;
}

/** The answer of the route, as a calendar that reads the link gets it. */
async function answer(token: string): Promise<{ status: number; body: string; headers: string }> {
  const locals = {
    settings: SHELL_SETTINGS,
    requestId: 'req-example',
    services: () => ({ pool: app }),
  } as unknown as App.Locals;
  const response = await GET({
    params: { token },
    locals,
    url: new URL(`/feeds/${token}.ics`, SHELL_SETTINGS.origin),
  } as unknown as Parameters<typeof GET>[0]);
  return {
    status: response.status,
    body: await response.text(),
    headers: JSON.stringify([...response.headers].sort()),
  };
}
const fileOf = async (name: string): Promise<string> => {
  const { status, body } = await answer(tokens[name] ?? '');
  expect(status).toBe(200);
  return body;
};
/** The lines that begin with one of the names, unfolded. */
const linesOf = (file: string, name: string): string[] =>
  file
    .replace(/\r\n[ \t]/g, '')
    .split('\r\n')
    .filter((line) => line.startsWith(name));

/** Opens the teams for everybody, and each person's own as if they had pressed. */
async function openAll(): Promise<void> {
  await set(
    'team_opening',
    `update team_opening set way = 'now', opens_at = now() - interval '1 hour', countdown = false,
            leaders = 'with_all', leaders_at = null
      where season_id = $1`,
    [season],
  );
  await set(
    'team_member',
    `update team_member set opened_at = now(), opened_how = 'pressed'
      where season_id = $1 and opened_at is null`,
    [season],
  );
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  app = createPool(database.urls.app, 4);
  season = await value(
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         training_day, training_hour, training_venue, starts_on, ends_on, travel_due_on)
     values ('example-summer', '{"en":"Example Summer"}', 'mission', 'Europe/Bucharest', 'preparation',
             current_date - 40, current_date - 10, current_date + 20, '10:00', 'Example Hall',
             current_date + 60, current_date + 70, current_date + 30)
     returning id::text as value`,
  );
  await value(
    `insert into team_opening (season_id, way, opens_at, countdown, leaders, leaders_at, version)
     values ($1, 'hour', date_trunc('hour', now()) + interval '20 days', true, 'before',
             now() - interval '1 hour', 1)
     returning season_id::text as value`,
    [season],
  );
  north = await newTeam(SECRETS.team, SECRETS.village);
  south = await newTeam('Example Larks', 'Example Village South');
  await newEvent('season', null, {
    title: 'Songs for everybody',
    words: 'Bring your voice',
    place: 'Example Church',
  });
  await newEvent('team', north, SECRETS);
  await newEvent('team', south, {
    title: 'Larks at the bridge',
    words: 'Bring a rope',
    place: 'The old bridge',
  });
  await goer('Placed', north);
  await goer('Elsewhere', south);
  await goer('Nowhere');
  await goer('Leader', north, 'leader');
  await set(
    'team_member',
    `update team_member set opened_at = now(), opened_how = 'pressed' where person_id = $1`,
    [people['Leader']],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('while the teams are a secret', () => {
  test('the file is the same bytes for whoever is placed, placed elsewhere and in no team', async () => {
    const placed = await fileOf('Placed');
    expect(await fileOf('Elsewhere')).toBe(placed);
    expect(await fileOf('Nowhere')).toBe(placed);
    // What it holds: the season's days, the hour of the teams and the evening of the whole season.
    const titles = linesOf(placed, 'SUMMARY').map((line) => line.slice('SUMMARY:'.length));
    expect(titles).toContain('You find out your team');
    expect(titles).toContain('Songs for everybody');
    expect(titles).toContain('Example Summer');
    expect(titles.filter((title) => title.startsWith('Your team'))).toEqual([]);
  });

  test('a leader who knows before the others has the hour of everybody, and not their own', async () => {
    const teams = (file: string): string | undefined =>
      file.split('BEGIN:VEVENT').find((entry) => entry.includes('You find out your team'));
    const leader = teams(await fileOf('Leader'));
    expect(leader).toBeDefined();
    expect(leader).toBe(teams(await fileOf('Nowhere')));
  });
});

describe('once the teams are open', () => {
  beforeAll(openAll, LONG_TIMEOUT);

  test('an event of the team is its kind and its hour, and nothing that says which team', async () => {
    const file = await fileOf('Placed');
    const said = file.replace(/\r\n[ \t]/g, '');
    expect(linesOf(file, 'SUMMARY')).toContain('SUMMARY:Your team: meeting');
    for (const secret of [...Object.values(SECRETS), north, 'Larks', 'bridge']) {
      expect([secret, said.includes(secret)]).toEqual([secret, false]);
    }
    // The control: the evening of the whole season keeps its words and its place.
    expect(said).toContain('LOCATION:Example Church');
    // Whoever is in no team has no such entry.
    expect(await fileOf('Nowhere')).not.toContain('Your team');
  });

  test('the calendar in the app holds the entries of the link, no more and no fewer', async () => {
    const now = Date.now();
    for (const name of ['Placed', 'Elsewhere', 'Nowhere', 'Leader']) {
      const entries = await loadCalendarPage(app, people[name] ?? '', {
        from: new Date(now - 90 * DAY),
        to: new Date(now + 400 * DAY),
      });
      const shown = entries.map(({ id }) => id).sort();
      const file = await fileOf(name);
      const given = linesOf(file, 'UID').map((line) =>
        line.replace(/^UID:(?:event-)?/, '').replace(/@.*$/, ''),
      );
      expect(shown.length).toBeGreaterThan(4);
      expect([name, given.sort()]).toEqual([name, shown]);
    }
  });
});

describe('a link that opens nothing', () => {
  test('answers the same empty calendar whether it was stopped, never made or is of somebody suspended', async () => {
    const stopped = await asOwn(app, people['Nowhere'] ?? '', async (client) => {
      const token = await issueFeedLink(client, 'other');
      const link = (await readFeedLinks(client)).find(({ madeFor }) => madeFor === 'other');
      await stopFeedLink(client, link?.id ?? '');
      return token;
    });
    await goer('Suspended', north);
    await set('person', `update person set suspended_at = now(), suspended_by = id where id = $1`, [
      people['Suspended'],
    ]);
    const nothing = await answer(randomBytes(32).toString('base64url'));
    expect(nothing.status).toBe(200);
    expect(nothing.body).toContain('BEGIN:VCALENDAR');
    expect(nothing.body).not.toContain('BEGIN:VEVENT');
    expect(await answer(stopped)).toEqual(nothing);
    expect(await answer(tokens['Suspended'] ?? '')).toEqual(nothing);
    // The other link of the same person goes on, with the headers of the empty one.
    const live = await answer(tokens['Nowhere'] ?? '');
    expect(live.body).toContain('BEGIN:VEVENT');
    expect(live.headers).toBe(nothing.headers);
  });

  test('an address that is no link in form is a 404 without a body', async () => {
    expect(await answer('not-a-token')).toMatchObject({ status: 404, body: '' });
  });
});

describe('the day a link was read', () => {
  test('is written when its calendar reads it, and for no other link', async () => {
    const links = async (): Promise<FeedLink[]> =>
      asOwn(app, people['Elsewhere'] ?? '', (client) => readFeedLinks(client));
    const token = await asOwn(app, people['Elsewhere'] ?? '', (client) =>
      issueFeedLink(client, 'outlook'),
    );
    const of = async (maker: string): Promise<string | null | undefined> =>
      (await links()).find(({ madeFor }) => madeFor === maker)?.lastReadOn;
    expect(await of('outlook')).toBeNull();
    await fileOf('Elsewhere');
    expect(await of('google')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await of('outlook')).toBeNull();
    await answer(token);
    expect(await of('outlook')).toBe(await of('google'));
  });
});
