/**
 * Acceptance tests 20 and 22 of docs/slices/P1-13.md (decisions 5, 18 and 19): the internal notes of an
 * application, and the files staff add to one. Each rule the database holds by itself is asked of it with
 * bare statements too.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import type { Context } from '../../db/src/context.ts';
import { addDocument, readDocument, removeDocument } from '../src/staff/documents.ts';
import { deleteNote, listNotes, writeNote } from '../src/staff/notes.ts';
import {
  COUNTRY,
  type Places,
  type Seeded,
  type StaffSeason,
  accessDuring,
  asAdminUnder,
  asStaff,
  auditDuring,
  insertNote,
  seasonIn,
  seedApplication,
  seedAsset,
  seedDocument,
  seedRegions,
  seedStaff,
  staffErrorOf,
  textOf,
} from './staff-support.ts';
import {
  CHECK_VIOLATION,
  INSUFFICIENT_PRIVILEGE,
  LONG_TIMEOUT,
  Q_SHORT,
  type World,
  adminCount,
  adminRow,
  adminRows,
  asAdmin,
  asOwner,
  captureOutput,
  databaseRefusalOf,
  everythingIn,
  makeWorld,
  plainValuesInDatabase,
  rejectionOf,
  tableHolds,
  versionOf,
} from './support.ts';

let world: World;
let places: Places;
let season: StaffSeason;
let director: string;
let coordinator: string;
let colleague: string;
let organisation: string;
let regional: string;

beforeAll(async () => {
  world = await makeWorld();
  places = await seedRegions(world);
  season = await seasonIn(world, 'registration_open');
  director = await seedStaff(world, [{ role: 'director' }], { givenName: 'Dorina' });
  coordinator = await seedStaff(world, [{ role: 'coordinator', season: season.id }], {
    givenName: 'Corina',
  });
  colleague = await seedStaff(world, [{ role: 'coordinator', season: season.id }]);
  organisation = await seedStaff(world, [{ role: 'coordinator' }]);
  regional = await seedStaff(world, [{ role: 'regional_coordinator', region: places.regionA }]);
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

const application = (): Promise<Seeded> =>
  seedApplication(world, { season, country: COUNTRY.regionA });

// ---------------------------------------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------------------------------------

const list = (person: string, id: string) =>
  asStaff(world, person, 'applications.notes', (client) => listNotes(client, world.ring, id));

/** Writes a note through the function; gives the id of the row it added. */
async function write(person: string, id: string, text: string): Promise<string> {
  const before = new Set((await noteRows(id)).map((row) => row.id));
  await asStaff(world, person, 'applications.notes', (client) =>
    writeNote(client, world.ring, { application: id, text }),
  );
  const added = (await noteRows(id)).filter((row) => !before.has(row.id));
  expect(added).toHaveLength(1);
  return added[0]?.id ?? '';
}

const remove = (person: string, id: string, note: string) =>
  asStaff(world, person, 'applications.notes', (client) =>
    deleteNote(client, { application: id, note }),
  );

const noteRows = (id: string) =>
  adminRows<{ id: string; author: string }>(
    world,
    `select id::text as id, author::text as author from application_note
      where application_id = $1 order by created_at, id`,
    [id],
  );

