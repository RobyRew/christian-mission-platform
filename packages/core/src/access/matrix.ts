/**
 * The permission matrix of the plan as code (docs/plan/03-data-and-permissions.md §5,
 * docs/slices/P0-02b.md): for each of its rows, what each role holds and through what. The grants of the
 * built-in roles are read out of it, so the table a reader checks against the plan is the one the code
 * runs on.
 *
 * A cell of the plan is "yes within the role's scope", "limited as noted" or "no". Here a cell also says how
 * it is held:
 *
 * - through permissions, with the conditions the plan's words and notes name, reaching what lies in the
 *   scope of the role, or further where the plan's cell says "yes" of something wider than that scope: a
 *   Team Leader's role is held in a team, and the portal and the chat are a season's;
 * - as the person's own: their application, their medical details, their task. That is no permission: the
 *   row belongs to them;
 * - as a member of a team: the team a missionary is in. That is no permission either: the membership says
 *   it.
 */
import {
  type Condition,
  opensSensitiveData,
  PERMISSION_KEYS,
  PERMISSIONS,
  type PermissionKey,
  ROLE_KEYS,
  type RoleKey,
  ROLES,
} from './catalogue.ts';
import { type Reach, type ScopeType } from './scopes.ts';

export type Mark = 'full' | 'limited';

export type Cell = {
  mark: Mark;
  /** The plan's words in the cell, for a limited one or one that carries a note. */
  words?: string;
} & (
  | {
      via: 'grant';
      permissions: readonly PermissionKey[];
      conditions: readonly Condition[];
      /** How far the permissions reach from the scope the role is held in. */
      reach: Reach;
    }
  | { via: 'self' }
  | { via: 'member' }
);

export interface MatrixRow {
  /** The row's number in the plan's table, counted from 1. */
  n: number;
  /** The row's text in the plan. */
  action: string;
  /** What each role holds; a role that is not named holds nothing. */
  cells: Partial<Record<RoleKey, Cell>>;
}

function full(...permissions: PermissionKey[]): Cell {
  return { mark: 'full', via: 'grant', permissions, conditions: [], reach: 'scope' };
}

function limited(words: string, ...permissions: PermissionKey[]): Cell {
  return { mark: 'limited', words, via: 'grant', permissions, conditions: [], reach: 'scope' };
}

/** The cell, reaching the whole season of the team its role is held in. */
function inSeason(cell: Cell): Cell {
  if (cell.via !== 'grant') throw new Error('Only a cell held through permissions has a reach.');
  return { ...cell, reach: 'season' };
}

/** The cell, reaching everything: what it opens lies in no scope of the kind its role is held in. */
function everywhere(cell: Cell): Cell {
  if (cell.via !== 'grant') throw new Error('Only a cell held through permissions has a reach.');
  return { ...cell, reach: 'org' };
}

function when(cell: Cell, words: string | undefined, ...conditions: Condition[]): Cell {
  if (cell.via !== 'grant') throw new Error('Only a cell held through permissions has conditions.');
  return { ...cell, ...(words === undefined ? {} : { words }), conditions };
}

function own(words: string): Cell {
  return { mark: 'limited', words, via: 'self' };
}

function member(mark: Mark, words: string): Cell {
  return { mark, words, via: 'member' };
}

/** The same cell for several roles. */
function each(roles: readonly RoleKey[], cell: Cell): Partial<Record<RoleKey, Cell>> {
  return Object.fromEntries(roles.map((role) => [role, cell]));
}

const LEADERSHIP = ['system_admin', 'director', 'coordinator'] as const;
const WITH_TREASURER = [...LEADERSHIP, 'treasurer'] as const;

/** Reading sensitive data: a System Admin through the reason step, the Director and the Coordinator plainly. */
function sensitive(...permissions: PermissionKey[]): Partial<Record<RoleKey, Cell>> {
  return {
    system_admin: when(limited('note 2', ...permissions), 'note 2', 'reason'),
    director: full(...permissions),
    coordinator: full(...permissions),
  };
}

