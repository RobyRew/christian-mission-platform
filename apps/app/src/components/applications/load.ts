/**
 * What the staff screens of applications read (docs/slices/P1-13.md, decisions 3 to 8, 14 to 17, 21 to 23 and
 * part 2): the table of a view, one application with its sensitive groups, the reasons, and the export's page.
 * Every read goes through the functions of `@platform/apply/staff`, each in the context its permission makes;
 * the rows are the database's to give by the reader's own reach.
 *
 * What a person may do on a page is asked of their roles here, by the guard of the route the action posts to,
 * so that a form is drawn only where its post would pass the guard: a Regional Coordinator reads and decides
 * nothing (decision 4). The database holds the same rules for whatever is posted.
 */
import type { KeyRing } from '@platform/db/c3/core';
import { type Detail, readApplication } from '@platform/apply/staff/detail';
import { countExport, type ExportColumn, exportColumns } from '@platform/apply/staff/export';
import type { Known } from '@platform/apply/staff/groups';
import {
  APPLICATIONS,
  Bindings,
  conditionsOf,
  type FilterChoices,
  filterChoices,
  listApplications,
  orderOf,
  type Row,
  searchApplications,
} from '@platform/apply/staff/list';
import { listNotes, type Note } from '@platform/apply/staff/notes';
import { liveReason, listReasons, type ReasonRow } from '@platform/apply/staff/reason';
import {
  type Evidence,
  type HealthAnswers,
  readGuardianOf,
  readHealth,
  readPastorOf,
  readSensitive,
  SENSITIVE_GROUPS,
  type SensitiveGroup,
  sensitiveOpens,
} from '@platform/apply/staff/sensitive';
import type { Status, View } from '@platform/apply/staff/view';
import {
  type ContributionRow,
  readApplicationContribution,
} from '@platform/apply/trip/contributions';
import { readApplicationTravel, type TravelDetails } from '@platform/apply/trip/travel';
import { type Actor, authorize, authorizeAnywhere } from '@platform/core/access/authorize';
import type { Condition, PermissionKey } from '@platform/core/access/catalogue';
import type { Target } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import type { JsonValue } from '@platform/db/c3/core';
import type { Locale } from '@platform/i18n';
import { teamsInOrder, type ToldWhen, toldWhen } from '@platform/season/teams/order';
import { type PersonTeam, teamOfPerson } from '@platform/season/teams/teams';
import type pg from 'pg';

import { failureFields } from '../../database.ts';
import { asStaff, asStaffSensitive } from '../../staff.ts';
import { type Around, readAround } from './around.ts';

const log = createLogger({ service: 'app' });

type Client = pg.PoolClient;

// ---------------------------------------------------------------------------------------------------------
// What the person may do
// ---------------------------------------------------------------------------------------------------------

/**
 * Whether the guard of a route asking for `permission` passes the actor: for `target`, or in any place when
 * none is given (decision 3). As the guard does, a way held under a condition the route does not hold
 * (`holds`) counts as closed.
 */
export function mayUse(
  actor: Actor,
  permission: PermissionKey,
  target?: Target,
  holds: readonly Condition[] = [],
): boolean {
  const decision =
    target === undefined
      ? authorizeAnywhere(actor, permission)
      : authorize(actor, permission, target);
  if (!decision.allowed) return false;
  return decision.alternatives.some((way) =>
    way.conditions.every((condition) => holds.includes(condition)),
  );
}

/** What the list offers the person: the changes of status, the export, the reminders, and the teams of its season. */
export interface TableRights {
  decide: boolean;
  export: boolean;
  remind: boolean;
  /** People of the season are placed in its teams. */
  move: boolean;
}

/** `season` is the season of the list; people are placed in the teams of one, and not while it is archived. */
export function tableRights(actor: Actor, season?: { id: string; state: string }): TableRights {
  return {
    decide: mayUse(actor, 'applications.decide'),
    export: mayUse(actor, 'exports.people'),
    remind: mayUse(actor, 'campaigns.send'),
    move:
      season !== undefined &&
      season.state !== 'archived' &&
      mayUse(actor, 'teams.manage', { season: season.id }),
  };
}

// ---------------------------------------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------------------------------------

/** A search's answer: the text as typed, kept in its field and in no link, and how many it found. */
export interface Searched {
  text: string;
  total: number;
}

export interface TablePage {
  view: View;
  rows: Row[];
  /** How many applications the view holds, or the search found. */
  total: number;
  /** How many of each status under the other filters; null for a search's answer. */
  counts: Record<Status, number> | null;
  choices: FilterChoices;
  search: Searched | null;
}

