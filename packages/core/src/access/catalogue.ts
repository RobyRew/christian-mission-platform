/**
 * The permission catalogue and the roles (docs/slices/P0-02b.md). The code is the source: the tables `role`,
 * `permission` and `role_permission` hold the same, a migration puts each change in, and a test compares
 * the two.
 *
 * A permission belongs to one row of the plan's matrix (docs/plan/03-data-and-permissions.md §5), which is
 * its summary; the catalogue is finer where a row holds things that different roles hold apart.
 */
import { type ScopeType } from './scopes.ts';

interface PermissionEntry {
  /** The row of the plan's matrix the permission belongs to, counted from 1. */
  row: number;
  /**
   * Whether it opens sensitive data (class C3): a System Admin then uses it only through the step that
   * records a reason (docs/plan/03-data-and-permissions.md §5, note 2).
   */
  c3?: true;
  /** What holding it lets someone do. */
  does: string;
}

export const PERMISSIONS = {
  'seasons.manage': {
    row: 1,
    does: 'Create, edit, clone and archive a season, and change its state.',
  },
  'content.manage': { row: 2, does: 'Edit public pages, resources and the gallery.' },
  'events.manage': { row: 2, does: 'Create and edit events.' },
  'programme.manage': { row: 2, does: 'Change the programme of a day of a team.' },
  'testimonials.moderate': { row: 3, does: 'Approve, edit and decline testimonials.' },
  'testimonials.submit': { row: 4, does: 'Submit a testimonial, or add one for someone.' },
  'applications.read': { row: 5, does: 'List applications and open one.' },
  'applications.read_contribution': {
    row: 5,
    does: "See each applicant's name and the state of their contribution.",
  },
  'applications.decide': { row: 6, does: "Decide an application's status." },
  'applications.record_consent': {
    row: 7,
    does: "Record a guardian's consent given by phone or on paper.",
  },
  'applications.read_medical': {
    row: 8,
    c3: true,
    does: 'Read medical needs, allergies and diet.',
  },
  'applications.read_guardian': {
    row: 9,
    c3: true,
    does: "Read a guardian's details and the evidence of their consent.",
  },
  'applications.read_pastor': { row: 9, c3: true, does: "Read the pastor's contact." },
  'applications.read_sensitive': {
    row: 9,
    c3: true,
    does: 'Read answers to questions an author marked sensitive.',
  },
  'applications.notes': {
    row: 9,
    c3: true,
    does: 'Read and write internal notes on an application.',
  },
  'teams.manage': { row: 10, does: 'Create teams, assign people and open the teams for them.' },
  'teams.read': { row: 10, does: 'See a team and who is in it.' },
  'campaigns.send': { row: 11, does: 'Write and send an email campaign.' },
  'newsletter.manage': { row: 11, does: 'Manage the newsletter and its subscribers.' },
  'announcements.write': { row: 12, does: 'Write an announcement.' },
  'inbox.manage': { row: 13, does: 'Read and answer messages of the contact inbox.' },
  'budgets.set': { row: 14, does: 'Set a budget and allocate it to teams.' },
  'money.view': { row: 15, does: 'See budgets, advances, contributions and expenses.' },
  'advances.record': { row: 16, does: 'Record a cash advance.' },
  'contributions.set': { row: 17, does: "Set the state of a participant's contribution." },
  'expenses.enter': { row: 18, does: 'Enter an expense.' },
  'expenses.review': { row: 19, does: 'Review an expense someone else entered.' },
  'reconciliation.close': { row: 20, does: "Close a team's reconciliation." },
  'tasks.manage': { row: 21, does: 'Create and assign tasks.' },
  'conversations.read_supervised': {
    row: 22,
    c3: true,
    does: 'Read a supervised conversation.',
  },
  'chat.reset_access': { row: 23, does: "Restore a person's access to the chat." },
  'surveys.manage': { row: 24, does: 'Define a survey, send it and read its results.' },
  'statistics.people': { row: 25, does: 'See statistics of applications and participants.' },
  'statistics.money': { row: 25, does: 'See statistics of money.' },
  'statistics.visits': { row: 25, does: 'See statistics of visits to the public site.' },
  'exports.people': { row: 26, does: 'Export personal data of applicants and participants.' },
  'exports.money': { row: 26, does: 'Export the money records, which name people.' },
  'seasons.delete_data': {
    row: 27,
    does: "Delete a season's personal data once 24 months have passed.",
  },
  'audit.read': { row: 28, does: 'Read the audit trail and the record of reads and exports.' },
  'system.manage': { row: 29, does: 'Open the system panels and receive the health email.' },
  'roles.define': { row: 29, does: 'Change which permissions a role has, and add a role.' },
  'checklists.use': { row: 30, does: 'Read the rules and work through the checklists.' },
  'portal.read': {
    row: 31,
    does: "Use a season's portal: its resources by level and its calendar.",
  },
  'portal.team': { row: 32, does: "Open a team's page and its tasks." },
  'chat.use': { row: 33, does: "Use a season's chat." },
  'roles.assign': {
    row: 34,
    does: 'Grant, change the end of and revoke a role in a scope, and see the assignments there.',
  },
} as const satisfies Record<string, PermissionEntry>;

