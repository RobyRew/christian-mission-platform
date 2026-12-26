/**
 * The reminder of what somebody still has to do (docs/slices/P1-22.md, 3.4 and section 6, item 2;
 * 0086_reminder.sql; src/staff/remind.ts and `remindGuardian` of src/guardian.ts), against a migrated database, as
 * staff's own contexts make the calls:
 *
 * 1. the email names what is missing and nothing else, in the person's language, with one button;
 * 2. a person gets one a day, whoever sends it and however many at once;
 * 3. it follows the permission it is sent under: the place, the contribution only for whoever may know what is owed,
 *    and the contribution alone under `contributions.set`;
 * 4. who is left out, and why; a switched off reminder writes nothing;
 * 5. the parent of a minor gets the link again, by the server alone, and the day is given back when no email leaves;
 * 6. the day of the last reminder is read by the screens, without what the reader may not know;
 * 7. the row is the person's in their export, and goes with their application;
 * 8. what somebody tries against it: another season's coordinator, a role made in the role editor, an answer that can
 *    still be taken back, a question that is no longer true, two presses for one parent.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import type { PermissionKey, RoleKey } from '../../core/src/access/catalogue.ts';
import type { Client } from '../../db/src/client.ts';
import { remindersOn, setReminders } from '../../email/src/campaigns/choice.ts';
import { TEMPLATES } from '../../email/src/templates/catalogue.ts';
import { type GuardianReminded, remindGuardian, requestGuardianConsent } from '../src/guardian.ts';
import { changeStatus } from '../src/staff/decide.ts';
import {
  type AskedReminders,
  askReminders,
  type GuardianClaim,
  lastReminders,
  sendReminder,
  type SentReminder,
} from '../src/staff/remind.ts';
import {
  adminRow,
  adminRows,
  asAdmin,
  asApp,
  databaseRefusalOf,
  everythingIn,
  INSUFFICIENT_PRIVILEGE,
  insertSealed,
  LONG_TIMEOUT,
  makeWorld,
  newAddress,
  own,
  publishPage,
  SEALED_TABLES,
  seedPerson,
  sendSettings,
  type World,
} from './support.ts';
import {
  accessDuring,
  asAdminUnder,
  asStaff,
  auditDuring,
  COUNTRY,
  forceStatus,
  type Places,
  putGuardianConsent,
  seasonIn,
  seedApplication,
  type Seeded,
  type SeedOptions,
  seedRegions,
  seedStaff,
  type StaffSeason,
} from './staff-support.ts';

let world: World;
let places: Places;
let season: StaffSeason;
let director: string;
let regional: string;
let treasurer: string;
let rules: string;

beforeAll(async () => {
  world = await makeWorld();
  places = await seedRegions(world);
  season = await seasonIn(world, 'preparation', 'Example Season');
  director = await seedStaff(world, [{ role: 'director' }]);
  regional = await seedStaff(world, [{ role: 'regional_coordinator', region: places.regionA }]);
  treasurer = await seedStaff(world, [{ role: 'treasurer' }]);
  await setCost(500_00);
  rules = await publishPage(world, 'rules');
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

/** What an applicant of region A is expected to give in the season; null for nothing. */
async function setCost(minor: number | null, of: StaffSeason = season): Promise<void> {
  await adminRows(world, `delete from season_cost where season_id = $1`, [of.id]);
  if (minor === null) return;
  await adminRows(
    world,
    `insert into season_cost (season_id, region_id, amount_minor, currency) values ($1, $2, $3, 'RON')`,
    [of.id, places.regionA, minor],
  );
}

function accepted(options: Partial<SeedOptions> = {}): Promise<Seeded> {
  return seedApplication(world, { season, status: 'accepted', ...options });
}

async function giveTravel(of: Seeded): Promise<void> {
  await adminRows(
    world,
    `insert into travel_details (application_id, season_id, person_id, arrival_on, departure_on, transport, meeting)
     values ($1, $2, $3, $4::date, $4::date + 9, 'car', 'own_way')`,
    [of.id, of.season, of.person, season.startsOn],
  );
}

async function readRules(of: Seeded): Promise<void> {
  await adminRows(world, `insert into rules_ack (person_id, revision_id) values ($1, $2)`, [
    of.person,
    rules,
  ]);
}

