import { describe, expect, test } from 'vitest';

import {
  type Actor,
  type Assignment,
  authorize,
  authorizeAnywhere,
  contextsFor,
  isPlain,
} from './authorize.ts';
import { PERMISSION_KEYS, type RoleKey, ROLES } from './catalogue.ts';
import { actorOf, expectedAccess, expectedAnywhere, PERSONAS, PLACES } from './harness.ts';
import { MATRIX, ROLE_GRANTS } from './matrix.ts';
import { ORGANISATION, type Scope } from './scopes.ts';

// docs/slices/P1-13.md, acceptance test 6 and decisions 3 and 14: the question "in some place" of a route
// whose address names no season and no region. That the guard and `expectedAnywhere` agree for every persona
// and route is the route matrix test of apps/app.

const PERSON = '5ca1e001-0000-4000-8000-000000000001';
const REASON = '5ca1e002-0000-4000-8000-000000000001';
const ORG: Scope = { type: 'org' };
const SEASON_A: Scope = { type: 'season', id: PLACES.seasonA };
const REGION_A: Scope = { type: 'region', id: PLACES.regionA };
const TEAM_A: Scope = { type: 'team', id: PLACES.teamA, season: PLACES.seasonA };

function holding(role: RoleKey, scope: Scope): Assignment {
  return { role, staff: ROLES[role].staff, scope, grants: ROLE_GRANTS[role] };
}

function actor(assignments: Assignment[], secondFactor = true): Actor {
  return { person: PERSON, secondFactor, assignments };
}

describe('authorizeAnywhere', () => {
  test.each([
    ['a season', 'coordinator', SEASON_A],
    ['a region', 'regional_coordinator', REGION_A],
    ['the organisation', 'director', ORG],
  ] as const)(
    'allows the list of applications to who holds it in %s, the way given with its place',
    (_, role, scope) => {
      const who = actor([holding(role, scope)]);

      expect(authorizeAnywhere(who, 'applications.read')).toEqual({
        allowed: true,
        alternatives: [{ role, scope, reach: 'scope', conditions: [] }],
      });
      // The question of the organisation refuses a season's and a region's holder: why the target exists.
      expect(authorize(who, 'applications.read', ORGANISATION).allowed).toBe(scope.type === 'org');
    },
  );

  test('gives every way of someone with two roles, the plainest first', () => {
    const both = actor([
      holding('team_leader', TEAM_A),
      holding('regional_coordinator', REGION_A),
      holding('coordinator', SEASON_A),
    ]);
    const decision = authorizeAnywhere(both, 'applications.read');
    if (!decision.allowed) throw new Error('refused');

    expect(decision.alternatives.map((way) => way.role).sort()).toEqual([
      'coordinator',
      'regional_coordinator',
      'team_leader',
    ]);
    // The Team Leader's way is limited, so it stands last whatever order the roles were given in.
    expect(decision.alternatives.map((way) => way.conditions)).toEqual([
      [],
      [],
      ['assignments_published'],
    ]);
  });

  test('gives a way with its conditions and no plain yes: a Team Leader, and a System Admin before C3', () => {
    const leader = authorizeAnywhere(actor([holding('team_leader', TEAM_A)]), 'applications.read');
    expect(leader).toMatchObject({
      allowed: true,
      alternatives: [{ conditions: ['assignments_published'] }],
    });
    expect(isPlain(leader)).toBe(false);

    const admin = actor([holding('system_admin', ORG)]);
    for (const permission of [
      'applications.read_medical',
      'applications.read_sensitive',
      'applications.read_guardian',
      'applications.read_pastor',
      'applications.notes',
    ]) {
      const decision = authorizeAnywhere(admin, permission);
      expect(decision, permission).toMatchObject({
        allowed: true,
        alternatives: [{ conditions: ['reason'] }],
      });
      expect(isPlain(decision), permission).toBe(false);
    }
  });

  test('refuses who holds it nowhere, and a permission that is none', () => {
    for (const role of ['treasurer', 'editor'] as const) {
      expect(authorizeAnywhere(actor([holding(role, ORG)]), 'applications.read')).toEqual({
        allowed: false,
        reason: 'no-permission',
      });
    }
    const regional = actor([holding('regional_coordinator', REGION_A)]);
    expect(authorizeAnywhere(regional, 'applications.decide').allowed).toBe(false);
    expect(authorizeAnywhere(regional, 'exports.people').allowed).toBe(true);
    const director = actor([holding('director', ORG)]);
    for (const none of ['applications.everything', '', 'constructor', '__proto__']) {
      expect(authorizeAnywhere(director, none)).toEqual({
        allowed: false,
        reason: 'no-permission',
      });
    }
    expect(authorizeAnywhere(actor([]), 'applications.read').allowed).toBe(false);
  });

  test('refuses a staff role without a second factor by that name, and not who holds nothing', () => {
    for (const [role, scope] of [
      ['coordinator', SEASON_A],
      ['regional_coordinator', REGION_A],
      ['director', ORG],
    ] as const) {
      expect(
        authorizeAnywhere(actor([holding(role, scope)], false), 'applications.read'),
        role,
      ).toEqual({ allowed: false, reason: 'second-factor' });
    }
    expect(authorizeAnywhere(actor([holding('editor', ORG)], false), 'applications.read')).toEqual({
      allowed: false,
      reason: 'no-permission',
    });
    // A role that is no staff role needs none.
    expect(
      authorizeAnywhere(actor([holding('missionary', SEASON_A)], false), 'portal.read').allowed,
    ).toBe(true);
  });
});

