/**
 * Whom a row of the history is about, and why (docs/slices/P1-22.md, section 3.9 and repair 11). A record of a change or
 * of a read holds identifiers and no name (`@platform/db/records`); these functions find the person behind an
 * identifier for the reader of the history, each in a context made for the permission that opens that person or thing to
 * the reader today (docs/plan/04-security-privacy.md §3). What the row policies keep shut is left out, and the row is
 * then told without a name: `audit.read` alone names nobody but who acted.
 *
 * Every reading of names, and every reading of reasons, is recorded as a read of its own. Reading the history is itself
 * told as one act (the words of the subjects are the pages', apps/app/src/components/audit/acts.ts).
 *
 * The other way round, for the history of one person: which identifiers are theirs (`...OfPerson`), each kind again under
 * the permission that opens it. They give identifiers and no name, and what is shut to the reader gives none, so that no
 * row of the history of that person says that it was opened.
 */
import { normalId } from '@platform/core/access/scopes';
import type { C3Kind } from '@platform/db/c3/core';
import { guardian } from '@platform/db/c3/guardian';
import { medical } from '@platform/db/c3/medical';
import { note } from '@platform/db/c3/note';
import { pastor } from '@platform/db/c3/pastor';
import { sensitiveAnswer } from '@platform/db/c3/sensitive-answer';
import { recordAccess } from '@platform/db/records';
import { beginsWords, holdsWords } from '@platform/db/search';

import type { Client } from '../application.ts';

/** The subject of the record of names read for the history. */
export const HISTORY_PEOPLE = 'audit_people';

/** The identifiers one record of a read names. */
const MOST = 100;
/** The most identifiers of a kind one reading takes: more than a page of the history gives. */
const MOST_ASKED = 500;

/** A person as the history names them. */
export interface Named {
  person: string;
  name: string;
  /** The application the identifier led through, when it did. */
  application: string | undefined;
}

/** What the identifiers of a page are, by the kind of thing. */
export interface ApplicationThings {
  applications?: readonly string[];
  files?: readonly string[];
  consents?: readonly string[];
  people?: readonly string[];
}

/** The people behind identifiers, by the identifier. */
export type People = ReadonlyMap<string, Named>;

function idsOf(given: readonly string[] | undefined): string[] {
  const ids = (given ?? []).map(normalId).filter((id): id is string => id !== undefined);
  return [...new Set(ids)].slice(0, MOST_ASKED);
}

interface NamedRow {
  id: string;
  person: string;
  name: string;
  application: string | null;
}

/** Records whose names were read, and gives them by the identifier that led to them. */
async function named(client: Client, rows: readonly NamedRow[]): Promise<People> {
  const people = [...new Set(rows.map((row) => row.person))];
  for (let from = 0; from < people.length; from += MOST) {
    const some = people.slice(from, from + MOST);
    await recordAccess(client, {
      kind: 'read',
      subject: HISTORY_PEOPLE,
      filter: { id: some },
      rowCount: some.length,
    });
  }
  return new Map(
    rows.map((row) => [
      row.id,
      { person: row.person, name: row.name, application: row.application ?? undefined },
    ]),
  );
}

/**
 * The applicants behind applications, the files and the consents asked for in them, and people by their own id. In a
 * context made for `applications.read`: an application never sent and one out of the reader's reach stay out.
 */
export async function applicationPeople(
  client: Client,
  things: ApplicationThings,
): Promise<People> {
  const { rows } = await client.query(
    `with led (id, application) as (
       select a.id, a.id from application a where a.id = any ($1::uuid[])
       union all
       select d.id, d.application_id from document d where d.id = any ($2::uuid[])
       union all
       select g.id, g.application_id from guardian_consent_request g where g.id = any ($3::uuid[])
     )
     select l.id::text as id, a.person_id::text as person, a.id::text as application,
            p.given_name || ' ' || p.family_name as name
       from led l
       join application a on a.id = l.application
       join person p on p.id = a.person_id
     union all
     select p.id::text, p.id::text, null, p.given_name || ' ' || p.family_name
       from person p
      where p.id = any ($4::uuid[])`,
    [idsOf(things.applications), idsOf(things.files), idsOf(things.consents), idsOf(things.people)],
  );
  return named(client, rows as NamedRow[]);
}