async function settle(of: Seeded, state: 'paid' | 'waived'): Promise<void> {
  await adminRows(
    world,
    `insert into contribution (application_id, season_id, state, set_by) values ($1, $2, $3, $4)`,
    [of.id, of.season, state, world.staff],
  );
}

function ask(
  by: string,
  of: readonly (Seeded | string)[],
  permission: PermissionKey = 'campaigns.send',
): Promise<AskedReminders> {
  return asStaff(world, by, permission, (client) =>
    askReminders(client, {
      applications: of.map((each) => (typeof each === 'string' ? each : each.id)),
      settings: sendSettings(),
    }),
  );
}

function send(
  by: string,
  of: Seeded,
  permission: PermissionKey = 'campaigns.send',
): Promise<SentReminder> {
  return asStaff(world, by, permission, (client) =>
    sendReminder(client, { application: of.id, settings: sendSettings() }),
  );
}

function toParent(
  claim: GuardianClaim,
  settings: ReturnType<typeof sendSettings> = sendSettings(),
): Promise<GuardianReminded> {
  return asApp(world, { system: 'guardian-consent' }, (client) =>
    remindGuardian(client, world.ring, { ...claim, settings }),
  );
}

interface Queued extends Record<string, unknown> {
  locale: string;
  subject: string;
  text: string;
}

function queued(kind: string): Promise<Queued[]> {
  return adminRows<Queued>(
    world,
    `select locale, subject, body_text as text from email_outbox where kind = $1 order by created_at, id`,
    [kind],
  );
}

function reminders(of: Seeded): Promise<{ recipient: string; things: string[]; by: string }[]> {
  return adminRows(
    world,
    `select recipient, things, sent_by::text as by from reminder where application_id = $1`,
    [of.id],
  );
}

/** Puts every reminder of an application on the day before, as if a day had gone by. */
async function aDayLater(of: Seeded): Promise<void> {
  await adminRows(
    world,
    `update reminder set day = day - 1, created_at = created_at - interval '1 day' where application_id = $1`,
    [of.id],
  );
}

beforeEach(async () => {
  await adminRows(world, `delete from email_outbox`, []);
});

describe('1. one email that names what is missing', () => {
  test('an accepted person is told of the contribution, the travel details and the rules, in their language', async () => {
    const applicant = await accepted({ givenName: 'Tudor', locale: 'ro' });
    const asked = await ask(director, [applicant]);
    expect(asked.people).toEqual([
      {
        id: applicant.id,
        givenName: 'Tudor',
        familyName: 'Example',
        recipient: 'person',
        things: ['contribution', 'travel', 'rules'],
        left: null,
        remindedAt: null,
      },
    ]);
    expect(asked.preview).toEqual({
      application: applicant.id,
      locale: 'ro',
      text: 'Bună, Tudor! Pentru Example Season mai ai de dat contribuția, de completat detaliile de călătorie și de citit regulile.',
    });
    expect(await queued('trip.reminder')).toEqual([]);

    expect(await send(director, applicant)).toEqual({ left: null, guardian: null });
    const [message, ...more] = await queued('trip.reminder');
    expect(more).toEqual([]);
    expect(message?.locale).toBe('ro');
    expect(message?.subject).toBe('Ce mai ai de făcut pentru Example Season');
    expect(message?.text).toContain(asked.preview?.text);
    const slug = await adminRow<{ slug: string }>(world, `select slug from season where id = $1`, [
      season.id,
    ]);
    expect(message?.text).toContain(`https://app.example.org/trip/${slug.slug}`);
  });

  test('what is done is not named, and nothing is sent to somebody who has done it all', async () => {
    const applicant = await accepted({ locale: 'en' });
    await settle(applicant, 'paid');
    await readRules(applicant);
    const [only] = (await ask(director, [applicant])).people;
    expect(only?.things).toEqual(['travel']);
    expect((await ask(director, [applicant])).preview?.text).toBe(
      'Hello Ana, for Example Season you still have to add your travel details.',
    );
    await giveTravel(applicant);
    expect((await ask(director, [applicant])).people[0]).toMatchObject({
      things: [],
      left: 'nothing',
    });
    expect(await send(director, applicant)).toEqual({
      left: 'nothing',
      recipient: 'person',
      remindedAt: null,
    });
    expect(await queued('trip.reminder')).toEqual([]);
    expect(await reminders(applicant)).toEqual([]);
  });

  test.each(['paid', 'waived'] as const)(
    'a contribution that is %s is not missing',
    async (state) => {
      const applicant = await accepted();
      await settle(applicant, state);
      expect((await ask(director, [applicant])).people[0]?.things).toEqual(['travel', 'rules']);
    },
  );

  test('a season that expects no amount misses none', async () => {
    const free = await seasonIn(world, 'preparation', 'Free Season');
    const applicant = await seedApplication(world, { season: free, status: 'accepted' });
    expect((await ask(director, [applicant])).people[0]?.things).toEqual(['travel', 'rules']);
  });

  test('the email is transactional, with one button', () => {
    expect(TEMPLATES['trip.reminder']).toMatchObject({
      priority: 'transactional',
      action: 'required',
      editable: false,
    });
  });
});

