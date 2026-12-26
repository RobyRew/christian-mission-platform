/**
 * Acceptance tests 16 to 18 and 21 of docs/slices/P1-13.md (decisions 5, 8, 11 to 13 and 20): nobody decides
 * their own application, a minor is not accepted without a guardian's consent, the Missionary role comes
 * with an acceptance and goes with it, and staff's record of a consent given by phone or on paper.
 *
 * Beside the functions, bare statements ask the policies (as `app_rw`) and the triggers (as the superuser
 * inside a context, whom row security does not hold).
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { authorize } from '../../core/src/access/authorize.ts';
import { withdrawApplication } from '../src/application.ts';
import { recordGuardianConsent } from '../src/guardian.ts';
import { changeStatus } from '../src/staff/decide.ts';
import { addDocument, removeDocument } from '../src/staff/documents.ts';
import { listNotes, writeNote } from '../src/staff/notes.ts';
import {
  type Seeded,
  type StaffSeason,
  type Status,
  actorNow,
  asAdminUnder,
  asStaff,
  auditDuring,
  contextOf,
  forceStatus,
  grantRole,
  insertNote,
  moveFirstDay,
  putGuardianConsent,
  seasonIn,
  seedApplication,
  seedAsset,
  seedDocument,
  seedStaff,
  staffErrorOf,
  stateOf,
  textOf,
} from './staff-support.ts';
import {
  CHECK_VIOLATION,
  INSUFFICIENT_PRIVILEGE,
  LONG_TIMEOUT,
  type World,
  adminCount,
  adminRow,
  adminRows,
  asAdmin,
  asApp,
  asOwner,
  databaseRefusalOf,
  everythingIn,
  makeWorld,
  own,
  plainValuesInDatabase,
  rejectionOf,
  sendSettings,
  versionOf,
  yearsBefore,
} from './support.ts';

let world: World;
let season: StaffSeason;
let coordinator: string;
let director: string;

beforeAll(async () => {
  world = await makeWorld();
  season = await seasonIn(world, 'registration_open');
  coordinator = await seedStaff(world, [{ role: 'coordinator', season: season.id }]);
  director = await seedStaff(world, [{ role: 'director' }]);
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

/** A change of status by the function, at the version the row has now, with no email. */
async function change(person: string, application: string, to: Status): Promise<void> {
  if (to === 'draft' || to === 'submitted') throw new Error('not a move of staff');
  const expected = await versionOf(world, application);
  await asStaff(world, person, 'applications.decide', (client) =>
    changeStatus(client, { application, to, expected, email: false, settings: sendSettings() }),
  );
}

/** The bare statement of a change, as anyone could write it past the function. */
const BARE_MOVE = `update application
    set status = $2, version = version + 1, withdrawn_at = case when $2 = 'withdrawn' then now() end
  where id = $1`;

const countOf = (table: string, application: string): Promise<number> =>
  adminCount(world, `select count(*) as n from ${table} where application_id = $1`, [application]);

/** The counts of everything a decision, a consent, a file or a note would add to an application. */
async function writtenOf(application: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of [
    'application_event',
    'consent',
    'application_guardian',
    'document',
    'application_note',
  ]) {
    counts[table] = await countOf(table, application);
  }
  return counts;
}

const ALL_GIVEN = { processing: true, rules: true, photo: false, chat: true } as const;

type ConsentInput = Parameters<typeof recordGuardianConsent>[2];

/** A consent recorded by a staff member at the version the row has now, with what a test says otherwise. */
async function record(
  person: string,
  application: string,
  other: Partial<ConsentInput> & { document?: string } = {},
): Promise<void> {
  const input: ConsentInput = {
    application,
    answers: ALL_GIVEN,
    method: 'phone',
    note: 'Invented: spoken to on the phone on Tuesday',
    expected: await versionOf(world, application),
    ...other,
  };
  await asStaff(world, person, 'applications.record_consent', (client) =>
    recordGuardianConsent(client, world.ring, input),
  );
}

