import { describe, expect, test } from 'vitest';

import { type Actor } from './authorize.ts';
import { ROLE_KEYS, type RoleKey, ROLES } from './catalogue.ts';
import { mayGrant } from './grants.ts';
import { ROLE_GRANTS } from './matrix.ts';
import { type Scope } from './scopes.ts';

// docs/slices/P0-02b.md, acceptance tests 18 to 20.

const SEASON_A = '5ca1e000-0000-4000-8000-00000000000a';
const SEASON_B = '5ca1e000-0000-4000-8000-00000000000b';
const REGION_A = '5ca1e000-0000-4000-8000-0000000000a1';
const TEAM_A = '5ca1e000-0000-4000-8000-0000000000a2';
const GRANTER = '5ca1e001-0000-4000-8000-000000000001';
const OTHER = '5ca1e001-0000-4000-8000-000000000002';

const ORG: Scope = { type: 'org' };
const IN_SEASON_A: Scope = { type: 'season', id: SEASON_A };
const IN_SEASON_B: Scope = { type: 'season', id: SEASON_B };
const IN_REGION_A: Scope = { type: 'region', id: REGION_A };
const IN_TEAM_A: Scope = { type: 'team', id: TEAM_A, season: SEASON_A };

function granter(role: RoleKey, scope: Scope, secondFactor = true): Actor {
  return {
    person: GRANTER,
    secondFactor,
    assignments: [{ role, staff: ROLES[role].staff, scope, grants: ROLE_GRANTS[role] }],
  };
}

const YES = { allowed: true };
const no = (reason: string): { allowed: false; reason: string } => ({ allowed: false, reason });

/** What each granter may grant, as rows of [role, scope, answer]. */
const TABLE: [string, Actor, [RoleKey, Scope, unknown][]][] = [
  [
    'a System Admin',
    granter('system_admin', ORG),
    [
      ['system_admin', ORG, YES],
      ['director', ORG, YES],
      ['coordinator', ORG, YES],
      ['coordinator', IN_SEASON_A, YES],
      ['treasurer', ORG, YES],
      ['treasurer', IN_SEASON_A, YES],
      ['regional_coordinator', IN_REGION_A, YES],
      ['editor', ORG, YES],
    ],
  ],
  [
    'a Director',
    granter('director', ORG),
    [
      ['system_admin', ORG, no('not-in-table')],
      ['director', ORG, no('not-in-table')],
      ['coordinator', ORG, YES],
      ['coordinator', IN_SEASON_A, YES],
      ['treasurer', ORG, YES],
      ['treasurer', IN_SEASON_A, YES],
      ['regional_coordinator', IN_REGION_A, YES],
      ['editor', ORG, YES],
    ],
  ],
  [
    'a Coordinator of the organisation',
    granter('coordinator', ORG),
    [
      ['system_admin', ORG, no('not-in-table')],
      ['director', ORG, no('not-in-table')],
      ['coordinator', ORG, no('not-in-table')],
      ['coordinator', IN_SEASON_A, YES],
      ['treasurer', ORG, YES],
      ['treasurer', IN_SEASON_A, YES],
      ['regional_coordinator', IN_REGION_A, YES],
      ['editor', ORG, YES],
    ],
  ],
  [
    'a Coordinator of season A',
    granter('coordinator', IN_SEASON_A),
    [
      ['coordinator', IN_SEASON_A, no('not-in-table')],
      ['treasurer', IN_SEASON_A, YES],
      ['treasurer', IN_SEASON_B, no('not-in-table')],
      ['treasurer', ORG, no('not-in-table')],
      ['regional_coordinator', IN_REGION_A, no('not-in-table')],
      ['editor', ORG, no('not-in-table')],
    ],
  ],
];