export const MATRIX: readonly MatrixRow[] = [
  {
    n: 1,
    action: 'Seasons: create, edit, change state, clone, archive',
    cells: each(LEADERSHIP, full('seasons.manage')),
  },
  {
    n: 2,
    action: 'Public content, resources, events, gallery',
    cells: {
      ...each(
        [...LEADERSHIP, 'editor'],
        full('content.manage', 'events.manage', 'programme.manage'),
      ),
      regional_coordinator: limited('events of own region', 'events.manage'),
      // The day of their own team, once it is open for its members (docs/slices/P1-22.md, question 7; P1-24.md, rule 3).
      team_leader: when(
        limited('programme of own team once assignments are published', 'programme.manage'),
        undefined,
        'assignments_published',
      ),
    },
  },
  {
    n: 3,
    action: 'Testimonials: moderate',
    cells: each([...LEADERSHIP, 'editor'], full('testimonials.moderate')),
  },
  {
    n: 4,
    action: 'Testimonials: submit or add',
    cells: {
      ...each([...LEADERSHIP, 'editor', 'missionary', 'alumni'], full('testimonials.submit')),
      ...each(['team_leader', 'assistant_leader'], inSeason(full('testimonials.submit'))),
    },
  },
  {
    n: 5,
    action: 'Applications: list and detail',
    cells: {
      ...each(LEADERSHIP, full('applications.read', 'applications.read_contribution')),
      treasurer: limited('name and contribution', 'applications.read_contribution'),
      regional_coordinator: limited('own region', 'applications.read'),
      team_leader: when(
        limited('own team once assignments are published', 'applications.read'),
        undefined,
        'assignments_published',
      ),
      ...each(['missionary', 'alumni', 'applicant'], own('own')),
    },
  },
  {
    n: 6,
    action: 'Applications: decide status',
    cells: {
      ...each(LEADERSHIP, full('applications.decide')),
      coordinator: { ...full('applications.decide'), words: 'delegable' },
    },
  },
  {
    n: 7,
    action: 'Guardian consent: record',
    cells: each(LEADERSHIP, full('applications.record_consent')),
  },
  {
    n: 8,
    action: 'Medical details',
    cells: {
      system_admin: when(limited('note 2', 'applications.read_medical'), 'note 2', 'reason'),
      ...each(
        ['director', 'coordinator'],
        when(
          full('applications.read_medical'),
          'note 1',
          'application_submitted',
          'season_not_archived',
        ),
      ),
      team_leader: when(
        limited('own team, note 1', 'applications.read_medical'),
        undefined,
        'season_in_preparation_or_mission',
      ),
      missionary: own('own'),
      applicant: own('own'),
    },
  },
  {
    n: 9,
    action: "Guardian details, pastor's contact, internal notes",
    cells: sensitive(
      'applications.read_guardian',
      'applications.read_pastor',
      // No row of the plan names them; read as the medical details they would reach the Team Leaders
      // (docs/slices/P1-13.md, decision 14).
      'applications.read_sensitive',
      'applications.notes',
    ),
  },
  {
    n: 10,
    action: 'Teams and assignment',
    cells: {
      ...each(LEADERSHIP, full('teams.manage', 'teams.read')),
      team_leader: limited('view own', 'teams.read'),
      assistant_leader: limited('view own', 'teams.read'),
      missionary: member('limited', 'view own'),
      alumni: member('limited', 'view own past'),
    },
  },
  {
    n: 11,
    action: 'Campaigns and newsletter',
    cells: {
      ...each(LEADERSHIP, full('campaigns.send', 'newsletter.manage')),
      regional_coordinator: limited('campaigns to own region', 'campaigns.send'),
    },
  },
  { n: 12, action: 'Announcements', cells: each(LEADERSHIP, full('announcements.write')) },
  {
    n: 13,
    action: 'Contact inbox',
    cells: {
      ...each(LEADERSHIP, full('inbox.manage')),
      // A message lies in no season and no region: what limits these two is whom it is addressed to.
      ...each(
        ['treasurer', 'regional_coordinator'],
        everywhere(
          when(limited('addressed to them', 'inbox.manage'), undefined, 'addressed_to_actor'),
        ),
      ),
    },
  },
  { n: 14, action: 'Budgets and allocations: set', cells: each(LEADERSHIP, full('budgets.set')) },
  {
    n: 15,
    action: 'Money: view',
    cells: {
      ...each(WITH_TREASURER, full('money.view')),
      team_leader: limited('own team', 'money.view'),
    },
  },
  { n: 16, action: 'Cash advances: record', cells: each(WITH_TREASURER, full('advances.record')) },
  {
    n: 17,
    action: 'Contributions: set state',
    cells: each(WITH_TREASURER, full('contributions.set')),
  },
  {
    n: 18,
    action: 'Expenses: enter',
    cells: {
      ...each(WITH_TREASURER, full('expenses.enter')),
      team_leader: { ...full('expenses.enter'), words: 'own team' },
    },
  },
  {
    n: 19,
    action: 'Expenses: review',
    cells: {
      system_admin: full('expenses.review'),
      ...each(
        ['director', 'coordinator'],
        when(
          limited('those a Treasurer entered', 'expenses.review'),
          undefined,
          'entered_by_treasurer',
        ),
      ),
      // "Never their own" holds for every reviewer, not for the Treasurer alone: nobody reviews their own
      // expense (docs/plan/03-data-and-permissions.md §4, invariant 4). The slice of the expenses holds it.
      treasurer: { ...full('expenses.review'), words: 'never their own' },
    },
  },
  {
    n: 20,
    action: 'Reconciliation: close',
    cells: each(LEADERSHIP, full('reconciliation.close')),
  },
  {
    n: 21,
    action: 'Tasks: create and assign',
    cells: {
      ...each(LEADERSHIP, full('tasks.manage')),
      team_leader: { ...full('tasks.manage'), words: 'own team' },
      assistant_leader: { ...full('tasks.manage'), words: 'own team' },
      missionary: own('update own'),
    },
  },
  {
    n: 22,
    action: 'Supervised conversations: read',
    cells: {
      ...sensitive('conversations.read_supervised'),
      team_leader: when(
        limited('minors of own team', 'conversations.read_supervised'),
        undefined,
        'minors_only',
      ),
    },
  },
  {
    n: 23,
    action: 'Chat access: reset',
    cells: each(['system_admin', 'director'], full('chat.reset_access')),
  },
  {
    n: 24,
    action: 'Surveys: define, send, read results',
    cells: {
      ...each(LEADERSHIP, full('surveys.manage')),
      // Answering a survey one was sent is no permission: the survey is addressed to the person.
      team_leader: own('answer'),
    },
  },
  {
    n: 25,
    action: 'Statistics',
    cells: {
      ...each(LEADERSHIP, full('statistics.people', 'statistics.money', 'statistics.visits')),
      treasurer: limited('money', 'statistics.money'),
      regional_coordinator: limited('own region', 'statistics.people'),
      editor: limited('visits', 'statistics.visits'),
    },
  },
  {
    n: 26,
    action: 'Exports of personal data',
    cells: {
      ...each(LEADERSHIP, full('exports.people', 'exports.money')),
      treasurer: limited('money', 'exports.money'),
      regional_coordinator: limited('own region', 'exports.people'),
    },
  },
  {
    n: 27,
    action: 'Season data deletion after 24 months',
    cells: each(['system_admin', 'director'], full('seasons.delete_data')),
  },
  {
    n: 28,
    action: 'Audit explorer',
    cells: {
      system_admin: full('audit.read'),
      // The explorer only reads, so the Director's "read" and the System Admin's "yes" are one permission.
      director: limited('read', 'audit.read'),
    },
  },
  {
    n: 29,
    action: 'System panels, health email, role definitions',
    cells: { system_admin: full('system.manage', 'roles.define') },
  },
  {
    n: 30,
    action: 'Rules and checklists',
    cells: {
      ...each(
        ROLE_KEYS.filter((role) => role !== 'alumni'),
        full('checklists.use'),
      ),
      ...each(['team_leader', 'assistant_leader'], inSeason(full('checklists.use'))),
      // Held in a region, which no season's rules lie in: the rules of any season.
      regional_coordinator: everywhere(full('checklists.use')),
      // Limited by the scope alone: an Alumni's role is held in a past season.
      alumni: limited('past seasons', 'checklists.use'),
    },
  },
  {
    n: 31,
    action: 'Portal of a season: resources by level, calendar',
    cells: {
      ...each(
        ROLE_KEYS.filter((role) => role !== 'alumni' && role !== 'applicant'),
        full('portal.read'),
      ),
      ...each(['team_leader', 'assistant_leader'], inSeason(full('portal.read'))),
      regional_coordinator: everywhere(full('portal.read')),
      alumni: limited('read, past seasons', 'portal.read'),
    },
  },
  {
    n: 32,
    action: 'Portal of a season: team page, tasks',
    cells: {
      ...each(LEADERSHIP, full('portal.team')),
      team_leader: { ...full('portal.team'), words: 'own team' },
      assistant_leader: { ...full('portal.team'), words: 'own team' },
      missionary: member('full', 'own team'),
      alumni: member('limited', 'read, past seasons'),
    },
  },
  {
    n: 33,
    action: 'Chat of a season',
    cells: {
      ...each([...LEADERSHIP, 'missionary'], full('chat.use')),
      // Which conversations someone is in is the chat's to say: the leaders' conversation is not an
      // Assistant Leader's, and a minor's chat opens after the guardian's consent (notes 3 and 5).
      ...each(['team_leader', 'assistant_leader'], inSeason(full('chat.use'))),
      // The chat of a season closes for everyone twelve months after the season's end (note 5); for an
      // Alumni that is the whole of it. The chat holds the rule, not the role.
      alumni: limited('until 12 months after its end', 'chat.use'),
    },
  },
  {
    n: 34,
    action: 'Roles: grant, change, revoke',
    cells: {
      // Which role each of them grants, and where, is the table of who can grant what (grants.ts): a
      // Director grants no System Admin, a Coordinator of a season a Treasurer of that season only.
      ...each(['system_admin', 'director'], full('roles.assign')),
      coordinator: limited('as who can grant what (§4)', 'roles.assign'),
    },
  },
];