/**
 * The table of `view`, in a context made for `applications.read`: a page of it with the counts of the
 * statuses, or the answer of a search when `search` is given (decision 8). Each writes its one record.
 * `known` is what other permissions said of the season's people, for a view of a group (people.ts).
 */
export async function loadTable(
  client: Client,
  a: { view: View; locale: Locale; search?: string | undefined },
  known: Known = {},
): Promise<TablePage> {
  const choices = await filterChoices(client, a.view);
  if (a.search !== undefined) {
    const found = await searchApplications(client, a.view, a.search, known);
    return {
      view: a.view,
      rows: found.rows,
      total: found.total,
      counts: null,
      choices,
      search: { text: a.search, total: found.total },
    };
  }
  const listed = await listApplications(client, a.view, a.locale, known);
  return {
    view: a.view,
    rows: listed.rows,
    total: listed.total,
    counts: listed.counts,
    choices,
    search: null,
  };
}

/**
 * The names of applications by id, in a context made for `applications.read`: those of a selection that
 * were left as they were and are not on the page drawn. Sent and in reach only, as every list here.
 */
export async function namesOf(
  client: Client,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { rows } = await client.query(
    `select a.id::text as id, concat_ws(' ', a.core ->> 'givenName', a.core ->> 'familyName') as name
       from application a
      where a.id = any ($1::uuid[]) and a.submitted_at is not null
        and application_in_reach('applications.read', a.season_id, a.region_id)`,
    [[...ids]],
  );
  return new Map((rows as { id: string; name: string }[]).map((row) => [row.id, row.name]));
}

// ---------------------------------------------------------------------------------------------------------
// One application
// ---------------------------------------------------------------------------------------------------------

/** The groups of the detail that open one by one, in the order the page draws them. */
export const DETAIL_GROUPS = ['health', 'sensitive', 'guardian', 'pastor', 'notes'] as const;
export type DetailGroup = (typeof DETAIL_GROUPS)[number];

/** The permission of each group, and the conditions its reader finds true itself. */
const GROUP_PERMISSIONS: Readonly<
  Record<DetailGroup, { permission: PermissionKey; held: readonly Condition[] }>
> = {
  ...SENSITIVE_GROUPS,
  notes: { permission: 'applications.notes', held: [] },
};

/**
 * How the person holds a group's permission for the application: `plain` when a way's conditions are all
 * the reader's to find true, `reason` when the one left over is the reason step (decision 15), `none`
 * otherwise. A group of `none` is not drawn at all: a Regional Coordinator sees no sign of them.
 */
export type GroupWay = 'plain' | 'reason' | 'none';

export function groupWay(actor: Actor, group: DetailGroup, target: Target): GroupWay {
  const { permission, held } = GROUP_PERMISSIONS[group];
  const decision = authorize(actor, permission, target);
  if (!decision.allowed) return 'none';
  let reason = false;
  for (const way of decision.alternatives) {
    const rest = way.conditions.filter((condition) => !held.includes(condition));
    if (rest.length === 0) return 'plain';
    if (rest.length === 1 && rest[0] === 'reason') reason = true;
  }
  return reason ? 'reason' : 'none';
}

/** What the detail offers the person on this application. */
export interface DetailRights {
  decide: boolean;
  consent: boolean;
  files: boolean;
  ways: Readonly<Record<DetailGroup, GroupWay>>;
}

export function detailRights(actor: Actor, detail: Detail): DetailRights {
  const target: Target = { season: detail.season.id, region: detail.region?.id };
  const ways = Object.fromEntries(
    DETAIL_GROUPS.map((group) => [group, detail.own ? 'none' : groupWay(actor, group, target)]),
  ) as Record<DetailGroup, GroupWay>;
  return {
    decide: !detail.own && mayUse(actor, 'applications.decide', target),
    consent: !detail.own && mayUse(actor, 'applications.record_consent', target),
    files: !detail.own && mayUse(actor, 'applications.decide', target),
    ways,
  };
}

export interface DetailPage {
  detail: Detail;
  /** The person's live reason for this application, when they gave one in the last 30 minutes. */
  reason: { id: string; until: Date } | null;
}

/** The application and the person's live reason for it, under `applications.read`; null when out of reach. */
export async function readDetail(
  pool: pg.Pool,
  actor: Actor,
  id: string,
): Promise<DetailPage | null> {
  return asStaff(pool, actor, 'applications.read', async (client) => {
    const detail = await readApplication(client, id);
    if (detail === null) return null;
    return { detail, reason: await liveReason(client, id) };
  });
}

