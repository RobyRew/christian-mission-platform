/**
 * The lowest age a season takes, on every way an application is started, saved and sent (docs/slices/P1-22.md,
 * P-297), and the days it promises in the emails of an application.
 *
 * The services refuse at the birth date before anything is written, and the database refuses once more when a row
 * is sent or a sent one gets another birth date. A refusal says the code whose sentence names the stated age, and
 * holds neither age. The ages are made up for the tests.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { Client } from '../../db/src/client.ts';
import { ageFault } from '../src/age.ts';
import { promisesOf } from '../src/promises.ts';
import {
  CHECK_VIOLATION,
  type FullApplication,
  LONG_TIMEOUT,
  type World,
  adminCount,
  adminRow,
  applyErrorOf,
  asAdmin,
  asApp,
  asOwner,
  captureOutput,
  databaseRefusalOf,
  dayIn,
  everythingIn,
  fillApplication,
  fullAbout,
  insertApplication,
  madeFor,
  makeWorld,
  markSubmitted,
  newAddress,
  openSeason,
  publishPage,
  rejectionOf,
  saveOwnStep,
  seedPerson,
  startDraft,
  submitOwn,
  versionOf,
  yearsBefore,
  ZONE,
} from './support.ts';

/** Made up, and far from any real one. */
const STATED = 40;
const LOWEST = 38;

let world: World;

