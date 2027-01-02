/**
 * What a role opens, in one line and as the rows of a table (docs/slices/P1-23.md, section 5: "each role with one line
 * of what it opens, made from the matrix of permissions and never written by hand"). Both are made from the permissions
 * a role holds as the tables have them (`readRoleDefinitions`), so a role added later has its line and its column.
 *
 * What is written here is of a permission and not of a role: the part of the work it belongs to, and the one or two
 * words it is called by in a short line. The compiler asks for both when a permission is added.
 */
import {
  isPermissionKey,
  PERMISSION_KEYS,
  type PermissionKey,
} from '@platform/core/access/catalogue';
import type { RoleDefinition, RoleGrant } from '@platform/core/access/definitions';
import type { Locale, MessageKey, Translate } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

/** The parts of the work, in the order the table draws them. */
export const AREAS = [
  'people',
  'teams',
  'money',
  'messages',
  'website',
  'calendar',
  'seasons',
  'trip',
  'server',
] as const;
export type Area = (typeof AREAS)[number];

/** The words of a short line about a role that works in one or two parts. */
const PARTS = [
  'applications',
  'teams',
  'tasks',
  'expenses',
  'contributions',
  'cash',
  'budgets',
  'closing',
  'campaigns',
  'inbox',
  'surveys',
  'website',
  'materials',
  'testimonials',
  'calendar',
  'seasons',
  'access',
  'history',
  'server',
] as const;
type Part = (typeof PARTS)[number];

/** A permission's part of the work, and what a short line calls it; no word where another one says it already. */
const PERMISSION: Readonly<Record<PermissionKey, readonly [Area, ...Part[]]>> = {
  'applications.read': ['people', 'applications'],
  'applications.decide': ['people', 'applications'],
  'applications.record_consent': ['people'],
  'applications.read_medical': ['people'],
  'applications.read_guardian': ['people'],
  'applications.read_pastor': ['people'],
  'applications.read_sensitive': ['people'],
  'applications.notes': ['people'],
  'statistics.people': ['people'],
  'exports.people': ['people'],
  'teams.manage': ['teams', 'teams'],
  'teams.read': ['teams', 'teams'],
  'tasks.manage': ['teams', 'tasks'],
  'money.view': ['money'],
  'applications.read_contribution': ['money'],
  'expenses.enter': ['money', 'expenses'],
  'expenses.review': ['money', 'expenses'],
  'contributions.set': ['money', 'contributions'],
  'advances.record': ['money', 'cash'],
  'budgets.set': ['money', 'budgets'],
  'reconciliation.close': ['money', 'closing'],
  'statistics.money': ['money'],
  'exports.money': ['money'],
  'campaigns.send': ['messages', 'campaigns'],
  'announcements.write': ['messages', 'campaigns'],
  'newsletter.manage': ['messages', 'campaigns'],
  'inbox.manage': ['messages', 'inbox'],
  'surveys.manage': ['messages', 'surveys'],
  'conversations.read_supervised': ['messages'],
  'chat.reset_access': ['messages'],
  'content.manage': ['website', 'website', 'materials'],
  'testimonials.moderate': ['website', 'testimonials'],
  'statistics.visits': ['website'],
  'events.manage': ['calendar', 'calendar'],
  'programme.manage': ['calendar', 'calendar'],
  'seasons.manage': ['seasons', 'seasons'],
  'seasons.delete_data': ['seasons'],
  'roles.assign': ['seasons', 'access'],
  'audit.read': ['seasons', 'history'],
  'portal.read': ['trip'],
  'portal.team': ['trip'],
  'chat.use': ['trip'],
  'checklists.use': ['trip'],
  'testimonials.submit': ['trip'],
  'roles.define': ['server', 'server'],
  'system.manage': ['server', 'server'],
};

export const areaOf = (permission: PermissionKey): Area => PERMISSION[permission][0];

export const areaKey = (area: Area): MessageKey => `access.area.${area}`;

/** What a role gives whoever holds it, as this module reads it. */
export type RoleGives = Pick<RoleDefinition, 'grants' | 'scopes'>;

/** The most things a line names, and how many it names of more. */
const MOST = 4;
const NAMED_OF_MORE = 3;