/** What an error is called by, whichever of the two kinds of refusal it is. */
function nameOf(error: unknown): unknown {
  const fields = error as { reason?: unknown; code?: unknown };
  return fields.reason ?? fields.code;
}

describe("16: one's own application", () => {
  let mine: Seeded;
  let person: string;

  beforeAll(async () => {
    // A Coordinator of the season who is 16 on its first day, so that a consent could be recorded at all.
    person = await seedStaff(world, [{ role: 'coordinator', season: season.id }]);
    mine = await seedApplication(world, { season, person, years: 16 });
    await putGuardianConsent(world, mine, true);
  });

  const MOVES: [Status, Status][] = [
    ['submitted', 'in_review'],
    ['submitted', 'accepted'],
    ['submitted', 'waitlisted'],
    ['submitted', 'declined'],
    ['submitted', 'withdrawn'],
    ['declined', 'in_review'],
    ['withdrawn', 'in_review'],
    ['accepted', 'in_review'],
    ['accepted', 'withdrawn'],
  ];

  test.each(MOVES)(
    'a Coordinator does not move their own from %s to %s, by the function or a bare update',
    async (from, to) => {
      const self = await seedStaff(world, [{ role: 'coordinator', season: season.id }]);
      const application = await seedApplication(world, { season, person: self, status: from });
      const before = await stateOf(world, application.id);
      const audit = await auditDuring(world, async () => {
        const error = await staffErrorOf(change(self, application.id, to));
        expect(error.reason).toBe('own');

        // The policy: the context of a decision reaches no row to update.
        const reached = await asStaff(world, self, 'applications.decide', (client) =>
          client.query(BARE_MOVE, [application.id, to]),
        );
        expect(reached.rowCount).toBe(0);

        // The trigger: past row security, in the same context.
        const context = contextOf(await actorNow(world, self), 'applications.decide');
        const refusal = await databaseRefusalOf(
          asAdminUnder(world, context, (client) => client.query(BARE_MOVE, [application.id, to])),
        );
        expect(refusal).toMatchObject({ code: CHECK_VIOLATION, constraint: 'application_guard' });
      });
      expect(audit).toEqual([]);
      expect(await stateOf(world, application.id)).toEqual(before);
      expect(await countOf('application_event', application.id)).toBe(0);

      // The control: a colleague with the same role makes the move.
      await change(coordinator, application.id, to);
      expect((await stateOf(world, application.id)).status).toBe(to);
    },
  );

  test('nor does a Director or a System Admin theirs', async () => {
    for (const role of ['director', 'system_admin'] as const) {
      const self = await seedStaff(world, [{ role }]);
      const application = await seedApplication(world, { season, person: self });
      for (const to of ['accepted', 'withdrawn'] as const) {
        expect((await staffErrorOf(change(self, application.id, to))).reason).toBe('own');
      }
      expect((await stateOf(world, application.id)).status).toBe('submitted');
    }
  });

  test("a guardian's consent is not recorded on it, by the function or by bare inserts", async () => {
    const before = await writtenOf(mine.id);
    await rejectionOf(record(person, mine.id));
    expect(await writtenOf(mine.id)).toEqual(before);

    const inserts: [string, unknown[]][] = [
      [
        `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by, recorded_by)
         values ($1, $2, 'guardian_rules', 'text:consent.guardian_rules@0123456789abcdef', 'en', true,
                 'guardian', public.ctx_person())`,
        [person, mine.id],
      ],
      [
        `insert into application_event (application_id, kind) values ($1, 'guardian_recorded')`,
        [mine.id],
      ],
      [
        `insert into application_guardian (id, application_id, part, key_id, sealed, complete)
         values (gen_random_uuid(), $1, 'evidence', $2, '\\x00', true)`,
        [mine.id, world.ring.active('guardian').id],
      ],
    ];
    for (const [text, values] of inserts) {
      const refusal = await databaseRefusalOf(
        asStaff(world, person, 'applications.record_consent', (client) =>
          client.query(text, values),
        ),
      );
      expect(refusal.code, text).toBe(INSUFFICIENT_PRIVILEGE);
      expect(refusal.text).toContain('row-level security');
    }
    expect(await writtenOf(mine.id)).toEqual(before);

    // The control: a colleague records one.
    await record(coordinator, mine.id);
    expect(await countOf('consent', mine.id)).toBe((before['consent'] ?? 0) + 4);
  });

  test('no file is added to it or removed from it, by the functions or by bare statements', async () => {
    const asset = await seedAsset(world, person);
    const theirs = await seedDocument(world, mine.id, director, { name: 'letter.pdf' });
    const before = await writtenOf(mine.id);
    const expected = await versionOf(world, mine.id);

    const added = await staffErrorOf(
      asStaff(world, person, 'applications.decide', (client) =>
        addDocument(client, { application: mine.id, asset, name: 'mine.pdf', expected }),
      ),
    );
    expect(added.reason).toBe('own');
    const removed = await staffErrorOf(
      asStaff(world, person, 'applications.decide', (client) =>
        removeDocument(client, { application: mine.id, document: theirs.id }),
      ),
    );
    expect(removed.reason).toBe('own');

    const refusal = await databaseRefusalOf(
      asStaff(world, person, 'applications.decide', (client) =>
        client.query(
          `insert into document (application_id, asset_id, uploaded_by, name) values ($1, $2, $3, 'mine.pdf')`,
          [mine.id, asset, person],
        ),
      ),
    );
    expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
    const deleted = await asStaff(world, person, 'applications.decide', (client) =>
      client.query('delete from document where id = $1', [theirs.id]),
    );
    expect(deleted.rowCount).toBe(0);
    const event = await databaseRefusalOf(
      asStaff(world, person, 'applications.decide', (client) =>
        client.query(
          `insert into application_event (application_id, kind) values ($1, 'document_added')`,
          [mine.id],
        ),
      ),
    );
    expect(event.code).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await writtenOf(mine.id)).toEqual(before);
  });

  test('a note of it is neither read nor written nor removed by its person', async () => {
    const id = await insertNote(world, mine.id, director, 'An invented note about the colleague');
    const answer = await asStaff(world, person, 'applications.notes', (client) =>
      listNotes(client, world.ring, mine.id),
    ).then(textOf, everythingIn);
    expect(answer).not.toContain('An invented note');
    expect(answer).not.toContain(id);

    const rows = await asStaff(world, person, 'applications.notes', (client) =>
      client.query('select id from application_note where application_id = $1', [mine.id]),
    );
    expect(rows.rowCount).toBe(0);
    const before = await countOf('application_note', mine.id);
    await rejectionOf(
      asStaff(world, person, 'applications.notes', (client) =>
        writeNote(client, world.ring, { application: mine.id, text: 'An invented note of mine' }),
      ),
    );
    const deleted = await asStaff(world, person, 'applications.notes', (client) =>
      client.query('delete from application_note where application_id = $1', [mine.id]),
    );
    expect(deleted.rowCount).toBe(0);
    expect(await countOf('application_note', mine.id)).toBe(before);
    // Neither does the function of the authors' names say that there is one.
    const authors = await asStaff(world, person, 'applications.notes', (client) =>
      client.query('select person from application_note_authors($1)', [mine.id]),
    );
    expect(authors.rowCount).toBe(0);
  });
});

