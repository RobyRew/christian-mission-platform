// Whom the history names (docs/slices/P1-22.md, section 3.9 and repair 11), over a database: a name is shown only to who
// may see that person today, so the reader who holds `audit.read` alone reads the same rows without one; the reason
// given before private answers were opened comes with them; and every reading of names and of reasons is itself recorded.
// The records are written by `recordAccess` and `recordChange` in the context of who did them, as the pages do.
//
// Every name is invented.
import { randomBytes, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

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
import { type HistoryView, loadChanges, loadReads } from '../src/components/audit/load.ts';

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

/** The page of the reads as someone reads it, narrowed to what the administrator opened. */
async function readsAs(
  person: string,
  subject: string,
): Promise<HistoryView<{ subject?: string }>> {
  const actor = await actorNow(world, person);
  const url = new URL(`https://app.example.org/admin/audit/access?person=${admin}`);
  url.searchParams.set('subject', subject);
  return withAppPool(world, (pool) => loadReads(pool, actor, url, new Date()));
}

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
    const plain = await readsAs(director, 'application_medical');
    expect(plain.found.people.get(medical)?.name).toBe('Mihai Example');
    // The administrator opens them with a reason only: the row stays without a name, and the reason has one.
    const limited = await readsAs(admin, 'application_medical');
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
    const actor = await actorNow(world, director);
    const url = new URL(`https://app.example.org/admin/audit/access?person=${partial}`);
    const page = await withAppPool(world, (pool) => loadReads(pool, actor, url, new Date()));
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
    const actor = await actorNow(world, director);
    const url = new URL('https://app.example.org/admin/audit?action=application.guardian_consent');
    const page = await withAppPool(world, (pool) => loadChanges(pool, actor, url, new Date()));
    expect(page.entries.map((entry) => entry.told.what)).toEqual(['consentRequest']);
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
    const changesAs = async (person: string) => {
      const actor = await actorNow(world, person);
      const url = new URL('https://app.example.org/admin/audit');
      return withAppPool(world, (pool) => loadChanges(pool, actor, url, new Date()));
    };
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

describe('the reasons of the history', () => {
  test('come with the private answers opened while they were alive, and are recorded as read', async () => {
    const page = await readsAs(director, 'application_medical');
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
    const page = await readsAs(director, 'application_medical');
    expect(page.entries.map((entry) => entry.id)).toContain(early.id);
    expect(page.found.reasons.map((each) => each.reason)).toEqual([REASON]);
  });

  test('are not read for a page that opened nothing private', async () => {
    const before = await recordedBy(auditor, 'c3_access_reason');
    const page = await readsAs(auditor, 'application');
    expect(page.found.reasons).toEqual([]);
    expect(await recordedBy(auditor, 'c3_access_reason')).toEqual(before);
  });
});
