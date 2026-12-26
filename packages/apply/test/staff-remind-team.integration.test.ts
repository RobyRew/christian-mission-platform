/**
 * The reminder of a team that its person has not opened (docs/slices/P1-24.md, section 4, "Remind";
 * 0096_team_clues.sql): it is one more thing of the reminder of 0086, named while the team is open and unopened and at
 * no other moment, and the email says that there is a team without one word of which. Against a migrated database.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { askReminders, lastReminders, sendReminder } from '../src/staff/remind.ts';
import {
  adminRow,
  adminRows,
  LONG_TIMEOUT,
  makeWorld,
  sendSettings,
  type World,
} from './support.ts';
import {
  asStaff,
  seasonIn,
  seedApplication,
  type Seeded,
  seedRegions,
  seedStaff,
  type StaffSeason,
} from './staff-support.ts';

let world: World;
let season: StaffSeason;
let director: string;
let regional: string;
let team: string;

beforeAll(async () => {
  world = await makeWorld();
  const { regionA } = await seedRegions(world);
  season = await seasonIn(world, 'preparation', 'Example Season');
  director = await seedStaff(world, [{ role: 'director' }]);
  regional = await seedStaff(world, [{ role: 'regional_coordinator', region: regionA }]);
  const location = await adminRow<{ id: string }>(
    world,
    `insert into location (name) values ('Example Village') returning id::text as id`,
    [],
  );
  const made = await adminRow<{ id: string }>(
    world,
    `insert into team (season_id, location_id, name) values ($1, $2, 'Example Village') returning id::text as id`,
    [season.id, location.id],
  );
  team = made.id;
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

/** Somebody accepted of the team, who owes nothing of what 0086 names but the travel details. */
async function placed(
  locale: 'en' | 'ro' | 'es' = 'en',
  as: 'helper' | 'leader' = 'helper',
): Promise<Seeded> {
  const applicant = await seedApplication(world, { season, status: 'accepted', locale });
  await adminRows(
    world,
    `insert into team_member (team_id, season_id, person_id, function, placed_by) values ($1, $2, $3, $5, $4)`,
    [team, season.id, applicant.person, director, as],
  );
  return applicant;
}
const opensAt = (hour: string | null) =>
  adminRows(
    world,
    `insert into team_opening (season_id, way, opens_at) values ($1, case when $2::text is null then null else 'hour' end, now() + $2::interval)
     on conflict (season_id) do update
        set way = excluded.way, opens_at = excluded.opens_at, leaders = 'with_all', leaders_at = null`,
    [season.id, hour],
  );
const things = async (of: Seeded, by = director): Promise<string[] | undefined> =>
  (
    await asStaff(world, by, 'campaigns.send', (client) =>
      askReminders(client, { applications: [of.id], settings: sendSettings() }),
    )
  ).people[0]?.things;

describe('a team that waits to be opened', () => {
  test('is named once it is open, and until its person has opened it', async () => {
    const applicant = await placed();
    await opensAt(null);
    expect(await things(applicant)).not.toContain('team');
    await opensAt('1 hour');
    expect(await things(applicant)).not.toContain('team');
    await opensAt('-1 hour');
    expect(await things(applicant)).toContain('team');
    await adminRows(
      world,
      `update team_member set opened_at = now(), opened_how = 'pressed' where person_id = $1`,
      [applicant.person],
    );
    expect(await things(applicant)).not.toContain('team');
  });

  test('says of a leader who may open theirs first nothing that the others would not have', async () => {
    const leader = await placed('en', 'leader');
    await opensAt('1 hour');
    await adminRows(
      world,
      `update team_opening set leaders = 'before', leaders_at = now() - interval '1 minute' where season_id = $1`,
      [season.id],
    );
    expect(await things(leader)).not.toContain('team');
    await opensAt('-1 minute');
    expect(await things(leader)).toContain('team');
  });

  test('is named to whoever manages the teams, and a reminder of anybody else speaks of the other things', async () => {
    await opensAt('-1 hour');
    const applicant = await placed();
    expect(await things(applicant)).toContain('team');
    const read = await things(applicant, regional);
    expect(read).toContain('travel');
    expect(read).not.toContain('team');
  });

  test('that somebody was reminded of is read afterwards by whoever manages the teams alone', async () => {
    await opensAt('-1 hour');
    const last = (of: Seeded, by: string) =>
      asStaff(world, by, 'applications.read', (client) => lastReminders(client, [of.id]));
    const reminded = async (named: string[]): Promise<Seeded> => {
      const applicant = await placed();
      await adminRows(
        world,
        `insert into reminder (application_id, season_id, person_id, recipient, things, day, sent_by)
         values ($1, $2, $3, 'person', $4, current_date, $5)`,
        [applicant.id, season.id, applicant.person, named, director],
      );
      return applicant;
    };
    const both = await reminded(['travel', 'team']);
    expect((await last(both, director))[0]?.things).toEqual(['travel', 'team']);
    expect((await last(both, regional))[0]?.things).toEqual(['travel']);
    // Of nothing else: that there was a reminder says it already.
    const alone = await reminded(['team']);
    expect((await last(alone, director))[0]?.things).toEqual(['team']);
    expect(await last(alone, regional)).toEqual([]);
  });

  test('is of nobody who has no place', async () => {
    await opensAt('-1 hour');
    const other = await seedApplication(world, { season, status: 'accepted' });
    expect(await things(other)).not.toContain('team');
  });

  test.each(['en', 'ro', 'es'] as const)('is said in %s without its village', async (locale) => {
    await opensAt('-1 hour');
    const applicant = await placed(locale);
    const sent = await asStaff(world, director, 'campaigns.send', (client) =>
      sendReminder(client, { application: applicant.id, settings: sendSettings() }),
    );
    expect(sent).toMatchObject({ left: null });
    const [message] = await adminRows<{ all: string; locale: string }>(
      world,
      `select to_jsonb(o)::text as "all", o.locale from email_outbox o where kind = 'trip.reminder'
        order by created_at desc, id limit 1`,
      [],
    );
    expect(message?.locale).toBe(locale);
    expect(message?.all).toMatch(/team|echip|equipo/i);
    expect(message?.all).not.toMatch(/Village/);
    expect(message?.all).not.toContain(team);
    expect(
      await adminRows(world, 'select things from reminder where application_id = $1', [
        applicant.id,
      ]),
    ).toEqual([{ things: expect.arrayContaining(['team']) as string[] }]);
  });
});
