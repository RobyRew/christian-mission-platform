/**
 * Acceptance tests 12 to 14 of docs/slices/P1-13.md (decisions 5 and 14 to 16): the five sensitive groups of
 * an application, whom each opens to, the written reason of a System Admin, and who is told of it.
 *
 * Every group is asked twice: through the functions of `src/staff/sensitive.ts` and `notes.ts`, and with a
 * bare statement on its table under `app_rw`, so that the policies answer by themselves.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { PermissionKey } from '../../core/src/access/catalogue.ts';
import { readGuardianDetails, readGuardianEvidence } from '../../db/src/c3/guardian.ts';
import { readNotes } from '../../db/src/c3/note.ts';
import { readPastor } from '../../db/src/c3/pastor.ts';
import type { Client } from '../../db/src/client.ts';
import type { Context } from '../../db/src/context.ts';
import { StaffError } from '../src/staff/errors.ts';
import { listNotes, writeNote } from '../src/staff/notes.ts';
import { giveReason, listReasons, liveReason } from '../src/staff/reason.ts';
import { readGuardianOf, readHealth, readPastorOf, readSensitive } from '../src/staff/sensitive.ts';
import {
  COUNTRY,
  type Marks,
  type Places,
  ROUTE_HOLDS,
  type Seeded,
  type StaffSeason,
  accessDuring,
  actorNow,
  asAdminUnder,
  asStaff,
  auditDuring,
  contextOf,
  grantRole,
  handMade,
  newMarks,
  seasonIn,
  seedApplication,
  seedRegions,
  seedStaff,
  sealGroups,
  staffErrorOf,
  textOf,
} from './staff-support.ts';
import {
  CHECK_VIOLATION,
  INSUFFICIENT_PRIVILEGE,
  LONG_TIMEOUT,
  SEALED_TABLES,
  type World,
  adminCount,
  adminRow,
  adminRows,
  asAdmin,
  asApp,
  asOwner,
  databaseRefusalOf,
  everythingIn,
  insertSealed,
  makeWorld,
  newAddress,
  own,
  plainValuesInDatabase,
  rejectionOf,
  seedPerson,
  sendSettings,
} from './support.ts';

interface Group {
  permission: PermissionKey;
  table: string;
  mark: keyof Marks;
  read(client: Client, id: string): Promise<unknown>;
}

type Kind = 'health' | 'sensitive' | 'guardian' | 'pastor' | 'notes';

const GROUPS: Readonly<Record<Kind, Group>> = {
  health: {
    permission: 'applications.read_medical',
    table: 'application_medical',
    mark: 'medical',
    read: (client, id) => readHealth(client, world.ring, id),
  },
  sensitive: {
    permission: 'applications.read_sensitive',
    table: 'application_sensitive_answer',
    mark: 'sensitive',
    read: (client, id) => readSensitive(client, world.ring, id),
  },
  guardian: {
    permission: 'applications.read_guardian',
    table: 'application_guardian',
    mark: 'guardian',
    read: (client, id) => readGuardianOf(client, world.ring, id),
  },
  pastor: {
    permission: 'applications.read_pastor',
    table: 'application_pastor',
    mark: 'pastor',
    read: (client, id) => readPastorOf(client, world.ring, id),
  },
  notes: {
    permission: 'applications.notes',
    table: 'application_note',
    mark: 'note',
    read: (client, id) => listNotes(client, world.ring, id),
  },
};

const KINDS = Object.keys(GROUPS) as Kind[];
/** The two groups their own person reads in every context, by the policies of 0021. */
const OWN_KINDS: ReadonlySet<Kind> = new Set<Kind>(['health', 'sensitive']);

let world: World;
let places: Places;
let seasonA: StaffSeason;
let seasonB: StaffSeason;
let archived: StaffSeason;
let director: string;
let coordinatorA: string;
let coordinatorB: string;
let regionalA: string;
let treasurer: string;
let systemAdmin: string;

/** The application of most tests, in season A and region A, with every group sealed. */
let target: Seeded & { marks: Marks };
let bare: Seeded;

