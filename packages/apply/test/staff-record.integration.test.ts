/**
 * What the record of a person reads around their application (docs/slices/P1-22.md, 3.4, "Record"; docs/slices/P1-23.md,
 * section 4): the course of the season and the other seasons within reach, the emergency contact by a reading of its
 * own, the application an old address of a person leads to, the narrow list of the season's people, and who opened the
 * record. Each against rows written for it, with what `data_access_event` holds afterwards.
 */
import type { PermissionKey } from '@platform/core/access/catalogue';
import { type Opening, readOpenings } from '@platform/db/reports/openings';
import { recordAccess } from '@platform/db/records';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type BesideFold, FOLD_SHOWN, readFolds } from '../src/staff/beside.ts';
import { applicationIn, readEmergency, readPersonCourse } from '../src/staff/course.ts';
import { PRIVATE_SUBJECTS, privateRows } from '../src/staff/history.ts';
import { readGuardianOf, readHealth } from '../src/staff/sensitive.ts';
import { insertRow, NOBODY, type Row, type RowsSeason, seedRowsSeason } from './staff-rows.ts';
import {
  accessDuring,
  asAdminUnder,
  asStaff,
  handMade,
  newMarks,
  sealGroups,
  seedRegions,
  seedStaff,
} from './staff-support.ts';
import {
  adminRows,
  dayIn,
  LONG_TIMEOUT,
  makeWorld,
  publishPage,
  type World,
  ZONE,
} from './support.ts';

let world: World;
let director: string;
/** Coordinates this season and no other. */
let coordinator: string;
let elsewhere: string;
let season: RowsSeason;
let before: RowsSeason;
let next: RowsSeason;
let rules: string;
let tudor: Row;
let tudorBefore: Row;
let tudorNext: Row;

