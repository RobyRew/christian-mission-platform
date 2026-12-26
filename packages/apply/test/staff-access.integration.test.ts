/**
 * Acceptance tests 8 to 11 and 25 of docs/slices/P1-13.md (decisions 2 to 5, 7, 8 and 26): which applications
 * a context opens, the same for everything that hangs off one, and what each reading leaves in the record.
 *
 * The contexts are made from the actors the database gives. Reach is read with bare statements under
 * `app_rw`, so that the policies of 0031_staff_applications.sql are what answers; the functions of
 * `src/staff` are then asked the same where they add a rule of their own.
 */
import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { PermissionKey } from '../../core/src/access/catalogue.ts';
import { actorOf, PERSONAS } from '../../core/src/access/harness.ts';
import type { Client } from '../../db/src/client.ts';
import type { Context } from '../../db/src/context.ts';
import { readApplication } from '../src/staff/detail.ts';
import { readDocument } from '../src/staff/documents.ts';
import { exportRows } from '../src/staff/export.ts';
import { listApplications, searchApplications } from '../src/staff/list.ts';
import { listReasons } from '../src/staff/reason.ts';
import { viewOf } from '../src/staff/view.ts';
import {
  COUNTRY,
  type Places,
  type Seeded,
  type StaffSeason,
  accessDuring,
  actorNow,
  asStaff,
  contextOf,
  handMade,
  seasonIn,
  seedApplication,
  seedDocument,
  seedRegions,
  seedStaff,
  textOf,
} from './staff-support.ts';
import {
  INSUFFICIENT_PRIVILEGE,
  LONG_TIMEOUT,
  Q_SHORT,
  type World,
  adminCount,
  adminRows,
  asApp,
  asAppWithoutContext,
  databaseRefusalOf,
  makeWorld,
  newAddress,
  own,
  seedPerson,
} from './support.ts';

let world: World;
let places: Places;
let seasonA: StaffSeason;
let seasonB: StaffSeason;
let archived: StaffSeason;

/** Every application of the file's scene by a name, so that a set of ids can be read. */
const scene = new Map<string, Seeded>();
const staff = {
  systemAdmin: '',
  director: '',
  coordinator: '',
  coordinatorA: '',
  coordinatorB: '',
  regionalA: '',
  both: '',
  treasurer: '',
  treasurerA: '',
  editor: '',
};

/** The names of the applications in season A, in season B and in region A that were sent. */
const IN_A = ['aRegionA', 'aRegionB', 'aNoRegion', 'aWithdrawn'];
const IN_B = ['bRegionA', 'bRegionB', 'bNoRegion'];
const IN_REGION_A = ['aRegionA', 'bRegionA', 'archivedRegionA'];
const SENT = [...IN_A, ...IN_B, 'archivedRegionA'];

/** What hangs off an application, of class C2. */
const CHILD_TABLES = [
  'application_event',
  'consent',
  'dependent',
  'guardian_consent_request',
  'document',
] as const;

/** The permissions that open the rows of `application` themselves. */
const PERSONAL = ['applications.read', 'applications.decide', 'exports.people'] as const;

