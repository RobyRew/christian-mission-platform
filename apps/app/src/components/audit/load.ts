/**
 * What the history shows (docs/slices/P1-22.md, section 3.9 and repair 11): a piece of the records under `audit.read`
 * (`@platform/db/reports/audit`, which records that it was read), and for its rows the person behind each identifier and
 * the reason given, by `@platform/apply/staff/history`.
 *
 * `audit.read` opens no person. So a name is looked for in a transaction of its own under the permission that opens that
 * person or thing to the reader, one for each kind of identifier, and only where the reader holds it: the person of an
 * application under `applications.read`, whom a role was given under `roles.assign`, whose data was asked for under
 * `exports.people`. What the row policies keep shut stays without a name.
 *
 * Narrowed to whom it is about, the list is found by that person's identifiers, each kind asked for in the same way. A
 * kind of private answers the reader does not open without a reason is left out of that list, and so is every kind of
 * the reader's own: a list that says whose rows it holds would tell of them what the row itself keeps back. The page
 * says that such openings are not in it (`partly`). So are the readings of the history itself and of the names in it,
 * which every opening of this page makes.
 */
import {
  applicationPeople,
  applicationsOfPerson,
  dataOfPerson,
  dataPeople,
  type GivenReason,
  givenReasons,
  HISTORY_PEOPLE,
  memberPeople,
  membersOfPerson,
  type Named,
  openedApplications,
  type People,
  type RoleGiven,
  rolePeople,
  PRIVATE_SUBJECTS,
  privateApplications,
  privateRows,
  reasonsOfApplications,
  rolesOfPerson,
  ROW_KINDS,
  seasonNames,
} from '@platform/apply/staff/history';
import { SENSITIVE_GROUPS } from '@platform/apply/staff/sensitive';
import type { Actor } from '@platform/core/access/authorize';
import {
  type AccessRow,
  type AuditActor,
  type ChangeRow,
  exportHistory,
  type HistoryFilter,
  historyFilterOf,
  type HistoryRow,
  type Reach,
  readAuditActors,
  readHistory,
  type RecordActor,
} from '@platform/db/reports/audit';
import { ReportError } from '@platform/db/reports/errors';
import type pg from 'pg';

import { asStaff, asStaffSensitive } from '../../staff.ts';
import { mayUse } from '../applications/load.ts';
import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';
import { type Behind, changeTold, NAMES_SHOWN, readTold, type Told } from './acts.ts';
import { thingOf } from './things.ts';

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
  /** Of its identifiers, those whose person this record does not tell its reader, whatever another one tells. */
  closed?: readonly string[];
}

/** A reason, and whether it was given to open what the reader wrote themselves. */
export type ReasonFound = GivenReason & { own?: true };

/** What was found for the rows of a page, by identifier. */
export interface Found {
  people: People;
  roles: ReadonlyMap<string, RoleGiven>;
  seasons: ReadonlyMap<string, { en: string; ro?: string; es?: string }>;
  reasons: readonly ReasonFound[];
  /** The application behind an identifier that is not one, such as a row of the medical answers. */
  applications: ReadonlyMap<string, string>;
}

export interface HistoryView {
  filter: HistoryFilter;
  entries: Entry[];
  next: string | undefined;
  actors: AuditActor[];
  found: Found;
  /** The name of whom the list is about, where the reader may see it. */
  about: string | undefined;
  /** Whether the list about a person leaves out the openings of private answers the reader may not open. */
  partly: boolean;
}

/** The subjects a reason may open (docs/slices/P1-13.md, part 2). */
const PRIVATE: ReadonlySet<string> = new Set(Object.values(PRIVATE_SUBJECTS));

/** The permission that opens each kind of private answers, and what it finds true. */
const GROUP = {
  medical: SENSITIVE_GROUPS.health,
  guardian: SENSITIVE_GROUPS.guardian,
  pastor: SENSITIVE_GROUPS.pastor,
  sensitive_answer: SENSITIVE_GROUPS.sensitive,
  note: { permission: 'applications.notes', held: [] },
} as const satisfies Record<keyof typeof PRIVATE_SUBJECTS, unknown>;
type PrivateKind = keyof typeof GROUP;
const PRIVATE_KINDS = Object.keys(GROUP) as PrivateKind[];
/** The kinds recorded by the application alone: no row of theirs says whose they are. */
const BY_APPLICATION = ['sensitive_answer', 'note'] as const satisfies readonly PrivateKind[];

/** Whether a record is a read of this kind of private answers that names the application. */
function namesApplication(entry: Entry, kind: PrivateKind): boolean {
  return (
    entry.private &&
    entry.told.behind === 'application' &&
    entry.key.endsWith(`.${PRIVATE_SUBJECTS[kind]}`)
  );
}

/** Of these applications, the ones in which the reader opens a kind of private answers without a reason. */
async function openIn(
  pool: pg.Pool,
  actor: Actor,
  kind: PrivateKind,
  applications: readonly string[],
): Promise<ReadonlySet<string>> {
  const { permission, held } = GROUP[kind];
  if (applications.length === 0 || !mayUse(actor, permission, undefined, held)) return new Set();
  return asStaffSensitive(pool, actor, permission, { holds: held }, (client) =>
    openedApplications(client, permission, held, applications),
  );
}

