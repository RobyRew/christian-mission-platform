/**
 * What the roles screen reads (docs/slices/P1-02.md, part 2, rulings 18, 19 and 21): the assignments the
 * actor can see, as `listAssignments` gives them; the names of their people, of their granters and of
 * whoever revoked them; the names of the places they lie in and the time zone of each season; and the
 * roles the actor may grant on this screen, each with the places it may be granted in; and the invitations
 * by email that are open, of the actor's reach as `role_invitation_read` (0061) gives it, each by its masked
 * address only (`listOpenInvitations`).
 *
 * Each read is a transaction under the actor's context for `roles.assign` (`asStaff`, and the context
 * `listAssignments` makes itself), so the database shows the actor nothing out of their reach.
 */
import { STORED_SCOPE_TYPES } from '@platform/core/access/assignments';
import { type Actor } from '@platform/core/access/authorize';
import { isRoleKey, type PermissionKey, ROLE_KEYS, ROLES } from '@platform/core/access/catalogue';
import { type RoleDefinition } from '@platform/core/access/definitions';
import { type DefinedRole, mayGrant } from '@platform/core/access/grants';
import { normalId, sameScope, type Scope } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { type InvitationView, listOpenInvitations } from '@platform/db/invitations';
import { type AssignmentView, listAssignments, readRoleDefinitions } from '@platform/db/roles';
import { type Leads, leadersOf } from '@platform/season/teams/leads';
import {
  getSeason,
  listRegions,
  listSeasons,
  type Region,
  type Season,
} from '@platform/season/store';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { mayUse } from '../applications/load.ts';

import { UTC } from './dates.ts';
import type { Screen } from './paths.ts';
import { NotOnScreen } from './refusal.ts';
import { personName, type PersonName, type Places } from './words.ts';

/** The permission of every read and change of the screen. */
export const PERMISSION: PermissionKey = 'roles.assign';

/**
 * A role the actor may grant on the screen, and the places it may be granted in there: a role of the
 * catalogue, or one a System Admin added (docs/slices/P2-11.md, choice 11).
 */
export interface GrantChoice {
  role: string;
  scopes: readonly Scope[];
}

/** The places of a screen: the season it is of, the regions, and the names and zones of every season. */
export interface ScreenPlaces {
  /** The season of a season's screen. */
  season: Season | undefined;
  regions: readonly Region[];
  places: Places;
  /** The time zone of each season, by its id. */
  zones: ReadonlyMap<string, string>;
}

