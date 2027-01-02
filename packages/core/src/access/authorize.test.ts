import { describe, expect, test } from 'vitest';

import {
  type Actor,
  actorFrom,
  type Assignment,
  type AssignmentRow,
  authorize,
  contextsFor,
  type HeldGrant,
  isPlain,
  ownContext,
  plainContext,
  type RoleRecord,
} from './authorize.ts';
import { type Condition, ROLE_KEYS, type RoleKey, ROLES } from './catalogue.ts';
import { ROLE_GRANTS } from './matrix.ts';
import {
  covers,
  isId,
  isWholeScope,
  normalId,
  ORGANISATION,
  reaches,
  sameScope,
  type Scope,
  type Target,
} from './scopes.ts';

// docs/slices/P0-02b.md, acceptance tests 10 to 17.

const SEASON_A = '5ca1e000-0000-4000-8000-00000000000a';
const SEASON_B = '5ca1e000-0000-4000-8000-00000000000b';
const REGION_A = '5ca1e000-0000-4000-8000-0000000000a1';
const TEAM_A = '5ca1e000-0000-4000-8000-0000000000a2';
const PERSON = '5ca1e001-0000-4000-8000-000000000001';
const REASON = '5ca1e002-0000-4000-8000-000000000001';
const ORG: Scope = { type: 'org' };
const IN_SEASON_A: Scope = { type: 'season', id: SEASON_A };
const IN_SEASON_B: Scope = { type: 'season', id: SEASON_B };
const IN_REGION_A: Scope = { type: 'region', id: REGION_A };
/** Team A is a team of season A. */
const IN_TEAM_A: Scope = { type: 'team', id: TEAM_A, season: SEASON_A };

function holding(role: RoleKey, scope: Scope): Assignment {
  return { role, staff: ROLES[role].staff, scope, grants: ROLE_GRANTS[role] };
}

function actor(assignments: Assignment[], secondFactor = true): Actor {
  return { person: PERSON, secondFactor, assignments };
}

const NOTHING = {
  person: PERSON,
  purpose: '',
  permissions: [],
  regions: [],
  seasons: [],
  teams: [],
  conditions: [],
};

/** A context that opens nothing yet, made for a permission (docs/slices/P1-02.md, decision 22). */
function madeFor(permission: string): typeof NOTHING {
  return { ...NOTHING, purpose: permission };
}