describe('17: a minor', () => {
  test('is refused as `consent` without one in force, and nothing is written', async () => {
    const minor = await seedApplication(world, { season, years: 17 });
    const before = await stateOf(world, minor.id);
    for (const person of [coordinator, director]) {
      const error = await staffErrorOf(change(person, minor.id, 'accepted'));
      expect(error.reason).toBe('consent');
    }
    expect(await stateOf(world, minor.id)).toEqual(before);
    expect(await writtenOf(minor.id)).toMatchObject({ application_event: 0 });
    // Every other move is open to a minor's application: it is reviewed without the consent.
    await change(coordinator, minor.id, 'in_review');
    await change(coordinator, minor.id, 'waitlisted');
  });

  test('is refused by the trigger to every role: the two staff contexts, and a superuser with none', async () => {
    const minor = await seedApplication(world, { season, years: 17, status: 'in_review' });
    for (const person of [coordinator, director]) {
      const refusal = await databaseRefusalOf(
        asStaff(world, person, 'applications.decide', (client) =>
          client.query(BARE_MOVE, [minor.id, 'accepted']),
        ),
      );
      expect(refusal).toMatchObject({ code: CHECK_VIOLATION, constraint: 'application_guard' });
    }
    const refusal = await databaseRefusalOf(
      asAdmin(world, (client) => client.query(BARE_MOVE, [minor.id, 'accepted'])),
    );
    expect(refusal).toMatchObject({ code: CHECK_VIOLATION, constraint: 'application_guard' });
    expect((await stateOf(world, minor.id)).status).toBe('in_review');
  });

  test('is accepted after a consent recorded by staff, and not again once it was taken back', async () => {
    const minor = await seedApplication(world, { season, years: 17 });
    await record(coordinator, minor.id);
    await change(coordinator, minor.id, 'accepted');
    expect((await stateOf(world, minor.id)).status).toBe('accepted');

    // The guardian takes it back: the latest answers count, and the status stays as it was.
    await record(coordinator, minor.id, {
      answers: { processing: true, rules: false, photo: false, chat: false },
      method: 'paper',
    });
    expect((await stateOf(world, minor.id)).status).toBe('accepted');

    await change(coordinator, minor.id, 'in_review');
    expect((await staffErrorOf(change(coordinator, minor.id, 'accepted'))).reason).toBe('consent');
    expect((await stateOf(world, minor.id)).status).toBe('in_review');

    await record(coordinator, minor.id);
    await change(coordinator, minor.id, 'accepted');
    expect((await stateOf(world, minor.id)).status).toBe('accepted');
  });

  test('a first day moved after the sending counts at the decision, in both directions', async () => {
    const moved = await seasonIn(world, 'registration_open');
    const decider = await seedStaff(world, [{ role: 'coordinator', season: moved.id }]);
    // Eighteen on the first day itself, so an adult; seventeen on the day before it.
    const turning = await seedApplication(world, {
      season: moved,
      birthDate: await yearsBefore(world, moved.startsOn, 18),
    });
    const accepted = await seedApplication(world, {
      season: moved,
      birthDate: await yearsBefore(world, moved.startsOn, 18),
    });
    const minorOf = (id: string) =>
      adminRow<{ minor: boolean }>(world, 'select minor from application where id = $1', [id]);
    expect(await minorOf(turning.id)).toEqual({ minor: false });
    await change(decider, accepted.id, 'accepted');

    const { day } = await adminRow<{ day: string }>(world, 'select ($1::date - 1)::text as day', [
      moved.startsOn,
    ]);
    await moveFirstDay(world, moved.id, day, director);
    // The stored column still says what it said at the sending: the decision computes it again.
    expect(await minorOf(turning.id)).toEqual({ minor: false });
    expect((await staffErrorOf(change(decider, turning.id, 'accepted'))).reason).toBe('consent');
    const refusal = await databaseRefusalOf(
      asStaff(world, decider, 'applications.decide', (client) =>
        client.query(BARE_MOVE, [turning.id, 'accepted']),
      ),
    );
    expect(refusal).toMatchObject({ code: CHECK_VIOLATION, constraint: 'application_guard' });

    await moveFirstDay(world, moved.id, moved.startsOn, director);
    await change(decider, turning.id, 'accepted');
    expect((await stateOf(world, turning.id)).status).toBe('accepted');
  });
});