export type PermissionKey = keyof typeof PERMISSIONS;

export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

export function isPermissionKey(value: string): value is PermissionKey {
  return Object.hasOwn(PERMISSIONS, value);
}

/** Whether a permission opens sensitive data (class C3). */
export function opensSensitiveData(permission: PermissionKey): boolean {
  const entry: PermissionEntry = PERMISSIONS[permission];
  return entry.c3 === true;
}

/**
 * What limits a permission a role holds, beyond the scope the role is held in. Each is a fact the code that
 * uses the permission has to find true before it acts: a route, or the row-security policy of the table.
 * `authorize` names them and decides none of them.
 */
export const CONDITIONS = [
  // A step has recorded why, and told the Director (docs/plan/03-data-and-permissions.md §5, note 2).
  'reason',
  // The application has been submitted, and
  'application_submitted',
  // its season is not archived: together, "from submission until the season is archived" (note 1).
  'season_not_archived',
  // While the season is in preparation or in mission (note 1).
  'season_in_preparation_or_mission',
  // Once the team is open to them (docs/slices/P1-24.md).
  'assignments_published',
  // The expense was entered by a Treasurer.
  'entered_by_treasurer',
  // The message is addressed to the person.
  'addressed_to_actor',
  // The conversation is one a minor takes part in.
  'minors_only',
] as const;

export type Condition = (typeof CONDITIONS)[number];

interface RoleEntry {
  name: string;
  /** The kinds of scope the role is held in. */
  scopes: readonly ScopeType[];
  /** Given by the platform when something else happens, and never granted, revoked or delegated by hand. */
  automatic: boolean;
  /** Staff need a second factor: the role counts only in a session that has one. */
  staff: boolean;
}

/** The built-in roles, in the order of the matrix's columns (docs/plan/03-data-and-permissions.md §4). */
export const ROLES = {
  system_admin: { name: 'System Admin', scopes: ['org'], automatic: false, staff: true },
  director: { name: 'Director', scopes: ['org'], automatic: false, staff: true },
  coordinator: { name: 'Coordinator', scopes: ['org', 'season'], automatic: false, staff: true },
  treasurer: { name: 'Treasurer', scopes: ['org', 'season'], automatic: false, staff: true },
  regional_coordinator: {
    name: 'Regional Coordinator',
    scopes: ['region'],
    automatic: false,
    staff: true,
  },
  editor: { name: 'Editor', scopes: ['org'], automatic: false, staff: true },
  team_leader: { name: 'Team Leader', scopes: ['team'], automatic: true, staff: true },
  assistant_leader: { name: 'Assistant Leader', scopes: ['team'], automatic: true, staff: false },
  missionary: { name: 'Missionary', scopes: ['season'], automatic: true, staff: false },
  alumni: { name: 'Alumni', scopes: ['season'], automatic: true, staff: false },
  applicant: { name: 'Applicant', scopes: ['season'], automatic: true, staff: false },
} as const satisfies Record<string, RoleEntry>;

export type RoleKey = keyof typeof ROLES;

export const ROLE_KEYS = Object.keys(ROLES) as RoleKey[];

export function isRoleKey(value: string): value is RoleKey {
  return Object.hasOwn(ROLES, value);
}