describe('covers and reaches', () => {
  const everywhere: Target = { season: SEASON_A, region: REGION_A, team: TEAM_A };

  test('the organisation reaches every target, the organisation itself included', () => {
    expect(covers(ORG, ORGANISATION)).toBe(true);
    expect(covers(ORG, everywhere)).toBe(true);
    expect(covers(ORG, { season: SEASON_B })).toBe(true);
  });

  test.each([
    [IN_SEASON_A, { season: SEASON_A }, true],
    [IN_SEASON_A, everywhere, true],
    [IN_SEASON_A, { season: SEASON_B }, false],
    [IN_SEASON_A, { region: REGION_A, team: TEAM_A }, false],
    [IN_SEASON_A, ORGANISATION, false],
    [IN_REGION_A, { region: REGION_A }, true],
    [IN_REGION_A, { season: SEASON_A }, false],
    [IN_REGION_A, ORGANISATION, false],
    [IN_TEAM_A, { team: TEAM_A }, true],
    [IN_TEAM_A, { season: SEASON_A }, false],
    [IN_TEAM_A, ORGANISATION, false],
  ] as const)('a role in %j reaches %j: %s', (scope, target, reached) => {
    expect(covers(scope, target)).toBe(reached);
    expect(reaches(scope, 'scope', target)).toBe(reached);
  });

  test('a permission that reaches the season is, for a team, as wide as the season the team is of', () => {
    expect(reaches(IN_TEAM_A, 'season', { season: SEASON_A })).toBe(true);
    expect(reaches(IN_TEAM_A, 'season', { season: SEASON_A, team: 'another-team' })).toBe(true);
    expect(reaches(IN_TEAM_A, 'season', { season: SEASON_B })).toBe(false);
    expect(reaches(IN_TEAM_A, 'season', { team: TEAM_A })).toBe(false);
    expect(reaches(IN_TEAM_A, 'season', ORGANISATION)).toBe(false);
    // For a role that is not held in a team it widens nothing.
    expect(reaches(IN_REGION_A, 'season', { season: SEASON_A })).toBe(false);
    expect(reaches(IN_SEASON_A, 'season', { season: SEASON_B })).toBe(false);
  });

  test('a permission that reaches everything reaches the organisation itself too', () => {
    expect(reaches(IN_REGION_A, 'org', ORGANISATION)).toBe(true);
    expect(reaches(IN_TEAM_A, 'org', { season: SEASON_B })).toBe(true);
  });

  test('a scope is the same as another of its kind and id', () => {
    expect(sameScope(ORG, ORG)).toBe(true);
    expect(sameScope(IN_SEASON_A, { type: 'season', id: SEASON_A })).toBe(true);
    expect(sameScope(IN_SEASON_A, IN_SEASON_B)).toBe(false);
    expect(sameScope(IN_SEASON_A, { type: 'region', id: SEASON_A })).toBe(false);
    expect(sameScope(ORG, IN_SEASON_A)).toBe(false);
  });

  test('an id is a UUID in lower case, and a scope is whole when it names what its kind needs', () => {
    expect(isId(SEASON_A)).toBe(true);
    expect(isId(SEASON_A.toUpperCase())).toBe(false);
    expect(isId('')).toBe(false);
    expect(isId(' ')).toBe(false);
    expect(isId(undefined)).toBe(false);
    expect(normalId(SEASON_A.toUpperCase())).toBe(SEASON_A);
    expect(normalId('not an id')).toBeUndefined();

    expect(isWholeScope(ORG)).toBe(true);
    expect(isWholeScope(IN_SEASON_A)).toBe(true);
    expect(isWholeScope(IN_TEAM_A)).toBe(true);
    expect(isWholeScope({ type: 'org', id: SEASON_A })).toBe(false);
    expect(isWholeScope({ type: 'season' })).toBe(false);
    expect(isWholeScope({ type: 'season', id: '' })).toBe(false);
    expect(isWholeScope({ type: 'team', id: TEAM_A })).toBe(false);
    expect(isWholeScope({ type: 'galaxy', id: SEASON_A })).toBe(false);
    expect(isWholeScope(null)).toBe(false);
  });
});