describe('2. one a day', () => {
  test('a second one on the same day is not sent, by whoever asks, and the next day it is', async () => {
    const applicant = await accepted();
    expect(await send(regional, applicant)).toEqual({ left: null, guardian: null });
    const again = await send(director, applicant);
    expect(again.left).toBe('today');
    expect(again).toHaveProperty('remindedAt', expect.any(Date));
    expect((await ask(director, [applicant])).people[0]).toMatchObject({ left: 'today' });
    expect(await queued('trip.reminder')).toHaveLength(1);
    await aDayLater(applicant);
    expect(await send(director, applicant)).toEqual({ left: null, guardian: null });
    expect(await queued('trip.reminder')).toHaveLength(2);
    expect(await reminders(applicant)).toHaveLength(2);
  });

  test('two sent at once give one email', async () => {
    const applicant = await accepted();
    const both = await Promise.all([send(director, applicant), send(regional, applicant)]);
    expect(both.map((each) => each.left).sort()).toEqual(['today', null].sort());
    expect(await queued('trip.reminder')).toHaveLength(1);
  });

  test('the day is the person’s: another season of theirs waits for tomorrow', async () => {
    const second = await seasonIn(world, 'preparation', 'Second Season');
    const applicant = await accepted();
    const other = await seedApplication(world, {
      season: second,
      status: 'accepted',
      person: applicant.person,
    });
    expect(await send(director, applicant)).toMatchObject({ left: null });
    expect(await send(director, other)).toMatchObject({ left: 'today' });
  });

  test('the database holds the day with a key of its own', async () => {
    const applicant = await accepted();
    await send(director, applicant);
    const refusal = await databaseRefusalOf(
      asAdmin(world, (client) =>
        client.query(
          `insert into reminder (application_id, season_id, person_id, recipient, things, day)
           select application_id, season_id, person_id, recipient, array['travel'], day from reminder
            where application_id = $1`,
          [applicant.id],
        ),
      ),
    );
    expect(refusal).toMatchObject({ code: '23505', constraint: 'reminder_once' });
  });
});

