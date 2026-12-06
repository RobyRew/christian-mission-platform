/**
 * Acceptance test 12 of docs/slices/P1-12.md (decisions 3 to 5, 12 and 19): `startApplication` makes a draft
 * in a season in `registration_open` within its days, answering the current published version, with one
 * Applicant assignment from nobody; a second call answers `exists`; it is refused in an announced season,
 * before `registration_opens_on` and after `registration_closes_on`, each day counted in the season's own
 * time zone. An assignment of `applicant` written by hand for another person, or with a `granted_by`, is
 * refused.
 *
 * The zones are the two furthest apart: Kiritimati (UTC+14) is always at least one day ahead of Pago Pago
 * (UTC-11), so one day lies inside the registration days in one zone and outside them in the other.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  INSUFFICIENT_PRIVILEGE,
  LONG_TIMEOUT,
  type World,
  aboutInput,
  adminCount,
  adminRow,
  adminRows,
  applyErrorOf,
  asOwner,
  databaseRefusalOf,
  dayIn,
  insertDefinition,
  makeWorld,
  openSeason,
  seedPerson,
  seedSeason,
  standardQuestions,
  startDraft,
  yearsBefore,
} from './support.ts';

const AHEAD = 'Pacific/Kiritimati';
const BEHIND = 'Pacific/Pago_Pago';

let world: World;

beforeAll(async () => {
  world = await makeWorld();
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

async function adultAbout(startsOn: string): Promise<Record<string, unknown>> {
  return aboutInput(await yearsBefore(world, startsOn, 30));
}

function applicationsOf(person: string, season: string): Promise<number> {
  return adminCount(
    world,
    `select count(*) as n from application where person_id = $1 and season_id = $2`,
    [person, season],
  );
}

function applicantAssignments(person: string, season: string): Promise<number> {
  return adminCount(
    world,
    `select count(*) as n from role_assignment
      where person_id = $1 and role = 'applicant' and scope_type = 'season' and season_id = $2`,
    [person, season],
  );
}

describe('test 12: startApplication makes a draft', () => {
  test('in a season taking applications: a draft of the person, on the current published version', async () => {
    const season = await seedSeason(world);
    await insertDefinition(world, season.id, 1, standardQuestions());
    const current = await insertDefinition(world, season.id, 2, standardQuestions());
    // A draft version is never the one answered.
    await insertDefinition(world, season.id, 3, standardQuestions(), 'draft');
    const person = await seedPerson(world);

    const draft = await startDraft(world, person, season.id, await adultAbout(season.startsOn));

    expect(draft.status).toBe('draft');
    expect(draft.formDefinitionId).toBe(current);
    expect(draft.version).toBe(1);
    expect(draft.minor).toBe(false);
    expect(draft.submittedAt).toBeFalsy();
    const row = await adminRow<{
      id: string;
      person_id: string;
      status: string;
      form_definition_id: string;
      given: string | null;
      submitted_at: Date | null;
    }>(
      world,
      `select id, person_id, status, form_definition_id, core ->> 'givenName' as given, submitted_at
         from application where season_id = $1`,
      [season.id],
    );
    expect(row).toEqual({
      id: draft.id,
      person_id: person,
      status: 'draft',
      form_definition_id: current,
      given: 'Ana',
      submitted_at: null,
    });
  });

  test('with one Applicant assignment in the season, from nobody, active and open-ended', async () => {
    const season = await openSeason(world);
    const person = await seedPerson(world);

    await startDraft(world, person, season.id, await adultAbout(season.startsOn));

    const assignments = await adminRows<{
      granted_by: string | null;
      active: boolean;
      ends_at: Date | null;
      revoked_at: Date | null;
    }>(
      world,
      `select granted_by, active, ends_at, revoked_at from role_assignment
        where person_id = $1 and role = 'applicant' and scope_type = 'season' and season_id = $2`,
      [person, season.id],
    );
    expect(assignments).toEqual([
      { granted_by: null, active: true, ends_at: null, revoked_at: null },
    ]);
    // Nothing in any other season or scope.
    expect(
      await adminCount(world, `select count(*) as n from role_assignment where person_id = $1`, [
        person,
      ]),
    ).toBe(1);
  });

  test('keeps an Applicant assignment that stands already, and adds no second one', async () => {
    const season = await openSeason(world);
    const person = await seedPerson(world);
    await adminRows(
      world,
      `insert into role_assignment (person_id, role, scope_type, season_id) values ($1, 'applicant', 'season', $2)`,
      [person, season.id],
    );

    await startDraft(world, person, season.id, await adultAbout(season.startsOn));

    expect(await applicantAssignments(person, season.id)).toBe(1);
  });

  test('a second call for the same person and season answers exists and changes nothing', async () => {
    const season = await openSeason(world);
    const person = await seedPerson(world);
    const first = await startDraft(world, person, season.id, await adultAbout(season.startsOn));

    const error = await applyErrorOf(
      startDraft(world, person, season.id, aboutInput('2000-01-01', 'Maria')),
    );

    expect(error.code).toBe('exists');
    expect(await applicationsOf(person, season.id)).toBe(1);
    expect(await applicantAssignments(person, season.id)).toBe(1);
    const row = await adminRow<{ version: number; given: string }>(
      world,
      `select version, core ->> 'givenName' as given from application where id = $1`,
      [first.id],
    );
    expect(row).toEqual({ version: 1, given: 'Ana' });
  });

  test('two people in the same season each get their own draft', async () => {
    const season = await openSeason(world);
    const one = await seedPerson(world);
    const other = await seedPerson(world, { givenName: 'Elena' });

    const first = await startDraft(world, one, season.id, await adultAbout(season.startsOn));
    const second = await startDraft(world, other, season.id, await adultAbout(season.startsOn));

    expect(second.id).not.toBe(first.id);
    expect(await applicationsOf(one, season.id)).toBe(1);
    expect(await applicationsOf(other, season.id)).toBe(1);
  });
});

describe('test 12: startApplication is refused outside the registration days', () => {
  async function expectClosed(season: string, startsOn: string): Promise<void> {
    const person = await seedPerson(world);
    const error = await applyErrorOf(startDraft(world, person, season, await adultAbout(startsOn)));
    expect(error.code).toBe('closed');
    expect(await applicationsOf(person, season)).toBe(0);
    expect(await applicantAssignments(person, season)).toBe(0);
  }

  test('in an announced season, its days around today', async () => {
    const season = await openSeason(world, { state: 'announced' });

    await expectClosed(season.id, season.startsOn);
  });

  test('before registration_opens_on, counted in the season zone', async () => {
    // Today in Kiritimati is a day still to come in Pago Pago.
    const aheadToday = await dayIn(world, AHEAD);
    const behindSeason = await openSeason(world, {
      zone: BEHIND,
      opensOn: aheadToday,
      closesOn: await dayIn(world, AHEAD, 10),
      startsOn: await dayIn(world, AHEAD, 60),
    });

    await expectClosed(behindSeason.id, behindSeason.startsOn);
  });

  test('the same days open in the zone where the first day has come', async () => {
    const aheadToday = await dayIn(world, AHEAD);
    const aheadSeason = await openSeason(world, {
      zone: AHEAD,
      opensOn: aheadToday,
      closesOn: await dayIn(world, AHEAD, 10),
      startsOn: await dayIn(world, AHEAD, 60),
    });
    const person = await seedPerson(world);

    const draft = await startDraft(
      world,
      person,
      aheadSeason.id,
      await adultAbout(aheadSeason.startsOn),
    );

    expect(draft.status).toBe('draft');
  });

  test('after registration_closes_on, counted in the season zone', async () => {
    // Today in Pago Pago is a day already past in Kiritimati.
    const behindToday = await dayIn(world, BEHIND);
    const aheadSeason = await openSeason(world, {
      zone: AHEAD,
      opensOn: await dayIn(world, BEHIND, -10),
      closesOn: behindToday,
      startsOn: await dayIn(world, BEHIND, 60),
    });

    await expectClosed(aheadSeason.id, aheadSeason.startsOn);
  });

  test('the same days still open in the zone where the last day has not passed', async () => {
    const behindToday = await dayIn(world, BEHIND);
    const behindSeason = await openSeason(world, {
      zone: BEHIND,
      opensOn: await dayIn(world, BEHIND, -10),
      closesOn: behindToday,
      startsOn: await dayIn(world, BEHIND, 60),
    });
    const person = await seedPerson(world);

    const draft = await startDraft(
      world,
      person,
      behindSeason.id,
      await adultAbout(behindSeason.startsOn),
    );

    expect(draft.status).toBe('draft');
  });
});

describe('test 12: an Applicant assignment is never written by hand', () => {
  async function seasonWithTwoDrafts(): Promise<{ season: string; one: string; other: string }> {
    const season = await openSeason(world);
    const one = await seedPerson(world);
    const other = await seedPerson(world, { givenName: 'Elena' });
    await startDraft(world, one, season.id, await adultAbout(season.startsOn));
    await startDraft(world, other, season.id, await adultAbout(season.startsOn));
    return { season: season.id, one, other };
  }

  test('for another person, even one with a draft in the season, in the own context: refused', async () => {
    const { season, one, other } = await seasonWithTwoDrafts();

    const refusal = await databaseRefusalOf(
      asOwner(world, one, (client) =>
        client.query(
          `insert into role_assignment (person_id, role, scope_type, season_id) values ($1, 'applicant', 'season', $2)`,
          [other, season],
        ),
      ),
    );

    expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await applicantAssignments(other, season)).toBe(1);
  });

  test('with a granted_by, even for oneself, in the own context: refused', async () => {
    const { season, one } = await seasonWithTwoDrafts();

    const refusal = await databaseRefusalOf(
      asOwner(world, one, (client) =>
        client.query(
          `insert into role_assignment (person_id, role, scope_type, season_id, granted_by)
           values ($1, 'applicant', 'season', $2, $1)`,
          [one, season],
        ),
      ),
    );

    expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await applicantAssignments(one, season)).toBe(1);
  });
});