/** The words in a list, its first letter a capital: "Expenses, contributions and cash". */
function listed(locale: Locale, words: readonly string[]): string {
  const of = siteDateLocale(locale);
  const text = new Intl.ListFormat(of, { type: 'conjunction' }).format(words);
  return text.charAt(0).toLocaleUpperCase(of) + text.slice(1);
}

/** At most four of the words, or three and that there is more. */
function short(t: Translate, words: readonly string[]): string[] {
  return words.length <= MOST
    ? [...words]
    : [...words.slice(0, NAMED_OF_MORE), t('access.line.more')];
}

/**
 * The line of a role: everything, everything but the server, the parts of the work it opens, or, for a role of one or
 * two of them, what it opens there. What every role of the office has (the pages of a season, the chat) is not named,
 * and neither are the messages that reach somebody because they are addressed to them.
 */
export function roleLine(t: Translate, locale: Locale, role: RoleGives): string {
  const held = new Map(role.grants.map((grant) => [grant.permission, grant]));
  const missing = PERMISSION_KEYS.filter((key) => !held.has(key));
  if (missing.length === 0) return t('access.line.everything');
  if (missing.every((key) => areaOf(key) === 'server')) return t('access.line.butServer');

  const named = PERMISSION_KEYS.filter(
    (key) => held.has(key) && held.get(key)?.conditions.includes('addressed_to_actor') !== true,
  );
  const areas = AREAS.filter((area) => named.some((key) => areaOf(key) === area));
  const work = areas.filter((area) => area !== 'trip');
  const open = work.length === 0 ? areas : work;
  if (open.length === 0) return t('access.line.nothing');

  const parts = PARTS.filter((part) =>
    named.some((key) => (PERMISSION[key].slice(1) as readonly string[]).includes(part)),
  );
  const words =
    open.length <= 2 && parts.length > 0
      ? parts.map((part) => t(`access.part.${part}`))
      : open.map((area) => t(`access.area.short.${area}`));
  const what = listed(locale, short(t, words));
  return role.scopes.length === 1 && role.scopes[0] === 'region'
    ? t('access.line.region', { what })
    : what;
}

/** A cell of the table: what is said of a permission beside its tick; `null` where the role does not hold it. */
export type Cell = { said: MessageKey | undefined } | null;

/** What limits a permission, by the first of its conditions that has words of its own. */
const LIMITS: Readonly<Partial<Record<string, MessageKey>>> = {
  reason: 'access.cell.reason',
  addressed_to_actor: 'access.cell.addressed',
  entered_by_treasurer: 'access.cell.treasurer',
  minors_only: 'access.cell.minors',
  assignments_published: 'access.cell.opened',
  season_in_preparation_or_mission: 'access.cell.during',
  application_submitted: 'access.cell.sent',
  season_not_archived: 'access.cell.archive',
};

function cellOf(role: RoleGives, grant: RoleGrant | undefined): Cell {
  if (grant === undefined) return null;
  for (const condition of grant.conditions) {
    const said = LIMITS[condition];
    if (said !== undefined) return { said };
  }
  // A role of a team or of a region that reaches further here than the place it is held in.
  if (grant.reach === 'season' && !role.scopes.includes('season')) {
    return { said: 'access.cell.season' };
  }
  return { said: undefined };
}

export interface TableRow {
  permission: PermissionKey;
  /** In the order of the roles given. */
  cells: Cell[];
}

export interface TablePart {
  area: Area;
  rows: TableRow[];
}

/** The table of what each role may do: every permission once, under its part of the work, a cell for each of `roles`. */
export function permissionTable(roles: readonly RoleGives[]): TablePart[] {
  const held = roles.map((role) => ({
    role,
    grants: new Map(
      role.grants.flatMap((grant) =>
        isPermissionKey(grant.permission) ? [[grant.permission, grant] as const] : [],
      ),
    ),
  }));
  return AREAS.map((area) => ({
    area,
    rows: PERMISSION_KEYS.filter((permission) => areaOf(permission) === area).map((permission) => ({
      permission,
      cells: held.map(({ role, grants }) => cellOf(role, grants.get(permission))),
    })),
  }));
}
