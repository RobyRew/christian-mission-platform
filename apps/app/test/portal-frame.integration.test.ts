/**
 * What the frame of the app and My trip read of a person (src/portal/person.ts, src/components/trip-steps/load.ts;
 * docs/slices/P1-23.md, section 3; docs/slices/P1-22.md, section 3.12), over the seeded database: Nadia leads the north team and has no second
 * factor, Iris is in it, Sofía is accepted, Elena and Mihai wait for an answer, Lucía has not sent her application.
 */
import { createPool, withClient } from '@platform/db/client';
import { translator } from '@platform/i18n';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { asOwn } from '../src/applicant.ts';
import {
  loadTripParts,
  loadTripSeasons,
  readTripSeasons,
} from '../src/components/trip-steps/load.ts';
import { tripOf, viewOf } from '../src/components/trip-steps/steps.ts';
import { placesOf } from '../src/panel/nav.ts';
import { hasMenu, ownPages, PORTAL_HOME } from '../src/portal/nav.ts';
import { type PortalPerson, readPortalPerson } from '../src/portal/person.ts';
import { barOf } from '../src/shell/frame.ts';

const LONG_TIMEOUT = 180_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const IRIS = '5eed0203-0001-4000-8000-000000000002';
const SOFIA = '5eed0001-0000-4000-8000-00000000000a';
const ELENA = '5eed0001-0000-4000-8000-000000000008';
const MIHAI = '5eed0001-0000-4000-8000-000000000009';
const LUCIA = '5eed0001-0000-4000-8000-000000000005';
const ANA = '5eed0001-0000-4000-8000-000000000001';

const NOW = new Date('2026-12-24T09:00:00Z');

let database: MigratedDatabase;
let app: pg.Pool;

const personOf = (person: string): Promise<PortalPerson> =>
  asOwn(app, person, (client) => readPortalPerson(client, person));
/** The places in the bar of a phone (src/shell/frame.ts); none for whoever has no menu. */
async function placesFor(person: string): Promise<string[]> {
  const who = await personOf(person);
  const places = placesOf({
    actor: { person, secondFactor: false, assignments: [] },
    own: ownPages(who, true),
    place: { pattern: PORTAL_HOME, params: {} },
    t: translator('en'),
    url: new URL('https://app.example.org/'),
  });
  return barOf(places, { office: false, leads: who.leads.length > 0 }).bar.map(
    (link) => link.place,
  );
}
const slugsOf = async (person: string) =>
  (await loadTripSeasons(app, person, NOW)).map(({ slug }) => slug);