describe('authorize', () => {
  test('allows a permission the role gives, for a target its scope reaches', () => {
    const coordinator = actor([holding('coordinator', IN_SEASON_A)]);

    expect(authorize(coordinator, 'applications.decide', { season: SEASON_A })).toEqual({
      allowed: true,
      alternatives: [{ role: 'coordinator', scope: IN_SEASON_A, reach: 'scope', conditions: [] }],
    });
    expect(authorize(coordinator, 'applications.decide', { season: SEASON_B })).toEqual({
      allowed: false,
      reason: 'no-permission',
    });
    // Creating a season is done to the organisation: a role held in one season does not reach it.
    expect(authorize(coordinator, 'seasons.manage', ORGANISATION)).toEqual({
      allowed: false,
      reason: 'no-permission',
    });
    expect(authorize(coordinator, 'seasons.manage', { season: SEASON_A }).allowed).toBe(true);
  });

  test('refuses a permission the role does not give, and one that is no permission', () => {
    const treasurer = actor([holding('treasurer', ORG)]);

    expect(authorize(treasurer, 'applications.decide', { season: SEASON_A })).toEqual({
      allowed: false,
      reason: 'no-permission',
    });
    for (const none of ['money.everything', '', '__proto__', 'constructor', 'toString']) {
      expect(authorize(treasurer, none, ORGANISATION)).toEqual({
        allowed: false,
        reason: 'no-permission',
      });
    }
    expect(authorize(actor([]), 'checklists.use', { season: SEASON_A })).toEqual({
      allowed: false,
      reason: 'no-permission',
    });
  });

  test("gives a Team Leader the season's portal, rules and chat, and the team's tasks and money", () => {
    const leader = actor([holding('team_leader', IN_TEAM_A)]);
    const season: Target = { season: SEASON_A };
    const team: Target = { season: SEASON_A, team: TEAM_A };

    for (const permission of ['portal.read', 'checklists.use', 'chat.use', 'testimonials.submit']) {
      expect(authorize(leader, permission, season).allowed, permission).toBe(true);
      expect(authorize(leader, permission, { season: SEASON_B }).allowed, permission).toBe(false);
    }
    for (const permission of ['tasks.manage', 'money.view', 'portal.team', 'teams.read']) {
      expect(authorize(leader, permission, team).allowed, permission).toBe(true);
      // The season as a whole, and another team of it, are not the leader's team.
      expect(authorize(leader, permission, season).allowed, permission).toBe(false);
      expect(
        authorize(leader, permission, { season: SEASON_A, team: SEASON_B }).allowed,
        permission,
      ).toBe(false);
    }
  });

  test("gives a Regional Coordinator any season's rules and portal, the region's applications, and the messages addressed to them", () => {
    const regional = actor([holding('regional_coordinator', IN_REGION_A)]);

    expect(authorize(regional, 'portal.read', { season: SEASON_B }).allowed).toBe(true);
    expect(authorize(regional, 'checklists.use', { season: SEASON_A }).allowed).toBe(true);
    expect(
      authorize(regional, 'applications.read', { season: SEASON_A, region: REGION_A }).allowed,
    ).toBe(true);
    expect(authorize(regional, 'applications.read', { season: SEASON_A }).allowed).toBe(false);
    expect(authorize(regional, 'inbox.manage', ORGANISATION)).toEqual({
      allowed: true,
      alternatives: [
        {
          role: 'regional_coordinator',
          scope: IN_REGION_A,
          reach: 'org',
          conditions: ['addressed_to_actor'],
        },
      ],
    });
  });

  test('refuses a staff role in a session without a second factor, and says that is why', () => {
    const coordinator = actor([holding('coordinator', ORG)], false);

    expect(authorize(coordinator, 'applications.decide', { season: SEASON_A })).toEqual({
      allowed: false,
      reason: 'second-factor',
    });
    // What the role does not give is refused as that, with or without the factor.
    expect(authorize(coordinator, 'system.manage', ORGANISATION)).toEqual({
      allowed: false,
      reason: 'no-permission',
    });
  });

  test('lets a role that is not a staff role count without a second factor', () => {
    const missionary = actor([holding('missionary', IN_SEASON_A)], false);

    expect(authorize(missionary, 'portal.read', { season: SEASON_A }).allowed).toBe(true);
  });

  test('counts only the roles the session may use, when a person holds several', () => {
    const both = actor(
      [holding('coordinator', ORG), holding('assistant_leader', IN_TEAM_A)],
      false,
    );

    expect(authorize(both, 'tasks.manage', { team: TEAM_A })).toEqual({
      allowed: true,
      alternatives: [
        { role: 'assistant_leader', scope: IN_TEAM_A, reach: 'scope', conditions: [] },
      ],
    });
    expect(authorize(both, 'tasks.manage', { season: SEASON_A })).toEqual({
      allowed: false,
      reason: 'second-factor',
    });
  });

  test('lists every way the permission is held, the plainest first, each with its conditions', () => {
    const leaderAndAdmin = actor([
      holding('team_leader', IN_TEAM_A),
      holding('system_admin', ORG),
      holding('coordinator', IN_SEASON_A),
    ]);
    const decision = authorize(leaderAndAdmin, 'conversations.read_supervised', {
      season: SEASON_A,
      team: TEAM_A,
    });

    expect(decision).toEqual({
      allowed: true,
      alternatives: [
        { role: 'coordinator', scope: IN_SEASON_A, reach: 'scope', conditions: [] },
        { role: 'team_leader', scope: IN_TEAM_A, reach: 'scope', conditions: ['minors_only'] },
        { role: 'system_admin', scope: ORG, reach: 'scope', conditions: ['reason'] },
      ],
    });
    expect(isPlain(decision)).toBe(true);
  });

  test('is not a plain yes when every way carries a condition, nor when it is refused', () => {
    const leader = actor([holding('team_leader', IN_TEAM_A)]);
    const conditional = authorize(leader, 'applications.read_medical', { team: TEAM_A });

    expect(conditional.allowed).toBe(true);
    expect(isPlain(conditional)).toBe(false);
    expect(isPlain(authorize(leader, 'budgets.set', { team: TEAM_A }))).toBe(false);
  });
});