interface Assignment extends Record<string, unknown> {
  id: string;
  granted_by: string | null;
  active: boolean;
  revoked: boolean;
  revoked_by: string | null;
  ends_at: Date | null;
}

const missionary = (person: string, of: string): Promise<Assignment[]> =>
  adminRows<Assignment>(
    world,
    `select id::text as id, granted_by::text as granted_by, active, revoked_at is not null as revoked,
            revoked_by::text as revoked_by, ends_at
       from role_assignment
      where person_id = $1 and role = 'missionary' and scope_type = 'season' and season_id = $2
      order by created_at, id`,
    [person, of],
  );

const STANDING = {
  granted_by: null,
  active: true,
  revoked: false,
  revoked_by: null,
  ends_at: null,
};

const ofRoles = (rows: Awaited<ReturnType<typeof auditDuring>>) =>
  rows
    .filter((row) => row.entity === 'role_assignment')
    .map(({ action, entity_id, actor }) => ({ action, entity_id, actor }));

describe('18: the Missionary role', () => {
  test('comes with the acceptance, once, given by nobody, with one audit entry; not before', async () => {
    const application = await seedApplication(world, { season });
    await change(coordinator, application.id, 'in_review');
    await change(coordinator, application.id, 'waitlisted');
    expect(await missionary(application.person, season.id)).toEqual([]);

    const audit = await auditDuring(world, () => change(coordinator, application.id, 'accepted'));
    const rows = await missionary(application.person, season.id);
    expect(rows).toEqual([expect.objectContaining(STANDING)]);
    expect(ofRoles(audit)).toEqual([
      { action: 'role_assignment.grant', entity_id: rows[0]?.id, actor: coordinator },
    ]);
  });

  test('is not given a second time to someone who holds it', async () => {
    const application = await seedApplication(world, { season });
    const held = await grantRole(world, application.person, {
      role: 'missionary',
      season: season.id,
    });
    const audit = await auditDuring(world, () => change(coordinator, application.id, 'accepted'));

    expect((await missionary(application.person, season.id)).map((row) => row.id)).toEqual([held]);
    expect(ofRoles(audit)).toEqual([]);
  });

  test.each(['in_review', 'withdrawn'] as const)(
    'ends when staff move the application to %s, at that moment and by name',
    async (to) => {
      const application = await seedApplication(world, { season });
      await change(coordinator, application.id, 'accepted');
      const audit = await auditDuring(world, () => change(director, application.id, to));

      const rows = await missionary(application.person, season.id);
      expect(rows).toEqual([
        expect.objectContaining({ ...STANDING, revoked: true, revoked_by: director }),
      ]);
      expect(ofRoles(audit)).toEqual([
        { action: 'role_assignment.revoke', entity_id: rows[0]?.id, actor: director },
      ]);
      const moment = await adminRow<{ same: boolean }>(
        world,
        `select s.revoked_at = e.created_at as same
           from role_assignment s, application_event e
          where s.id = $1 and e.application_id = $2 and e.to_status = $3`,
        [rows[0]?.id, application.id, to],
      );
      expect(moment.same).toBe(true);
      // The Applicant role stays.
      expect(
        await adminCount(
          world,
          `select count(*) as n from role_assignment
            where person_id = $1 and role = 'applicant' and revoked_at is null`,
          [application.person],
        ),
      ).toBe(1);
    },
  );

  test('ends when the accepted person withdraws themselves, with their own name on it', async () => {
    const application = await seedApplication(world, { season });
    await change(coordinator, application.id, 'accepted');
    const version = await versionOf(world, application.id);
    const audit = await auditDuring(world, () =>
      asOwner(world, application.person, (client) =>
        withdrawApplication(client, {
          person: application.person,
          application: application.id,
          // Their form does not know of the acceptance yet.
          version: version - 1,
          settings: sendSettings(),
        }),
      ),
    );

    const rows = await missionary(application.person, season.id);
    expect(rows).toEqual([
      expect.objectContaining({ ...STANDING, revoked: true, revoked_by: application.person }),
    ]);
    expect(ofRoles(audit)).toEqual([
      { action: 'role_assignment.revoke', entity_id: rows[0]?.id, actor: application.person },
    ]);
  });

  test('accepted again, the person has a new assignment and the old one stays revoked', async () => {
    const application = await seedApplication(world, { season });
    await change(coordinator, application.id, 'accepted');
    await change(coordinator, application.id, 'in_review');
    await change(coordinator, application.id, 'accepted');

    const rows = await missionary(application.person, season.id);
    expect(rows.map((row) => row.revoked)).toEqual([true, false]);
    expect(rows[0]?.id).not.toBe(rows[1]?.id);
  });

  test("another season's role of the same person is left alone", async () => {
    const other = await seasonIn(world, 'registration_open');
    const application = await seedApplication(world, { season });
    await grantRole(world, application.person, { role: 'missionary', season: other.id });
    await change(coordinator, application.id, 'accepted');
    await change(coordinator, application.id, 'in_review');

    expect((await missionary(application.person, other.id)).map((row) => row.revoked)).toEqual([
      false,
    ]);
  });

  test('the actor has the portal of the season after the acceptance and not after the withdrawal', async () => {
    const application = await seedApplication(world, { season });
    const portal = async () =>
      authorize(await actorNow(world, application.person), 'portal.read', { season: season.id })
        .allowed;

    expect(await portal()).toBe(false);
    await change(coordinator, application.id, 'accepted');
    expect(await portal()).toBe(true);
    await change(coordinator, application.id, 'withdrawn');
    expect(await portal()).toBe(false);
  });

  const REVOKE = `update role_assignment set revoked_at = now(), revoked_by = public.ctx_person() where id = $1`;

  test('the person does not end their own while the application is accepted', async () => {
    const application = await seedApplication(world, { season });
    await change(coordinator, application.id, 'accepted');
    const [held] = await missionary(application.person, season.id);

    // As `app_rw` no policy reaches the row; past row security the trigger refuses it.
    const reached = await asOwner(world, application.person, (client) =>
      client.query(REVOKE, [held?.id]),
    );
    expect(reached.rowCount).toBe(0);
    const refusal = await databaseRefusalOf(
      asAdminUnder(world, own(application.person), (client) => client.query(REVOKE, [held?.id])),
    );
    expect(refusal).toMatchObject({ code: CHECK_VIOLATION, constraint: 'role_assignment_guard' });
    expect(await missionary(application.person, season.id)).toEqual([
      expect.objectContaining(STANDING),
    ]);
  });

  test('no other assignment of their own is ended by it, and only the revocation passes', async () => {
    const application = await seedApplication(world, { season });
    const applicant = await adminRow<{ id: string }>(
      world,
      `select id::text as id from role_assignment where person_id = $1 and role = 'applicant'`,
      [application.person],
    );
    const staffRole = await grantRole(world, application.person, {
      role: 'coordinator',
      season: season.id,
    });
    // A Missionary role of a season they never applied to, which no application of theirs explains.
    const elsewhere = await seasonIn(world, 'registration_open');
    const unexplained = await grantRole(world, application.person, {
      role: 'missionary',
      season: elsewhere.id,
    });
    const left = await grantRole(world, application.person, {
      role: 'missionary',
      season: season.id,
    });
    const mine = own(application.person);
    const asMine = (text: string, id: string) =>
      asAdminUnder(world, mine, (client) => client.query(text, [id]));

    for (const id of [applicant.id, staffRole, unexplained]) {
      expect(await databaseRefusalOf(asMine(REVOKE, id))).toMatchObject({
        code: CHECK_VIOLATION,
        constraint: 'role_assignment_guard',
      });
    }
    // Of the season's own Missionary role no end is written, alone or beside the revocation.
    for (const text of [
      `update role_assignment set ends_at = now() + interval '1 day' where id = $1`,
      `update role_assignment set revoked_at = now(), ends_at = now() + interval '1 day' where id = $1`,
    ]) {
      expect(await databaseRefusalOf(asMine(text, left))).toMatchObject({
        code: CHECK_VIOLATION,
        constraint: 'role_assignment_guard',
      });
    }
    // The one it lets through: the application of that season is not accepted.
    expect((await asMine(REVOKE, left)).rowCount).toBe(1);
  });

  test("a Coordinator neither gives the role by hand nor takes it from the owner's path", async () => {
    const application = await seedApplication(world, { season });
    const refusal = await databaseRefusalOf(
      asStaff(world, coordinator, 'applications.decide', (client) =>
        client.query(
          `insert into role_assignment (person_id, role, scope_type, season_id) values ($1, 'missionary', 'season', $2)`,
          [application.person, season.id],
        ),
      ),
    );
    expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await missionary(application.person, season.id)).toEqual([]);
  });
});