/**
 * The subject each kind of private answers is recorded by when it is opened, by its kind: the name of its table, which
 * its helper alone writes (docs/slices/P0-10.md, decision 12).
 */
export const PRIVATE_SUBJECTS = {
  medical: medical.table,
  guardian: guardian.table,
  pastor: pastor.table,
  note: note.table,
  sensitive_answer: sensitiveAnswer.table,
} as const satisfies Record<C3Kind, string>;

/** The kinds of private answers whose rows a record names by their own id. */
const BY_ROW = { medical, guardian, pastor } as const;
export type RowKind = keyof typeof BY_ROW;
export const ROW_KINDS: readonly RowKind[] = ['medical', 'guardian', 'pastor'];

/**
 * The applications behind the rows of a kind of private answers, by the row's id. In a context made for the kind's own
 * permission, which the policy of its table asks for as it does of a reading: someone who opens the group only with a
 * reason gets none here. No answer is read, and no name.
 */
export function privateApplications(
  client: Client,
  kind: RowKind,
  given: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  return BY_ROW[kind].applicationsOf(client, idsOf(given));
}

/**
 * The rows of a kind of private answers that belong to one application, on the terms of `privateApplications`: who
 * opened them is looked for by these ids, and somebody who opens the group only with a reason gets none.
 */
export async function privateRows(
  client: Client,
  kind: RowKind,
  application: string,
): Promise<string[]> {
  const id = normalId(application);
  return id === undefined ? [] : BY_ROW[kind].rowsOf(client, id);
}

/**
 * Of these applications, the ones whose private answers a permission opens: what the policy of their tables asks
 * (`application_opens_sensitive`), so never the reader's own and, for who opens them only with a reason, none. In a
 * context made for that permission; nothing of the answers is read.
 */
export async function openedApplications(
  client: Client,
  permission: string,
  held: readonly string[],
  given: readonly string[],
): Promise<ReadonlySet<string>> {
  const { rows } = await client.query(
    `select each.id::text as id from unnest($1::uuid[]) as each (id)
      where application_opens_sensitive(each.id, $2, $3::text[])`,
    [idsOf(given), permission, [...held]],
  );
  return new Set((rows as { id: string }[]).map((row) => row.id));
}

/** The people behind the places of the teams, by the place's id. In a context made for `teams.read`; no name is read. */
export async function memberPeople(
  client: Client,
  given: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const { rows } = await client.query(
    `select id::text as id, person_id::text as person from team_member where id = any ($1::uuid[])`,
    [idsOf(given)],
  );
  return new Map((rows as { id: string; person: string }[]).map((row) => [row.id, row.person]));
}

/** A role given to someone, as the history tells it. */
export interface RoleGiven extends Named {
  role: string;
  /** The name of a role a System Admin added; the catalogue's have theirs in the messages. */
  roleName: string | undefined;
  /** What whoever gave it wrote as the reason, when they did. */
  reason: string | undefined;
}

/** The people behind role assignments, with the role and the reason given. In a context made for `roles.assign`. */
export async function rolePeople(
  client: Client,
  given: readonly string[],
): Promise<ReadonlyMap<string, RoleGiven>> {
  const { rows } = await client.query(
    `select s.id::text as id, s.person_id::text as person, null as application, s.role, r.name as "roleName",
            s.reason, p.given_name || ' ' || p.family_name as name
       from role_assignment s
       join person p on p.id = s.person_id
       left join role r on r.key = s.role
      where s.id = any ($1::uuid[])`,
    [idsOf(given)],
  );
  const read = rows as (NamedRow & {
    role: string;
    roleName: string | null;
    reason: string | null;
  })[];
  const people = await named(client, read);
  return new Map(
    read.flatMap((row) => {
      const person = people.get(row.id);
      const reason = row.reason?.trim();
      return person === undefined
        ? []
        : [
            [
              row.id,
              {
                ...person,
                role: row.role,
                roleName: row.roleName ?? undefined,
                reason: reason === '' ? undefined : reason,
              },
            ] as const,
          ];
    }),
  );
}