/** A permission a role holds, with what limits it and how far it reaches from the role's scope. */
export interface Grant {
  permission: PermissionKey;
  conditions: readonly Condition[];
  reach: Reach;
}

function grantsOf(role: RoleKey): Grant[] {
  const grants: Grant[] = [];
  for (const row of MATRIX) {
    const cell = row.cells[role];
    if (cell?.via !== 'grant') continue;
    for (const permission of cell.permissions) {
      grants.push({ permission, conditions: cell.conditions, reach: cell.reach });
    }
  }
  return grants;
}

function grantsOfEveryRole(): Record<RoleKey, readonly Grant[]> {
  const grants = {} as Record<RoleKey, readonly Grant[]>;
  for (const role of ROLE_KEYS) grants[role] = grantsOf(role);
  return grants;
}

/** What each built-in role holds, read out of the matrix. */
export const ROLE_GRANTS: Readonly<Record<RoleKey, readonly Grant[]>> = grantsOfEveryRole();

/** The row of the matrix a permission belongs to. */
export function rowOf(permission: PermissionKey): MatrixRow {
  const row = MATRIX.find((each) => each.n === PERMISSIONS[permission].row);
  if (row === undefined)
    throw new Error(`The permission ${permission} names a row the matrix lacks.`);
  return row;
}