/** The values of each group once opened. */
export interface GroupValues {
  health: HealthAnswers | null;
  sensitive: Record<string, JsonValue>;
  guardian: { details: Readonly<Record<string, JsonValue>> | null; evidence: Evidence[] };
  pastor: Readonly<Record<string, JsonValue>> | null;
  notes: Note[];
}

/**
 * The state of a group on the page: `closed` until its link is followed, `reason` when it was and the person's way
 * asks for a reason not given yet, `shut` when the database opens nothing of it here (a season archived for
 * health), `failed` when the ring of keys or the read failed, `open` with what it holds.
 */
export type GroupState<K extends DetailGroup> =
  | { state: 'closed' }
  | { state: 'reason' }
  | { state: 'shut' }
  | { state: 'failed' }
  | { state: 'open'; values: GroupValues[K] };

export type GroupStates = { [K in DetailGroup]?: GroupState<K> };

/** Reads one opened group under its own context; `shut` when the context opens nothing of it. */
async function readGroup<K extends DetailGroup>(
  client: Client,
  ring: KeyRing,
  id: string,
  group: K,
): Promise<GroupState<K>> {
  if (group === 'notes') {
    const notes = await listNotes(client, ring, id);
    return { state: 'open', values: notes as GroupValues[K] };
  }
  const sensitive: SensitiveGroup = group;
  if (!(await sensitiveOpens(client, id, sensitive))) return { state: 'shut' };
  let values: GroupValues[SensitiveGroup];
  switch (sensitive) {
    case 'health':
      values = await readHealth(client, ring, id);
      break;
    case 'sensitive':
      values = await readSensitive(client, ring, id);
      break;
    case 'guardian':
      values = await readGuardianOf(client, ring, id);
      break;
    case 'pastor':
      values = await readPastorOf(client, ring, id);
      break;
  }
  return { state: 'open', values: values as GroupValues[K] };
}

/**
 * The state of every group the person may see on this application (decision 14): a group is read only when
 * the address opens it, the notes too (docs/slices/P1-22.md, 3.4), and each reading is its own transaction under
 * the context of its permission, recorded by its helper. A reason is asked for a group that is opened, and for none
 * that stands closed. A group whose ring or read fails
 * says so in its place and in a log line with the group's name; the rest of the page stands.
 *
 * `ring` loads the ring of keys before any transaction begins (P1-12 ruling 31); undefined when the
 * deployment has no master key, and then every opened group fails.
 */
export async function readGroups(
  pool: pg.Pool,
  actor: Actor,
  a: {
    page: DetailPage;
    rights: DetailRights;
    opened: ReadonlySet<string>;
    ring: (() => Promise<KeyRing>) | undefined;
    where: { requestId: string; page: string };
  },
): Promise<GroupStates> {
  const { detail, reason } = a.page;
  const states: GroupStates = {};
  let ring: KeyRing | undefined;
  let ringFailed = false;
  for (const group of DETAIL_GROUPS) {
    const way = a.rights.ways[group];
    if (way === 'none') continue;
    if (!a.opened.has(group)) {
      states[group] = { state: 'closed' };
      continue;
    }
    if (way === 'reason' && reason === null) {
      states[group] = { state: 'reason' };
      continue;
    }
    if (ring === undefined && !ringFailed) {
      try {
        if (a.ring === undefined) throw new Error('The deployment holds no master key');
        ring = await a.ring();
      } catch (error) {
        ringFailed = true;
        log.error('applications keys failed', { ...failureFields(error), ...a.where });
      }
    }
    const held = ring;
    if (held === undefined) {
      states[group] = { state: 'failed' };
      continue;
    }
    const { permission, held: holds } = GROUP_PERMISSIONS[group];
    try {
      const state = await asStaffSensitive(
        pool,
        actor,
        permission,
        { holds, reason: way === 'reason' ? reason?.id : undefined },
        (client) => readGroup(client, held, detail.id, group),
      );
      Object.assign(states, { [group]: state });
    } catch (error) {
      log.error('applications group failed', { group, ...failureFields(error), ...a.where });
      states[group] = { state: 'failed' };
    }
  }
  return states;
}

// ---------------------------------------------------------------------------------------------------------
// The reasons and the export
// ---------------------------------------------------------------------------------------------------------

/** The reasons given, a page of them, under `audit.read` for the organisation. */
export async function readReasons(
  pool: pg.Pool,
  actor: Actor,
  page: number,
): Promise<{ rows: ReasonRow[]; total: number }> {
  return asStaff(pool, actor, 'audit.read', (client) => listReasons(client, page));
}