/** What the requests about personal data left behind them, by its kind. */
export interface DataThings {
  requests?: readonly string[];
  copies?: readonly string[];
  erasures?: readonly string[];
  people?: readonly string[];
}

/**
 * The people behind the requests about personal data, the copies made and the erasures decided. In a context made for
 * `exports.people`.
 */
export async function dataPeople(client: Client, things: DataThings): Promise<People> {
  const { rows } = await client.query(
    `with led (id, person) as (
       select r.id, r.person_id from data_request r where r.id = any ($1::uuid[])
       union all
       select e.id, e.person_id from data_export e where e.id = any ($2::uuid[])
       union all
       select x.id, x.person_id from erasure x where x.id = any ($3::uuid[])
       union all
       select p.id, p.id from person p where p.id = any ($4::uuid[])
     )
     select l.id::text as id, l.person::text as person, null as application,
            p.given_name || ' ' || p.family_name as name
       from led l
       join person p on p.id = l.person`,
    [idsOf(things.requests), idsOf(things.copies), idsOf(things.erasures), idsOf(things.people)],
  );
  return named(client, rows as NamedRow[]);
}

/** A reason given before private answers were opened. */
export interface GivenReason {
  id: string;
  /** Who gave it. */
  person: string;
  application: string;
  reason: string;
  at: Date;
  until: Date;
}

/** One opening of private answers: who, and when. */
export interface Opening {
  person: string;
  at: Date;
}

/**
 * The reasons named by `ids`, and for each of `openings` the ones that were alive then, by who gave them, in a context
 * made for `audit.read` held for the organisation, as `listReasons` reads them: what no row speaks of is not read. The
 * moments are compared by the millisecond, which is what a record gives of its own. At most 100, the newest first.
 */
export async function givenReasons(
  client: Client,
  a: { ids: readonly string[]; openings: readonly Opening[] },
): Promise<GivenReason[]> {
  const { rows } = await client.query(
    `select r.id::text as id, r.person_id::text as person, r.application_id::text as application, r.reason,
            r.created_at as at, r.expires_at as until
       from c3_access_reason r
      where ctx_has('audit.read')
        and (
          r.id = any ($1::uuid[])
          or exists (
            select from unnest($2::uuid[], $3::timestamptz[]) as o (person, at)
             where o.person = r.person_id
               and o.at between date_trunc('milliseconds', r.created_at) and r.expires_at
          )
        )
      order by r.created_at desc, r.id
      limit ${String(MOST)}`,
    [
      idsOf(a.ids),
      a.openings.map((each) => each.person),
      a.openings.map((each) => each.at.toISOString()),
    ],
  );
  const reasons = rows as GivenReason[];
  if (reasons.length > 0) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'c3_access_reason',
      filter: { id: reasons.map((each) => each.id) },
      rowCount: reasons.length,
    });
  }
  return reasons;
}

/** The names of seasons, in their languages, by id: no row of theirs is kept from anyone. */
export async function seasonNames(
  client: Client,
  given: readonly string[],
): Promise<ReadonlyMap<string, { en: string; ro?: string; es?: string }>> {
  const ids = idsOf(given);
  if (ids.length === 0) return new Map();
  const { rows } = await client.query(
    `select id::text as id, name from season where id = any ($1::uuid[])`,
    [ids],
  );
  return new Map(
    (rows as { id: string; name: { en: string; ro?: string; es?: string } }[]).map((row) => [
      row.id,
      row.name,
    ]),
  );
}

// ---------------------------------------------------------------------------------------------------------
// The identifiers of one person
// ---------------------------------------------------------------------------------------------------------