describe('3. under the permission it is sent with', () => {
  test('a Regional Coordinator reminds their own region, without a word of the contribution', async () => {
    const here = await accepted();
    const elsewhere = await accepted({ country: COUNTRY.regionB });
    const asked = await ask(regional, [here, elsewhere]);
    expect(asked.people.map((each) => [each.left, each.things, each.givenName])).toEqual([
      [null, ['travel', 'rules'], 'Ana'],
      ['not_found', [], ''],
    ]);
    expect(asked.preview?.text).not.toMatch(/contribution|RON/);
    expect(await send(regional, elsewhere)).toMatchObject({ left: 'not_found', remindedAt: null });
    await send(regional, here);
    const [message] = await queued('trip.reminder');
    expect(message?.text).not.toMatch(/contribution|RON/);
    expect(await reminders(here)).toEqual([
      { recipient: 'person', things: ['travel', 'rules'], by: regional },
    ]);
  });

  test('under contributions.set the contribution alone is named, and nobody who has paid is written to', async () => {
    const owes = await accepted();
    const paid = await accepted();
    await settle(paid, 'paid');
    const asked = await ask(treasurer, [owes, paid], 'contributions.set');
    expect(asked.people.map((each) => [each.left, each.things])).toEqual([
      [null, ['contribution']],
      ['nothing', []],
    ]);
    expect(await send(treasurer, owes, 'contributions.set')).toEqual({
      left: null,
      guardian: null,
    });
    const [message] = await queued('trip.reminder');
    expect(message?.text).toContain('give your contribution.');
    // What each of them gives is not said in an email that a friend may hold beside their own.
    expect(message?.text).not.toMatch(/500|RON/);
    expect(message?.text).not.toMatch(/travel|rules/);
  });

  test('a minor who waits for an answer is no matter of contributions.set', async () => {
    const minor = await minorOf('submitted');
    expect((await ask(treasurer, [minor], 'contributions.set')).people[0]).toMatchObject({
      left: 'nothing',
      things: [],
    });
  });

  test('any other permission sends nothing', async () => {
    const applicant = await accepted();
    const refusal = await databaseRefusalOf(send(director, applicant, 'applications.read'));
    expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
    const mine = await databaseRefusalOf(
      asApp(world, own(applicant.person), (client) =>
        sendReminder(client, { application: applicant.id, settings: sendSettings() }),
      ),
    );
    expect(mine.code).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await reminders(applicant)).toEqual([]);
  });

  test('the table itself answers nobody', async () => {
    const applicant = await accepted();
    await send(director, applicant);
    for (const statement of [
      'select id from reminder',
      'delete from reminder',
      `update reminder set day = day - 1`,
    ]) {
      const refusal = await databaseRefusalOf(
        asStaff(world, director, 'campaigns.send', (client) => client.query(statement)),
      );
      expect(refusal.code, statement).toBe(INSUFFICIENT_PRIVILEGE);
    }
  });

  test('the read is recorded without a name, and the sending with what it named', async () => {
    const applicant = await accepted();
    const read = await accessDuring(world, () => ask(director, [applicant]));
    expect(read).toEqual([
      expect.objectContaining({
        kind: 'read',
        subject: 'application',
        filter: { asked: 'reminder' },
        row_count: 1,
      }),
    ]);
    const written = await auditDuring(world, () => send(director, applicant));
    expect(written).toEqual([
      expect.objectContaining({
        action: 'application.remind',
        entity: 'application',
        entity_id: applicant.id,
        fields: ['contribution', 'travel', 'rules'],
      }),
    ]);
  });
});

describe('4. who is left out', () => {
  test('somebody who switched the reminders off gets none, and no row is written', async () => {
    const applicant = await accepted();
    const mine = <T>(work: (client: Client) => Promise<T>) =>
      asApp(world, own(applicant.person), work);
    expect(await mine((client) => remindersOn(client, applicant.person))).toBe(true);
    await mine((client) => setReminders(client, applicant.person, false));
    expect(await mine((client) => remindersOn(client, applicant.person))).toBe(false);
    expect((await ask(director, [applicant])).people[0]?.left).toBe('muted');
    expect(await send(director, applicant)).toMatchObject({ left: 'muted', remindedAt: null });
    expect(await queued('trip.reminder')).toEqual([]);
    expect(await reminders(applicant)).toEqual([]);
  });

  test('the switch of the campaigns is another one', async () => {
    const applicant = await accepted();
    await adminRows(
      world,
      `insert into notification_pref (person_id, kind, enabled) values ($1, 'campaigns', false)`,
      [applicant.person],
    );
    expect(await send(director, applicant)).toMatchObject({ left: null });
  });

  test('without a verified address there is no email', async () => {
    const person = await seedPerson(world, { givenName: 'Ana' });
    const applicant = await accepted({ person });
    expect((await ask(director, [applicant])).people[0]?.left).toBe('address');
    expect(await send(director, applicant)).toMatchObject({ left: 'address' });
  });

  test('a suspended person is left out', async () => {
    const applicant = await accepted();
    await adminRows(
      world,
      `update person set suspended_at = now(), suspended_by = $2 where id = $1`,
      [applicant.person, world.staff],
    );
    expect((await ask(director, [applicant])).people[0]?.left).toBe('suspended');
    expect(await send(director, applicant)).toMatchObject({ left: 'suspended' });
  });

  test('an archived season reminds nobody', async () => {
    const past = await seasonIn(world, 'archived', 'Past Season');
    const applicant = await seedApplication(world, { season: past, status: 'accepted' });
    expect(await send(director, applicant)).toMatchObject({ left: 'archived' });
  });

  test.each(['submitted', 'in_review', 'waitlisted', 'declined', 'withdrawn'] as const)(
    'an adult whose application is %s has nothing to do',
    async (status) => {
      const applicant = await seedApplication(world, { season, status });
      expect((await ask(director, [applicant])).people[0]).toMatchObject({
        things: [],
        left: 'nothing',
      });
    },
  );

  test('a draft is not there', async () => {
    const applicant = await seedApplication(world, { season, status: 'draft' });
    expect(await send(director, applicant)).toMatchObject({ left: 'not_found' });
    expect((await ask(director, ['no-id-at-all'])).people[0]?.left).toBe('not_found');
  });

  test('several are answered in the order they were named, each once', async () => {
    const one = await accepted({ givenName: 'Bogdan' });
    const two = await accepted({ givenName: 'Alina' });
    await settle(two, 'paid');
    await giveTravel(two);
    await readRules(two);
    const asked = await ask(director, [two, one, two]);
    expect(asked.people.map((each) => [each.givenName, each.left])).toEqual([
      ['Alina', 'nothing'],
      ['Bogdan', null],
    ]);
    expect(asked.preview?.application).toBe(one.id);
  });
});