beforeAll(async () => {
  world = await makeWorld();
  places = await seedRegions(world);
  seasonA = await seasonIn(world, 'registration_open');
  seasonB = await seasonIn(world, 'registration_open');
  archived = await seasonIn(world, 'archived');
  director = await seedStaff(world, [{ role: 'director' }], { givenName: 'Dorina' });
  coordinatorA = await seedStaff(world, [{ role: 'coordinator', season: seasonA.id }]);
  coordinatorB = await seedStaff(world, [{ role: 'coordinator', season: seasonB.id }]);
  regionalA = await seedStaff(world, [{ role: 'regional_coordinator', region: places.regionA }]);
  treasurer = await seedStaff(world, [{ role: 'treasurer' }]);
  systemAdmin = await seedStaff(world, [{ role: 'system_admin' }], { givenName: 'Sandu' });
  target = await withGroups({ season: seasonA, country: COUNTRY.regionA });
  bare = await seedApplication(world, { season: seasonA, country: COUNTRY.regionA });
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

/** An application with a row in each of the five tables; the note is the Director's. */
async function withGroups(
  options: Parameters<typeof seedApplication>[1],
): Promise<Seeded & { marks: Marks }> {
  const application = await seedApplication(world, options);
  const marks = newMarks();
  await sealGroups(world, application.id, marks);
  await asStaff(world, director, 'applications.notes', (client) =>
    writeNote(client, world.ring, { application: application.id, text: marks.note }),
  );
  return { ...application, marks };
}

/** What a group's reader gives a context, as text; a refusal is the functions' own and opens nothing. */
function answerOf(kind: Kind, context: Context, application: string): Promise<string> {
  return asApp(world, context, (client) => GROUPS[kind].read(client, application)).then(
    textOf,
    (error: unknown) => {
      expect(error).toBeInstanceOf(StaffError);
      return everythingIn(error);
    },
  );
}

/** How many rows of a group's table a context sees of an application, by a bare statement. */
function rowsSeen(kind: Kind, context: Context, application: string): Promise<number> {
  return asApp(world, context, async (client) => {
    const result = await client.query<{ n: string }>(
      `select count(*) as n from ${GROUPS[kind].table} where application_id = $1`,
      [application],
    );
    return Number(result.rows[0]?.n);
  });
}

async function contextFor(person: string, kind: Kind, reason?: string): Promise<Context> {
  return contextOf(await actorNow(world, person), GROUPS[kind].permission, { reason });
}

async function expectOpen(
  kind: Kind,
  context: Context,
  of: { id: string; marks: Marks },
): Promise<void> {
  const text = await answerOf(kind, context, of.id);
  expect(text, kind).toContain(of.marks[GROUPS[kind].mark]);
  expect(await rowsSeen(kind, context, of.id), kind).toBe(kind === 'guardian' ? 2 : 1);
  if (kind === 'guardian') expect(text).toContain(of.marks.evidence);
}

async function expectClosed(
  kind: Kind,
  context: Context,
  of: { id: string; marks: Marks },
): Promise<void> {
  const records = await accessDuring(world, async () => {
    const text = await answerOf(kind, context, of.id);
    for (const mark of Object.values(of.marks) as string[]) expect(text, kind).not.toContain(mark);
    expect(await rowsSeen(kind, context, of.id), kind).toBe(0);
  });
  expect(records, kind).toEqual([]);
}

describe('12: whom each sensitive group opens to', () => {
  test.each(KINDS)("%s: the Director, and the season's Coordinator", async (kind) => {
    await expectOpen(kind, await contextFor(director, kind), target);
    await expectOpen(kind, await contextFor(coordinatorA, kind), target);
  });

  test.each(KINDS)(
    "%s: not the other season's Coordinator, a Regional Coordinator or a Treasurer",
    async (kind) => {
      for (const person of [coordinatorB, regionalA, treasurer]) {
        await expectClosed(kind, await contextFor(person, kind), target);
      }
      // The applicant in a context made for the permission opens none of what is written about them.
      if (!OWN_KINDS.has(kind)) {
        await expectClosed(kind, await contextFor(target.person, kind), target);
      }
    },
  );

  test.each(KINDS)(
    '%s: not to a context built by hand for someone whose roles do not give the permission',
    async (kind) => {
      const { permission } = GROUPS[kind];
      for (const context of [
        handMade(regionalA, permission, { regions: [places.regionA] }),
        handMade(regionalA, permission, { org: true }),
        handMade(treasurer, permission, { org: true, conditions: ROUTE_HOLDS }),
      ]) {
        await expectClosed(kind, context, target);
      }
      if (!OWN_KINDS.has(kind)) {
        const context = handMade(target.person, permission, { seasons: [seasonA.id] });
        await expectClosed(kind, context, target);
      }
      // The control: the same shape for someone whose role gives it.
      await expectOpen(kind, handMade(coordinatorA, permission, { seasons: [seasonA.id] }), target);
    },
  );

  test.each(KINDS)('%s: not once the role that gave it was revoked', async (kind) => {
    const leaving = await seedPerson(world, { source: 'staff' });
    const assignment = await grantRole(world, leaving, { role: 'director' });
    const context = await contextFor(leaving, kind);
    await expectOpen(kind, context, target);

    await adminRows(
      world,
      `update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1`,
      [assignment, director],
    );
    await expectClosed(kind, context, target);
  });

  test.each(KINDS)('%s: nor on an application of their own, whoever asks', async (kind) => {
    for (const held of [
      { role: 'director' as const },
      { role: 'coordinator' as const, season: seasonA.id },
    ]) {
      const person = await seedStaff(world, [held]);
      const mine = await withGroups({ season: seasonA, person });
      const context = await contextFor(person, kind);

      const answer = await answerOf(kind, context, mine.id);
      // Their own health and their own answers are read on their own page; the rest they never read back.
      if (!OWN_KINDS.has(kind)) {
        expect(await rowsSeen(kind, context, mine.id)).toBe(0);
        expect(answer).not.toContain(mine.marks[GROUPS[kind].mark]);
        expect(answer).not.toContain(mine.marks.evidence);
      }
      const opens = await asApp(world, context, async (client) => {
        const result = await client.query<{ opens: boolean }>(
          `select application_opens_sensitive($1, $2, $3::text[]) as opens`,
          [mine.id, GROUPS[kind].permission, [...ROUTE_HOLDS]],
        );
        return result.rows[0]?.opens;
      });
      expect(opens).toBe(false);
      // The control: the colleague reads it.
      await expectOpen(kind, await contextFor(director, kind), mine);
    }
  });

  test('the health group is closed in an archived season, and the others stay readable there', async () => {
    const past = await withGroups({ season: archived, status: 'accepted' });
    for (const kind of KINDS) {
      const context = await contextFor(director, kind);
      if (kind === 'health') await expectClosed(kind, context, past);
      else await expectOpen(kind, context, past);
    }
    // Not by leaving the condition out either: the policy reads the season itself.
    await expectClosed(
      'health',
      handMade(director, 'applications.read_medical', { org: true }),
      past,
    );
  });

  test.each(KINDS)('%s: no row of a draft opens', async (kind) => {
    const application = await seedApplication(world, { season: seasonA, status: 'draft' });
    const marks = newMarks();
    await sealGroups(world, application.id, marks);
    await expectClosed(kind, await contextFor(director, kind), { ...application, marks });
  });

  test.each(KINDS)(
    '%s: a context made for reading the application opens none of it',
    async (kind) => {
      const context = contextOf(await actorNow(world, director), 'applications.read');
      await expectClosed(kind, context, target);
    },
  );

  test.each(KINDS)(
    '%s: each opening leaves one record, and where there is no row none',
    async (kind) => {
      const group = GROUPS[kind];
      const read = (id: string) =>
        asStaff(world, coordinatorA, group.permission, (client) => group.read(client, id));

      const records = await accessDuring(world, () => read(target.id));
      // The guardian's details and the evidence of the consents are two openings of one kind.
      expect(records).toHaveLength(kind === 'guardian' ? 2 : 1);
      for (const record of records) {
        expect(record).toMatchObject({
          kind: 'read',
          subject: group.table,
          row_count: 1,
          actor: coordinatorA,
        });
      }
      for (const mark of Object.values(target.marks) as string[]) {
        expect(textOf(records)).not.toContain(mark);
      }

      expect(await accessDuring(world, () => read(bare.id))).toEqual([]);
      expect(await accessDuring(world, () => read(randomUUID()))).toEqual([]);
    },
  );

  test('under the applicant’s own context the readers of what is written about them find no row and record none', async () => {
    const records = await accessDuring(world, () =>
      asOwner(world, target.person, async (client) => {
        expect(await readPastor(client, world.ring, target.id)).toBeNull();
        expect(await readGuardianDetails(client, world.ring, target.id)).toBeNull();
        expect(await readGuardianEvidence(client, world.ring, target.id)).toEqual([]);
        expect(await readNotes(client, world.ring, target.id)).toEqual([]);
      }),
    );
    expect(records).toEqual([]);
  });

  test("the guardian's details alone, and evidence alone with its newest first, are one record each", async () => {
    const details = await seedApplication(world, { season: seasonA });
    await insertSealed(
      world,
      SEALED_TABLES.guardian,
      details.id,
      { name: 'Example Guardian', relationship: 'parent', email: 'g@example.org', locale: 'en' },
      { part: 'details', complete: true },
    );
    const evidence = await seedApplication(world, { season: seasonA });
    for (const [note, at] of [
      ['The first call, invented', '2026-12-01T10:00:00.000Z'],
      ['The second call, invented', '2026-12-02T10:00:00.000Z'],
    ] as const) {
      await insertSealed(
        world,
        SEALED_TABLES.guardian,
        evidence.id,
        { method: 'phone', note, at },
        { part: 'evidence', complete: true, created_at: at },
      );
    }
    const read = (id: string) =>
      asStaff(world, director, 'applications.read_guardian', (client) =>
        readGuardianOf(client, world.ring, id),
      );

    const ofDetails = await accessDuring(world, async () => {
      const found = await read(details.id);
      expect(found.details).toMatchObject({ name: 'Example Guardian' });
      expect(found.evidence).toEqual([]);
    });
    expect(ofDetails).toHaveLength(1);
    const ofEvidence = await accessDuring(world, async () => {
      const found = await read(evidence.id);
      expect(found.details).toBeNull();
      expect(found.evidence).toHaveLength(2);
      expect(textOf(found.evidence[0])).toContain('The second call');
      expect(textOf(found.evidence[1])).toContain('The first call');
    });
    expect(ofEvidence).toEqual([
      expect.objectContaining({ subject: 'application_guardian', row_count: 2 }),
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The reason
// ---------------------------------------------------------------------------------------------------------

const WHY = 'An invented reason: the team asked what became of one answer.';

/** A reason given through the function; returns the id of its row. */
async function reasonOf(person: string, application: string, text = WHY): Promise<string> {
  await asStaff(world, person, 'applications.read', (client) =>
    giveReason(client, { application, reason: text, settings: sendSettings() }),
  );
  const live = await asOwner(world, person, (client) => liveReason(client, application));
  if (live === null) throw new Error('no live reason');
  return live.id;
}

/** Makes a reason older by some minutes, past the trigger that keeps it as it was written. */
async function age(reason: string, minutes: number): Promise<void> {
  await asAdmin(world, async (client) => {
    await client.query('begin');
    await client.query(`alter table c3_access_reason disable trigger c3_access_reason_guard`);
    const changed = await client.query(
      `update c3_access_reason
          set created_at = created_at - make_interval(mins => $2::int),
              expires_at = expires_at - make_interval(mins => $2::int)
        where id = $1`,
      [reason, minutes],
    );
    expect(changed.rowCount).toBe(1);
    await client.query(`alter table c3_access_reason enable always trigger c3_access_reason_guard`);
    await client.query('commit');
  });
}

describe("13: a System Admin's reason", () => {
  test.each(KINDS)(
    '%s: nothing opens without one, from the actor or built by hand',
    async (kind) => {
      const { permission } = GROUPS[kind];
      await expectClosed(kind, await contextFor(systemAdmin, kind), target);
      await expectClosed(kind, handMade(systemAdmin, permission, { org: true }), target);
      await expectClosed(
        kind,
        handMade(systemAdmin, permission, { org: true, seasons: [seasonA.id] }),
        target,
      );
      // Nor with an id that is no reason's.
      await expectClosed(kind, await contextFor(systemAdmin, kind, randomUUID()), target);
    },
  );

  test('with a live one all five open, for that application and not for another', async () => {
    const admin = await seedStaff(world, [{ role: 'system_admin' }]);
    const other = await withGroups({ season: seasonB });
    const reason = await reasonOf(admin, target.id);

    for (const kind of KINDS) {
      const context = await contextFor(admin, kind, reason);
      await expectOpen(kind, context, target);
      await expectClosed(kind, context, other);
    }
  });

  test('not after thirty minutes, and still a minute before', async () => {
    const admin = await seedStaff(world, [{ role: 'system_admin' }]);
    const reason = await reasonOf(admin, target.id);

    await age(reason, 29);
    for (const kind of KINDS) await expectOpen(kind, await contextFor(admin, kind, reason), target);
    await age(reason, 1);
    for (const kind of KINDS) {
      await expectClosed(kind, await contextFor(admin, kind, reason), target);
    }
    expect(await asOwner(world, admin, (client) => liveReason(client, target.id))).toBeNull();
  });

  test("not with a colleague's reason, live and for the same application", async () => {
    const giver = await seedStaff(world, [{ role: 'system_admin' }]);
    const colleague = await seedStaff(world, [{ role: 'system_admin' }]);
    const reason = await reasonOf(giver, target.id);

    for (const kind of KINDS) {
      await expectClosed(kind, await contextFor(colleague, kind, reason), target);
      await expectOpen(kind, await contextFor(giver, kind, reason), target);
    }
    expect(await asOwner(world, colleague, (client) => liveReason(client, target.id))).toBeNull();
  });

  test('a live one opens no health in an archived season, and no draft', async () => {
    const admin = await seedStaff(world, [{ role: 'system_admin' }]);
    const past = await withGroups({ season: archived, status: 'accepted' });
    const reason = await reasonOf(admin, past.id);

    await expectClosed('health', await contextFor(admin, 'health', reason), past);
    await expectOpen('pastor', await contextFor(admin, 'pastor', reason), past);
  });

  test('a System Admin who is the Director too opens the groups with no reason', async () => {
    const both = await seedStaff(world, [{ role: 'system_admin' }, { role: 'director' }]);
    for (const kind of KINDS) await expectOpen(kind, await contextFor(both, kind), target);
  });

  test('with a live one a note is written, and without one none', async () => {
    const admin = await seedStaff(world, [{ role: 'system_admin' }]);
    const application = await seedApplication(world, { season: seasonA });
    const write = (reason?: string) =>
      asStaff(
        world,
        admin,
        'applications.notes',
        (client) =>
          writeNote(client, world.ring, {
            application: application.id,
            text: 'An invented note under a reason',
          }),
        { reason },
      );
    const count = () =>
      adminCount(world, `select count(*) as n from application_note where application_id = $1`, [
        application.id,
      ]);

    await rejectionOf(write());
    expect(await count()).toBe(0);
    await write(await reasonOf(admin, application.id));
    expect(await count()).toBe(1);
  });

  test('liveReason gives the id and until when, to its own person and for its own application', async () => {
    const admin = await seedStaff(world, [{ role: 'system_admin' }]);
    expect(await asOwner(world, admin, (client) => liveReason(client, target.id))).toBeNull();
    const id = await reasonOf(admin, target.id);
    const row = await adminRow<{ created_at: Date; expires_at: Date; reason: string }>(
      world,
      `select created_at, expires_at, reason from c3_access_reason where id = $1`,
      [id],
    );

    expect(row.expires_at.getTime() - row.created_at.getTime()).toBe(30 * 60_000);
    expect(row.reason).toBe(WHY);
    expect(await asOwner(world, admin, (client) => liveReason(client, target.id))).toEqual({
      id,
      until: row.expires_at,
    });
    expect(await asOwner(world, admin, (client) => liveReason(client, bare.id))).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------
// Giving one
// ---------------------------------------------------------------------------------------------------------

/** Ends every Director's and every System Admin's role, so that a test says who is there to be told. */
async function nobodyToTell(): Promise<void> {
  await adminRows(
    world,
    `update role_assignment set revoked_at = now()
      where role in ('director', 'system_admin') and revoked_at is null`,
  );
}

interface Message extends Record<string, unknown> {
  recipient: string;
  locale: string;
  text: string;
}

function messages(): Promise<Message[]> {
  return adminRows<Message>(
    world,
    `select recipient, locale, concat_ws(E'\\n', subject, body_text, body_html) as text
       from email_outbox where kind = 'notice.c3_reason' order by recipient`,
  );
}

const reasonCount = (): Promise<number> =>
  adminCount(world, 'select count(*) as n from c3_access_reason');

describe('14: giving a reason', () => {
  let giver: string;
  let application: Seeded;

  beforeAll(async () => {
    application = await seedApplication(world, {
      season: seasonA,
      givenName: 'Xenia',
      familyName: 'Example',
    });
  });

  /** A world for one test: a System Admin who gives the reason, nobody else to tell, no message queued. */
  async function scene(): Promise<void> {
    await nobodyToTell();
    await adminRows(world, `delete from email_outbox where kind = 'notice.c3_reason'`);
    giver = await seedStaff(world, [{ role: 'system_admin' }], { givenName: 'Gavril' });
  }

  const give = (person: string, reason: string, id = application.id) =>
    asStaff(world, person, 'applications.read', (client) =>
      giveReason(client, { application: id, reason, settings: sendSettings() }),
    );

  test('takes 10 to 500 code points, and refuses 9 and 501 by the field with nothing stored', async () => {
    await scene();
    for (const text of ['123456789', 'x'.repeat(501), '   1234567   ', '']) {
      const before = await reasonCount();
      const error = await staffErrorOf(give(giver, text));
      expect(error.reason).toBe('invalid');
      if (text !== '') expect(everythingIn(error)).not.toContain(text);
      expect(await reasonCount()).toBe(before);
    }
    expect(await messages()).toEqual([]);

    // Counted in code points: a text of 500 with one outside the first plane is 501 units long.
    for (const text of ['1234567890', `${'y'.repeat(499)}\u{1F54A}`]) {
      const before = await reasonCount();
      await give(giver, text);
      expect(await reasonCount()).toBe(before + 1);
    }
  });

  test('stores the row and the audit entry, and tells every Director but the giver in their language', async () => {
    await scene();
    const addresses = { ro: newAddress('ro'), es: newAddress('es') };
    await seedStaff(world, [{ role: 'director' }], {
      givenName: 'Rodica',
      email: addresses.ro,
      locale: 'ro',
    });
    await seedStaff(world, [{ role: 'director' }], {
      givenName: 'Elena',
      email: addresses.es,
      locale: 'es',
    });
    // Neither an address that was never verified, nor another System Admin, nor the giver themselves.
    await seedStaff(world, [{ role: 'director' }], { email: newAddress('none'), verified: false });
    await seedStaff(world, [{ role: 'system_admin' }]);
    const ended = await seedPerson(world, { source: 'staff', email: newAddress('ended') });
    const assignment = await grantRole(world, ended, { role: 'director' });
    await adminRows(world, `update role_assignment set revoked_at = now() where id = $1`, [
      assignment,
    ]);
    await grantRole(world, giver, { role: 'director' });

    const before = await reasonCount();
    let told = -1;
    const audit = await auditDuring(world, async () => {
      ({ told } = await give(giver, WHY));
    });

    expect(told).toBe(2);
    expect(await reasonCount()).toBe(before + 1);
    const [row] = await adminRows<{ id: string; person: string; application: string }>(
      world,
      `select id::text as id, person_id::text as person, application_id::text as application
         from c3_access_reason where person_id = $1`,
      [giver],
    );
    expect(row).toMatchObject({ person: giver, application: application.id });
    expect(audit).toEqual([
      expect.objectContaining({
        action: 'c3_access_reason.create',
        entity: 'c3_access_reason',
        entity_id: row?.id,
        actor: giver,
      }),
    ]);
    expect(textOf(audit)).not.toContain(WHY);

    const sent = await messages();
    expect(sent.map((each) => [each.recipient, each.locale]).sort()).toEqual(
      [
        [addresses.ro, 'ro'],
        [addresses.es, 'es'],
      ].sort(),
    );
    for (const each of sent) {
      expect(each.text).toContain('Gavril');
      expect(each.text).toContain('/settings/history?show=reasons');
      // Neither whose application it is, nor why, nor an id that leads to it.
      for (const hidden of ['Xenia', WHY, application.id, 'Example Season']) {
        expect(each.text).not.toContain(hidden);
      }
    }
    expect(sent.find((each) => each.locale === 'ro')?.text).toContain('Rodica');
  });

  test('with no Director the other System Admins are told, and the giver is not', async () => {
    await scene();
    const address = newAddress('colleague');
    await seedStaff(world, [{ role: 'system_admin' }], { email: address });
    // A Director whose address was never verified cannot be told, and counts as none.
    await seedStaff(world, [{ role: 'director' }], { email: newAddress('un'), verified: false });

    expect(await give(giver, WHY)).toEqual({ told: 1 });
    expect((await messages()).map((each) => each.recipient)).toEqual([address]);
  });

  test('with nobody to tell the reason stands all the same', async () => {
    await scene();
    const before = await reasonCount();

    expect(await give(giver, WHY)).toEqual({ told: 0 });
    expect(await reasonCount()).toBe(before + 1);
    expect(await messages()).toEqual([]);
    expect(
      await asOwner(world, giver, (client) => liveReason(client, application.id)),
    ).not.toBeNull();
  });

  test('is refused to who is asked for none, for a draft, for an unknown id and on one’s own', async () => {
    await scene();
    const draft = await seedApplication(world, { season: seasonA, status: 'draft' });
    const mine = await seedApplication(world, { season: seasonA, person: giver });
    const directorNow = await seedStaff(world, [{ role: 'director' }]);
    const before = await reasonCount();

    for (const [person, id] of [
      [coordinatorA, application.id],
      [directorNow, application.id],
      [regionalA, application.id],
      [treasurer, application.id],
      [giver, draft.id],
      [giver, randomUUID()],
      [giver, mine.id],
    ] as const) {
      expect(everythingIn(await rejectionOf(give(person, WHY, id)))).not.toContain(WHY);
    }
    expect(await reasonCount()).toBe(before);
    expect(await messages()).toEqual([]);
  });

  test('the policy holds the same by itself: bare inserts by each of them', async () => {
    await scene();
    const mine = await seedApplication(world, { season: seasonB, person: giver });
    const draft = await seedApplication(world, { season: seasonA, status: 'draft' });
    const insert = (person: string, permission: PermissionKey, id: string) =>
      asStaff(world, person, permission, (client) =>
        client.query(`insert into c3_access_reason (application_id, reason) values ($1, $2)`, [
          id,
          WHY,
        ]),
      );

    for (const [person, permission, id] of [
      [coordinatorA, 'applications.read', application.id],
      [giver, 'applications.read', mine.id],
      [giver, 'applications.read', draft.id],
      // Made for something else: the application is not open to the context.
      [giver, 'seasons.manage', application.id],
    ] as const) {
      const refusal = await databaseRefusalOf(insert(person, permission, id));
      expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
      expect(refusal.text).toContain('row-level security');
    }
    expect((await insert(giver, 'applications.read', application.id)).rowCount).toBe(1);
    // No one says whose a reason is, nor until when it lasts.
    for (const column of ['person_id', 'created_at', 'expires_at', 'id']) {
      const refusal = await databaseRefusalOf(
        asStaff(world, giver, 'applications.read', (client) =>
          client.query(
            `insert into c3_access_reason (application_id, reason, ${column}) values ($1, $2, default)`,
            [application.id, WHY],
          ),
        ),
      );
      expect(refusal.code, column).toBe(INSUFFICIENT_PRIVILEGE);
    }
  });

  test('a refusal of the outbox stores nothing: no reason, no audit entry, no message', async () => {
    await scene();
    await seedStaff(world, [{ role: 'director' }]);
    await seedStaff(world, [{ role: 'director' }]);
    const before = await reasonCount();
    // The test's own rule, in the test's own database.
    await adminRows(
      world,
      `alter table email_outbox add constraint test_refuses check (kind <> 'notice.c3_reason')`,
    );
    try {
      const audit = await auditDuring(world, async () => {
        const refusal = await databaseRefusalOf(give(giver, WHY));
        expect(refusal).toMatchObject({ code: CHECK_VIOLATION, constraint: 'test_refuses' });
      });
      expect(audit).toEqual([]);
      expect(await reasonCount()).toBe(before);
    } finally {
      await adminRows(world, `alter table email_outbox drop constraint test_refuses`);
    }
    // The control: without that rule the same call stores and tells.
    expect(await give(giver, WHY)).toEqual({ told: 2 });
    expect(await reasonCount()).toBe(before + 1);
  });

  test('no reason is changed, deleted or cut away, by any role', async () => {
    await scene();
    const id = await reasonOf(giver, application.id);
    const changes = [
      `update c3_access_reason set reason = 'Another invented reason' where id = '${id}'`,
      `update c3_access_reason set expires_at = expires_at + interval '1 day' where id = '${id}'`,
      `delete from c3_access_reason where id = '${id}'`,
      'truncate c3_access_reason',
    ];
    for (const text of changes) {
      const asRole = await databaseRefusalOf(
        asStaff(world, giver, 'applications.read', (client) => client.query(text)),
      );
      expect(asRole.code, text).toBe(INSUFFICIENT_PRIVILEGE);
      const asSuperuser = await databaseRefusalOf(asAdmin(world, (client) => client.query(text)));
      expect(asSuperuser, text).toMatchObject({
        code: CHECK_VIOLATION,
        constraint: 'c3_access_reason_guard',
      });
    }
    // The retention job alone deletes: the row is gone under its context.
    const retention: Context = { system: 'retention' };
    const gone = await asAdminUnder(world, retention, (client) =>
      client.query(`delete from c3_access_reason where id = $1`, [id]),
    );
    expect(gone.rowCount).toBe(1);
  });

  test('the recipients are given only in the transaction that gave a reason, and only to its giver', async () => {
    await scene();
    await seedStaff(world, [{ role: 'director' }]);
    const recipients = (client: Client) =>
      client.query(`select person from c3_reason_recipients()`).then((result) => result.rowCount);

    await reasonOf(giver, application.id);
    // Given a moment ago, in another transaction.
    expect(await asStaff(world, giver, 'applications.read', recipients)).toBe(0);
    expect(await asStaff(world, coordinatorA, 'applications.read', recipients)).toBe(0);
    const during = await asStaff(world, giver, 'applications.read', async (client) => {
      await client.query(`insert into c3_access_reason (application_id, reason) values ($1, $2)`, [
        application.id,
        WHY,
      ]);
      return recipients(client);
    });
    expect(during).toBe(1);
  });

  test('the list gives the Director and a System Admin who, when and why, and nobody else', async () => {
    await scene();
    const reader = await seedStaff(world, [{ role: 'director' }]);
    await give(giver, 'The first invented reason');
    await give(giver, 'The second invented reason');

    for (const person of [reader, giver]) {
      const list = await asStaff(world, person, 'audit.read', (client) => listReasons(client, 1));
      expect(list.total).toBe(await reasonCount());
      const text = list.rows.map(textOf);
      const first = text.findIndex((row) => row.includes('The first invented reason'));
      const second = text.findIndex((row) => row.includes('The second invented reason'));
      // The newest first.
      expect(second).toBe(0);
      expect(first).toBe(1);
      expect(text[0]).toContain('Gavril');
      expect(text[0]).toContain(application.id);
    }
    for (const person of [coordinatorA, regionalA, treasurer]) {
      const list = await asStaff(world, person, 'audit.read', (client) =>
        listReasons(client, 1),
      ).catch(() => ({ rows: [], total: 0 }));
      expect(textOf(list.rows)).not.toContain('invented reason');
      const bareRows = await asStaff(world, person, 'audit.read', (client) =>
        client.query('select id from c3_access_reason'),
      );
      expect(bareRows.rowCount).toBe(0);
    }
    // A giver reads their own in any context of theirs; the names only under audit.read.
    const ofTheirs = await asApp(world, own(giver), (client) =>
      client.query(`select distinct person_id::text as person from c3_access_reason`),
    );
    expect(ofTheirs.rows).toEqual([{ person: giver }]);
    const named = await asStaff(world, coordinatorA, 'applications.read', (client) =>
      client.query('select person from c3_reason_people()'),
    );
    expect(named.rowCount).toBe(0);
  });

  test('a reason is in its own table and in no other, nor is a sensitive value in any in plain', async () => {
    await scene();
    const text = `An invented reason to look for ${randomUUID()}`;
    await give(giver, text);

    expect(await plainValuesInDatabase(world, [text])).toEqual([`c3_access_reason: ${text}`]);
    expect(await plainValuesInDatabase(world, Object.values(target.marks) as string[])).toEqual([]);
  });
});