describe("21: staff's record of a guardian's consent", () => {
  interface Evidence extends Record<string, unknown> {
    n: string;
  }

  /** The consent is refused and leaves nothing: no answer, no evidence, no event, no audit entry. */
  async function refused(
    application: string,
    other: Parameters<typeof record>[2] = {},
    person = coordinator,
  ): Promise<unknown> {
    const before = await writtenOf(application);
    let error: unknown;
    const audit = await auditDuring(world, async () => {
      error = await rejectionOf(record(person, application, other));
    });
    expect(audit).toEqual([]);
    expect(await writtenOf(application)).toEqual(before);
    return error;
  }

  test('is stored with four answers, the evidence, the event and the audit entry: the control', async () => {
    const minor = await seedApplication(world, { season, years: 15 });
    const note = `Invented: spoken to on Tuesday ${randomUUID()}`;
    const audit = await auditDuring(world, () =>
      record(coordinator, minor.id, { note, method: 'paper', locale: 'ro' }),
    );

    const consents = await adminRows(
      world,
      `select kind, given, locale, recorded_by::text as recorded_by from consent
        where application_id = $1 order by kind`,
      [minor.id],
    );
    expect(consents).toEqual(
      [
        ['guardian_chat', true],
        ['guardian_photo', false],
        ['guardian_processing', true],
        ['guardian_rules', true],
      ].map(([kind, given]) => ({ kind, given, locale: 'ro', recorded_by: coordinator })),
    );
    const [evidence] = await adminRows<Evidence>(
      world,
      `select count(*) as n from application_guardian where application_id = $1 and part = 'evidence'`,
      [minor.id],
    );
    expect(Number(evidence?.n)).toBe(1);
    expect(audit).toEqual([
      expect.objectContaining({ action: 'application.guardian_consent', entity_id: minor.id }),
    ]);
    expect(await countOf('application_event', minor.id)).toBe(1);
    expect(await plainValuesInDatabase(world, [note])).toEqual([]);
  });

  test("is refused for an adult's application", async () => {
    await refused((await seedApplication(world, { season, years: 30 })).id);
  });

  test.each(['draft', 'withdrawn', 'declined'] as const)(
    'is refused for a minor whose application is %s',
    async (status) => {
      await refused((await seedApplication(world, { season, years: 15, status })).id);
    },
  );

  test.each(['submitted', 'in_review', 'waitlisted'] as const)(
    'is taken for a minor whose application is %s',
    async (status) => {
      const minor = await seedApplication(world, { season, years: 15, status });
      await record(coordinator, minor.id);
      expect(await countOf('consent', minor.id)).toBe(4);
    },
  );

  test("is refused on the recorder's own, and under a context that does not reach the season", async () => {
    const self = await seedStaff(world, [{ role: 'coordinator', season: season.id }]);
    const mine = await seedApplication(world, { season, person: self, years: 15 });
    await refused(mine.id, {}, self);

    const minor = await seedApplication(world, { season, years: 15 });
    const elsewhere = await seasonIn(world, 'registration_open');
    const other = await seedStaff(world, [{ role: 'coordinator', season: elsewhere.id }]);
    await refused(minor.id, {}, other);
    await refused(minor.id, {}, await seedStaff(world, [{ role: 'treasurer' }]));
  });

  test('is refused as `stale` at a version that moved on, and at one that never was', async () => {
    const minor = await seedApplication(world, { season, years: 15 });
    const version = await versionOf(world, minor.id);
    for (const expected of [version - 1, version + 1]) {
      expect(nameOf(await refused(minor.id, { expected }))).toBe('stale');
    }
    await record(coordinator, minor.id, { expected: version });
  });

  test('is refused as `invalid` with a note of 9 or 2,001 code points, or none', async () => {
    const minor = await seedApplication(world, { season, years: 15 });
    for (const note of ['123456789', '  12345678   ', 'z'.repeat(2001), '']) {
      const error = await refused(minor.id, { note });
      expect(nameOf(error)).toBe('invalid');
      expect(textOf(error)).toContain('note');
      if (note !== '') expect(everythingIn(error)).not.toContain(note);
    }
    // Counted in code points: 2,000 with one outside the first plane.
    await record(coordinator, minor.id, { note: '1234567890' });
    await record(coordinator, minor.id, { note: `${'z'.repeat(1999)}\u{1F54A}` });
  });

  test('is refused with any document: no file of a consent is kept', async () => {
    const minor = await seedApplication(world, { season, years: 15 });
    const asset = await seedAsset(world, coordinator);
    const file = await seedDocument(world, minor.id, coordinator, { name: 'form.pdf' });
    for (const document of [asset, file.id, randomUUID()]) {
      const error = await refused(minor.id, { document });
      expect(nameOf(error)).toBe('invalid');
      expect(textOf(error)).toContain('document');
    }
  });

  test('the policies by themselves take the same applications and no other', async () => {
    const adult = await seedApplication(world, { season, years: 30 });
    const takes = async (application: Seeded, person = coordinator) =>
      asStaff(world, person, 'applications.record_consent', async (client) => {
        const result = await client.query<{ takes: boolean }>(
          'select application_takes_consent($1) as takes',
          [application.id],
        );
        const seen = await client.query('select id from application where id = $1', [
          application.id,
        ]);
        return [result.rows[0]?.takes, seen.rowCount];
      });

    for (const status of ['submitted', 'in_review', 'waitlisted'] as const) {
      const minor = await seedApplication(world, { season, years: 15, status });
      expect(await takes(minor), status).toEqual([true, 1]);
    }
    const accepted = await seedApplication(world, { season, years: 15 });
    await putGuardianConsent(world, accepted, true);
    await forceStatus(world, accepted.id, 'accepted');
    expect(await takes(accepted)).toEqual([true, 1]);

    expect(await takes(adult)).toEqual([false, 0]);
    for (const status of ['draft', 'declined', 'withdrawn'] as const) {
      const minor = await seedApplication(world, { season, years: 15, status });
      expect(await takes(minor), status).toEqual([false, 0]);
    }

    const bare = await databaseRefusalOf(
      asApp(
        world,
        contextOf(await actorNow(world, coordinator), 'applications.record_consent'),
        (client) =>
          client.query(
            `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by, recorded_by)
             values ($1, $2, 'guardian_rules', 'text:consent.guardian_rules@0123456789abcdef', 'en', true,
                     'guardian', public.ctx_person())`,
            [adult.person, adult.id],
          ),
      ),
    );
    expect(bare.code).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('a context made for another permission records nothing', async () => {
    const minor = await seedApplication(world, { season, years: 15 });
    for (const permission of ['applications.read', 'applications.decide'] as const) {
      const expected = await versionOf(world, minor.id);
      await rejectionOf(
        asStaff(world, coordinator, permission, (client) =>
          recordGuardianConsent(client, world.ring, {
            application: minor.id,
            answers: ALL_GIVEN,
            method: 'phone',
            note: 'Invented: spoken to on the phone',
            expected,
          }),
        ),
      );
    }
    expect(await writtenOf(minor.id)).toMatchObject({ consent: 0, application_guardian: 0 });
  });
});
