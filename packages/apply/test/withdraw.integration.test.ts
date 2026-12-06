/**
 * Acceptance test 22 of docs/slices/P1-12.md (decision 24): `withdrawApplication`, in the person's own
 * context, from `submitted`, `in_review`, `waitlisted` and `accepted`: the status `withdrawn` with its time,
 * an event, an audit entry and `application.withdrawn` queued, in one transaction; never from `draft`,
 * `declined` or `withdrawn`. The Applicant role stays.
 *
 * The applications are put in and moved through the superuser, with no context: the moves staff make
 * belong to P1-13, and the guard allows them there.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withdrawApplication } from '../src/application.ts';
import {
  LONG_TIMEOUT,
  type World,
  adminCount,
  adminRow,
  adminRows,
  applyErrorOf,
  asAdmin,
  asOwner,
  insertApplication,
  makeWorld,
  markSubmitted,
  newAddress,
  openSeason,
  seedPerson,
  sendSettings,
  versionOf,
  yearsBefore,
} from './support.ts';

let world: World;
let season: { id: string; startsOn: string; definition: string };

beforeAll(async () => {
  world = await makeWorld();
  season = await openSeason(world);
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

type Status =
  'draft' | 'submitted' | 'in_review' | 'waitlisted' | 'accepted' | 'declined' | 'withdrawn';

/** The moves through the superuser that bring a sent application to each status. */
const PATH: Record<Status, Status[]> = {
  draft: [],
  submitted: [],
  in_review: ['in_review'],
  waitlisted: ['waitlisted'],
  accepted: ['accepted'],
  declined: ['declined'],
  withdrawn: ['withdrawn'],
};

interface Placed {
  id: string;
  person: string;
  email: string;
}

/** An adult's application in `status`, of a person with a verified address. */
async function placed(status: Status): Promise<Placed> {
  const email = newAddress('applicant');
  const person = await seedPerson(world, { email, verified: true, locale: 'en' });
  const birthDate = await yearsBefore(world, season.startsOn, 30);
  const id = await insertApplication(world, {
    season: season.id,
    person,
    definition: season.definition,
    core: { givenName: 'Ana', familyName: 'Example', birthDate },
  });
  if (status !== 'draft') await markSubmitted(world, id);
  for (const next of PATH[status]) {
    await asAdmin(world, async (client) => {
      const result = await client.query(
        `update application
            set status = $2, version = version + 1, withdrawn_at = case when $2 = 'withdrawn' then now() end
          where id = $1`,
        [id, next],
      );
      expect(result.rowCount).toBe(1);
    });
  }
  return { id, person, email };
}

async function withdraw(target: Placed): Promise<void> {
  const version = await versionOf(world, target.id);
  await asOwner(world, target.person, (client) =>
    withdrawApplication(client, {
      person: target.person,
      application: target.id,
      version,
      settings: sendSettings(),
    }),
  );
}

interface Recorded extends Record<string, unknown> {
  status: string;
  withdrawn: boolean;
  events: number;
  audits: number;
  messages: number;
}

/** What a withdrawal writes, read by the superuser. */
function recorded(target: Placed): Promise<Recorded> {
  return adminRow<Recorded>(
    world,
    `select a.status, a.withdrawn_at is not null as withdrawn,
            (select count(*)::int from application_event e
              where e.application_id = a.id and e.kind = 'withdrawn') as events,
            (select count(*)::int from audit_event x
              where x.entity = 'application' and x.entity_id = a.id::text and x.action like 'application.withdraw%') as audits,
            (select count(*)::int from email_outbox o
              where o.kind = 'application.withdrawn' and o.recipient = $2) as messages
       from application a where a.id = $1`,
    [target.id, target.email],
  );
}

describe('test 22: withdrawApplication', () => {
  test.each(['submitted', 'in_review', 'waitlisted', 'accepted'] as const)(
    'from %s: withdrawn with its time, one event, one audit entry and the queued email',
    async (status) => {
      const target = await placed(status);
      expect(await recorded(target)).toEqual({
        status,
        withdrawn: false,
        events: 0,
        audits: 0,
        messages: 0,
      });

      await withdraw(target);

      expect(await recorded(target)).toEqual({
        status: 'withdrawn',
        withdrawn: true,
        events: 1,
        audits: 1,
        messages: 1,
      });
      const event = await adminRow<{ actor_person: string }>(
        world,
        `select actor_person from application_event
          where application_id = $1 and kind = 'withdrawn'`,
        [target.id],
      );
      expect(event.actor_person).toBe(target.person);
      const audit = await adminRows<{ actor_person: string | null; fields: string[] }>(
        world,
        `select actor_person, fields from audit_event
          where entity = 'application' and entity_id = $1 and action like 'application.withdraw%'`,
        [target.id],
      );
      expect(audit.map((row) => row.actor_person)).toEqual([target.person]);
      const message = await adminRow<{
        locale: string;
        state: string;
        queued_by_person: string | null;
      }>(
        world,
        `select locale, state, queued_by_person from email_outbox where kind = 'application.withdrawn' and recipient = $1`,
        [target.email],
      );
      expect(message).toEqual({ locale: 'en', state: 'queued', queued_by_person: target.person });

      // The Applicant role stays: the rules and the checklists remain the applicant's.
      expect(
        await adminCount(
          world,
          `select count(*) as n from role_assignment
            where person_id = $1 and role = 'applicant' and scope_type = 'season' and season_id = $2
              and active and revoked_at is null`,
          [target.person, season.id],
        ),
      ).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test.each(['draft', 'declined', 'withdrawn'] as const)(
    'not from %s: refused, and nothing written',
    async (status) => {
      const target = await placed(status);
      const before = await recorded(target);
      const version = await versionOf(world, target.id);

      const error = await applyErrorOf(
        asOwner(world, target.person, (client) =>
          withdrawApplication(client, {
            person: target.person,
            application: target.id,
            version,
            settings: sendSettings(),
          }),
        ),
      );

      expect(['not-editable', 'already']).toContain(error.code);
      if (status !== 'withdrawn') expect(error.code).toBe('not-editable');
      expect(await recorded(target)).toEqual(before);
      expect(await versionOf(world, target.id)).toBe(version);
    },
    LONG_TIMEOUT,
  );

  test(
    "another person's own context cannot withdraw the application",
    async () => {
      const target = await placed('submitted');
      const stranger = await seedPerson(world);
      const version = await versionOf(world, target.id);

      await applyErrorOf(
        asOwner(world, stranger, (client) =>
          withdrawApplication(client, {
            person: stranger,
            application: target.id,
            version,
            settings: sendSettings(),
          }),
        ),
      );

      expect(await recorded(target)).toMatchObject({
        status: 'submitted',
        withdrawn: false,
        events: 0,
        messages: 0,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'a stale version is refused and the application stays sent',
    async () => {
      const target = await placed('submitted');
      const version = await versionOf(world, target.id);

      const error = await applyErrorOf(
        asOwner(world, target.person, (client) =>
          withdrawApplication(client, {
            person: target.person,
            application: target.id,
            version: version - 1,
            settings: sendSettings(),
          }),
        ),
      );

      expect(error.code).toBe('stale');
      expect(await recorded(target)).toMatchObject({
        status: 'submitted',
        withdrawn: false,
        events: 0,
      });
    },
    LONG_TIMEOUT,
  );
});