/** A minor with a parent's details; `email` false for a parent who gave a phone number alone. */
async function minorOf(
  status: SeedOptions['status'],
  options: { email?: string | false; givenName?: string } = {},
): Promise<Seeded> {
  const minor = await seedApplication(world, {
    season,
    status: status ?? 'submitted',
    years: 15,
    ...(options.givenName === undefined ? {} : { givenName: options.givenName }),
  });
  await insertSealed(
    world,
    SEALED_TABLES.guardian,
    minor.id,
    {
      name: 'Example Guardian',
      relationship: 'parent',
      locale: 'es',
      ...(options.email === false
        ? { phone: '+40712345678' }
        : { email: options.email ?? newAddress('guardian') }),
    },
    { part: 'details', complete: true },
  );
  return minor;
}

function claimOf(sent: SentReminder): GuardianClaim {
  if (sent.left !== null || sent.guardian === null) throw new Error('no reminder of a parent');
  return sent.guardian;
}

describe('5. the parent of a minor', () => {
  test('gets the link again, in their language, and the address stays with the server', async () => {
    const address = newAddress('guardian-kept');
    const minor = await minorOf('submitted', { email: address });
    const asked = await ask(director, [minor]);
    expect(asked.people[0]).toMatchObject({
      recipient: 'guardian',
      things: ['guardian'],
      left: null,
    });
    expect(asked.preview).toBeNull();
    const sent = await send(director, minor);
    const claim = claimOf(sent);
    expect(await queued('trip.reminder')).toEqual([]);
    expect(await toParent(claim)).toBe('issued');
    const [message] = await queued('guardian.consent_request');
    expect(message?.locale).toBe('es');
    expect(everythingIn(asked)).not.toContain(address);
    expect(everythingIn(sent)).not.toContain(address);
    expect(await reminders(minor)).toEqual([
      { recipient: 'guardian', things: ['guardian'], by: director },
    ]);
    expect(await send(director, minor)).toMatchObject({ left: 'today', recipient: 'guardian' });
  });

  test('is not asked twice in a day when the applicant asked already', async () => {
    const minor = await minorOf('in_review');
    await toParent(claimOf(await send(director, minor)));
    // The reminder's own row goes, the link of today stays: what the applicant's own page leaves.
    await adminRows(world, `delete from reminder where application_id = $1`, [minor.id]);
    expect((await ask(director, [minor])).people[0]).toMatchObject({
      left: 'today',
      remindedAt: expect.any(Date) as Date,
    });
  });

  test('without an email address the day is given back, and the reason said', async () => {
    const minor = await minorOf('submitted', { email: false });
    expect(await toParent(claimOf(await send(director, minor)))).toBe('no-email');
    expect(await reminders(minor)).toEqual([]);
    expect((await ask(director, [minor])).people[0]?.left).toBeNull();
  });

  test('an email that could not be queued gives the day back', async () => {
    const minor = await minorOf('submitted');
    const claim = claimOf(await send(director, minor));
    const broken = { ...sendSettings(), addressSecret: new Uint8Array(3) };
    expect(await toParent(claim, broken)).toBe('not-sent');
    expect(await reminders(minor)).toEqual([]);
  });

  test('is not asked again after a no', async () => {
    const minor = await minorOf('submitted');
    await putGuardianConsent(world, minor, false);
    expect((await ask(director, [minor])).people[0]?.left).toBe('declined');
    expect(await send(director, minor)).toMatchObject({ left: 'declined' });
  });

  test('is left alone once they agreed', async () => {
    const minor = await minorOf('submitted');
    await putGuardianConsent(world, minor, true);
    expect((await ask(director, [minor])).people[0]?.left).toBe('nothing');
  });

  test('is left out when the links are used up', async () => {
    const minor = await minorOf('submitted');
    await adminRows(
      world,
      `insert into guardian_consent_request (application_id, created_by, token_hash, locale, created_at, superseded_at)
       select $1::uuid, $2, sha256(convert_to($1::text || n, 'UTF8')), 'en', now() - n * interval '3 days', now()
         from generate_series(1, 10) n`,
      [minor.id, minor.person],
    );
    expect((await ask(director, [minor])).people[0]?.left).toBe('limit');
    expect(await send(director, minor)).toMatchObject({ left: 'limit' });
  });

  test('of somebody accepted is named in that person’s own email', async () => {
    // Accepted on a consent, whose rows then went: the season moved and the parent has to be asked anew.
    const minor = await minorOf('submitted');
    await putGuardianConsent(world, minor, true);
    await forceStatus(world, minor.id, 'accepted');
    await asAdminUnder(world, { system: 'retention' }, (client) =>
      client.query(`delete from consent where application_id = $1`, [minor.id]),
    );
    const [only] = (await ask(director, [minor])).people;
    expect(only).toMatchObject({
      recipient: 'person',
      things: ['contribution', 'travel', 'rules', 'guardian'],
    });
    await send(director, minor);
    const [message] = await queued('trip.reminder');
    expect(message?.text).toContain('ask a parent or guardian for their agreement');
  });

  test('of somebody accepted who has said no since is not named to that person', async () => {
    const minor = await minorOf('submitted');
    await putGuardianConsent(world, minor, true);
    await forceStatus(world, minor.id, 'accepted');
    await putGuardianConsent(world, minor, false);
    expect((await ask(director, [minor])).people[0]?.things).toEqual([
      'contribution',
      'travel',
      'rules',
    ]);
  });

  test('a reminder is given back under the parent’s context alone', async () => {
    const minor = await minorOf('submitted');
    const claim = claimOf(await send(director, minor));
    const give = (client: Client) =>
      client.query('select reminder_give_back($1)', [claim.reminder]);
    const refusal = await databaseRefusalOf(asStaff(world, director, 'campaigns.send', give));
    expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
    // And a reminder of the applicant's own is never given back.
    const applicant = await accepted();
    await send(director, applicant);
    const { id } = await adminRow<{ id: string }>(
      world,
      `select id::text as id from reminder where application_id = $1`,
      [applicant.id],
    );
    await asApp(world, { system: 'guardian-consent' }, (client) =>
      client.query('select reminder_give_back($1)', [id]),
    );
    expect(await reminders(applicant)).toHaveLength(1);
  });
});

