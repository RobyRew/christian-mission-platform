/**
 * What the two pages of the history show (docs/slices/P1-22.md, section 3.9 and repair 11): a page of the records under
 * `audit.read` (`@platform/db/reports/audit`, which records that it was read), and for its rows the person behind each
 * identifier and the reason given, by `@platform/apply/staff/history`.
 *
 * `audit.read` opens no person. So a name is looked for in a transaction of its own under the permission that opens that
 * person or thing to the reader, one for each kind of identifier, and only where the reader holds it: the person of an
 * application under `applications.read`, whom a role was given under `roles.assign`, whose data was asked for under
 * `exports.people`. What the row policies keep shut stays without a name.
 */
import {
  applicationPeople,
  dataPeople,
  type GivenReason,
  givenReasons,
  memberPeople,
  type Named,
  type People,
  type RoleGiven,
  rolePeople,
  SENSITIVE_TABLES,
  sensitiveApplications,
  type SensitiveTable,
  seasonNames,
} from '@platform/apply/staff/history';
import { SENSITIVE_GROUPS } from '@platform/apply/staff/sensitive';
import type { Actor } from '@platform/core/access/authorize';
import {
  accessFilterOf,
  type AccessKind,
  type AccessTrailFilter,
  type AuditActor,
  type AuditFilter,
  auditFilterOf,
  readAccessTrail,
  readAuditActors,
  readAuditTrail,
  type RecordActor,
  type TrailPage,
} from '@platform/db/reports/audit';
import type pg from 'pg';

import { asStaff, asStaffSensitive } from '../../staff.ts';
import { mayUse } from '../applications/load.ts';
import { type Behind, changeTold, NAMES_SHOWN, readTold, type Told } from './acts.ts';

/** A record of a change or of a read, with what it says. */
export interface Entry extends RecordActor {
  id: string;
  at: Date;
  told: Told;
  /** The key the record was written by: the action of a change, the subject of a read. */
  key: string;
  /** The identifier of the thing changed. */
  entityId: string | undefined;
  /** The names of the fields changed. */
  fields: readonly string[];
  /** What a read was narrowed by, as it was recorded, and how many rows it gave. */
  filter: Readonly<Record<string, unknown>> | undefined;
  rowCount: number | undefined;
  /** Whether a reason may have opened it: a read of the private answers of an application. */
  private: boolean;
}

/** What was found for the rows of a page, by identifier. */
export interface Found {
  people: People;
  roles: ReadonlyMap<string, RoleGiven>;
  seasons: ReadonlyMap<string, { en: string; ro?: string; es?: string }>;
  reasons: readonly GivenReason[];
  /** The application behind an identifier that is not one, such as a row of the medical answers. */
  applications: ReadonlyMap<string, string>;
}

export interface HistoryView<F> {
  filter: F;
  entries: Entry[];
  next: string | undefined;
  actors: AuditActor[];
  found: Found;
}

/** The subjects a reason may open (docs/slices/P1-13.md, part 2). */
const PRIVATE: ReadonlySet<string> = new Set([
  ...SENSITIVE_TABLES,
  'application_note',
  'application_sensitive_answer',
]);

/** The group each table of private answers belongs to. */
const GROUP = {
  application_medical: SENSITIVE_GROUPS.health,
  application_guardian: SENSITIVE_GROUPS.guardian,
  application_pastor: SENSITIVE_GROUPS.pastor,
} as const satisfies Record<SensitiveTable, unknown>;

/**
 * The identifiers of the rows that name a thing of `behind`. Of a row that names many, such as an export of private
 * answers, only as many as a line names: the others are counted, and nobody's name is read to be left out. So no row
 * takes the place of another's either.
 */
function idsBehind(entries: readonly Entry[], behind: Behind): string[] {
  return [
    ...new Set(
      entries.flatMap((entry) =>
        entry.told.behind === behind ? entry.told.ids.slice(0, NAMES_SHOWN) : [],
      ),
    ),
  ];
}

/** Under `audit.read`: the reasons the rows speak of and the names of their seasons. */
async function readUnderAudit(
  client: pg.PoolClient,
  entries: readonly Entry[],
): Promise<Pick<Found, 'reasons' | 'seasons'>> {
  const openings = entries.flatMap(({ person, at, private: opened }) =>
    opened && person !== null ? [{ person, at }] : [],
  );
  const ids = idsBehind(entries, 'reason');
  const reasons =
    ids.length + openings.length === 0 ? [] : await givenReasons(client, { ids, openings });
  return { reasons, seasons: await seasonNames(client, idsBehind(entries, 'season')) };
}

/** The applications behind the rows of the private answers, where the reader opens the group without a reason. */
async function readSensitive(
  pool: pg.Pool,
  actor: Actor,
  entries: readonly Entry[],
): Promise<Map<string, string>> {
  const applications = new Map<string, string>();
  for (const table of SENSITIVE_TABLES) {
    const ids = idsBehind(entries, table);
    const { permission, held } = GROUP[table];
    if (ids.length === 0 || !mayUse(actor, permission, undefined, held)) continue;
    const found = await asStaffSensitive(pool, actor, permission, { holds: held }, (client) =>
      sensitiveApplications(client, table, ids),
    );
    for (const [id, application] of found) applications.set(id, application);
  }
  return applications;
}