beforeAll(async () => {
  world = await makeWorld();
  places = await seedRegions(world);
  seasonA = await seasonIn(world, 'registration_open', 'Example Season A');
  seasonB = await seasonIn(world, 'registration_open', 'Example Season B');
  archived = await seasonIn(world, 'archived', 'Example Season Past');

  const put = async (name: string, options: Parameters<typeof seedApplication>[1]) => {
    scene.set(name, await seedApplication(world, options));
  };
  await put('aRegionA', { season: seasonA, country: COUNTRY.regionA });
  await put('aRegionB', { season: seasonA, country: COUNTRY.regionB });
  await put('aNoRegion', { season: seasonA, country: COUNTRY.none });
  await put('aWithdrawn', { season: seasonA, country: COUNTRY.regionB, status: 'withdrawn' });
  await put('bRegionA', { season: seasonB, country: COUNTRY.regionA, status: 'in_review' });
  await put('bRegionB', { season: seasonB, country: COUNTRY.regionB, status: 'declined' });
  await put('bNoRegion', { season: seasonB, country: COUNTRY.none });
  await put('archivedRegionA', { season: archived, country: COUNTRY.regionA, status: 'accepted' });
  await put('draft', { season: seasonA, country: COUNTRY.regionA, status: 'draft' });

  for (const [name, application] of scene) await furnish(name, application);

  staff.systemAdmin = await seedStaff(world, [{ role: 'system_admin' }]);
  staff.director = await seedStaff(world, [{ role: 'director' }]);
  staff.coordinator = await seedStaff(world, [{ role: 'coordinator' }]);
  staff.coordinatorA = await seedStaff(world, [{ role: 'coordinator', season: seasonA.id }]);
  staff.coordinatorB = await seedStaff(world, [{ role: 'coordinator', season: seasonB.id }]);
  staff.regionalA = await seedStaff(world, [
    { role: 'regional_coordinator', region: places.regionA },
  ]);
  staff.both = await seedStaff(world, [
    { role: 'coordinator', season: seasonB.id },
    { role: 'regional_coordinator', region: places.regionA },
  ]);
  staff.treasurer = await seedStaff(world, [{ role: 'treasurer' }]);
  staff.treasurerA = await seedStaff(world, [{ role: 'treasurer', season: seasonA.id }]);
  staff.editor = await seedStaff(world, [{ role: 'editor' }]);
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

/** One row in each table that hangs off an application. */
async function furnish(name: string, application: Seeded): Promise<void> {
  await adminRows(
    world,
    `insert into application_event (application_id, kind, to_status, actor_person)
     values ($1, 'created', 'draft', $2)`,
    [application.id, application.person],
  );
  await adminRows(
    world,
    `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by)
     values ($1, $2, 'photo', 'text:consent.photo@0123456789abcdef', 'en', false, 'self')`,
    [application.person, application.id],
  );
  await adminRows(
    world,
    `insert into dependent (application_id, position, name, age, tshirt_size) values ($1, 0, $2, 6, '5-6')`,
    [application.id, `Little Example ${name}`],
  );
  await adminRows(
    world,
    `insert into guardian_consent_request (application_id, token_hash, locale, created_by)
     values ($1, $2, 'en', $3)`,
    [application.id, randomBytes(32), application.person],
  );
  await seedDocument(world, application.id, application.person, { question: Q_SHORT });
}

function idOf(name: string): Seeded {
  const found = scene.get(name);
  if (found === undefined) throw new Error(`no application ${name}`);
  return found;
}

/** The names of the scene's applications among some ids; an id of none is given as it is. */
function names(ids: readonly string[]): string[] {
  const byId = new Map([...scene].map(([name, { id }]) => [id, name]));
  return ids.map((id) => byId.get(id) ?? id).sort();
}

async function idsIn(client: Client, table: string, column: string): Promise<string[]> {
  const result = await client.query<{ id: string }>(
    `select distinct ${column}::text as id from ${table}`,
  );
  return result.rows.map((row) => row.id);
}

/** The applications a context reads with a bare statement. */
async function seen(context: Context): Promise<string[]> {
  return names(await asApp(world, context, (client) => idsIn(client, 'application', 'id')));
}

async function seenBy(person: string, permission: PermissionKey): Promise<string[]> {
  return seen(contextOf(await actorNow(world, person), permission));
}

const sorted = (list: readonly string[]): string[] => [...list].sort();

describe('8: the applications each role reaches', () => {
  const union = [...new Set([...IN_B, ...IN_REGION_A])];
  const cases: [keyof typeof staff, (typeof PERSONAL)[number], readonly string[]][] = [
    ['systemAdmin', 'applications.read', SENT],
    ['systemAdmin', 'applications.decide', SENT],
    ['systemAdmin', 'exports.people', SENT],
    ['director', 'applications.read', SENT],
    ['director', 'applications.decide', SENT],
    ['director', 'exports.people', SENT],
    ['coordinator', 'applications.read', SENT],
    ['coordinatorA', 'applications.read', IN_A],
    ['coordinatorA', 'applications.decide', IN_A],
    ['coordinatorA', 'exports.people', IN_A],
    ['coordinatorB', 'applications.read', IN_B],
    ['regionalA', 'applications.read', IN_REGION_A],
    ['regionalA', 'applications.decide', []],
    ['regionalA', 'exports.people', IN_REGION_A],
    ['both', 'applications.read', union],
    ['both', 'applications.decide', IN_B],
    ['both', 'exports.people', union],
    ...(['treasurer', 'treasurerA', 'editor'] as const).flatMap((who) =>
      PERSONAL.map((permission): [typeof who, typeof permission, readonly string[]] => [
        who,
        permission,
        [],
      ]),
    ),
  ];

  test.each(cases)('%s under %s', async (who, permission, expected) => {
    expect(await seenBy(staff[who], permission)).toEqual(sorted(expected));
  });

  test('an application of no region is in the sets of the organisation and of its season alone', async () => {
    const holders: string[] = [];
    for (const [who, person] of Object.entries(staff)) {
      if ((await seenBy(person, 'applications.read')).includes('aNoRegion')) holders.push(who);
    }
    expect(holders.sort()).toEqual(['coordinator', 'coordinatorA', 'director', 'systemAdmin']);
  });

  test.each(PERSONAL)('a Team Leader reaches none under %s: the way is limited', async (key) => {
    const leader = PERSONAS.find((who) => who.name === 'team leader of team A');
    const actor = leader === undefined ? undefined : actorOf(leader);
    if (actor === undefined) throw new Error('no persona');
    // The team's season is the scene's, so that only the condition stands between them and the rows.
    const placed = {
      ...actor,
      assignments: actor.assignments.map((each) => ({
        ...each,
        scope: { type: 'team' as const, id: actor.person, season: seasonA.id },
      })),
    };

    expect(await seen(contextOf(placed, key))).toEqual([]);
    // Nor when the season itself is named under the role's condition, which no policy here holds.
    expect(
      await seen(
        handMade(actor.person, key, {
          seasons: [seasonA.id],
          conditions: ['assignments_published'],
        }),
      ),
    ).toEqual([]);
  });

  test('the applicant reads their own, a draft too, and nothing of another; no context reads nothing', async () => {
    for (const name of ['draft', 'aRegionA']) {
      expect(await seen(own(idOf(name).person))).toEqual([name]);
      for (const key of PERSONAL) expect(await seenBy(idOf(name).person, key)).toEqual([name]);
    }
    expect(
      await asAppWithoutContext(world, (client) => idsIn(client, 'application', 'id')),
    ).toEqual([]);
  });

  test('a draft is in no set of staff, and the detail gives nothing of it', async () => {
    for (const person of Object.values(staff)) {
      for (const key of PERSONAL) expect(await seenBy(person, key)).not.toContain('draft');
    }
    const read = (name: string) =>
      asStaff(world, staff.director, 'applications.read', (client) =>
        readApplication(client, idOf(name).id),
      );
    expect(await read('draft')).toBeNull();
    expect(await read('aRegionA')).not.toBeNull();
  });

  test('the detail of an application out of reach is the same nothing as one that does not exist', async () => {
    const read = (person: string, id: string) =>
      asStaff(world, person, 'applications.read', (client) => readApplication(client, id));

    expect(await read(staff.coordinatorA, idOf('bRegionA').id)).toBeNull();
    expect(await read(staff.regionalA, idOf('aRegionB').id)).toBeNull();
    expect(await read(staff.treasurer, idOf('aRegionA').id)).toBeNull();
    expect(await read(staff.coordinatorA, '5ca1e009-0000-4000-8000-000000000009')).toBeNull();
    expect(await read(staff.regionalA, idOf('archivedRegionA').id)).not.toBeNull();
  });

  test('the list holds what the context reaches, its total and its counts with it', async () => {
    const list = (person: string) =>
      asStaff(world, person, 'applications.read', (client) =>
        listApplications(client, viewOf(new URLSearchParams())),
      );

    const ofA = await list(staff.coordinatorA);
    expect(names(ofA.rows.map((row) => row.id))).toEqual(sorted(IN_A));
    expect(ofA.total).toBe(IN_A.length);
    expect(ofA.counts).toMatchObject({ submitted: 3, withdrawn: 1, in_review: 0, declined: 0 });

    const ofRegion = await list(staff.regionalA);
    expect(names(ofRegion.rows.map((row) => row.id))).toEqual(sorted(IN_REGION_A));
    expect((await list(staff.treasurer)).total).toBe(0);
  });
});

describe("9: a Regional Coordinator's own applications from another region", () => {
  test('are in neither the list nor the search, though the person may read the rows', async () => {
    const regional = await seedStaff(world, [
      { role: 'regional_coordinator', region: places.regionA },
    ]);
    const mark = `Sofia${randomBytes(3).toString('hex')}`;
    const draft = await seedApplication(world, {
      season: seasonA,
      person: regional,
      status: 'draft',
      country: COUNTRY.regionB,
      givenName: mark,
    });
    const sent = await seedApplication(world, {
      season: seasonB,
      person: regional,
      country: COUNTRY.regionB,
      givenName: mark,
    });
    // One of the region with the same name: what the two answers do hold.
    const reached = await seedApplication(world, {
      season: seasonB,
      country: COUNTRY.regionA,
      givenName: mark,
    });

    const rows = await asStaff(world, regional, 'applications.read', (client) =>
      idsIn(client, 'application', 'id'),
    );
    // The control: the policies alone give the person their two rows in this context.
    expect(rows).toEqual(expect.arrayContaining([draft.id, sent.id, reached.id]));

    const view = viewOf(new URLSearchParams());
    const list = await asStaff(world, regional, 'applications.read', (client) =>
      listApplications(client, view),
    );
    const found = await asStaff(world, regional, 'applications.read', (client) =>
      searchApplications(client, view, mark),
    );
    const listed = list.rows.map((row) => row.id);
    expect(listed).toContain(reached.id);
    expect(listed).not.toContain(draft.id);
    expect(listed).not.toContain(sent.id);
    expect(list.total).toBe(listed.length);
    expect(Object.values(list.counts).reduce((sum, count) => sum + count, 0)).toBe(listed.length);
    expect(found.rows.map((row) => row.id)).toEqual([reached.id]);
    expect(found.total).toBe(1);
  });

  test("a Coordinator's own sent application of the season stays in the table, marked as their own", async () => {
    const season = await seasonIn(world, 'registration_open');
    const coordinator = await seedStaff(world, [{ role: 'coordinator', season: season.id }]);
    const mine = await seedApplication(world, { season, person: coordinator });
    const other = await seedApplication(world, { season });

    const { rows } = await asStaff(world, coordinator, 'applications.read', (client) =>
      listApplications(client, viewOf(new URLSearchParams())),
    );
    expect(new Map(rows.map((row) => [row.id, row.own]))).toEqual(
      new Map([
        [mine.id, true],
        [other.id, false],
      ]),
    );
  });
});

describe('10: a context made for another permission in the same place', () => {
  test.each([
    'roles.assign',
    'seasons.manage',
    'applications.read_contribution',
    'applications.notes',
    'applications.read_guardian',
  ] as const)('%s opens no application and nothing of one', async (permission) => {
    for (const person of [staff.coordinatorA, staff.director]) {
      const context = contextOf(await actorNow(world, person), permission);
      const reached = 'actor' in context ? context.actor : undefined;
      // The context does name the place, or the organisation: what closes the rows is the permission.
      expect((reached?.seasons.length ?? 0) + (reached?.permissions.length ?? 0)).toBe(1);

      await asApp(world, context, async (client) => {
        expect(await idsIn(client, 'application', 'id')).toEqual([]);
        for (const table of CHILD_TABLES) {
          expect(await idsIn(client, table, 'application_id'), table).toEqual([]);
        }
        // Nothing to lock or to change either.
        const changed = await client.query(
          `update application set status = 'in_review', version = version + 1`,
        );
        expect(changed.rowCount).toBe(0);
      });
    }
  });

  test("the Treasurer's contribution opens no row for the organisation", async () => {
    expect(await seenBy(staff.treasurer, 'applications.read_contribution')).toEqual([]);
    const list = await asStaff(world, staff.treasurer, 'applications.read_contribution', (client) =>
      listApplications(client, viewOf(new URLSearchParams())),
    );
    expect([list.rows, list.total]).toEqual([[], 0]);
  });
});

describe('11: what hangs off an application opens exactly where it does', () => {
  const people: [keyof typeof staff, readonly string[]][] = [
    ['director', SENT],
    ['coordinatorA', IN_A],
    ['regionalA', IN_REGION_A],
    ['treasurer', []],
    ['editor', []],
  ];

  // The applications other tests of this file add are not of the scene: only its own are compared.
  const ofScene = (ids: readonly string[]): string[] =>
    names(ids).filter((name) => scene.has(name));

  test.each(people)('%s under applications.read', async (who, expected) => {
    await asStaff(world, staff[who], 'applications.read', async (client) => {
      expect(ofScene(await idsIn(client, 'application', 'id'))).toEqual(sorted(expected));
      for (const table of CHILD_TABLES) {
        expect(ofScene(await idsIn(client, table, 'application_id')), table).toEqual(
          sorted(expected),
        );
      }
    });
  });

  test.each(['applications.decide', 'exports.people'] as const)(
    'under %s only what that work needs is open beside the application',
    async (permission) => {
      const open =
        permission === 'applications.decide'
          ? new Set(['document'])
          : new Set(['consent', 'dependent']);
      await asStaff(world, staff.coordinatorA, permission, async (client) => {
        for (const table of CHILD_TABLES) {
          expect(ofScene(await idsIn(client, table, 'application_id')), table).toEqual(
            open.has(table) ? sorted(IN_A) : [],
          );
        }
      });
    },
  );

  test("the digest of a guardian's link is given to nobody", async () => {
    for (const person of [staff.director, staff.systemAdmin]) {
      const refusal = await databaseRefusalOf(
        asStaff(world, person, 'applications.read', (client) =>
          client.query('select token_hash from guardian_consent_request'),
        ),
      );
      expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
    }
  });

  test.each(PERSONAL)(
    'a person and their address open with their application under %s',
    async (key) => {
      const bystander = await seedPerson(world, { givenName: 'Radu', email: newAddress('radu') });
      const draft = idOf('draft').person;
      for (const [who, expected] of [
        ['director', SENT],
        ['coordinatorA', IN_A],
        ['treasurer', []],
      ] as const) {
        const applicants = expected.map((name) => idOf(name).person);
        await asStaff(world, staff[who], key, async (client) => {
          for (const [table, column] of [
            ['person', 'id'],
            ['person_contact', 'person_id'],
          ] as const) {
            const open = new Set(await idsIn(client, table, column));
            const ofOurs = [...scene.values()]
              .map((each) => each.person)
              .filter((id) => open.has(id));
            expect(ofOurs.sort(), `${who} ${table}`).toEqual(sorted(applicants));
            // Their own row, and neither someone with only a draft nor someone who never applied.
            expect(open.has(staff[who])).toBe(true);
            expect(open.has(draft)).toBe(false);
            expect(open.has(bystander)).toBe(false);
          }
        });
      }
    },
  );

  test('a Regional Coordinator reads the people of their region alone', async () => {
    await asStaff(world, staff.regionalA, 'applications.read', async (client) => {
      const open = new Set(await idsIn(client, 'person_contact', 'person_id'));
      const reached = [...scene].filter(([, each]) => open.has(each.person)).map(([name]) => name);
      expect(reached.sort()).toEqual(sorted(IN_REGION_A));
    });
  });

  test('the names of a history are given to who reads the application, and to nobody else', async () => {
    const target = idOf('aRegionA');
    const people = (client: Client) =>
      client
        .query<{ person: string }>(
          `select person::text as person from application_people($1::uuid)`,
          [target.id],
        )
        .then((result) => result.rows.map((row) => row.person));

    expect(await asStaff(world, staff.regionalA, 'applications.read', people)).toEqual([
      target.person,
    ]);
    expect(await asStaff(world, staff.coordinatorB, 'applications.read', people)).toEqual([]);
    expect(await asStaff(world, staff.treasurer, 'applications.read', people)).toEqual([]);
    expect(await asStaff(world, staff.director, 'seasons.manage', people)).toEqual([]);
    // The applicant's own context holds no permission, and a person reads no colleague's name by it.
    expect(await asApp(world, own(target.person), people)).toEqual([]);
  });
});

describe('25: each reading leaves one record, with names and ids and nothing typed', () => {
  /** A list of one for a value alone: a filter may write one value either way. */
  const listed = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value]);

  test('the list: ids, statuses and bands as keys, countries in lower case, a church as true', async () => {
    const church = `Biserica ${randomBytes(4).toString('hex')}`;
    const target = await seedApplication(world, {
      season: seasonA,
      country: COUNTRY.regionA,
      church,
    });
    const [{ key } = { key: '' }] = await adminRows<{ key: string }>(
      world,
      'select church_key($1) as key',
      [church],
    );
    const query = new URLSearchParams([
      ['season', seasonA.id],
      ['status', 'submitted'],
      ['region', places.regionA],
      ['region', 'none'],
      ['country', COUNTRY.regionA],
      ['church', key],
      ['age', 'from_26'],
    ]);

    let total = -1;
    const records = await accessDuring(world, async () => {
      const list = await asStaff(world, staff.director, 'applications.read', (client) =>
        listApplications(client, viewOf(query)),
      );
      expect(list.rows.map((row) => row.id)).toEqual([target.id]);
      total = list.rows.length;
    });

    expect(records).toHaveLength(1);
    const [record] = records;
    expect(record).toMatchObject({
      kind: 'read',
      subject: 'application',
      row_count: total,
      actor: staff.director,
    });
    const filter = record?.filter ?? {};
    expect(listed(filter['season'])).toEqual([seasonA.id]);
    expect(listed(filter['status'])).toEqual(['submitted']);
    expect(listed(filter['region']).sort()).toEqual([places.regionA, 'none'].sort());
    expect(listed(filter['country'])).toEqual([COUNTRY.regionA.toLowerCase()]);
    expect(filter['church']).toBe(true);
    expect(listed(filter['age'])).toEqual(['from_26']);
    expect(textOf(record)).not.toContain(key);
    expect(textOf(record)).not.toContain(church);
  });

  test('a list without a filter is recorded all the same, and one that gives no row too', async () => {
    const records = await accessDuring(world, async () => {
      await asStaff(world, staff.treasurer, 'applications.read', (client) =>
        listApplications(client, viewOf(new URLSearchParams())),
      );
    });
    expect(records).toEqual([
      expect.objectContaining({ kind: 'read', subject: 'application', row_count: 0 }),
    ]);
  });

  test('the search says that there was one and never for what', async () => {
    const typed = `Cautat${randomBytes(4).toString('hex')}`;
    const records = await accessDuring(world, async () => {
      await asStaff(world, staff.director, 'applications.read', (client) =>
        searchApplications(client, viewOf(new URLSearchParams([['status', 'submitted']])), typed),
      );
    });

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      kind: 'read',
      subject: 'application',
      row_count: 0,
      filter: { search: true },
    });
    expect(listed(records[0]?.filter['status'])).toEqual(['submitted']);
    expect(textOf(records).toLowerCase()).not.toContain(typed.toLowerCase());
  });

  test('the detail: one record for everything of class C2, with the id; none when there was nothing', async () => {
    const target = idOf('aRegionA');
    const read = (id: string) =>
      asStaff(world, staff.director, 'applications.read', (client) => readApplication(client, id));

    const records = await accessDuring(world, () => read(target.id));
    expect(records).toEqual([
      {
        kind: 'read',
        subject: 'application',
        filter: { id: target.id },
        row_count: 1,
        actor: staff.director,
      },
    ]);
    expect(await accessDuring(world, () => read(idOf('draft').id))).toEqual([]);
  });

  test('the detail carries every answer but the emergency contact, and no trace of a sensitive group or a note', async () => {
    const target = idOf('aRegionA');
    const detail = textOf(
      await asStaff(world, staff.regionalA, 'applications.read', (client) =>
        readApplication(client, target.id),
      ),
    );

    for (const part of [
      'Biserica Exemplu',
      'Satul Exemplu',
      'An invented short answer',
      'Little Example aRegionA',
    ]) {
      expect(detail).toContain(part);
    }
    // Whom to reach is read when its own button is pressed (staff-record.integration.test.ts).
    expect(detail).not.toContain('Maria Example');
    expect(detail).not.toContain('emergency');
    expect(detail).not.toMatch(/sealed|medical|pastor|"notes?"|token/i);
  });

  test('a file: one record with ids, and none when no file was given', async () => {
    const target = idOf('aRegionA');
    const name = `papers-${randomBytes(4).toString('hex')}.pdf`;
    const file = await seedDocument(world, target.id, staff.director, { name });
    const read = (application: string) =>
      asStaff(world, staff.regionalA, 'applications.read', (client) =>
        readDocument(client, application, file.id),
      );

    const records = await accessDuring(world, async () => {
      expect(await read(target.id)).toEqual({ asset: file.asset, name });
    });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ kind: 'read', row_count: 1, actor: staff.regionalA });
    expect(textOf(records[0]?.filter)).toContain(file.id);
    expect(textOf(records)).not.toContain(name);

    // The same file under another application's id is no file of it.
    const none = await accessDuring(world, async () => {
      expect(await read(idOf('bRegionA').id)).toBeNull();
    });
    expect(none).toEqual([]);
  });

  test('an export: one record of its own kind, with the format and the keys of the columns', async () => {
    const view = viewOf(
      new URLSearchParams([
        ['season', seasonA.id],
        ['status', 'withdrawn'],
      ]),
    );
    const records = await accessDuring(world, async () => {
      const { rows } = await asStaff(world, staff.coordinatorA, 'exports.people', (client) =>
        exportRows(client, {
          view,
          columns: ['status', 'city', 'church'],
          locale: 'en',
          format: 'csv',
        }),
      );
      expect(rows).toHaveLength(1);
    });

    expect(records).toHaveLength(1);
    const [record] = records;
    expect(record).toMatchObject({
      kind: 'export',
      subject: 'application',
      row_count: 1,
      actor: staff.coordinatorA,
    });
    const written = textOf(record?.filter);
    for (const part of [seasonA.id, 'withdrawn', 'csv', 'city', 'church']) {
      expect(written).toContain(part);
    }
    for (const value of ['Biserica Exemplu', 'Satul Exemplu', 'Example']) {
      expect(written).not.toContain(value);
    }
  });

  test('the list of the reasons is one too', async () => {
    const records = await accessDuring(world, () =>
      asStaff(world, staff.director, 'audit.read', (client) => listReasons(client, 1)),
    );
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ kind: 'read', actor: staff.director, row_count: 0 });
  });

  test('no record of the file holds a name, an address or a church of an applicant', async () => {
    const rows = await adminRows<{ text: string }>(
      world,
      `select t::text as text from data_access_event t union all select t::text from audit_event t`,
    );
    const all = rows.map((row) => row.text).join('\n');
    expect(rows.length).toBeGreaterThan(5);
    expect(all).not.toMatch(/Biserica|Satul|Example|example\.org/);
    // The control of the pattern: the applications themselves hold each of them.
    expect(
      await adminCount(
        world,
        `select count(*) as n from application where core::text like '%Biserica%'`,
      ),
    ).toBeGreaterThan(0);
  });
});