async function seasonState(state: string): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    await client.query('alter table season disable trigger user');
    const { rowCount } = await client.query(
      'update season set state = $2, featured = false where id = $1',
      [SUMMER_CAMPS, state],
    );
    await client.query('alter table season enable trigger user');
    await client.query('commit');
    expect(rowCount).toBe(1);
  });
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 4);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('who a person is to the frame', () => {
  test('a leader has the places of a leader before their second step', async () => {
    const nadia = await personOf(NADIA);
    expect(nadia.name).toEqual({ given: 'Nadia', family: 'Example' });
    expect(nadia.leads).toHaveLength(1);
    expect(await placesFor(NADIA)).toEqual(['today', 'teams', 'money', 'materials', 'messages']);
  });

  test('somebody of a team has My trip and Team, and leads none', async () => {
    expect((await personOf(IRIS)).leads).toEqual([]);
    expect(await placesFor(IRIS)).toEqual(['today', 'trip', 'teams', 'materials', 'messages']);
  });

  test('somebody accepted whose team is not known yet has no Team', async () => {
    expect(await placesFor(SOFIA)).toEqual(['today', 'trip', 'materials', 'messages']);
  });

  test('somebody whose application waits has no menu', async () => {
    expect(hasMenu(await personOf(ELENA))).toBe(false);
    expect(hasMenu(await personOf(MIHAI))).toBe(false);
    // The control: somebody who goes.
    expect(hasMenu(await personOf(IRIS))).toBe(true);
  });

  test('a role made in the role editor is known by the name it was given there, and one of the platform is not', async () => {
    expect((await personOf(ANA)).madeRole).toBeUndefined();
    await withClient(database.urls.admin, async (client) => {
      await client.query(
        `insert into role (key, name) values ('camp_shop', 'Keeper of the camp shop')`,
      );
      await client.query(`insert into role_scope (role, scope_type) values ('camp_shop', 'org')`);
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, granted_by, reason, active)
         values ($1, 'camp_shop', 'org', $2, 'Example', true)`,
        [SOFIA, ANA],
      );
    });
    expect((await personOf(SOFIA)).madeRole).toBe('Keeper of the camp shop');
    // The control: the person beside them keeps theirs.
    expect((await personOf(IRIS)).madeRole).toBeUndefined();
  });

  test('an account whose person is unknown is nobody', async () => {
    const unknown = '5eed0001-0000-4000-8000-0000000000ff';
    expect(await personOf(unknown)).toEqual({
      name: undefined,
      roles: undefined,
      team: false,
      leads: [],
    });
  });
});

describe('the seasons of a person', () => {
  test('are those they applied to, are in a team of, or took part in, and no other', async () => {
    expect(await slugsOf(ELENA)).toEqual(['summer-camps-2027']);
    expect(await slugsOf(IRIS)).toEqual(['summer-camps-2027']);
    expect(await slugsOf(NADIA)).toEqual(['summer-camps-2027', 'summer-camps-2025']);
    // The control: the president, who takes part in none, has none, though her role reads them all.
    expect(await slugsOf(ANA)).toEqual([]);
  });

  test('read in another person’s context they are not found', async () => {
    const seasons = await asOwn(app, ELENA, (client) => readTripSeasons(client, NADIA, NOW));
    expect(seasons.map(({ application, team }) => [application, team])).toEqual(
      seasons.map(() => [null, null]),
    );
  });

  test('say where the person stands', async () => {
    const viewsOf = async (person: string) =>
      (await loadTripSeasons(app, person, NOW)).map((season) => viewOf(season));
    expect(await viewsOf(SOFIA)).toEqual(['going']);
    expect(await viewsOf(MIHAI)).toEqual(['waiting']);
    expect(await viewsOf(LUCIA)).toEqual(['still']);
    const [nadia] = await loadTripSeasons(app, NADIA, NOW);
    expect(nadia?.team).toMatchObject({ name: 'Example Village North', leads: true });
    expect(nadia).toMatchObject({ today: '2026-12-24', startsOn: '2027-08-02' });
  });

  test('the parts of a season are the person’s: the travel of an accepted application alone', async () => {
    const partsOf = async (person: string) => {
      const season = tripOf(await loadTripSeasons(app, person, NOW));
      if (season === undefined) throw new Error('No season');
      const { roles } = await personOf(person);
      return loadTripParts(app, person, roles, season, { now: NOW, requestId: 'req-example' });
    };
    const sofia = await partsOf(SOFIA);
    expect(sofia.trip?.season).toBe(SUMMER_CAMPS);
    expect(sofia.events.length).toBeGreaterThan(0);
    const mihai = await partsOf(MIHAI);
    expect(mihai.trip).toBeUndefined();
    // The control: whoever waits has the rules, which an applicant reads too.
    expect(mihai.rules?.rules).not.toBeNull();
    expect(mihai.rules).toBeDefined();
  });

  test('once the season is archived the leader’s places go, and the trip is the season that was', async () => {
    await seasonState('archived');
    const nadia = await personOf(NADIA);
    expect([nadia.team, nadia.leads]).toEqual([false, []]);
    expect(await placesFor(NADIA)).not.toContain('money');
    expect(tripOf(await loadTripSeasons(app, NADIA, NOW))?.slug).toBe('summer-camps-2027');
  });
});