/** The rows of a statement that gives one identifier a row, as `id`. */
async function idsBy(client: Client, text: string, values: readonly unknown[]): Promise<string[]> {
  const { rows } = await client.query(text, [...values]);
  return (rows as { id: string }[]).map((row) => row.id);
}

/** What of a person hangs on their applications: the applications sent, and the files and the consents in them. */
export interface ApplicantThings {
  /** The person, and the records merged into theirs. */
  people: string[];
  applications: string[];
  parts: string[];
}

/** In a context made for `applications.read`: an application never sent and one out of the reader's reach stay out. */
export async function applicationsOfPerson(
  client: Client,
  person: string,
): Promise<ApplicantThings> {
  const people = await idsBy(
    client,
    `select p.id::text as id from person p where p.id = $1::uuid or p.merged_into = $1::uuid order by p.id`,
    [person],
  );
  const applications = await idsBy(
    client,
    `select a.id::text as id from application a where a.person_id = any ($1::uuid[]) order by a.id`,
    [people],
  );
  const parts = await idsBy(
    client,
    `select d.id::text as id from document d where d.application_id = any ($1::uuid[])
     union all
     select g.id::text from guardian_consent_request g where g.application_id = any ($1::uuid[])`,
    [applications],
  );
  return { people, applications, parts };
}

/** Their places in teams, in a context made for `teams.read`. */
export function membersOfPerson(client: Client, person: string): Promise<string[]> {
  return idsBy(
    client,
    `select m.id::text as id from team_member m where m.person_id = $1::uuid order by m.id`,
    [person],
  );
}

/** The roles they were given, in a context made for `roles.assign`. */
export function rolesOfPerson(client: Client, person: string): Promise<string[]> {
  return idsBy(
    client,
    `select s.id::text as id from role_assignment s where s.person_id = $1::uuid order by s.id`,
    [person],
  );
}

/** What they asked for about their data, the copies made and the erasure, in a context made for `exports.people`. */
export function dataOfPerson(client: Client, person: string): Promise<string[]> {
  return idsBy(
    client,
    `select r.id::text as id from data_request r where r.person_id = $1::uuid
     union all
     select e.id::text from data_export e where e.person_id = $1::uuid
     union all
     select x.id::text from erasure x where x.person_id = $1::uuid`,
    [person],
  );
}

/** The reasons given to open the private answers of these applications, in a context made for `audit.read`. */
export function reasonsOfApplications(
  client: Client,
  applications: readonly string[],
): Promise<string[]> {
  return idsBy(
    client,
    `select r.id::text as id from c3_access_reason r
      where ctx_has('audit.read') and r.application_id = any ($1::uuid[]) order by r.id`,
    [idsOf(applications)],
  );
}

/** A person as an answer of the field that narrows the history to one. */
export interface FoundPerson {
  person: string;
  givenName: string;
  familyName: string;
  /** Where they live, which tells two of one name apart. */
  city: string | null;
}

const NAME = `concat_ws(' ', p.given_name, p.family_name)`;

/**
 * The people of the directory whose name holds `words`, over every season, in a context made for `applications.read` for
 * the organisation, as the directory is read. Recorded as a search of it, never by its words.
 */
export async function findPeople(
  client: Client,
  words: readonly string[],
  most: number,
): Promise<FoundPerson[]> {
  if (words.length === 0) return [];
  const { rows } = await client.query(
    `select p.id::text as person, p.given_name as "givenName", p.family_name as "familyName", p.city
       from person p
      where ctx_has('applications.read')
        and p.merged_into is null
        and person_in_directory(p.id)
        and ${holdsWords(NAME, '$1')}
      order by ${beginsWords(NAME, '$1')} desc, fold_text(p.family_name), fold_text(p.given_name), p.id
      limit $2`,
    [[...words], most],
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'person',
    filter: { search: true },
    rowCount: rows.length,
  });
  return rows as FoundPerson[];
}