describe('mayGrant', () => {
  for (const [who, actor, rows] of TABLE) {
    test.each(rows)(`${who} and the role %s in %j`, (role, scope, answer) => {
      expect(mayGrant(actor, { role, scope, to: OTHER })).toEqual(answer);
    });
  }

  test.each(['treasurer', 'regional_coordinator', 'editor', 'team_leader', 'missionary'] as const)(
    'a %s grants no role',
    (role) => {
      const scope: Scope =
        role === 'regional_coordinator'
          ? IN_REGION_A
          : role === 'team_leader'
            ? IN_TEAM_A
            : role === 'missionary'
              ? IN_SEASON_A
              : ORG;
      const actor = granter(role, scope);
      for (const granted of ROLE_KEYS.filter((each) => !ROLES[each].automatic)) {
        for (const where of [ORG, IN_SEASON_A, IN_REGION_A]) {
          if (!(ROLES[granted].scopes as readonly string[]).includes(where.type)) continue;
          expect(mayGrant(actor, { role: granted, scope: where, to: OTHER })).toEqual(
            no('not-in-table'),
          );
        }
      }
    },
  );

  test.each(ROLE_KEYS.filter((role) => ROLES[role].automatic))(
    'nobody grants the automatic role %s by hand',
    (role) => {
      const scope: Scope = ROLES[role].scopes[0] === 'team' ? IN_TEAM_A : IN_SEASON_A;

      expect(mayGrant(granter('system_admin', ORG), { role, scope, to: OTHER })).toEqual(
        no('automatic'),
      );
    },
  );

  test('nobody grants a role to themselves', () => {
    expect(
      mayGrant(granter('system_admin', ORG), { role: 'director', scope: ORG, to: GRANTER }),
    ).toEqual(no('self'));
  });

  test('a person named in another spelling of their id is not taken for someone else', () => {
    // The database takes a UUID in capitals for the same one.
    expect(
      mayGrant(granter('coordinator', ORG), {
        role: 'treasurer',
        scope: ORG,
        to: GRANTER.toUpperCase(),
      }),
    ).toEqual(no('person'));
    expect(
      mayGrant(granter('coordinator', ORG), { role: 'treasurer', scope: ORG, to: 'someone' }),
    ).toEqual(no('person'));
  });

  test.each(['nobody', 'toString', '__proto__', 'constructor', ''])(
    'a role that is none of the catalogue (%j) is refused as that',
    (role) => {
      expect(mayGrant(granter('system_admin', ORG), { role, scope: ORG, to: OTHER })).toEqual(
        no('unknown-role'),
      );
    },
  );

  test('a scope that is not whole is refused', () => {
    const coordinator = granter('coordinator', ORG);
    const broken = [
      { type: 'season', id: '' },
      { type: 'season' },
      { type: 'season', id: SEASON_A.toUpperCase() },
    ] as unknown as Scope[];

    for (const scope of broken) {
      expect(mayGrant(coordinator, { role: 'coordinator', scope, to: OTHER })).toEqual(no('scope'));
    }
    expect(
      mayGrant(coordinator, {
        role: 'treasurer',
        scope: { type: 'org', id: SEASON_A } as unknown as Scope,
        to: OTHER,
      }),
    ).toEqual(no('scope'));
  });

  test('a role is granted only in a kind of scope it is held in', () => {
    const admin = granter('system_admin', ORG);

    expect(mayGrant(admin, { role: 'regional_coordinator', scope: ORG, to: OTHER })).toEqual(
      no('scope'),
    );
    expect(mayGrant(admin, { role: 'editor', scope: IN_SEASON_A, to: OTHER })).toEqual(no('scope'));
    expect(mayGrant(admin, { role: 'coordinator', scope: IN_TEAM_A, to: OTHER })).toEqual(
      no('scope'),
    );
  });

  test('a granter in a session without a second factor grants nothing, and is told that is why', () => {
    expect(
      mayGrant(granter('director', ORG, false), { role: 'editor', scope: ORG, to: OTHER }),
    ).toEqual(no('second-factor'));
    // What the table does not let them grant is refused as that.
    expect(
      mayGrant(granter('director', ORG, false), { role: 'director', scope: ORG, to: OTHER }),
    ).toEqual(no('not-in-table'));
  });
});
