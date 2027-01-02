// Whom the history names (docs/slices/P1-22.md, section 3.9 and repair 11), over a database: a name is shown only to who
// may see that person today, so the reader who holds `audit.read` alone reads the same rows without one; the reason
// given before private answers were opened comes with them; and every reading of names and of reasons is itself recorded.
// Narrowed to whom it is about, the list holds what the reader may open of that person, and says of nothing else that it
// was opened.
// The records are written by `recordAccess` and `recordChange` in the context of who did them, as the pages do.
//
// Every name is invented.
import { randomBytes, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { translator } from '@platform/i18n';

import { recordAccess, recordChange } from '../../../packages/db/src/records.ts';
import { insertRow, seedRowsSeason } from '../../../packages/apply/test/staff-rows.ts';
import { actorNow, seedStaff } from '../../../packages/apply/test/staff-support.ts';
import {
  adminRow,
  adminRows,
  asApp,
  insertSealed,
  LONG_TIMEOUT,
  makeWorld,
  newAddress,
  own,
  SEALED_TABLES,
  seedPerson,
  withAppPool,
  type World,
} from '../../../packages/apply/test/support.ts';
import { type Line, linesOf } from '../src/components/audit/lines.ts';
import { type HistoryView, loadHistory, loadHistoryFile } from '../src/components/audit/load.ts';
import { dayOf, lineText, recordLines } from '../src/components/audit/words.ts';

let world: World;
let season: Awaited<ReturnType<typeof seedRowsSeason>>;
let director: string;
let admin: string;
/** Someone whose added role holds `audit.read` and nothing else. */
let auditor: string;
let applicant: { id: string; person: string };
let draft: { id: string; person: string };
/** An application of another season, and who reads the applications of that season only, with `audit.read`. */
let elsewhere: { id: string; person: string };
let partial: string;
let medical: string;

const REASON = 'A parent called about an allergy';

const read = (person: string, record: Parameters<typeof recordAccess>[1]) =>
  asApp(world, own(person), (client) => recordAccess(client, record));
const change = (person: string, record: Parameters<typeof recordChange>[1]) =>
  asApp(world, own(person), (client) => recordChange(client, record));

beforeAll(async () => {
  world = await makeWorld();
  season = await seedRowsSeason(world, { name: 'Example Season' });
  director = await seedStaff(world, [{ role: 'director' }], { givenName: 'Dan' });
  admin = await seedStaff(world, [{ role: 'system_admin' }], { givenName: 'Ana' });
  await adminRows(world, `insert into role (key, name) values ('example_auditor', 'Auditor')`);
  await adminRows(
    world,
    `insert into role_scope (role, scope_type) values ('example_auditor', 'org')`,
  );
  await adminRows(
    world,
    `insert into role_permission (role, permission) values ('example_auditor', 'audit.read')`,
  );
  auditor = await seedStaff(world, [{ role: 'example_auditor' as 'director' }], {
    givenName: 'Vera',
  });
  const mihai = await seedPerson(world, { givenName: 'Mihai', email: newAddress('applicant') });
  applicant = await insertRow(world, { season, person: mihai });
  draft = await insertRow(world, { season, status: 'draft' });
  const other = await seedRowsSeason(world, { name: 'Example Season Elsewhere' });
  const nadia = await seedPerson(world, { givenName: 'Nadia', email: newAddress('applicant') });
  elsewhere = await insertRow(world, { season: other, person: nadia });
  partial = await seedStaff(world, [
    { role: 'example_auditor' as 'director' },
    { role: 'coordinator', season: other.id },
  ]);
  medical = await insertSealed(
    world,
    SEALED_TABLES.medical,
    applicant.id,
    { hasNeeds: false },
    { complete: true },
  );
  for (const id of [applicant.id, draft.id, elsewhere.id]) {
    await read(admin, { kind: 'read', subject: 'application', filter: { id }, rowCount: 1 });
  }
  await adminRows(
    world,
    `insert into c3_access_reason (person_id, application_id, reason) values ($1, $2, $3)`,
    [admin, applicant.id, REASON],
  );
  await read(admin, {
    kind: 'read',
    subject: 'application_medical',
    filter: { id: medical },
    rowCount: 1,
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

/** The history as someone reads it, at the address `query` narrows. */
async function historyAs(person: string, query: Record<string, string>): Promise<HistoryView> {
  const actor = await actorNow(world, person);
  const url = new URL('https://app.example.org/settings/history');
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  return withAppPool(world, (pool) => loadHistory(pool, actor, url));
}

/** What the administrator opened of a thing, as someone reads it. */
const readsAs = (person: string, what: string): Promise<HistoryView> =>
  historyAs(person, { show: 'opened', who: admin, what });

/** The records of reads of a subject that someone left, each its filter. */
async function recordedBy(person: string, subject: string): Promise<unknown[]> {
  const rows = await adminRows<{ filter: unknown }>(
    world,
    `select filter from data_access_event where actor_person = $1 and subject = $2 order by id`,
    [person, subject],
  );
  return rows.map((row) => row.filter);
}

describe('the names of the history', () => {
  test('are of whom the reader may see today, and of nobody else', async () => {
    const page = await readsAs(director, 'application');
    // The rows are all there; the names are not: nobody of the staff sees a draft.
    const rows = [elsewhere.id, draft.id, applicant.id];
    expect(page.entries.map((entry) => entry.told.ids[0])).toEqual(rows);
    const names = (found: typeof page.found) => rows.map((id) => found.people.get(id)?.name);
    expect(names(page.found)).toEqual(['Nadia Example', undefined, 'Mihai Example']);
    expect(page.found.people.get(applicant.id)).toEqual({
      person: applicant.person,
      name: 'Mihai Example',
      application: applicant.id,
    });
    // Who reads the applications of one season names its people alone.
    const near = await readsAs(partial, 'application');
    expect(near.entries.map((entry) => entry.told.ids[0])).toEqual(rows);
    expect(names(near.found)).toEqual(['Nadia Example', undefined, undefined]);
  });

  test('are none for whoever holds audit.read alone, who reads the same rows', async () => {
    const page = await readsAs(auditor, 'application');
    expect(page.entries).toHaveLength(3);
    expect(page.entries[0]?.givenName).toBe('Ana');
    expect(page.found.people.size).toBe(0);
    expect(await recordedBy(auditor, 'audit_people')).toEqual([]);
  });

  test('are recorded as read, by the people named', async () => {
    const before = await recordedBy(director, 'audit_people');
    await readsAs(director, 'application');
    const after = await recordedBy(director, 'audit_people');
    const [record, ...more] = after.slice(before.length) as { id: string[] }[];
    expect(more).toEqual([]);
    expect(record?.id.toSorted()).toEqual([applicant.person, elsewhere.person].toSorted());
  });

  test('of the private answers are only for who opens them without a reason', async () => {
    const plain = await readsAs(director, 'health');
    expect(plain.found.people.get(medical)?.name).toBe('Mihai Example');
    // The administrator opens them with a reason only: the row stays without a name, and the reason has one.
    const limited = await readsAs(admin, 'health');
    expect(limited.found.people.get(medical)).toBeUndefined();
    expect(limited.found.people.get(applicant.id)?.name).toBe('Mihai Example');
  });

  test('of a record of many are the ones a line gives, and take no other row its name', async () => {
    // A file of a season's private answers names every application it held, a record for each part of them.
    const others = () => Array.from({ length: 80 }, () => randomUUID());
    const more: string[] = [];
    for (let n = 0; n < 3; n += 1) more.push((await insertRow(world, { season })).id);
    const parts = [[applicant.id, ...more, ...others()], others()];
    await read(partial, {
      kind: 'read',
      subject: 'application',
      filter: { id: elsewhere.id },
      rowCount: 1,
    });
    for (const part of parts) {
      await read(partial, {
        kind: 'export',
        subject: 'application_medical',
        filter: { application_id: part },
        rowCount: part.length,
      });
    }
    const page = await historyAs(director, { who: partial });
    // The newest first; before them stand the pages of the history they opened themselves.
    expect(page.entries.slice(0, 3).map((entry) => entry.told.ids.length)).toEqual([80, 84, 1]);
    expect(page.found.people.get(elsewhere.id)?.name).toBe('Nadia Example');
    expect(page.found.people.get(applicant.id)?.name).toBe('Mihai Example');
    // The fourth is counted by its line, and their name is not read.
    expect([applicant.id, ...more].map((id) => page.found.people.has(id))).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });

  test('of a consent given by the link are found through the asking its record names', async () => {
    const asking = await adminRow<{ id: string }>(
      world,
      `insert into guardian_consent_request (application_id, token_hash, locale, created_by)
       values ($1, $2, 'en', $3) returning id::text as id`,
      [applicant.id, randomBytes(32), applicant.person],
    );
    await adminRows(
      world,
      `insert into audit_event (actor_system, action, entity, entity_id)
       values ('guardian-consent', 'application.guardian_consent', 'guardian_consent_request', $1)`,
      [asking.id],
    );
    const page = await historyAs(director, { show: 'changes', what: 'application' });
    expect(page.entries[0]?.told.what).toBe('consentRequest');
    expect(page.found.people.get(asking.id)?.name).toBe('Mihai Example');
  });

  test('of a change follow the permission of the thing changed', async () => {
    const mihaisRole = await adminRow<{ id: string }>(
      world,
      `insert into role_assignment (person_id, role, scope_type, reason)
       values ($1, 'treasurer', 'org', 'Keeps the accounts') returning id::text as id`,
      [applicant.person],
    );
    const request = await adminRow<{ id: string }>(
      world,
      `insert into data_request (person_id, kind) values ($1, 'export') returning id::text as id`,
      [applicant.person],
    );
    await change(admin, {
      action: 'role_assignment.grant',
      entity: 'role_assignment',
      entityId: mihaisRole.id,
      fields: ['role'],
    });
    await change(admin, {
      action: 'data_request.close',
      entity: 'data_request',
      entityId: request.id,
      fields: ['closed_at'],
    });
    const changesAs = (person: string) => historyAs(person, { show: 'changes' });
    const { found } = await changesAs(director);
    expect(found.people.get(request.id)?.name).toBe('Mihai Example');
    expect(found.roles.get(mihaisRole.id)).toEqual({
      person: applicant.person,
      name: 'Mihai Example',
      application: undefined,
      role: 'treasurer',
      roleName: expect.any(String) as string,
      reason: 'Keeps the accounts',
    });
    const blind = await changesAs(auditor);
    expect(blind.entries.map((entry) => entry.key)).toEqual(
      expect.arrayContaining(['role_assignment.grant', 'data_request.close']),
    );
    expect(blind.found.people.size + blind.found.roles.size).toBe(0);
  });
});

describe('the private parts recorded by their application', () => {
  // The notes and the private answers of a season are recorded by the application itself, which the permission for the
  // applications would name: the permission of the part decides, as it does for a row of the health answers.
  const SUBJECTS = ['application_note', 'application_sensitive_answer'];
  let asker: string;
  let mine: Awaited<ReturnType<typeof insertRow>>;
  let theirs: Awaited<ReturnType<typeof insertRow>>;

  beforeAll(async () => {
    asker = await seedStaff(world, [{ role: 'director' }], { givenName: 'Petra' });
    mine = await insertRow(world, { season, person: asker });
    const mihai = await seedPerson(world, { givenName: 'Radu', email: newAddress('applicant') });
    theirs = await insertRow(world, { season, person: mihai });
    for (const { id } of [theirs, mine]) {
      for (const subject of SUBJECTS) {
        const filter = { application_id: id };
        await read(partial, { kind: 'read', subject, filter, rowCount: 1 });
      }
    }
  }, LONG_TIMEOUT);

  /** The sentence of a line, in one piece. */
  const sentenceOf = (line: Line | undefined): string => {
    if (line === undefined) throw new Error('The entry has no line');
    return lineText(translator('en'), 'en', line)
      .sentence.map(({ text }) => text)
      .join('');
  };

  /** The sentences of the openings of the private parts, and what the fold of each says of its identifier. */
  const told = async (person: string, query: Record<string, string> = {}) => {
    const view = await historyAs(person, { show: 'opened', who: partial, ...query });
    const entries = view.entries.filter(({ key }) => SUBJECTS.includes(key.replace('read.', '')));
    return entries.map((entry) => {
      const [line] = linesOf([entry], view.found, 'en', dayOf).flatMap(({ lines }) => lines);
      const says = sentenceOf(line);
      return `${says} ${recordLines(entry).join('; ')}`.replace(/^\S+ Example opened /, '');
    });
  };

  test('name whom the reader opens them of without a reason, and never the reader', async () => {
    expect(await told(asker)).toEqual([
      'the private answers of an applicant. ',
      'the notes on an application. ',
      `the private answers of Radu Example. application_id: ${theirs.id}`,
      `the notes on Radu Example's application. application_id: ${theirs.id}`,
    ]);
    // Their colleague, who did not apply, reads the same four with their names.
    expect((await told(director))[0]).toContain('of Petra Example.');
  });

  test('name nobody to who opens them with a reason only, nor are they in the list about that person', async () => {
    const limited = await told(admin);
    expect(limited).toHaveLength(4);
    expect(limited.join()).not.toMatch(/Petra|Radu|application_id/);
    const about = { about: theirs.person };
    expect(await told(admin, about)).toEqual([]);
    expect(await told(director, about)).toHaveLength(2);
    // The page says that something is left out, by what the reader may open and not by what there is.
    const of = async (person: string, whom: string) =>
      (await historyAs(person, { show: 'opened', about: whom })).partly;
    expect(await of(admin, theirs.person)).toBe(true);
    expect(await of(asker, asker)).toBe(true);
    expect(await of(director, theirs.person)).toBe(false);
    expect((await historyAs(admin, {})).partly).toBe(false);
  });

  test('a reason given to open them names nobody to the person they are about', async () => {
    await adminRows(
      world,
      `insert into c3_access_reason (person_id, application_id, reason) values ($1, $2, $3)`,
      [admin, mine.id, 'The leader of her team asked'],
    );
    const reason = await adminRow<{ id: string }>(
      world,
      `select id::text as id from c3_access_reason where application_id = $1`,
      [mine.id],
    );
    await change(admin, {
      action: 'c3_access_reason.create',
      entity: 'c3_access_reason',
      entityId: reason.id,
    });
    const line = async (person: string) => {
      const view = await historyAs(person, { show: 'changes', what: 'reasons' });
      const [first] = linesOf(view.entries, view.found, 'en', dayOf).flatMap(({ lines }) => lines);
      return sentenceOf(first);
    };
    expect(await line(director)).toBe(
      "Ana Example gave a reason to open Petra Example's private answers.",
    );
    expect(await line(asker)).toBe('Ana Example gave a reason to open private answers.');
  });
});

describe('the reasons of the history', () => {
  test('come with the private answers opened while they were alive, and are recorded as read', async () => {
    const page = await readsAs(director, 'health');
    expect(page.found.reasons.map((each) => [each.person, each.application, each.reason])).toEqual([
      [admin, applicant.id, REASON],
    ]);
    expect(await recordedBy(director, 'c3_access_reason')).toContainEqual({
      id: page.found.reasons.map((each) => each.id),
    });
  });

  test('are of the moment something private was opened, not of the hours around it', async () => {
    // Given and run out between two openings: nothing on the page was opened with it.
    await adminRows(
      world,
      `insert into c3_access_reason (person_id, application_id, reason, created_at, expires_at)
       select $1, $2, 'Given long before', now() - interval '3 hours', now() - interval '150 minutes'`,
      [admin, applicant.id],
    );
    const early = await adminRow<{ id: string }>(
      world,
      `insert into data_access_event (occurred_at, actor_person, kind, subject, filter, row_count)
       values (now() - interval '5 hours', $1, 'read', 'application_medical', '{}', 1)
       returning id::text as id`,
      [admin],
    );
    const page = await readsAs(director, 'health');
    expect(page.entries.map((entry) => entry.id)).toContain(`r${early.id}`);
    expect(page.found.reasons.map((each) => each.reason)).toEqual([REASON]);
  });

  test('are not read for a page that opened nothing private', async () => {
    const before = await recordedBy(auditor, 'c3_access_reason');
    const page = await readsAs(auditor, 'application');
    expect(page.found.reasons).toEqual([]);
    expect(await recordedBy(auditor, 'c3_access_reason')).toEqual(before);
  });
});

describe('the history of one person', () => {
  /** What the lines about someone are of, each once. */
  const kinds = (view: HistoryView): string[] =>
    [...new Set(view.entries.map((entry) => entry.key))].toSorted();

  test('holds who opened what is theirs, for whoever opens it without a reason', async () => {
    const view = await historyAs(director, { show: 'opened', about: applicant.person });
    expect(view.about).toBe('Mihai Example');
    expect(kinds(view)).toEqual(['read.application', 'read.application_medical']);
    // Nobody else's rows are among them.
    expect(view.entries.flatMap((entry) => entry.told.ids)).not.toContain(elsewhere.id);
    expect(view.entries.flatMap((entry) => entry.told.ids)).not.toContain(draft.id);
  });

  test('says nothing of the private answers to whoever opens them with a reason only', async () => {
    const view = await historyAs(admin, { show: 'opened', about: applicant.person });
    expect(kinds(view)).toEqual(['read.application']);
    // The same reading stands in the list of everybody, where no name is beside it.
    const all = await historyAs(admin, { show: 'opened', what: 'health' });
    expect(all.entries.length).toBeGreaterThan(0);
  });

  test('is empty for whoever may open nothing of the person, and has no name', async () => {
    // Nadia holds no role; whoever holds or held one is among the names of the list of who did it.
    const view = await historyAs(auditor, { show: 'opened', about: elsewhere.person });
    expect([view.entries, view.about]).toEqual([[], undefined]);
  });

  test('tells a person nothing of the private answers they gave themselves', async () => {
    const own = await insertRow(world, { season, person: director });
    const health = await insertSealed(
      world,
      SEALED_TABLES.medical,
      own.id,
      { hasNeeds: false },
      { complete: true },
    );
    await read(admin, {
      kind: 'read',
      subject: 'application',
      filter: { id: own.id },
      rowCount: 1,
    });
    await read(admin, {
      kind: 'read',
      subject: 'application_medical',
      filter: { id: health },
      rowCount: 1,
    });
    const view = await historyAs(director, { show: 'opened', about: director });
    expect(kinds(view)).not.toContain('read.application_medical');
  });

  test('leaves out what they opened of their own, which the list of everybody holds', async () => {
    const filter = { id: applicant.id };
    await read(applicant.person, { kind: 'read', subject: 'application', filter, rowCount: 1 });
    const readers = (view: HistoryView) => view.entries.map((entry) => entry.person);
    const about = await historyAs(director, { show: 'opened', about: applicant.person });
    expect(readers(about)).toContain(admin);
    expect(readers(about)).not.toContain(applicant.person);
    expect(readers(await historyAs(director, { show: 'opened' }))).toContain(applicant.person);
  });

  test('is recorded with the identifier it was narrowed to', async () => {
    await historyAs(director, { show: 'opened', about: applicant.person });
    const read = await recordedBy(director, 'data_access_event');
    expect(read.at(-1)).toEqual({ show: 'opened', about: applicant.person });
  });
});

describe('the file of the history', () => {
  test('holds the rows of the page with their names, and is recorded as an export', async () => {
    const actor = await actorNow(world, director);
    const url = new URL('https://app.example.org/settings/history/file?show=opened&before=r1');
    url.searchParams.set('who', admin);
    const file = await withAppPool(world, (pool) => loadHistoryFile(pool, actor, url, 2));
    expect(file.more).toBe(true);
    expect(file.pieces.flatMap(({ entries }) => entries)).toHaveLength(2);
    const [record] = await adminRows<{ kind: string; filter: unknown; row_count: number }>(
      world,
      `select kind, filter, row_count from data_access_event
        where actor_person = $1 and subject = 'data_access_event' order by id desc limit 1`,
      [director],
    );
    expect(record).toEqual({
      kind: 'export',
      filter: { show: 'opened', who: admin },
      row_count: 2,
    });
  });
});