beforeAll(async () => {
  world = await makeWorld();
  await seedRegions(world);
  season = await seedRowsSeason(world, { startsOn: '2030-03-15' });
  before = await seedRowsSeason(world, { startsOn: '2029-03-15', name: 'Season before' });
  next = await seedRowsSeason(world, { startsOn: '2031-03-15', name: 'Season after' });
  director = await seedStaff(world, [{ role: 'director' }]);
  coordinator = await seedStaff(world, [{ role: 'coordinator', season: season.id }]);
  elsewhere = await seedStaff(world, [{ role: 'coordinator', season: before.id }]);
  rules = await publishPage(world, 'rules');
  tudor = await insertRow(world, {
    season,
    givenName: 'Tudor',
    familyName: 'Exemplu',
    core: { emergency: { name: 'Mihai Exemplu', relationship: 'Brother', phone: '+40700900111' } },
  });
  tudorBefore = await insertRow(world, {
    season: before,
    person: tudor.person,
    status: 'accepted',
  });
  tudorNext = await insertRow(world, { season: next, person: tudor.person, status: 'draft' });
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

describe('the course of the season', () => {
  const course = (who: string, id = tudor.id) =>
    asStaff(world, who, 'applications.read', (client) => readPersonCourse(client, id));

  test('names the other seasons of the person that were sent, the latest first', async () => {
    const read = await course(director);
    expect(read).toMatchObject({ person: tudor.person, suspendedAt: null, rulesReadAt: null });
    expect(read?.others).toEqual([
      {
        application: tudorBefore.id,
        season: before.id,
        name: { en: 'Season before' },
        year: 2029,
        status: 'accepted',
        before: true,
      },
    ]);
    // A draft of another season is nobody's to see; once it is sent it stands there, and is not one before.
    await adminRows(
      world,
      `update application set status = 'submitted', submitted_at = now(), idempotency_key = gen_random_uuid(), version = version + 1
        where id = $1`,
      [tudorNext.id],
    );
    const later = await course(director);
    expect(later?.others.map((each) => [each.application, each.before])).toEqual([
      [tudorNext.id, false],
      [tudorBefore.id, true],
    ]);
  });

  test('names no season out of the reader’s reach, and records what it named', async () => {
    const own = await accessDuring(world, async () => {
      expect((await course(coordinator))?.others).toEqual([]);
    });
    expect(own).toEqual([]);
    const all = await accessDuring(world, () => course(director));
    expect(all).toEqual([
      {
        kind: 'read',
        subject: 'application',
        filter: { person_id: tudor.person },
        row_count: 2,
        actor: director,
      },
    ]);
    // Of an application out of reach there is no course at all.
    expect(await course(elsewhere)).toBeNull();
    expect(await course(director, NOBODY)).toBeNull();
    expect(await course(director, 'not-an-id')).toBeNull();
  });

  test('says the days by which something is due while they have not gone by', async () => {
    const [today, soon, gone] = [
      await dayIn(world, ZONE),
      await dayIn(world, ZONE, 20),
      await dayIn(world, ZONE, -1),
    ];
    const due = (travel: string) =>
      asAdminUnder(world, handMade(director, 'seasons.manage', { org: true }), (client) =>
        client.query(
          `update season set contribution_due_on = $2::date, travel_due_on = $3::date, version = version + 1
            where id = $1`,
          [season.id, soon, travel],
        ),
      );
    await due(today);
    expect(await course(director)).toMatchObject({ due: { contribution: soon, travel: today } });
    await due(gone);
    expect(await course(director)).toMatchObject({ due: { contribution: soon, travel: null } });
  });

  test('says when they agreed to the rules that stand', async () => {
    await adminRows(world, `insert into rules_ack (person_id, revision_id) values ($1, $2)`, [
      tudor.person,
      rules,
    ]);
    expect((await course(director))?.rulesReadAt).toBeInstanceOf(Date);
  });
});

describe('the emergency contact', () => {
  const contact = (who: string, id = tudor.id) =>
    asStaff(world, who, 'applications.read', (client) => readEmergency(client, id));

  test('is one reading under its own name, for whoever reaches the application', async () => {
    const recorded = await accessDuring(world, async () => {
      expect(await contact(coordinator)).toEqual({
        name: 'Mihai Exemplu',
        relationship: 'Brother',
        phone: '+40700900111',
      });
    });
    expect(recorded).toEqual([
      {
        kind: 'read',
        subject: 'emergency_contact',
        filter: { id: tudor.id },
        row_count: 1,
        actor: coordinator,
      },
    ]);
  });

  test('of an application out of reach is nothing, and nothing is recorded as read', async () => {
    const recorded = await accessDuring(world, async () => {
      expect(await contact(elsewhere)).toBeNull();
    });
    expect(recorded).toEqual([]);
  });

  test('that names nobody is recorded as a reading of none', async () => {
    const none = await insertRow(world, {
      season,
      givenName: 'Nina',
      core: { emergency: { name: '', relationship: '', phone: '' } },
    });
    const recorded = await accessDuring(world, async () => {
      expect(await contact(director, none.id)).toBeNull();
    });
    expect(recorded.map((each) => [each.subject, each.row_count])).toEqual([
      ['emergency_contact', 0],
    ]);
  });
});

describe('where the address of a person leads', () => {
  const leads = (who: string, inSeason: string, person = tudor.person) =>
    asStaff(world, who, 'applications.read', (client) => applicationIn(client, person, inSeason));

  test('to their sent application of the season, within the reader’s reach alone', async () => {
    expect(await leads(director, season.id)).toBe(tudor.id);
    expect(await leads(director, before.id)).toBe(tudorBefore.id);
    expect(await leads(coordinator, season.id)).toBe(tudor.id);
    expect(await leads(coordinator, before.id)).toBeNull();
    expect(await leads(director, NOBODY)).toBeNull();
    expect(await leads(director, season.id, NOBODY)).toBeNull();
  });

  test('not to a draft', async () => {
    const draft = await insertRow(world, { season, givenName: 'Dora', status: 'draft' });
    expect(await leads(director, season.id, draft.person)).toBeNull();
  });
});

describe('the narrow list', () => {
  let full: RowsSeason;
  const rows = new Map<string, Row>();
  const folds = (who: string, keep: string[] = []): Promise<BesideFold[]> =>
    asStaff(world, who, 'applications.read', (client) =>
      readFolds(client, { season: full.id, keep, known: {} }),
    );
  const said = (list: BesideFold[]): [string, number, string[]][] =>
    list.map(({ name, count, rows: own }) => [name, count, own.map((row) => row.givenName)]);

  beforeAll(async () => {
    full = await seedRowsSeason(world, { startsOn: '2032-03-15' });
    for (const [name, spec] of [
      ['Late', { submittedAt: '2031-12-03T10:00:00Z' }],
      ['Early', { submittedAt: '2031-12-01T10:00:00Z', familyName: 'Zorin' }],
      ['Read', { submittedAt: '2031-12-02T10:00:00Z', status: 'in_review' }],
      ['Waits', { status: 'waitlisted' }],
      ['Declined', { status: 'declined' }],
      ['Withdrawn', { status: 'withdrawn' }],
      ['Misses', { status: 'accepted' }],
      ['Draft', { status: 'draft' }],
    ] as const) {
      rows.set(name, await insertRow(world, { season: full, givenName: name, ...spec }));
    }
  }, LONG_TIMEOUT);

  test('has five folds: whoever waits the longest first, and those who left at the end', async () => {
    const list = said(await folds(director));
    expect(list.map(([name, count]) => [name, count])).toEqual([
      ['decide', 3],
      ['missing', 1],
      ['ready', 0],
      ['waiting', 1],
      ['ended', 2],
    ]);
    expect(list[0]?.[2]).toEqual(['Early', 'Read', 'Late']);
    expect(new Set(list[4]?.[2])).toEqual(new Set(['Declined', 'Withdrawn']));
  });

  test('is one reading of the season, with the number of people it names', async () => {
    const recorded = await accessDuring(world, () => folds(director));
    expect(recorded).toEqual([
      {
        kind: 'read',
        subject: 'application',
        filter: { season_id: full.id },
        row_count: 7,
        actor: director,
      },
    ]);
  });

  test('names nobody of a season out of reach', async () => {
    expect(
      said(await folds(coordinator)).every(([, count, names]) => count + names.length === 0),
    ).toBe(true);
  });

  test('names the first of a long fold and whoever is kept, and counts them all', async () => {
    let last: Row | undefined;
    for (let index = 0; index < FOLD_SHOWN; index += 1) {
      last = await insertRow(world, {
        season: full,
        givenName: 'Many',
        familyName: `Example ${String(index).padStart(2, '0')}`,
        submittedAt: `2031-12-10T10:${String(index).padStart(2, '0')}:00Z`,
      });
    }
    const [decide] = await folds(director);
    expect([decide?.count, decide?.rows.length]).toEqual([FOLD_SHOWN + 3, FOLD_SHOWN]);
    expect(decide?.rows.some((row) => row.id === last?.id)).toBe(false);
    const [kept] = await folds(director, [last?.id.toUpperCase() ?? '']);
    expect([kept?.count, kept?.rows.length]).toEqual([FOLD_SHOWN + 3, FOLD_SHOWN + 1]);
    expect(kept?.rows.at(-1)?.id).toBe(last?.id);
  });
});

describe('who opened the record', () => {
  let other: Row;

  /** The openings as the record reads them: whose rows they are is asked under the part's own permission. */
  const openings = async (who: string, application = tudor, since?: Date) => {
    const rows = (kind: 'medical' | 'guardian', permission: PermissionKey) =>
      asStaff(world, who, permission, (client) => privateRows(client, kind, application.id));
    const subjects = [
      { subject: 'application' },
      { subject: 'emergency_contact' },
      { subject: PRIVATE_SUBJECTS.note },
      {
        subject: PRIVATE_SUBJECTS.medical,
        rows: await rows('medical', 'applications.read_medical'),
      },
      {
        subject: PRIVATE_SUBJECTS.guardian,
        rows: await rows('guardian', 'applications.read_guardian'),
      },
    ];
    return asStaff(world, who, 'audit.read', (client) =>
      readOpenings(client, {
        application: application.id,
        person: application.person,
        subjects,
        since,
        most: 20,
      }),
    );
  };
  const of = (found: Opening[], subject: string) =>
    found.filter((each) => each.subject === subject);

  beforeAll(async () => {
    other = await insertRow(world, { season, givenName: 'Olga' });
    await sealGroups(world, tudor.id, newMarks());
    await sealGroups(world, other.id, newMarks());
    await asStaff(world, coordinator, 'applications.read', async (client) => {
      await readEmergency(client, tudor.id);
      await readEmergency(client, other.id);
      await recordAccess(client, {
        kind: 'read',
        subject: PRIVATE_SUBJECTS.note,
        filter: { application_id: tudor.id },
        rowCount: 1,
      });
    });
    for (const each of [tudor, other]) {
      await asStaff(world, coordinator, 'applications.read_medical', (client) =>
        readHealth(client, world.ring, each.id),
      );
    }
    // The parent's details are recorded by their row, and their evidence by a list of rows.
    await asStaff(world, coordinator, 'applications.read_guardian', (client) =>
      readGuardianOf(client, world.ring, tudor.id),
    );
  }, LONG_TIMEOUT);

  test('is told of that application, the newest first, and the telling is recorded', async () => {
    const recorded = await accessDuring(world, async () => {
      const found = await openings(director);
      const contacts = of(found, 'emergency_contact');
      // Once before in this file, and now: of the other application nothing.
      expect(contacts).toHaveLength(2);
      for (const each of contacts) {
        expect(each).toMatchObject({ person: coordinator, givenName: 'Staff', system: null });
      }
      expect(of(found, PRIVATE_SUBJECTS.note)).toHaveLength(1);
      expect(of(found, PRIVATE_SUBJECTS.medical)).toHaveLength(1);
      expect(of(found, PRIVATE_SUBJECTS.guardian)).toHaveLength(2);
      const times = found.map((each) => each.at.getTime());
      expect(times).toEqual([...times].sort((one, two) => two - one));
    });
    expect(recorded.at(-1)).toMatchObject({
      subject: 'data_access_event',
      filter: { application_id: tudor.id },
      actor: director,
    });
  });

  test('is told under however many readings of others, and not from before the application stood', async () => {
    await adminRows(
      world,
      `insert into data_access_event (actor_person, kind, subject, filter, row_count)
       select $1::uuid, 'read', $2, jsonb_build_object('id', gen_random_uuid()), 1 from generate_series(1, 1100)`,
      [director, PRIVATE_SUBJECTS.medical],
    );
    expect(of(await openings(director), PRIVATE_SUBJECTS.medical)).toMatchObject([
      { person: coordinator },
    ]);
    expect(await openings(director, tudor, new Date(Date.now() + 60_000))).toEqual([]);
  });

  test('holds no visit of the person to their own', async () => {
    const visit = (person: string) =>
      adminRows(
        world,
        `insert into data_access_event (actor_person, kind, subject, filter, row_count)
         values ($1, 'read', 'application', jsonb_build_object('id', $2::text), 1)`,
        [person, other.id],
      );
    await visit(other.person);
    await visit(director);
    expect(of(await openings(director, other), 'application')).toMatchObject([
      { person: director },
    ]);
  });

  test('is told to nobody who does not read the history of the platform', async () => {
    expect(await openings(coordinator)).toEqual([]);
  });

  test('names no row of a private part out of the reader’s reach', async () => {
    const rows = (who: string, id = tudor.id) =>
      asStaff(world, who, 'applications.read_medical', (client) =>
        privateRows(client, 'medical', id),
      );
    expect(await rows(coordinator)).toHaveLength(1);
    expect(await rows(elsewhere)).toEqual([]);
    expect(await rows(coordinator, 'not-an-id')).toEqual([]);
  });
});