export interface ExportPage {
  view: View;
  /** The ticked applications, when the page was drawn for a selection. */
  ids: readonly string[] | undefined;
  count: number;
  columns: ExportColumn[];
  choices: FilterChoices;
}

/**
 * What the export's page shows of a view or of ticked applications, under `exports.people`: how many rows
 * the file would hold and the columns it can have. It writes no record: the file's post writes one.
 */
export async function readExportPage(
  pool: pg.Pool,
  actor: Actor,
  a: {
    view: View;
    ids?: readonly string[] | undefined;
    /** What the view's group holds (people.ts, `heldBy`). */
    held?: readonly string[] | undefined;
    locale: Locale;
  },
): Promise<ExportPage> {
  return asStaff(pool, actor, 'exports.people', async (client) => ({
    view: a.view,
    ids: a.ids,
    count: await countExport(client, {
      view: a.view,
      ...(a.ids === undefined ? {} : { ids: a.ids }),
      held: a.held,
    }),
    columns: await exportColumns(client, a.view, a.locale),
    choices: await filterChoices(client, a.view),
  }));
}

// ---------------------------------------------------------------------------------------------------------
// The team, the travel and the contribution (docs/slices/P2-15.md, choices 1 and 2)
// ---------------------------------------------------------------------------------------------------------

/** A part of the trip: `none` when the person's roles do not open it, `failed` when its read failed. */
export type TripPart<T> = { state: 'none' } | { state: 'failed' } | { state: 'open'; value: T };

/** Somebody's team with its place among the teams of the season, which gives it its colour. */
export type OpenTeam = PersonTeam & { order?: number | undefined };

/** The team of a record: while it is a secret, only that the person is placed and when everybody finds out. */
export type TeamOfRecord = OpenTeam | { secret: ToldWhen };

export function isSecret(team: TeamOfRecord): team is { secret: ToldWhen } {
  return 'secret' in team;
}

/**
 * The team, the travel and the contribution of an application: `accepted` false for one that is not
 * accepted, which has none of them yet (and then the three parts are `none`).
 */
export interface TripParts {
  accepted: boolean;
  team: TripPart<TeamOfRecord | null>;
  travel: TripPart<TravelDetails | null>;
  contribution: TripPart<ContributionRow | null>;
}

/**
 * The team of a person for a season with its place among the teams, in a context made for `teams.read`. A team that is
 * not out is no part of a record, whoever reads it (docs/slices/P1-24.md, 2.3, rule 5): it stands on the pages of the
 * teams.
 */
export async function colouredTeam(
  client: Client,
  season: string,
  person: string,
): Promise<TeamOfRecord | null> {
  const team = await teamOfPerson(client, season, person);
  if (team === null) return null;
  const found = (await teamsInOrder(client, [season])).find((each) => each.id === team.id);
  return found?.out === true
    ? { ...team, order: found.order }
    : { secret: await toldWhen(client, season) };
}

const NO_PART = { state: 'none' } as const;
const FAILED_PART = { state: 'failed' } as const;

/** The permission the contribution is read under: `applications.read_contribution`, else `contributions.set`. */
export function contributionPermission(actor: Actor, target: Target): PermissionKey | undefined {
  if (mayUse(actor, 'applications.read_contribution', target)) {
    return 'applications.read_contribution';
  }
  return mayUse(actor, 'contributions.set', target) ? 'contributions.set' : undefined;
}

/**
 * The trip of an application (APL-16), each part in a transaction of its own under the permission its own
 * page asks: the travel, with whose application it is, under `applications.read`; the team under
 * `teams.read` for the season; the contribution under the permission of `contributionPermission`. A part
 * the actor's roles do not open is `none`; a read that fails is logged by its part and is `failed`.
 */