describe('6. the last reminder, for the screens', () => {
  const last = (by: string, of: Seeded, permission: PermissionKey) =>
    asStaff(world, by, permission, (client) => lastReminders(client, [of.id]));

  test('says the day, whom and of what, and the latest one', async () => {
    const applicant = await accepted();
    await send(director, applicant);
    await aDayLater(applicant);
    await readRules(applicant);
    await send(director, applicant);
    const [read, ...more] = await last(director, applicant, 'applications.read');
    expect(more).toEqual([]);
    expect(read).toMatchObject({
      application: applicant.id,
      recipient: 'person',
      things: ['contribution', 'travel'],
    });
    expect(Date.now() - (read?.at.getTime() ?? 0)).toBeLessThan(600_000);
  });

  test('hides the contribution from whoever may not read it, and all else from contributions', async () => {
    const applicant = await accepted();
    await send(director, applicant);
    expect((await last(regional, applicant, 'applications.read'))[0]?.things).toEqual([
      'travel',
      'rules',
    ]);
    expect((await last(treasurer, applicant, 'applications.read_contribution'))[0]?.things).toEqual(
      ['contribution'],
    );
    const elsewhere = await accepted({ country: COUNTRY.regionB });
    await send(director, elsewhere);
    expect(await last(regional, elsewhere, 'applications.read')).toEqual([]);
  });

  test('a reminder of the contribution alone is not there for whoever may not read it, nor the day it hides', async () => {
    const applicant = await accepted();
    await send(director, applicant);
    await aDayLater(applicant);
    await giveTravel(applicant);
    await readRules(applicant);
    await send(director, applicant);
    // An empty list would say what it leaves out: the contribution is all that could have been in it.
    const [read, ...more] = await last(regional, applicant, 'applications.read');
    expect(more).toEqual([]);
    expect(read?.things).toEqual(['travel', 'rules']);
    expect(Date.now() - (read?.at.getTime() ?? 0)).toBeGreaterThan(80_000_000);
    const owes = await accepted();
    await giveTravel(owes);
    await readRules(owes);
    await send(director, owes);
    expect(await last(regional, owes, 'applications.read')).toEqual([]);
    expect(await last(director, owes, 'applications.read')).toHaveLength(1);
  });

  test('contributions hear nothing of a reminder about something else', async () => {
    const applicant = await accepted();
    await settle(applicant, 'paid');
    await send(director, applicant);
    expect(await last(treasurer, applicant, 'contributions.set')).toEqual([]);
  });
});