/**
 * What the matrix has to keep true of itself, checked when the module is loaded so that a slip in the table
 * stops a process at its start and not at a request: each permission is used in the row it names and in no
 * other; a System Admin holds every permission, the sensitive ones through the reason step; no role but
 * that one opens sensitive data through a reason; a reach beyond the role's scope is given only to a role
 * whose scopes it widens.
 */
function checkMatrix(): void {
  for (const row of MATRIX) {
    for (const [role, cell] of Object.entries(row.cells)) {
      if (cell.via !== 'grant') continue;
      for (const permission of cell.permissions) {
        if (PERMISSIONS[permission].row !== row.n) {
          throw new Error(
            `Row ${String(row.n)} gives ${role} the permission ${permission} of another row.`,
          );
        }
      }
      if (cell.conditions.includes('reason') && role !== 'system_admin') {
        throw new Error(`Row ${String(row.n)}: the reason step is the System Admin's.`);
      }
      const scopes: readonly ScopeType[] = ROLES[role as RoleKey].scopes;
      const widens =
        cell.reach === 'scope' ||
        (cell.reach === 'season' && scopes.length === 1 && scopes[0] === 'team') ||
        (cell.reach === 'org' && !scopes.every((scope) => scope === 'org'));
      if (!widens) {
        throw new Error(`Row ${String(row.n)}: the reach of ${role}'s cell widens nothing.`);
      }
    }
  }
  const held = new Map(ROLE_GRANTS.system_admin.map((grant) => [grant.permission, grant]));
  for (const permission of PERMISSION_KEYS) {
    const grant = held.get(permission);
    if (grant === undefined) {
      throw new Error(`The System Admin does not hold ${permission}.`);
    }
    if (opensSensitiveData(permission) !== grant.conditions.includes('reason')) {
      throw new Error(`The System Admin's ${permission} and the reason step do not agree.`);
    }
  }
}

checkMatrix();