describe('actorFrom', () => {
  const NOW = new Date('2027-03-01T12:00:00Z');
  const roles: ReadonlyMap<string, RoleRecord> = new Map(
    ROLE_KEYS.map((role) => [role, { staff: ROLES[role].staff, grants: ROLE_GRANTS[role] }]),
  );
  const row = (changes: Partial<AssignmentRow>): AssignmentRow => ({
    role: 'coordinator',
    scopeType: 'season',
    scopeId: SEASON_A,
    startsAt: new Date('2027-01-01T00:00:00Z'),
    endsAt: null,
    revokedAt: null,
    active: true,
    ...changes,
  });
  const from = (assignments: AssignmentRow[], now = NOW, person = PERSON): Actor =>
    actorFrom({ person, secondFactor: true, assignments, roles, now });

  test('makes an assignment of a row that is active, begun, not ended and not revoked', () => {
    expect(
      from([
        row({}),
        row({ role: 'editor', scopeType: 'org', scopeId: null }),
        row({ role: 'team_leader', scopeType: 'team', scopeId: TEAM_A, scopeSeason: SEASON_A }),
      ]),
    ).toEqual({
      person: PERSON,
      secondFactor: true,
      assignments: [
        { role: 'coordinator', staff: true, scope: IN_SEASON_A, grants: ROLE_GRANTS.coordinator },
        { role: 'editor', staff: true, scope: ORG, grants: ROLE_GRANTS.editor },
        { role: 'team_leader', staff: true, scope: IN_TEAM_A, grants: ROLE_GRANTS.team_leader },
      ],
    });
  });

  test.each([
    ['is not active', row({ active: false })],
    ['was revoked', row({ revokedAt: new Date('2027-02-01T00:00:00Z') })],
    ['has not begun', row({ startsAt: new Date('2027-03-01T12:00:00.001Z') })],
    ['has ended', row({ endsAt: new Date('2027-02-28T00:00:00Z') })],
    ['ends at this very moment', row({ endsAt: NOW })],
    ["begins at no moment, as the database's infinity reads", row({ startsAt: new Date(NaN) })],
    ['ends at no moment', row({ endsAt: new Date(NaN) })],
    ['names a role that does not exist', row({ role: 'volunteer' })],
    ['is for the organisation and names an id', row({ scopeType: 'org' })],
    ['is for a season and names none', row({ scopeId: null })],
    ['is for a season and names an empty id', row({ scopeId: '' })],
    ['names an id of spaces', row({ scopeId: ' ' })],
    ['names an id in capitals', row({ scopeId: SEASON_A.toUpperCase() })],
    ['is for a kind of scope that is none', row({ scopeType: 'constructor' })],
    ['is for another kind that is none', row({ scopeType: 'toString', scopeId: SEASON_A })],
    ['is for a team and does not say of which season', row({ scopeType: 'team', scopeId: TEAM_A })],
    [
      'is for a team of a season that is no id',
      row({ scopeType: 'team', scopeId: TEAM_A, scopeSeason: 'x' }),
    ],
  ])('gives nothing for a row that %s', (_, given) => {
    expect(from([given]).assignments).toEqual([]);
  });

  test('gives nothing at a moment that is none, and for a person that is no id', () => {
    const ended = row({ endsAt: new Date('2027-02-01T00:00:00Z') });
    const later = row({ startsAt: new Date('2099-01-01T00:00:00Z') });

    expect(from([row({}), ended, later], new Date(NaN)).assignments).toEqual([]);
    expect(from([row({})], NOW, 'someone').assignments).toEqual([]);
  });

  test('keeps a row that begins at this very moment and one that ends later', () => {
    expect(from([row({ startsAt: NOW })]).assignments).toHaveLength(1);
    expect(from([row({ endsAt: new Date('2027-03-01T12:00:00.001Z') })]).assignments).toHaveLength(
      1,
    );
  });

  test('takes whether a role is a staff role, and what it gives, from the record of the role', () => {
    const custom: ReadonlyMap<string, RoleRecord> = new Map([
      [
        'helper',
        { staff: false, grants: [{ permission: 'tasks.manage', conditions: [], reach: 'scope' }] },
      ],
    ]);
    const made = actorFrom({
      person: PERSON,
      secondFactor: false,
      assignments: [row({ role: 'helper' })],
      roles: custom,
      now: NOW,
    });

    expect(authorize(made, 'tasks.manage', { season: SEASON_A }).allowed).toBe(true);
  });

  test('leaves out a grant whose condition or reach it does not know', () => {
    const grants = [
      { permission: 'tasks.manage', conditions: [], reach: 'scope' },
      { permission: 'money.view', conditions: ['on_tuesdays' as Condition], reach: 'scope' },
      { permission: 'budgets.set', conditions: [], reach: 'galaxy' },
    ] as HeldGrant[];
    const made = actorFrom({
      person: PERSON,
      secondFactor: true,
      assignments: [row({ role: 'helper' })],
      roles: new Map([['helper', { staff: true, grants }]]),
      now: NOW,
    });

    expect(made.assignments[0]?.grants.map((grant) => grant.permission)).toEqual(['tasks.manage']);
  });
});