describe('7. with the person’s other records', () => {
  test('goes with the application, and is among the rows of the person', async () => {
    const applicant = await accepted();
    await send(director, applicant);
    const rows = await adminRows<{ entity: string; item: Record<string, unknown> }>(
      world,
      `select entity, item from lifecycle_rows($1) where entity = 'reminder'`,
      [applicant.person],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.item).toMatchObject({ application_id: applicant.id, recipient: 'person' });
    await asAdminUnder(world, { system: 'retention' }, (client) =>
      client.query(`delete from application where id = $1`, [applicant.id]),
    );
    expect(await reminders(applicant)).toEqual([]);
  });
});

describe('8. what is tried against it', () => {
  /** Moves the hour of the decision back, as if so many seconds had gone by since. */
  async function decidedBefore(of: Seeded, seconds: number): Promise<void> {
    await adminRows(
      world,
      `update application_undo set decided_at = decided_at - $2 * interval '1 second' where application_id = $1`,
      [of.id, seconds],
    );
  }

  async function accept(of: Seeded): Promise<void> {
    const { version } = await adminRow<{ version: number }>(
      world,
      `select version from application where id = $1`,
      [of.id],
    );
    await asStaff(world, director, 'applications.decide', (client) =>
      changeStatus(client, {
        application: of.id,
        to: 'accepted',
        expected: version,
        email: true,
        settings: sendSettings(),
      }),
    );
  }

  test('somebody accepted a moment ago hears of it from no reminder while the answer can be taken back', async () => {
    const applicant = await seedApplication(world, { season, status: 'in_review' });
    await accept(applicant);
    expect((await ask(director, [applicant])).people[0]?.left).toBe('accepted_now');
    expect(await send(regional, applicant)).toMatchObject({ left: 'accepted_now' });
    await decidedBefore(applicant, 29);
    expect(await send(director, applicant)).toMatchObject({ left: 'accepted_now' });
    expect(await queued('trip.reminder')).toEqual([]);
    expect(await reminders(applicant)).toEqual([]);

    // The half minute of `undo_time`, and the five seconds more.
    await decidedBefore(applicant, 7);
    expect(await send(director, applicant)).toEqual({ left: null, guardian: null });
  });

  test('a coordinator of another season reaches nobody of this one, and their own season whole', async () => {
    const other = await seasonIn(world, 'preparation', 'Other Season');
    await setCost(100_00, other);
    const coordinator = await seedStaff(world, [{ role: 'coordinator', season: other.id }]);
    const here = await accepted();
    const minor = await minorOf('submitted');
    const theirs = await seedApplication(world, { season: other, status: 'accepted' });
    const asked = await ask(coordinator, [here, minor, theirs]);
    expect(asked.people.map((each) => [each.left, each.givenName, each.things])).toEqual([
      ['not_found', '', []],
      ['not_found', '', []],
      [null, 'Ana', ['contribution', 'travel', 'rules']],
    ]);
    expect(await send(coordinator, here)).toMatchObject({ left: 'not_found', remindedAt: null });
    expect(await send(coordinator, minor)).toMatchObject({ left: 'not_found', remindedAt: null });
    expect(await reminders(here)).toEqual([]);
    expect(await reminders(minor)).toEqual([]);
    await send(director, here);
    expect(
      await asStaff(world, coordinator, 'applications.read', (client) =>
        lastReminders(client, [here.id]),
      ),
    ).toEqual([]);
  });

  test('a role of the role editor that reads contributions of a region names them there, and nowhere else', async () => {
    await adminRows(
      world,
      `insert into role (key, name, system, automatic, staff)
       values ('region_helper', 'Region helper', false, false, true)`,
      [],
    );
    await adminRows(
      world,
      `insert into role_scope (role, scope_type) values ('region_helper', 'region')`,
      [],
    );
    await adminRows(
      world,
      `insert into role_permission (role, permission)
       values ('region_helper', 'campaigns.send'), ('region_helper', 'applications.read_contribution')`,
      [],
    );
    const helper = await seedStaff(world, [
      { role: 'region_helper' as RoleKey, region: places.regionA },
    ]);
    const here = await accepted();
    const elsewhere = await accepted({ country: COUNTRY.regionB });
    const asked = await ask(helper, [here, elsewhere]);
    expect(asked.people.map((each) => [each.left, each.things])).toEqual([
      [null, ['contribution', 'travel', 'rules']],
      ['not_found', []],
    ]);
    // Read in another region than the one they write to, it is not theirs to name.
    const split = await seedStaff(world, [
      { role: 'regional_coordinator', region: places.regionA },
      { role: 'region_helper' as RoleKey, region: places.regionB },
    ]);
    expect((await ask(split, [here])).people[0]?.things).toEqual(['travel', 'rules']);
  });

  test('a question that is no longer true sends nothing: the application was reopened, or withdrawn', async () => {
    for (const status of ['in_review', 'withdrawn'] as const) {
      const applicant = await accepted();
      expect((await ask(director, [applicant])).people[0]?.left).toBeNull();
      await forceStatus(world, applicant.id, status);
      expect(await send(director, applicant), status).toMatchObject({ left: 'nothing' });
    }
    expect(await queued('trip.reminder')).toEqual([]);
  });

  test('a switched off reminder is respected under contributions.set too', async () => {
    const applicant = await accepted();
    await asApp(world, own(applicant.person), (client) =>
      setReminders(client, applicant.person, false),
    );
    expect(await send(treasurer, applicant, 'contributions.set')).toMatchObject({ left: 'muted' });
  });

  test('two presses for one parent give one link, and the first link ends with it', async () => {
    const minor = await minorOf('submitted');
    const both = await Promise.all([send(director, minor), send(regional, minor)]);
    expect(both.filter((each) => each.left === null)).toHaveLength(1);
    expect(both.filter((each) => each.left === 'today')).toHaveLength(1);
    expect(await reminders(minor)).toHaveLength(1);
  });

  test('a press while the applicant asks the parent waits for them, and finds the parent asked', async () => {
    const minor = await minorOf('submitted');
    let pressed: Promise<SentReminder> | undefined;
    await asApp(world, { system: 'guardian-consent' }, async (client) => {
      await requestGuardianConsent(client, world.ring, {
        person: minor.person,
        application: minor.id,
        settings: sendSettings(),
      });
      pressed = send(director, minor);
      await new Promise((done) => setTimeout(done, 1500));
    });
    expect(await pressed).toMatchObject({ left: 'today', recipient: 'guardian' });
    expect(await queued('guardian.consent_request')).toHaveLength(1);
  });
});