/** The people behind the rows, each kind of identifier under its own permission. */
async function readPeople(
  pool: pg.Pool,
  actor: Actor,
  entries: readonly Entry[],
  reasons: readonly GivenReason[],
): Promise<Pick<Found, 'people' | 'roles' | 'applications'>> {
  const people = new Map<string, Named>();
  const keep = (found: People): void => {
    for (const [id, named] of found) people.set(id, named);
  };

  const applications = await readSensitive(pool, actor, entries);
  for (const each of reasons) applications.set(each.id, each.application);

  const roleIds = idsBehind(entries, 'role');
  const roles =
    roleIds.length > 0 && mayUse(actor, 'roles.assign')
      ? await asStaff(pool, actor, 'roles.assign', (client) => rolePeople(client, roleIds))
      : new Map<string, RoleGiven>();
  keep(roles);

  const requests = idsBehind(entries, 'request');
  const copies = idsBehind(entries, 'copy');
  const erasures = idsBehind(entries, 'erasure');
  const subjects = idsBehind(entries, 'subject');
  if (
    requests.length + copies.length + erasures.length + subjects.length > 0 &&
    mayUse(actor, 'exports.people')
  ) {
    keep(
      await asStaff(pool, actor, 'exports.people', (client) =>
        dataPeople(client, { requests, copies, erasures, people: subjects }),
      ),
    );
  }

  const memberIds = idsBehind(entries, 'member');
  const members =
    memberIds.length > 0 && mayUse(actor, 'teams.read')
      ? await asStaff(pool, actor, 'teams.read', (client) => memberPeople(client, memberIds))
      : new Map<string, string>();

  const wanted = {
    applications: [...new Set([...idsBehind(entries, 'application'), ...applications.values()])],
    files: idsBehind(entries, 'file'),
    consents: idsBehind(entries, 'consent'),
    people: [...new Set([...idsBehind(entries, 'person'), ...members.values()])],
  };
  if (Object.values(wanted).some((ids) => ids.length > 0) && mayUse(actor, 'applications.read')) {
    keep(
      await asStaff(pool, actor, 'applications.read', (client) =>
        applicationPeople(client, wanted),
      ),
    );
  }
  // What was reached by another identifier is named by the row's own.
  for (const [id, by] of [...applications, ...members]) {
    const named = people.get(by);
    if (named !== undefined) people.set(id, named);
  }
  return { people, roles, applications };
}

async function readHistory<F, R>(
  pool: pg.Pool,
  actor: Actor,
  filter: F,
  readPage: (client: pg.PoolClient) => Promise<TrailPage<R>>,
  entryOf: (row: R) => Entry,
): Promise<HistoryView<F>> {
  const read = await asStaff(pool, actor, 'audit.read', async (client) => {
    const page = await readPage(client);
    const entries = page.rows.map(entryOf);
    return {
      entries,
      next: page.next,
      actors: await readAuditActors(client),
      ...(await readUnderAudit(client, entries)),
    };
  });
  const { reasons, seasons, ...view } = read;
  const found = await readPeople(pool, actor, view.entries, reasons);
  return { filter, ...view, found: { ...found, reasons, seasons } };
}

/** One page of the changes the address's filter names. */
export async function loadChanges(
  pool: pg.Pool,
  actor: Actor,
  url: URL,
  now: Date,
): Promise<HistoryView<AuditFilter>> {
  const filter = auditFilterOf(url.searchParams);
  return readHistory(
    pool,
    actor,
    filter,
    (client) => readAuditTrail(client, filter, now),
    (row) => ({
      ...actorOf(row),
      id: row.id,
      at: row.at,
      told: changeTold(row),
      key: row.action,
      entityId: row.entityId ?? undefined,
      fields: row.fields,
      filter: undefined,
      rowCount: undefined,
      private: false,
    }),
  );
}

/** One page of the reads and the exports the address's filter names. */
export async function loadReads(
  pool: pg.Pool,
  actor: Actor,
  url: URL,
  now: Date,
): Promise<HistoryView<AccessTrailFilter>> {
  const filter = accessFilterOf(url.searchParams);
  return readHistory(
    pool,
    actor,
    filter,
    (client) => readAccessTrail(client, filter, now),
    (row) => ({
      ...actorOf(row),
      id: row.id,
      at: row.at,
      told: readTold(row),
      key: keyOf(row),
      entityId: undefined,
      fields: [],
      filter: row.filter,
      rowCount: row.rowCount,
      private: PRIVATE.has(row.subject),
    }),
  );
}

function actorOf(row: RecordActor): RecordActor {
  return {
    person: row.person,
    givenName: row.givenName,
    familyName: row.familyName,
    system: row.system,
  };
}

/** The key of a read, with "export" said where it was one: the two are recorded under one subject. */
function keyOf(row: { kind: AccessKind; subject: string }): string {
  return `${row.kind}.${row.subject}`;
}