export async function readTripParts(
  pool: pg.Pool,
  actor: Actor,
  detail: Detail,
  where: { requestId: string; page: string },
): Promise<TripParts> {
  if (detail.status !== 'accepted') {
    return { accepted: false, team: NO_PART, travel: NO_PART, contribution: NO_PART };
  }
  const season = detail.season.id;
  const target: Target = { season, region: detail.region?.id };
  const failed = (part: string, error: unknown): typeof FAILED_PART => {
    log.error('applications trip failed', { part, ...failureFields(error), ...where });
    return FAILED_PART;
  };

  let person: string | undefined;
  let travel: TripPart<TravelDetails | null>;
  try {
    const found = await asStaff(pool, actor, 'applications.read', (client) =>
      readApplicationTravel(client, detail.id),
    );
    person = found?.person;
    travel = { state: 'open', value: found?.travel ?? null };
  } catch (error) {
    travel = failed('travel', error);
  }

  let team: TripParts['team'] = NO_PART;
  if (mayUse(actor, 'teams.read', { season })) {
    if (person === undefined) {
      team = travel.state === 'failed' ? FAILED_PART : { state: 'open', value: null };
    } else {
      const of = person;
      try {
        team = {
          state: 'open',
          value: await asStaff(pool, actor, 'teams.read', (client) =>
            colouredTeam(client, season, of),
          ),
        };
      } catch (error) {
        team = failed('team', error);
      }
    }
  }

  let contribution: TripPart<ContributionRow | null> = NO_PART;
  const permission = contributionPermission(actor, target);
  if (permission !== undefined) {
    try {
      contribution = {
        state: 'open',
        value: await asStaff(pool, actor, permission, (client) =>
          readApplicationContribution(client, season, detail.id),
        ),
      };
    } catch (error) {
      contribution = failed('contribution', error);
    }
  }

  return { accepted: true, team, travel, contribution };
}

/** What the detail's screen is drawn from: undefined `page` when the read failed, null when out of reach. */
export interface DetailScreen {
  page: DetailPage | null | undefined;
  rights: DetailRights | undefined;
  groups: GroupStates;
  /** The team, the travel and the contribution; undefined while the application is not drawn. */
  trip: TripParts | undefined;
  /** What the record says around the application (./around.ts); undefined while it is not drawn. */
  around?: Around | undefined;
}

/**
 * Everything the detail's screen draws, for its page and for each route of its forms after a refusal: the
 * application under `applications.read`, what the person may do on it, and the groups the address opens. A
 * read that fails is logged by its name and code and gives `page` undefined; the groups fail one by one.
 */
export async function readDetailScreen(
  pool: pg.Pool,
  actor: Actor,
  a: {
    id: string;
    opened: ReadonlySet<string>;
    ring: (() => Promise<KeyRing>) | undefined;
    where: { requestId: string; page: string };
  },
): Promise<DetailScreen> {
  let page: DetailPage | null;
  try {
    page = await readDetail(pool, actor, a.id);
  } catch (error) {
    log.error('applications failure', { ...failureFields(error), ...a.where });
    return { page: undefined, rights: undefined, groups: {}, trip: undefined };
  }
  if (page === null) return { page: null, rights: undefined, groups: {}, trip: undefined };
  const rights = detailRights(actor, page.detail);
  const groups = await readGroups(pool, actor, {
    page,
    rights,
    opened: a.opened,
    ring: a.ring,
    where: a.where,
  });
  const trip = await readTripParts(pool, actor, page.detail, a.where);
  const around = await readAround(pool, actor, {
    detail: page.detail,
    trip,
    opened: a.opened,
    where: a.where,
  });
  return { page, rights, groups, trip, around };
}

/** Where an application stands in the list it was opened from. */
export interface Neighbours {
  previous: string | null;
  next: string | null;
  /** From 1. */
  place: number;
  total: number;
}

/**
 * The applications before and after `id` in the list of `view`, in its order, so that a list is read one
 * after another; nothing when the list does not hold it, as after a status that left the filter. By the
 * conditions of the list itself, in the reader's own reach; ids and places alone, so no read is recorded.
 */
export async function readNeighbours(
  pool: pg.Pool,
  actor: Actor,
  a: { id: string; view: View; locale: Locale; where: { requestId: string; page: string } },
): Promise<Neighbours | undefined> {
  const bound = new Bindings();
  const where = conditionsOf(a.view, 'applications.read', bound);
  const order = orderOf(a.view, a.locale, bound);
  try {
    const { rows } = await asStaff(pool, actor, 'applications.read', (client) =>
      client.query<Neighbours>(
        `select listed.previous, listed.next, listed.place, listed.total
           from (select a.id, lag(a.id::text) over list as previous, lead(a.id::text) over list as next,
                        (row_number() over list)::integer as place, (count(*) over ())::integer as total
                   from ${APPLICATIONS}
                  where ${where}
                 window list as (order by ${order})) listed
          where listed.id::text = ${bound.bind(a.id.toLowerCase())}`,
        bound.values,
      ),
    );
    return rows[0];
  } catch (error) {
    log.warn('applications neighbours not read', { ...failureFields(error), ...a.where });
    return undefined;
  }
}

/** The status of the detail's answer: 500 when the read failed, 404 when the application is out of reach. */
export function detailStatus(screen: DetailScreen): 200 | 404 | 500 {
  if (screen.page === undefined) return 500;
  return screen.page === null ? 404 : 200;
}