describe('20: the internal notes', () => {
  test('are written and listed with their author’s name, and recorded by their id', async () => {
    const { id } = await application();
    const text = 'An invented note about\nthe second call';
    let note = '';
    const audit = await auditDuring(world, async () => {
      note = await write(coordinator, id, text);
    });
    expect(await noteRows(id)).toEqual([{ id: note, author: coordinator }]);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ entity_id: note, actor: coordinator });
    expect(textOf(audit)).not.toContain('invented note');

    for (const person of [director, colleague, organisation, coordinator]) {
      const records = await accessDuring(world, async () => {
        const notes = await list(person, id);
        expect(notes).toHaveLength(1);
        const shown = textOf(notes[0]);
        expect(shown).toContain(JSON.stringify(text).slice(1, -1));
        expect(shown).toContain('Corina');
        expect(shown).toContain(note);
      });
      expect(records).toEqual([
        expect.objectContaining({ subject: 'application_note', row_count: 1, actor: person }),
      ]);
    }
  });

  test('are listed to nobody else: a Regional Coordinator, the applicant, another season', async () => {
    const target = await application();
    await write(coordinator, target.id, 'An invented note for the team');
    const elsewhere = await seasonIn(world, 'registration_open');
    const other = await seedStaff(world, [{ role: 'coordinator', season: elsewhere.id }]);

    for (const person of [regional, target.person, other]) {
      const answer = await list(person, target.id).then(textOf, everythingIn);
      expect(answer).not.toContain('An invented note');
      await rejectionOf(
        asStaff(world, person, 'applications.notes', (client) =>
          writeNote(client, world.ring, { application: target.id, text: 'Another invented one' }),
        ),
      );
    }
    const asApplicant = await asOwner(world, target.person, (client) =>
      client.query('select id from application_note'),
    );
    expect(asApplicant.rowCount).toBe(0);
    expect(await noteRows(target.id)).toHaveLength(1);
  });

  test('are removed by their author and by who holds the permission for the organisation', async () => {
    const { id } = await application();
    const first = await write(coordinator, id, 'The first invented note');
    const second = await write(coordinator, id, 'The second invented note');
    const third = await write(coordinator, id, 'The third invented note');

    // A Coordinator of the same season reads them and removes none, by the function or a bare statement.
    const audit = await auditDuring(world, () => rejectionOf(remove(colleague, id, first)));
    expect(audit).toEqual([]);
    const reached = await asStaff(world, colleague, 'applications.notes', (client) =>
      client.query('delete from application_note where application_id = $1', [id]),
    );
    expect(reached.rowCount).toBe(0);
    expect(await noteRows(id)).toHaveLength(3);

    for (const [person, note] of [
      [coordinator, first],
      [organisation, second],
      [director, third],
    ] as const) {
      const removed = await auditDuring(world, () => remove(person, id, note));
      expect(removed).toHaveLength(1);
      expect(removed[0]).toMatchObject({ entity_id: note, actor: person });
      expect((await noteRows(id)).map((row) => row.id)).not.toContain(note);
    }
    expect(await noteRows(id)).toEqual([]);
  });

  test('a note is removed under its own application alone, and one that is gone is not found', async () => {
    const { id } = await application();
    const other = await application();
    const note = await write(coordinator, id, 'An invented note to keep');

    expect((await staffErrorOf(remove(coordinator, other.id, note))).reason).toBe('not_found');
    expect((await staffErrorOf(remove(coordinator, id, randomUUID()))).reason).toBe('not_found');
    expect(await noteRows(id)).toHaveLength(1);
    await remove(coordinator, id, note);
    expect((await staffErrorOf(remove(coordinator, id, note))).reason).toBe('not_found');
  });

  test('take 1 to 4,000 code points, and refuse 4,001 and none by the field', async () => {
    const { id } = await application();
    // Outside the first plane, so that a count of UTF-16 units would refuse the longest one.
    const longest = `${'n'.repeat(3999)}\u{1F54A}`;
    await write(coordinator, id, longest);
    expect(textOf(await list(coordinator, id))).toContain(longest);

    for (const text of ['n'.repeat(4001), `${'m'.repeat(4000)}\u{1F54A}`, '', '   \n  ']) {
      const error = await staffErrorOf(
        asStaff(world, coordinator, 'applications.notes', (client) =>
          writeNote(client, world.ring, { application: id, text }),
        ),
      );
      expect(error.reason).toBe('invalid');
      if (text.trim() !== '') expect(everythingIn(error)).not.toContain(text.slice(0, 50));
    }
    expect(await noteRows(id)).toHaveLength(1);
  });

  test('are at most a hundred for an application, by the function and by the database', async () => {
    const { id } = await application();
    for (let count = 0; count < 99; count += 1) {
      await insertNote(world, id, director, `Invented note ${String(count)}`);
    }
    await write(coordinator, id, 'The hundredth invented note');
    const over = await staffErrorOf(
      asStaff(world, coordinator, 'applications.notes', (client) =>
        writeNote(client, world.ring, { application: id, text: 'One invented note too many' }),
      ),
    );
    expect(over.reason).toBe('limit');
    const refusal = await databaseRefusalOf(
      insertNote(world, id, director, 'One invented note too many'),
    );
    expect(refusal).toMatchObject({ code: CHECK_VIOLATION, constraint: 'application_note_limit' });
    expect(await noteRows(id)).toHaveLength(100);
    // Another application has its own hundred, and a removed note leaves its place.
    await write(coordinator, (await application()).id, 'An invented note elsewhere');
    const [first] = await noteRows(id);
    await remove(director, id, first?.id ?? '');
    await write(coordinator, id, 'An invented note in its place');
    expect(await noteRows(id)).toHaveLength(100);
  }, 60_000);

  test('an update is refused to every role, and so is cutting the table away', async () => {
    const { id } = await application();
    const note = await write(coordinator, id, 'An invented note as it was written');
    const other = await write(coordinator, id, 'Another invented note');
    const sealedOf = (which: string) =>
      adminRow<{ text: string }>(
        world,
        'select t::text as text from application_note t where id = $1',
        [which],
      );
    const before = await sealedOf(note);
    const swap = `update application_note
        set sealed = (select sealed from application_note where id = $2) where id = $1`;

    for (const person of [coordinator, director]) {
      const refusal = await databaseRefusalOf(
        asStaff(world, person, 'applications.notes', (client) => client.query(swap, [note, other])),
      );
      expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
    }
    // The owner of the table has no policy of update: its statement reaches no row.
    const owner = await withClient(world.database.urls.migrator, (client) =>
      client.query(swap, [note, other]),
    );
    expect(owner.rowCount).toBe(0);
    const retention: Context = { system: 'retention' };
    for (const run of [
      (text: string, values: unknown[]) => asAdmin(world, (client) => client.query(text, values)),
      (text: string, values: unknown[]) =>
        asAdminUnder(world, retention, (client) => client.query(text, values)),
    ]) {
      for (const [text, values] of [
        [swap, [note, other]],
        [`update application_note set author = $2 where id = $1`, [note, director]],
        ['truncate application_note', []],
      ] as [string, unknown[]][]) {
        expect(await databaseRefusalOf(run(text, values)), text).toMatchObject({
          code: CHECK_VIOLATION,
          constraint: 'application_note_guard',
        });
      }
    }
    expect(await sealedOf(note)).toEqual(before);
  });

  test('nobody writes a note in a colleague’s name or with a moment of their own', async () => {
    const { id } = await application();
    const key = world.ring.active('note').id;
    for (const [column, value] of [
      ['author', director],
      ['created_at', '2026-01-01T00:00:00Z'],
    ] as const) {
      const refusal = await databaseRefusalOf(
        asStaff(world, coordinator, 'applications.notes', (client) =>
          client.query(
            `insert into application_note (id, application_id, key_id, sealed, ${column})
             values (gen_random_uuid(), $1, $2, '\\x00', $3)`,
            [id, key, value],
          ),
        ),
      );
      expect(refusal.code, column).toBe(INSUFFICIENT_PRIVILEGE);
    }
    // A row under another kind's key is none of this table's.
    const refusal = await databaseRefusalOf(
      asStaff(world, coordinator, 'applications.notes', (client) =>
        client.query(
          `insert into application_note (id, application_id, key_id, sealed)
           values (gen_random_uuid(), $1, $2, '\\x00')`,
          [id, world.ring.active('pastor').id],
        ),
      ),
    );
    expect(refusal).toMatchObject({ code: CHECK_VIOLATION, constraint: 'c3_key_current' });
    expect(await noteRows(id)).toEqual([]);
  });

  test('no plain text of a note is in a table, a record or what the process writes out', async () => {
    const { id } = await application();
    const mark = `notita-${randomUUID()}`;
    const output = captureOutput();
    let written: string;
    try {
      const note = await write(coordinator, id, `An invented note, ${mark}`);
      expect(textOf(await list(director, id))).toContain(mark);
      // A note that is refused is in no error either.
      const error = await staffErrorOf(
        asStaff(world, coordinator, 'applications.notes', (client) =>
          writeNote(client, world.ring, { application: id, text: mark.repeat(200) }),
        ),
      );
      expect(everythingIn(error)).not.toContain(mark);
      expect(await plainValuesInDatabase(world, [mark])).toEqual([]);
      await remove(coordinator, id, note);
    } finally {
      written = output.stop();
    }
    expect(written).not.toContain(mark);
    expect(await plainValuesInDatabase(world, [mark])).toEqual([]);
    // The control of the search: a text that does stand in a table is found by it.
    expect(await tableHolds(world, 'application', 'Biserica Exemplu')).toBe(true);
  });

  test('the history says nothing of a note, and names none of its authors', async () => {
    const target = await application();
    const events = () =>
      adminCount(world, 'select count(*) as n from application_event where application_id = $1', [
        target.id,
      ]);
    const note = await write(coordinator, target.id, 'An invented note nobody is told of');
    await remove(coordinator, target.id, note);
    await write(coordinator, target.id, 'An invented note that stays');
    expect(await events()).toBe(0);

    const peopleOf = (person: string, text: string) => (client: Client) =>
      client.query<{ person: string }>(text, [target.id]).then((result) => {
        expect(person).not.toBe('');
        return result.rows.map((row) => row.person);
      });
    const history = 'select person::text as person from application_people($1)';
    const authors = 'select person::text as person from application_note_authors($1)';
    expect(
      await asStaff(world, director, 'applications.read', peopleOf(director, history)),
    ).toEqual([]);
    expect(
      await asStaff(world, director, 'applications.notes', peopleOf(director, authors)),
    ).toEqual([coordinator]);
    // The names of the authors are given where the notes are, and not to who reads the application alone.
    expect(
      await asStaff(world, director, 'applications.read', peopleOf(director, authors)),
    ).toEqual([]);
    expect(
      await asStaff(world, regional, 'applications.notes', peopleOf(regional, authors)),
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------------------------

async function add(
  person: string,
  id: string,
  name: string,
  other: { expected?: number } = {},
): Promise<string> {
  const asset = await seedAsset(world, person);
  const expected = other.expected ?? (await versionOf(world, id));
  await asStaff(world, person, 'applications.decide', (client) =>
    addDocument(client, { application: id, asset, name, expected }),
  );
  return asset;
}

interface FileRow extends Record<string, unknown> {
  id: string;
  question_key: string | null;
  name: string | null;
  asset: string;
  uploaded_by: string;
}

const files = (id: string): Promise<FileRow[]> =>
  adminRows<FileRow>(
    world,
    `select id::text as id, question_key, name, asset_id::text as asset, uploaded_by::text as uploaded_by
       from document where application_id = $1 order by created_at, id`,
    [id],
  );

const eventKinds = async (id: string): Promise<string[]> =>
  (
    await adminRows<{ kind: string }>(
      world,
      'select kind from application_event where application_id = $1 order by created_at, id',
      [id],
    )
  ).map((row) => row.kind);

describe('22: the files of an application', () => {
  test('one that staff add has a name, no question and its event; its name is in no record', async () => {
    const { id } = await application();
    const name = `Recomandare ${randomUUID()}.pdf`;
    let asset = '';
    const audit = await auditDuring(world, async () => {
      asset = await add(coordinator, id, name);
    });

    expect(await files(id)).toEqual([
      expect.objectContaining({ question_key: null, name, asset, uploaded_by: coordinator }),
    ]);
    expect(await eventKinds(id)).toEqual(['document_added']);
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actor).toBe(coordinator);
    // The file store's own row has no name, and neither the trail nor the history holds it.
    expect(await plainValuesInDatabase(world, [name])).toEqual([`document: ${name}`]);
  });

  test('a Regional Coordinator reads one of their region and adds and removes none', async () => {
    const { id } = await application();
    const asset = await add(coordinator, id, 'An invented letter.pdf');
    const [file] = await files(id);
    const document = file?.id ?? '';

    expect(
      await asStaff(world, regional, 'applications.read', (client) =>
        readDocument(client, id, document),
      ),
    ).toEqual({ asset, name: 'An invented letter.pdf' });
    await rejectionOf(add(regional, id, 'theirs.pdf'));
    await rejectionOf(
      asStaff(world, regional, 'applications.decide', (client) =>
        removeDocument(client, { application: id, document }),
      ),
    );
    // Past the functions, in the two contexts this person can have made.
    for (const permission of ['applications.read', 'applications.decide'] as const) {
      const refusal = await databaseRefusalOf(
        asStaff(world, regional, permission, (client) =>
          client.query(
            `insert into document (application_id, asset_id, uploaded_by, name) values ($1, $2, $3, 'theirs.pdf')`,
            [id, asset, regional],
          ),
        ),
      );
      expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
      const deleted = await asStaff(world, regional, permission, (client) =>
        client.query('delete from document where id = $1', [document]),
      );
      expect(deleted.rowCount).toBe(0);
    }
    expect(await files(id)).toHaveLength(1);
  });

  test('one of another region, another application or none is null', async () => {
    const { id } = await application();
    const far = await seedApplication(world, { season, country: COUNTRY.regionB });
    const here = await seedDocument(world, id, coordinator, { name: 'here.pdf' });
    const there = await seedDocument(world, far.id, coordinator, { name: 'there.pdf' });
    const read = (person: string, of: string, document: string) =>
      asStaff(world, person, 'applications.read', (client) => readDocument(client, of, document));

    expect(await read(regional, far.id, there.id)).toBeNull();
    expect(await read(director, id, there.id)).toBeNull();
    expect(await read(director, id, randomUUID())).toBeNull();
    expect(await read(director, id, here.id)).toEqual({ asset: here.asset, name: 'here.pdf' });
  });

  test('removing gives the asset to delete, takes the row and writes its event', async () => {
    const { id } = await application();
    const asset = await add(coordinator, id, 'An invented letter.pdf');
    const [file] = await files(id);
    const audit = await auditDuring(world, async () => {
      const removed = await asStaff(world, director, 'applications.decide', (client) =>
        removeDocument(client, { application: id, document: file?.id ?? '' }),
      );
      expect(removed).toEqual({ asset });
    });

    expect(await files(id)).toEqual([]);
    expect(await eventKinds(id)).toEqual(['document_added', 'document_removed']);
    expect(audit).toHaveLength(1);
    expect(textOf(audit)).not.toContain('invented letter');
  });

  test('the applicant’s answer to a question is never removed by staff', async () => {
    const target = await application();
    const answer = await seedDocument(world, target.id, target.person, {
      question: Q_SHORT,
      name: 'answer.pdf',
    });

    // It is read like the others.
    expect(
      await asStaff(world, coordinator, 'applications.read', (client) =>
        readDocument(client, target.id, answer.id),
      ),
    ).toMatchObject({ asset: answer.asset });
    for (const person of [coordinator, director]) {
      const error = await staffErrorOf(
        asStaff(world, person, 'applications.decide', (client) =>
          removeDocument(client, { application: target.id, document: answer.id }),
        ),
      );
      expect(error.reason).toBe('not_found');
      const deleted = await asStaff(world, person, 'applications.decide', (client) =>
        client.query('delete from document where id = $1', [answer.id]),
      );
      expect(deleted.rowCount).toBe(0);
    }
    expect(await files(target.id)).toHaveLength(1);
    expect(await eventKinds(target.id)).toEqual([]);
  });

  test('staff add no file in the place of an answer, without a name, or in a colleague’s', async () => {
    const { id } = await application();
    const asset = await seedAsset(world, coordinator);
    const insert = (columns: string, values: unknown[]) =>
      databaseRefusalOf(
        asStaff(world, coordinator, 'applications.decide', (client) =>
          client.query(
            `insert into document (application_id, asset_id, uploaded_by, name, question_key) values (${columns})`,
            values,
          ),
        ),
      );
    const answered = await insert(`$1, $2, $3, 'x.pdf', $4`, [id, asset, coordinator, Q_SHORT]);
    expect(answered.code).toBe(INSUFFICIENT_PRIVILEGE);
    const inNameOf = await insert(`$1, $2, $3, 'x.pdf', null`, [id, asset, director]);
    expect(inNameOf.code).toBe(INSUFFICIENT_PRIVILEGE);
    const unnamed = await insert(`$1, $2, $3, null, null`, [id, asset, coordinator]);
    expect(unnamed).toMatchObject({ code: CHECK_VIOLATION, constraint: 'document_named' });
  });

  test('twenty are taken and the twenty-first is refused', async () => {
    const { id } = await application();
    for (let count = 0; count < 19; count += 1) {
      await seedDocument(world, id, coordinator, { name: `file-${String(count)}.pdf` });
    }
    await add(coordinator, id, 'the-twentieth.pdf');
    const before = await eventKinds(id);
    const asset = await seedAsset(world, coordinator);
    const expected = await versionOf(world, id);
    const error = await staffErrorOf(
      asStaff(world, coordinator, 'applications.decide', (client) =>
        addDocument(client, { application: id, asset, name: 'one-too-many.pdf', expected }),
      ),
    );
    expect(error.reason).toBe('limit');
    expect(await files(id)).toHaveLength(20);
    expect(await eventKinds(id)).toEqual(before);
  });

  test('a stale version is refused, and a name that is empty, longer than 200 or with a control', async () => {
    const { id } = await application();
    const version = await versionOf(world, id);
    const stale = await staffErrorOf(add(coordinator, id, 'late.pdf', { expected: version - 1 }));
    expect(stale.reason).toBe('stale');
    for (const name of ['', `${'a'.repeat(197)}.pdf`, 'two\nlines.pdf']) {
      const error = await staffErrorOf(add(coordinator, id, name));
      expect(error.reason, JSON.stringify(name.slice(0, 12))).toBe('invalid');
      if (name !== '') expect(everythingIn(error)).not.toContain(name);
    }
    expect(await files(id)).toEqual([]);
    expect(await eventKinds(id)).toEqual([]);

    // Two hundred are taken.
    await add(coordinator, id, `${'a'.repeat(196)}.pdf`);
    expect(await files(id)).toHaveLength(1);
  });

  test('none is added to or removed from an application out of reach or not sent', async () => {
    const elsewhere = await seasonIn(world, 'registration_open');
    const far = await seedApplication(world, { season: elsewhere });
    const draft = await seedApplication(world, { season, status: 'draft' });
    for (const id of [far.id, draft.id, randomUUID()]) {
      const error = await staffErrorOf(add(coordinator, id, 'nowhere.pdf', { expected: 1 }));
      expect(error.reason).toBe('not_found');
    }
    const file = await seedDocument(world, far.id, director, { name: 'far.pdf' });
    const error = await staffErrorOf(
      asStaff(world, coordinator, 'applications.decide', (client) =>
        removeDocument(client, { application: far.id, document: file.id }),
      ),
    );
    expect(error.reason).toBe('not_found');
    expect(await files(far.id)).toHaveLength(1);
  });
});