describe('expectedAnywhere, the matrix read in the scope of the persona', () => {
  for (const who of PERSONAS) {
    const persona = actorOf(who);

    test(`agrees with authorizeAnywhere on every permission for the ${who.name}`, () => {
      if (persona === undefined) {
        // A visitor has no actor to ask: the matrix gives them nothing.
        expect(PERMISSION_KEYS.filter((key) => expectedAnywhere(who, key).allowed)).toEqual([]);
        return;
      }
      const disagreements: string[] = [];
      let allowed = 0;
      for (const permission of PERMISSION_KEYS) {
        const expected = expectedAnywhere(who, permission);
        const decision = authorizeAnywhere(persona, permission);
        if (decision.allowed) allowed += 1;
        const same =
          expected.allowed && decision.allowed
            ? decision.alternatives.length === 1 &&
              JSON.stringify(decision.alternatives[0]?.conditions) ===
                JSON.stringify(expected.conditions)
            : expected.allowed === decision.allowed;
        if (!same) disagreements.push(`${permission}: the matrix says ${JSON.stringify(expected)}`);
      }

      expect(disagreements).toEqual([]);
      const none = who.role === undefined || who.name.endsWith('without a second factor');
      expect(allowed > 0).toBe(!none);
    });
  }

  test('gives no less than the same question of the persona own place, and says yes where the organisation says no', () => {
    const season = PERSONAS.find((who) => who.name === 'coordinator of season A');
    const region = PERSONAS.find((who) => who.name === 'regional coordinator of region A');
    if (season === undefined || region === undefined) throw new Error('The personas are missing.');

    for (const who of [season, region]) {
      expect(expectedAnywhere(who, 'applications.read')).toEqual({ allowed: true, conditions: [] });
      expect(expectedAccess(who, 'applications.read', ORGANISATION)).toEqual({ allowed: false });
    }
    expect(expectedAnywhere(region, 'applications.decide')).toEqual({ allowed: false });
  });
});

describe('the permission of the answers marked sensitive (decision 14)', () => {
  test('stands in row 9, held exactly as its neighbours are', () => {
    const row = MATRIX.find((each) => each.n === 9);
    if (row === undefined) throw new Error('The row is missing.');

    expect(Object.keys(row.cells).sort()).toEqual(['coordinator', 'director', 'system_admin']);
    for (const who of PERSONAS) {
      for (const neighbour of ['applications.read_guardian', 'applications.notes'] as const) {
        expect(expectedAnywhere(who, 'applications.read_sensitive'), who.name).toEqual(
          expectedAnywhere(who, neighbour),
        );
      }
    }
  });

  test('is not what a Team Leader holds for the medical details', () => {
    const leader = actor([holding('team_leader', TEAM_A)]);

    expect(authorizeAnywhere(leader, 'applications.read_medical').allowed).toBe(true);
    expect(authorizeAnywhere(leader, 'applications.read_sensitive').allowed).toBe(false);
  });

  test('a System Admin has no context for it without a reason, and one that carries the reason with it', () => {
    const admin = actor([holding('system_admin', ORG)]);

    expect(contextsFor(admin, 'applications.read_sensitive')).toEqual([]);
    expect(contextsFor(admin, 'applications.read_sensitive', { reason: REASON })).toEqual([
      expect.objectContaining({
        permissions: ['applications.read_sensitive'],
        conditions: [],
        reason: REASON,
      }),
    ]);
  });
});