beforeAll(async () => {
  world = await makeWorld();
  await publishPage(world, 'privacy');
  await publishPage(world, 'rules');
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

/** Work on a season in the context its guard asks for. */
const asManager = (season: string, work: (client: Client) => Promise<unknown>): Promise<unknown> =>
  asApp(world, madeFor(world.staff, 'seasons.manage', [season]), work);

/** The two ages of a season, written past the store; none takes the lowest away. */
async function setAges(
  season: string,
  stated: number | null,
  lowest: number | null,
): Promise<void> {
  await asManager(season, async (client) => {
    await client.query('update season set stated_age = $2, version = version + 1 where id = $1', [
      season,
      stated,
    ]);
    await client.query('delete from season_lowest_age where season_id = $1', [season]);
    if (lowest !== null) {
      await client.query('insert into season_lowest_age (season_id, age) values ($1, $2)', [
        season,
        lowest,
      ]);
    }
  });
}

const person = (): Promise<string> =>
  seedPerson(world, {
    email: newAddress('applicant'),
    verified: true,
    locale: 'en',
    accountSub: `sub-${randomUUID()}`,
  });

/** A season with the two ages, and the birth dates of three people on its first day. */
async function agedSeason(): Promise<{
  id: string;
  definition: string;
  /** Of the lowest age on the first day, a day short of it, and of the stated age. */
  lowest: string;
  short: string;
  stated: string;
}> {
  const season = await openSeason(world);
  await setAges(season.id, STATED, LOWEST);
  const lowest = await yearsBefore(world, season.startsOn, LOWEST);
  const { day } = await adminRow<{ day: string }>(world, 'select ($1::date + 1)::text as day', [
    lowest,
  ]);
  return {
    id: season.id,
    definition: season.definition,
    lowest,
    short: day,
    stated: await yearsBefore(world, season.startsOn, STATED),
  };
}

const REFUSED = [{ field: 'birthDate', code: 'too_young' }];

/** The refusal names the birth date and its code, and no age in any of its words. */
function expectTooYoung(error: Awaited<ReturnType<typeof applyErrorOf>>): void {
  expect(error).toMatchObject({ code: 'invalid', fields: REFUSED });
  const said = JSON.stringify({ message: error.message, fields: error.fields });
  expect(said).not.toContain(String(LOWEST));
  expect(said).not.toContain(String(STATED));
}

const rows = (season: string): Promise<number> =>
  adminCount(world, 'select count(*) as n from application where season_id = $1', [season]);

describe('starting and saving', () => {
  test('somebody a day short is refused before a row is written; of the lowest age they go on', async () => {
    const season = await agedSeason();
    const young = await person();
    const about = (birthDate: string) => fullAbout({ birthDate });
    const output = captureOutput();
    const work = applyErrorOf(startDraft(world, young, season.id, about(season.short)));
    const written = await work.then(
      () => output.stop(),
      () => output.stop(),
    );
    expectTooYoung(await work);
    expect(written).not.toMatch(new RegExp(`\\b(${String(LOWEST)}|${String(STATED)})\\b`));
    expect(await rows(season.id)).toBe(0);

    const taken = await startDraft(world, young, season.id, about(season.lowest));
    expect(await rows(season.id)).toBe(1);
    // Between the two ages nothing is remarked on: the answer is that of anybody.
    expect(JSON.stringify(taken)).not.toMatch(/young|below/i);
  });

  test("a draft's birth date is refused at the save, and the row keeps what it had", async () => {
    const season = await agedSeason();
    const who = await person();
    const draft = await startDraft(world, who, season.id, fullAbout({ birthDate: season.stated }));
    expectTooYoung(
      await applyErrorOf(
        saveOwnStep(world, who, draft, 'about', fullAbout({ birthDate: season.short })),
      ),
    );
    const row = await adminRow<{ born: string; version: number }>(
      world,
      `select core ->> 'birthDate' as born, version from application where id = $1`,
      [draft.id],
    );
    expect(row).toEqual({ born: season.stated, version: draft.version });
  });

  test('a season that says no age, or has no lowest one, takes everyone', async () => {
    const season = await agedSeason();
    for (const [stated, lowest] of [
      [STATED, null],
      [null, LOWEST],
    ] as const) {
      await setAges(season.id, stated, lowest);
      const fault = await asOwner(world, await person(), (client) =>
        ageFault(client, { season: season.id, birthDate: season.short }),
      );
      expect(fault).toBeUndefined();
    }
  });

  test('a text that is no day is another check’s', async () => {
    const season = await agedSeason();
    for (const birthDate of ['2031-02-30', '', null, undefined, 7]) {
      const fault = await asOwner(world, await person(), (client) =>
        ageFault(client, { season: season.id, birthDate }),
      );
      expect(fault, String(birthDate)).toBeUndefined();
    }
  });
});

describe('sending', () => {
  /** A whole application of somebody a day short, begun before the season set its ages. */
  async function begun(full: Partial<FullApplication> = {}) {
    const season = await agedSeason();
    await setAges(season.id, null, null);
    const who = await person();
    const application = await fillApplication(world, who, season.id, {
      birthDate: season.short,
      ...full,
    });
    return { season, who, application };
  }

  test('a draft begun before the age was set is refused when it is sent, and stays a draft', async () => {
    const { season, who, application } = await begun();
    await setAges(season.id, STATED, LOWEST);
    expectTooYoung(await applyErrorOf(submitOwn(world, who, application, randomUUID())));
    const row = await adminRow<{ status: string }>(
      world,
      'select status from application where id = $1',
      [application.id],
    );
    expect(row.status).toBe('draft');
    expect(
      await adminCount(world, 'select count(*) as n from consent where application_id = $1', [
        application.id,
      ]),
    ).toBe(0);
    await setAges(season.id, null, null);
    expect(await submitOwn(world, who, application, randomUUID())).toBe('submitted');
  });

  test('the database refuses the move by itself, whoever writes, and its message holds no age', async () => {
    const season = await agedSeason();
    const application = await insertApplication(world, {
      season: season.id,
      person: await person(),
      definition: season.definition,
      core: { givenName: 'Ana', familyName: 'Example', birthDate: season.short },
    });
    const refusal = await databaseRefusalOf(markSubmitted(world, application));
    expect(refusal.code).toBe(CHECK_VIOLATION);
    const said = everythingIn(await rejectionOf(markSubmitted(world, application)));
    expect(said).toContain('application_lowest_age');
    expect(said).not.toMatch(new RegExp(`\\b(${String(LOWEST)}|${String(STATED)})\\b`));
  });

  test('a sent one: another birth date is asked about, the same one is not', async () => {
    const { season, who, application } = await begun();
    await submitOwn(world, who, application, randomUUID());
    await setAges(season.id, STATED, LOWEST);
    const sent = async () => ({
      id: application.id,
      version: await versionOf(world, application.id),
    });
    // Sent before the age was set: another correction of theirs goes through.
    await saveOwnStep(
      world,
      who,
      await sent(),
      'about',
      fullAbout({ birthDate: season.short, givenName: 'Ioana' }),
    );
    const { day: younger } = await adminRow<{ day: string }>(
      world,
      'select ($1::date + 30)::text as day',
      [season.short],
    );
    expectTooYoung(
      await applyErrorOf(
        saveOwnStep(world, who, await sent(), 'about', fullAbout({ birthDate: younger })),
      ),
    );
    // By hand, as staff changing a birth date would write it.
    const byHand = (core: string) =>
      asAdmin(world, (client) =>
        client.query(
          `update application set core = core || jsonb_build_object('birthDate', $2::text),
                  version = version + 1 where id = $1`,
          [application.id, core],
        ),
      );
    expect(everythingIn(await rejectionOf(byHand(younger)))).toContain('application_lowest_age');
    await byHand(season.lowest);
  });

  test('the children who come with a participant are not asked about', async () => {
    const season = await agedSeason();
    const who = await person();
    let application = await fillApplication(world, who, season.id, { birthDate: season.stated });
    application = await saveOwnStep(world, who, application, 'dependents', {
      hasDependents: true,
      dependents: [{ name: 'Mara Example', age: 4 }],
    });
    expect(await submitOwn(world, who, application, randomUUID())).toBe('submitted');
  });
});

describe('the days in the emails', () => {
  async function promised(key: string, season: string, locale: 'en' | 'ro' | 'es' = 'en') {
    return asOwner(world, await person(), (client) => promisesOf(client, { key, season, locale }));
  }

  /** The three days of a season; its last day to apply goes with the answers, so that a day gone by can be one. */
  async function setDays(
    season: string,
    answers: string,
    contribution: string | null,
    travel: string | null,
  ): Promise<void> {
    await asManager(season, (client) =>
      client.query(
        `update season set registration_closes_on = $2::date, answers_on = $2::date,
                contribution_due_on = $3::date, travel_due_on = $4::date, version = version + 1
          where id = $1`,
        [season, answers, contribution, travel],
      ),
    );
  }

  test('each is said where it belongs, once, and only while it is ahead', async () => {
    const season = await openSeason(world);
    const [past, soon, later] = [
      await dayIn(world, ZONE, -1),
      await dayIn(world, ZONE, 20),
      await dayIn(world, ZONE, 30),
    ];
    expect(await promised('application.received', season.id)).toEqual([]);
    expect(await promised('application.accepted', season.id)).toEqual([]);

    await setDays(season.id, soon, soon, later);
    const received = await promised('application.received', season.id);
    expect(received).toHaveLength(1);
    expect(received[0]).toMatch(/^You hear from us by \d{1,2} \w+ \d{4}\.$/);
    expect(await promised('application.accepted', season.id)).toEqual([
      expect.stringMatching(/^The contribution is due by /),
      expect.stringMatching(/^Add your travel details by /),
    ]);
    expect(await promised('application.waitlisted', season.id)).toEqual([]);
    for (const locale of ['ro', 'es'] as const) {
      const said = await promised('application.accepted', season.id, locale);
      expect(said.join(' '), locale).not.toMatch(/due|details/);
    }

    await setDays(season.id, past, past, later);
    expect(await promised('application.received', season.id)).toEqual([]);
    expect(await promised('application.accepted', season.id)).toHaveLength(1);
  });

  test('today is still ahead', async () => {
    const season = await openSeason(world);
    const today = await dayIn(world, ZONE);
    await setDays(season.id, today, today, today);
    expect(await promised('application.received', season.id)).toHaveLength(1);
    expect(await promised('application.accepted', season.id)).toHaveLength(2);
  });

  test('the queued message carries the day', async () => {
    const season = await openSeason(world);
    const soon = await dayIn(world, ZONE, 20);
    await setDays(season.id, soon, null, null);
    const who = await person();
    const application = await fillApplication(world, who, season.id, {
      birthDate: await yearsBefore(world, season.startsOn, STATED),
    });
    await submitOwn(world, who, application, randomUUID());
    const { text, html } = await adminRow<{ text: string; html: string }>(
      world,
      `select o.body_text as text, o.body_html as html from email_outbox o
        where o.queued_by_person = $1 and o.kind = 'application.received'`,
      [who],
    );
    for (const body of [text, html]) expect(body.match(/You hear from us by/g)).toHaveLength(1);
  });
});