describe('contextsFor', () => {
  test('gives one context for each set of conditions, with the places where the permission is held', () => {
    const person = actor([
      holding('coordinator', IN_SEASON_B),
      holding('coordinator', IN_SEASON_A),
      holding('regional_coordinator', IN_REGION_A),
      holding('team_leader', IN_TEAM_A),
    ]);

    expect(contextsFor(person, 'applications.read')).toEqual([
      { ...madeFor('applications.read'), regions: [REGION_A], seasons: [SEASON_A, SEASON_B] },
      { ...madeFor('applications.read'), teams: [TEAM_A], conditions: ['assignments_published'] },
    ]);
    expect(contextsFor(actor([holding('director', ORG)]), 'applications.read')).toEqual([
      { ...madeFor('applications.read'), permissions: ['applications.read'] },
    ]);
  });

  test('keeps a way that is limited apart from one that is not', () => {
    const treasurer = actor([holding('treasurer', ORG)]);
    const director = actor([holding('director', ORG)]);

    // Both hold the inbox for the organisation; the Treasurer only the messages addressed to them.
    expect(contextsFor(director, 'inbox.manage')).toEqual([
      { ...madeFor('inbox.manage'), permissions: ['inbox.manage'] },
    ]);
    expect(contextsFor(treasurer, 'inbox.manage')).toEqual([
      {
        ...madeFor('inbox.manage'),
        permissions: ['inbox.manage'],
        conditions: ['addressed_to_actor'],
      },
    ]);
    expect(contextsFor(director, 'expenses.review')).toEqual([
      {
        ...madeFor('expenses.review'),
        permissions: ['expenses.review'],
        conditions: ['entered_by_treasurer'],
      },
    ]);
    expect(contextsFor(director, 'applications.read_medical')).toEqual([
      {
        ...madeFor('applications.read_medical'),
        permissions: ['applications.read_medical'],
        conditions: ['application_submitted', 'season_not_archived'],
      },
    ]);
  });

  test('writes a permission that reaches further than its role where it reaches', () => {
    const leader = actor([holding('team_leader', IN_TEAM_A)]);
    const regional = actor([holding('regional_coordinator', IN_REGION_A)]);

    // The portal is the season's, the tasks are the team's.
    expect(contextsFor(leader, 'portal.read')).toEqual([
      { ...madeFor('portal.read'), seasons: [SEASON_A] },
    ]);
    expect(contextsFor(leader, 'tasks.manage')).toEqual([
      { ...madeFor('tasks.manage'), teams: [TEAM_A] },
    ]);
    expect(contextsFor(regional, 'portal.read')).toEqual([
      { ...madeFor('portal.read'), permissions: ['portal.read'] },
    ]);
    expect(contextsFor(regional, 'applications.read')).toEqual([
      { ...madeFor('applications.read'), regions: [REGION_A] },
    ]);
  });

  test('leaves out a place where the actor holds only something else', () => {
    const person = actor([holding('treasurer', IN_SEASON_A), holding('missionary', IN_SEASON_B)]);

    // A Treasurer sees money in season A; being a missionary of season B opens no money there.
    expect(contextsFor(person, 'money.view')).toEqual([
      { ...madeFor('money.view'), seasons: [SEASON_A] },
    ]);
    expect(contextsFor(person, 'portal.read')).toEqual([
      { ...madeFor('portal.read'), seasons: [SEASON_A, SEASON_B] },
    ]);
    expect(contextsFor(person, 'applications.decide')).toEqual([]);
  });

  test('counts no staff role in a session without a second factor', () => {
    const person = actor([holding('coordinator', ORG)], false);

    expect(contextsFor(person, 'applications.read')).toEqual([]);
  });

  test('counts a way through the reason step only when the id of a recorded reason is given', () => {
    const admin = actor([holding('system_admin', ORG)]);

    expect(contextsFor(admin, 'applications.read_guardian')).toEqual([]);
    expect(contextsFor(admin, 'applications.read_guardian', { reason: '' })).toEqual([]);
    expect(contextsFor(admin, 'applications.read_guardian', { reason: 'because' })).toEqual([]);
    expect(contextsFor(admin, 'applications.read_guardian', { reason: REASON })).toEqual([
      {
        ...madeFor('applications.read_guardian'),
        permissions: ['applications.read_guardian'],
        reason: REASON,
      },
    ]);
    // A permission that needs no reason carries none, given or not.
    expect(contextsFor(admin, 'applications.read', { reason: REASON })).toEqual([
      { ...madeFor('applications.read'), permissions: ['applications.read'] },
    ]);
  });

  test('needs no reason of someone who also holds the permission plainly', () => {
    const adminAndDirector = actor([holding('system_admin', ORG), holding('director', ORG)]);

    expect(contextsFor(adminAndDirector, 'applications.read_guardian')).toEqual([
      { ...madeFor('applications.read_guardian'), permissions: ['applications.read_guardian'] },
    ]);
  });

  test('the plain context is the one without conditions, and opens nothing when there is none', () => {
    const treasurer = actor([holding('treasurer', ORG)]);
    const director = actor([holding('director', ORG)]);

    expect(plainContext(director, 'inbox.manage')).toEqual({
      ...madeFor('inbox.manage'),
      permissions: ['inbox.manage'],
    });
    // Held under a condition, and not held at all: the database reads no permission in the context, not even its name.
    expect(plainContext(treasurer, 'inbox.manage')).toEqual(ownContext(treasurer));
    expect(plainContext(treasurer, 'seasons.manage')).toEqual(ownContext(treasurer));
  });

  test("a person's own context names them and nothing else, and is made for no permission", () => {
    expect(ownContext(actor([holding('system_admin', ORG)]))).toEqual(NOTHING);
    expect(ownContext({ person: PERSON }).purpose).toBe('');
  });

  // docs/slices/P1-02.md, decision 22: a context says which permission it was made for.
  test('names the permission it was made for in every context it gives', () => {
    const person = actor([
      holding('coordinator', IN_SEASON_A),
      holding('team_leader', IN_TEAM_A),
      holding('treasurer', ORG),
    ]);
    for (const permission of ['applications.read', 'inbox.manage', 'money.view', 'portal.read']) {
      const contexts = contextsFor(person, permission);
      expect(contexts.length, permission).toBeGreaterThan(0);
      for (const context of contexts) expect(context.purpose, permission).toBe(permission);
      const plain = contexts.some(({ conditions }) => conditions.length === 0);
      expect(plainContext(person, permission).purpose, permission).toBe(plain ? permission : '');
    }
  });
});
