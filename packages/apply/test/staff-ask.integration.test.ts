/**
 * What a change of status would do, read before it is made (docs/slices/P1-13.md, decision 28; staff/ask.ts):
 * the reason each application would be left with is the one `changeStatus` refuses it for, the email shown is
 * the one the change then queues, and the read changes nothing but the record of itself.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Asked, askStatus } from '../src/staff/ask.ts';
import { changeStatus } from '../src/staff/decide.ts';
import { insertRow, NOBODY, type Row, type RowsSeason, seedRowsSeason } from './staff-rows.ts';
import { asStaff, seedStaff, type Status, staffErrorOf } from './staff-support.ts';
import {
  adminRow,
  LONG_TIMEOUT,
  makeWorld,
  seedPerson,
  sendSettings,
  type World,
} from './support.ts';

type Sent = Exclude<Status, 'draft'>;

let world: World;
let season: RowsSeason;
let otherSeason: RowsSeason;
let archived: RowsSeason;
let coordinator: string;

beforeAll(async () => {
  world = await makeWorld();
  season = await seedRowsSeason(world, { name: 'Example Summer' });
  otherSeason = await seedRowsSeason(world, { name: 'Example Autumn' });
  archived = await seedRowsSeason(world, { name: 'Example Past', state: 'archived' });
  coordinator = await seedStaff(world, [
    { role: 'coordinator', season: season.id },
    { role: 'coordinator', season: archived.id },
  ]);
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

function ask(rows: readonly { id: string; version: number }[], to: Sent): Promise<Asked> {
  return asStaff(world, coordinator, 'applications.decide', (client) =>
    askStatus(client, {
      rows: rows.map((row) => ({ id: row.id, expected: row.version })),
      to,
      settings: sendSettings(),
    }),
  );
}

function change(row: { id: string; version: number }, to: Sent, email: boolean): Promise<void> {
  return asStaff(world, coordinator, 'applications.decide', (client) =>
    changeStatus(client, {
      application: row.id,
      to,
      expected: row.version,
      email,
      settings: sendSettings(),
    }),
  );
}

describe('28. askStatus', () => {
  test(
    'names the people in the order given, with who has no verified address',
    async () => {
      const first = await insertRow(world, {
        season,
        givenName: 'Elena',
        familyName: 'Example',
      });
      const second = await insertRow(world, {
        season,
        givenName: 'Pavel',
        familyName: 'Sample',
        verified: false,
      });
      const asked = await ask([second, first], 'declined');
      expect(asked.people).toEqual([
        {
          id: second.id,
          givenName: 'Pavel',
          familyName: 'Sample',
          reason: null,
          reachable: false,
          accepted: false,
        },
        {
          id: first.id,
          givenName: 'Elena',
          familyName: 'Example',
          reason: null,
          reachable: true,
          accepted: false,
        },
      ]);
      expect(asked.message?.application).toBe(first.id);
      // Whoever is accepted now loses their team by another status, which the question says.
      const accepted = await insertRow(world, { season, status: 'accepted' });
      const [leaving] = (await ask([accepted], 'withdrawn')).people;
      expect(leaving).toMatchObject({ reason: null, accepted: true });
    },
    LONG_TIMEOUT,
  );

  test(
    'gives each one that would be left the reason changeStatus refuses it for',
    async () => {
      const own = await insertRow(world, { season, person: coordinator });
      const moved = await insertRow(world, { season });
      const past = await insertRow(world, { season: archived });
      const declined = await insertRow(world, { season, status: 'declined' });
      const minor = await insertRow(world, { season, birthDate: '2014-01-01' });
      const elsewhere = await insertRow(world, { season: otherSeason, givenName: 'Quorvalin' });
      const rows: { id: string; version: number }[] = [
        own,
        { id: moved.id, version: moved.version + 1 },
        past,
        declined,
        minor,
        elsewhere,
        { id: NOBODY, version: 1 },
      ];
      const asked = await ask(rows, 'accepted');
      for (const [index, row] of rows.entries()) {
        const refused = await staffErrorOf(change(row, 'accepted', false));
        expect(asked.people[index]?.reason, String(index)).toBe(refused.reason);
      }
      expect(asked.people.map((person) => person.reason)).toEqual([
        'own',
        'stale',
        'archived',
        'move',
        'consent',
        'not_found',
        'not_found',
      ]);
      // Out of reach, not even the name is given.
      expect(JSON.stringify(asked)).not.toContain('Quorvalin');
      expect(asked.message).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test.each([
    ['declined', 'ro'],
    ['withdrawn', 'es'],
    ['accepted', 'en'],
  ] as const)(
    'the email of %s it shows is the one the change queues, in the language of the person (%s)',
    async (to, locale) => {
      const row: Row = await insertRow(world, { season, givenName: 'Elena', locale });
      const { message } = await ask([row], to);
      await change(row, to, true);
      const queued = await adminRow<{ subject: string; text: string; locale: string }>(
        world,
        `select subject, body_text as text, locale from email_outbox where recipient = $1`,
        [row.email],
      );
      expect(message).toEqual({
        application: row.id,
        locale: queued.locale,
        subject: queued.subject,
        text: queued.text,
      });
      expect(queued.locale).toBe(locale);
    },
    LONG_TIMEOUT,
  );

  test(
    'writes the record of the read and nothing else',
    async () => {
      const person = await seedPerson(world, { givenName: 'Stored' });
      const row = await insertRow(world, { season, person });
      const state = () =>
        adminRow<Record<string, unknown>>(
          world,
          `select (select row_to_json(a)::text from application a where a.id = $1) as row,
                  (select count(*)::int from application_event where application_id = $1) as events,
                  (select count(*)::int from email_outbox) as messages,
                  (select count(*)::int from audit_event) as audits`,
          [row.id],
        );
      const reads = () =>
        adminRow<{ n: number }>(
          world,
          `select count(*)::int as n from data_access_event
            where actor_person = $1 and subject = 'application' and filter ->> 'asked' = 'withdrawn'`,
          [coordinator],
        );
      const before = await state();
      const { n } = await reads();
      await ask([row], 'withdrawn');
      expect(await state()).toEqual(before);
      expect((await reads()).n).toBe(n + 1);
    },
    LONG_TIMEOUT,
  );
});