/** What the screen draws. */
export interface ScreenData extends ScreenPlaces {
  /**
   * Those the actor can see. Whoever leads a team, or comes to a season, is not among them: those roles follow from
   * something else, and who leads is as secret as the team (docs/slices/P1-24.md, 2.3).
   */
  assignments: readonly AssignmentView[];
  /** The open invitations the actor can read: of this season on a season's screen, else of every scope. */
  invitations: readonly InvitationView[];
  /** The people the assignments name, by their id: holders, granters and revokers the actor can read. */
  people: ReadonlyMap<string, PersonName>;
  choices: readonly GrantChoice[];
  /** The names of the roles a System Admin added, by key (docs/slices/P2-11.md, choice 7). */
  roleNames: ReadonlyMap<string, string>;
  /** The roles a System Admin added, as the tables hold them, for the rules that change their assignments. */
  added: ReadonlyMap<string, RoleDefinition>;
  /** Every role as the tables hold it, which says in a line what each opens (lines.ts). */
  roles: ReadonlyMap<string, RoleDefinition>;
  /** The season in hand: the one a role can be given for alone, and whose leaders are listed. */
  inHand: string | undefined;
  /** Who leads which team of it, where the actor may read the teams and the team is out for everybody. */
  leaders: readonly Leads[];
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The value of a place in the grant form's `scope` field: `org`, `season:<id>` or `region:<id>`. */
export function scopeValue(scope: Scope): string {
  return scope.type === 'org' ? 'org' : `${scope.type}:${scope.id}`;
}

/** The time zone an end date of an assignment in `scope` is read in (ruling 19). */
export function zoneOf(scope: Scope, zones: ReadonlyMap<string, string>): string {
  return scope.type === 'season' ? (zones.get(scope.id) ?? UTC) : UTC;
}

/** Whether an assignment in `scope` is changed on `screen` (ruling 25). */
export function onScreen(scope: Scope, screen: Screen): boolean {
  if (screen.kind === 'season') return scope.type === 'season' && scope.id === screen.season;
  return scope.type === 'org' || scope.type === 'region';
}

/**
 * Two ids of the right form: whichever is not the actor's stands for "another person" when the table of
 * who grants what is asked which roles the actor may grant at all.
 */
const SOMEONE = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'];

/**
 * The roles the actor may grant on `screen`, each with its places (ruling 18): the organisation and each
 * region on the organisation's screen, and `season` for "only this season" (docs/slices/P1-23.md, section 5); the
 * season on a season's; as `mayGrant` allows and the table stores. An automatic role is granted by no one.
 */
export function grantChoices(
  actor: Actor,
  screen: Screen,
  regions: readonly Region[],
  added: ReadonlyMap<string, DefinedRole> = new Map(),
  season?: string,
): GrantChoice[] {
  const to = SOMEONE.find((id) => id !== actor.person) ?? SOMEONE[0] ?? '';
  const candidates: Scope[] =
    screen.kind === 'season'
      ? [{ type: 'season', id: screen.season }]
      : [
          { type: 'org' },
          ...(season === undefined ? [] : [{ type: 'season', id: season } as const]),
          ...regions.map((region): Scope => ({ type: 'region', id: region.id })),
        ];
  const choices: GrantChoice[] = [];
  for (const role of ROLE_KEYS) {
    if (ROLES[role].automatic) continue;
    const scopes = candidates.filter(
      (scope) =>
        STORED_SCOPE_TYPES.includes(scope.type) && mayGrant(actor, { role, scope, to }).allowed,
    );
    if (scopes.length > 0) choices.push({ role, scopes });
  }
  for (const role of added.values()) {
    const scopes = candidates.filter(
      (scope) =>
        STORED_SCOPE_TYPES.includes(scope.type) &&
        mayGrant(actor, { role: role.key, scope, to }, role).allowed,
    );
    if (scopes.length > 0) choices.push({ role: role.key, scopes });
  }
  return choices;
}

/** Those of `roles` a System Admin added. */
function addedOf(roles: ReadonlyMap<string, RoleDefinition>): Map<string, RoleDefinition> {
  return new Map([...roles].filter(([key, role]) => !isRoleKey(key) && !role.system));
}

/** The roles a System Admin added, as the tables hold them, read on `client`. */
export async function readAdded(client: Queryable): Promise<Map<string, RoleDefinition>> {
  return addedOf(await readRoleDefinitions(client));
}

/** Whether a role follows from something else, as a team or an application. */
function follows(role: string): boolean {
  return isRoleKey(role) && ROLES[role].automatic;
}

/** Whether `choices` let the actor grant `role` in `scope`. */
export function mayChoose(choices: readonly GrantChoice[], role: string, scope: Scope): boolean {
  return choices.some(
    (choice) => choice.role === role && choice.scopes.some((each) => sameScope(each, scope)),
  );
}

/**
 * The places of a screen, read on `client`. A season's screen whose season does not exist is
 * `NotOnScreen`: the page answers 404.
 */
export async function readPlaces(client: Queryable, screen: Screen): Promise<ScreenPlaces> {
  const season = screen.kind === 'season' ? await getSeason(client, screen.season) : undefined;
  if (season === null) throw new NotOnScreen();
  // The organisation's screen lists the assignments of every season, by name.
  const seasons =
    screen.kind === 'org' ? await listSeasons(client) : season === undefined ? [] : [season];
  const regions = await listRegions(client);
  return {
    season,
    regions,
    places: {
      seasons: new Map(seasons.map((each) => [each.id, each.name])),
      regions: new Map(regions.map((each) => [each.id, each.name])),
    },
    zones: new Map(seasons.map((each) => [each.id, each.timeZone])),
  };
}

/** The names of the people `ids` name, of those the context can read. */
async function readPeople(
  client: Queryable,
  ids: readonly string[],
): Promise<Map<string, PersonName>> {
  if (ids.length === 0) return new Map();
  const rows = rowsOf<{ id: string; given_name: string; family_name: string }>(
    await client.query(
      `select p.id::text as id, p.given_name, p.family_name
         from person p where p.id = any ($1::uuid[])`,
      [ids],
    ),
  );
  return new Map(
    rows.map((row) => [
      row.id,
      personName({ givenName: row.given_name, familyName: row.family_name }),
    ]),
  );
}

/**
 * The name of somebody a refused form was about, who holds nothing yet: read as the field that completes gave it, under
 * the permission of the list of people.
 */
export async function nameOf(
  pool: pg.Pool,
  actor: Actor,
  person: string,
): Promise<PersonName | undefined> {
  const id = normalId(person);
  if (id === undefined || !mayUse(actor, 'applications.read')) return undefined;
  const names = await asStaff(pool, actor, 'applications.read', (client) =>
    readPeople(client, [id]),
  );
  return names.get(id);
}

/** The places of a screen, in a transaction of their own. */
export async function loadPlaces(
  pool: pg.Pool,
  actor: Actor,
  screen: Screen,
): Promise<ScreenPlaces> {
  return asStaff(pool, actor, PERMISSION, (client) => readPlaces(client, screen));
}

/**
 * Everything the screen draws: `all` adds the ended and the revoked assignments, and `season` is the one Access may give
 * a role for alone.
 */
export async function loadScreen(
  pool: pg.Pool,
  actor: Actor,
  screen: Screen,
  { all, season }: { all: boolean; season?: string | undefined },
): Promise<ScreenData> {
  const places = await loadPlaces(pool, actor, screen);
  const listed = await listAssignments(pool, actor, {
    ...(screen.kind === 'season' ? { season: screen.season } : {}),
    include: all ? 'all' : 'standing',
  });
  const assignments = listed.filter((view) => !follows(view.role));
  const invitations = await listOpenInvitations(
    pool,
    actor,
    screen.kind === 'season' ? { season: screen.season } : {},
  );
  const ids = new Set<string>();
  for (const assignment of assignments) {
    ids.add(assignment.person);
    if (assignment.grantedBy !== null) ids.add(assignment.grantedBy);
    if (assignment.revokedBy !== null) ids.add(assignment.revokedBy);
  }
  const { people, roles } = await asStaff(pool, actor, PERMISSION, async (client) => ({
    people: await readPeople(client, [...ids]),
    roles: await readRoleDefinitions(client),
  }));
  const added = addedOf(roles);
  const inHand = screen.kind === 'season' ? screen.season : season;
  const leaders =
    inHand !== undefined && mayUse(actor, 'teams.read', { season: inHand })
      ? await asStaff(pool, actor, 'teams.read', (client) => leadersOf(client, inHand))
      : [];
  return {
    ...places,
    assignments,
    invitations,
    people,
    choices: grantChoices(actor, screen, places.regions, added, season),
    added,
    roles,
    roleNames: new Map([...added.values()].map((role) => [role.key, role.name])),
    inHand,
    leaders,
  };
}