/**
 * The records, each read of private answers with the applications it may not tell this reader (`closed`). A row of the
 * health answers is named under the permission that opens it (`readSensitive`); the notes, the private answers and the
 * files of any kind are recorded by the application, which `applications.read` would name. Nobody reads here that
 * something was written about them (docs/slices/P1-13.md, decision 5).
 */
async function closing(pool: pg.Pool, actor: Actor, entries: readonly Entry[]): Promise<Entry[]> {
  const closed = new Map<Entry, string[]>();
  for (const kind of PRIVATE_KINDS) {
    const of = entries.filter((entry) => namesApplication(entry, kind));
    const open = await openIn(pool, actor, kind, idsBehind(of, 'application'));
    for (const entry of of) {
      closed.set(
        entry,
        entry.told.ids.filter((id) => !open.has(id)),
      );
    }
  }
  return entries.map((entry) => {
    const ids = closed.get(entry) ?? [];
    return ids.length === 0 ? entry : { ...entry, closed: ids };
  });
}

/**
 * The identifiers of the rows that name a thing of `behind`. Of a row that names many, such as an export of private
 * answers, only as many as a line names: the others are counted, and nobody's name is read to be left out. So no row
 * takes the place of another's either.
 */
function idsBehind(entries: readonly Entry[], behind: Behind): string[] {
  return [
    ...new Set(
      entries.flatMap((entry) =>
        entry.told.behind === behind
          ? entry.told.ids.slice(0, NAMES_SHOWN).filter((id) => entry.closed?.includes(id) !== true)
          : [],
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
  for (const kind of ROW_KINDS) {
    const ids = idsBehind(entries, kind);
    const { permission, held } = GROUP[kind];
    if (ids.length === 0 || !mayUse(actor, permission, undefined, held)) continue;
    const found = await asStaffSensitive(pool, actor, permission, { holds: held }, (client) =>
      privateApplications(client, kind, ids),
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

/** The subjects a list about one person never holds: readings of the history, of its names and of its reasons. */
const OF_THE_HISTORY = ['audit_event', 'data_access_event', HISTORY_PEOPLE, 'c3_access_reason'];

/** The identifiers of one person the reader may open, and the subjects kept out of the list about them. */
async function readThings(
  pool: pg.Pool,
  actor: Actor,
  person: string,
): Promise<Required<Pick<Reach, 'things' | 'without'>>> {
  const things = new Set([person]);
  const keep = (ids: readonly string[]): void => {
    for (const id of ids) things.add(id);
  };
  const own = person === actor.person;
  const shut = new Set<string>(OF_THE_HISTORY);

  let applications: string[] = [];
  if (mayUse(actor, 'applications.read')) {
    const found = await asStaff(pool, actor, 'applications.read', (client) =>
      applicationsOfPerson(client, person),
    );
    keep([...found.people, ...found.applications, ...found.parts]);
    applications = found.applications;
  }
  if (own) for (const subject of PRIVATE) shut.add(subject);
  for (const kind of own ? [] : BY_APPLICATION) {
    const open = await openIn(pool, actor, kind, applications);
    if (!applications.every((id) => open.has(id)) || applications.length === 0) {
      shut.add(PRIVATE_SUBJECTS[kind]);
    }
  }
  for (const kind of ROW_KINDS) {
    const { permission, held } = GROUP[kind];
    if (own || !mayUse(actor, permission, undefined, held)) {
      shut.add(PRIVATE_SUBJECTS[kind]);
      continue;
    }
    if (applications.length === 0) continue;
    const rows = await asStaffSensitive(
      pool,
      actor,
      permission,
      { holds: held },
      async (client) => {
        const ids: string[] = [];
        for (const application of applications) {
          ids.push(...(await privateRows(client, kind, application)));
        }
        return ids;
      },
    );
    keep(rows);
  }
  if (mayUse(actor, 'teams.read')) {
    keep(await asStaff(pool, actor, 'teams.read', (client) => membersOfPerson(client, person)));
  }
  if (mayUse(actor, 'roles.assign')) {
    keep(await asStaff(pool, actor, 'roles.assign', (client) => rolesOfPerson(client, person)));
  }
  if (mayUse(actor, 'exports.people')) {
    keep(await asStaff(pool, actor, 'exports.people', (client) => dataOfPerson(client, person)));
  }
  if (!own && applications.length > 0) {
    keep(
      await asStaff(pool, actor, 'audit.read', (client) =>
        reasonsOfApplications(client, applications),
      ),
    );
  }
  return { things: [...things], without: [...shut] };
}

/** What the database is asked for a filter. A thing nobody knows is `ReportError('invalid', ['what'])`. */
async function reachOf(pool: pg.Pool, actor: Actor, filter: HistoryFilter): Promise<Reach> {
  const thing = thingOf(filter.what);
  if (filter.what !== undefined && thing === undefined) throw new ReportError('invalid', ['what']);
  return {
    starts: thing?.starts,
    subjects: thing?.subjects,
    sealed: [...PRIVATE],
    zone: DEFAULT_TIME_ZONE,
    ...(filter.about === undefined ? {} : await readThings(pool, actor, filter.about)),
  };
}

/** The name of the person a list is about: of staff under `audit.read`, of anybody else under `applications.read`. */
async function nameOf(
  pool: pg.Pool,
  actor: Actor,
  person: string | undefined,
  actors: readonly AuditActor[],
): Promise<string | undefined> {
  if (person === undefined) return undefined;
  const staff = actors.find((each) => each.id === person);
  if (staff !== undefined) return `${staff.givenName} ${staff.familyName}`;
  if (!mayUse(actor, 'applications.read')) return undefined;
  const people = await asStaff(pool, actor, 'applications.read', (client) =>
    applicationPeople(client, { people: [person] }),
  );
  return people.get(person)?.name;
}

/** The records of a piece as its reader may read them, and what stands behind them. */
async function piece(
  pool: pg.Pool,
  actor: Actor,
  rows: readonly HistoryRow[],
): Promise<{ entries: Entry[]; found: Found }> {
  const entries = await closing(pool, actor, rows.map(entryOf));
  const { reasons, seasons } = await asStaff(pool, actor, 'audit.read', (client) =>
    readUnderAudit(client, entries),
  );
  const behind = await readPeople(pool, actor, entries, reasons);
  const own = new Set(
    reasons.flatMap(({ id, application }) =>
      behind.people.get(application)?.person === actor.person ? [id] : [],
    ),
  );
  return {
    entries: entries.map((entry) =>
      entry.told.behind === 'reason' && entry.told.ids.some((id) => own.has(id))
        ? { ...entry, closed: entry.told.ids }
        : entry,
    ),
    found: {
      ...behind,
      seasons,
      reasons: reasons.map((each) => (own.has(each.id) ? { ...each, own: true } : each)),
    },
  };
}

/**
 * Whether openings of private answers are left out of a list about a person. It is told by what the reader may open and
 * never by what was opened, and a list of changes alone holds no opening.
 */
function partlyOf(filter: HistoryFilter, reach: Reach): boolean {
  return filter.show !== 'changes' && (reach.without ?? []).some((subject) => PRIVATE.has(subject));
}

/** The piece of the history the address names. */
export async function loadHistory(pool: pg.Pool, actor: Actor, url: URL): Promise<HistoryView> {
  const filter = historyFilterOf(url.searchParams);
  const reach = await reachOf(pool, actor, filter);
  const { page, actors } = await asStaff(pool, actor, 'audit.read', async (client) => ({
    page: await readHistory(client, filter, reach),
    actors: await readAuditActors(client),
  }));
  return {
    filter,
    ...(await piece(pool, actor, page.rows)),
    next: page.next,
    actors,
    about: await nameOf(pool, actor, filter.about, actors),
    partly: partlyOf(filter, reach),
  };
}

/** How many records of a file are named in one go: no more identifiers than one reading of names takes. */
const NAMED_AT_ONCE = 100;

/**
 * The records the address names, for a file: the newest `most` of them, each with what stands behind it. They are read
 * under `audit.read`, as the page is, and the export is recorded before one is given.
 */
export async function loadHistoryFile(
  pool: pg.Pool,
  actor: Actor,
  url: URL,
  most: number,
): Promise<{
  filter: HistoryFilter;
  pieces: { entries: Entry[]; found: Found }[];
  more: boolean;
  partly: boolean;
}> {
  // A file begins at the newest, whatever piece of the page it was asked from.
  const params = new URLSearchParams(url.searchParams);
  params.delete('before');
  const filter = historyFilterOf(params);
  const reach = await reachOf(pool, actor, filter);
  const { rows, more } = await asStaff(pool, actor, 'audit.read', (client) =>
    exportHistory(client, filter, reach, most),
  );
  const pieces: { entries: Entry[]; found: Found }[] = [];
  for (let from = 0; from < rows.length; from += NAMED_AT_ONCE) {
    pieces.push(await piece(pool, actor, rows.slice(from, from + NAMED_AT_ONCE)));
  }
  return { filter, pieces, more, partly: partlyOf(filter, reach) };
}

function entryOf(row: HistoryRow): Entry {
  return row.source === 'change' ? changeOf(row) : readOf(row);
}

function changeOf(row: ChangeRow): Entry {
  return {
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
  };
}

function readOf(row: AccessRow): Entry {
  return {
    ...actorOf(row),
    id: row.id,
    at: row.at,
    told: readTold(row),
    // "export" is said where it was one: the two are recorded under one subject.
    key: `${row.kind}.${row.subject}`,
    entityId: undefined,
    fields: [],
    filter: row.filter,
    rowCount: row.rowCount,
    private: PRIVATE.has(row.subject),
  };
}

function actorOf(row: RecordActor): RecordActor {
  return {
    person: row.person,
    givenName: row.givenName,
    familyName: row.familyName,
    system: row.system,
  };
}
