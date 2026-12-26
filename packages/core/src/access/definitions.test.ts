import { describe, expect, test } from 'vitest';

import { checkRevoke } from './assignments.ts';
import { type Actor, actorFrom, type RoleRecord } from './authorize.ts';
import { ROLE_KEYS, ROLES } from './catalogue.ts';
import { checkPermissionsEdit, grantedBy, grantersOf, type RoleDefinition } from './definitions.ts';
import { mayGrant } from './grants.ts';
import { ROLE_GRANTS } from './matrix.ts';
import { type Scope } from './scopes.ts';

// The hardening review of P2-11 (docs/hardening.md, review H1): a delegation of one permission is not its
// role where the table of who grants what is read, and the role editor keeps every granter holding what the
// roles it grants hold, under no condition the grant lacks.

const SEASON = '5ca1e000-0000-4000-8000-00000000000a';
const ACTOR = '5ca1e001-0000-4000-8000-000000000001';
const OTHER = '5ca1e001-0000-4000-8000-000000000002';
const NOW = new Date('2026-12-14T12:00:00Z');
const ORG: Scope = { type: 'org' };
const IN_SEASON: Scope = { type: 'season', id: SEASON };

const RECORDS = new Map<string, RoleRecord>(
  ROLE_KEYS.map((key) => [key, { staff: ROLES[key].staff, grants: ROLE_GRANTS[key] }]),
);

function row(role: string, scope: Scope, permission: string | null = null) {
  return {
    role,
    scopeType: scope.type,
    scopeId: scope.type === 'org' ? null : (scope as { id: string }).id,
    startsAt: new Date('2026-01-01T00:00:00Z'),
    endsAt: null,
    revokedAt: null,
    active: true,
    permission,
  };
}

function actorOf(rows: ReturnType<typeof row>[]): Actor {
  return actorFrom({
    person: ACTOR,
    secondFactor: true,
    assignments: rows,
    roles: RECORDS,
    now: NOW,
  });
}

describe('a delegation of one permission is not its role (mayGrant)', () => {
  const seasonCoordinator = row('coordinator', IN_SEASON);
  const delegation = row('coordinator', ORG, 'applications.read');

  test('a Coordinator of a season does not grant Coordinator of that season (the control)', () => {
    expect(
      mayGrant(actorOf([seasonCoordinator]), { role: 'coordinator', scope: IN_SEASON, to: OTHER }),
    ).toEqual({ allowed: false, reason: 'not-in-table' });
  });

  test('nor with a delegation of one permission of an organisation Coordinator beside it', () => {
    expect(
      mayGrant(actorOf([seasonCoordinator, delegation]), {
        role: 'coordinator',
        scope: IN_SEASON,
        to: OTHER,
      }),
    ).toEqual({ allowed: false, reason: 'not-in-table' });
  });

  test('nor revokes another Coordinator of that season', () => {
    const facts = {
      id: '5ca1e002-0000-4000-8000-000000000001',
      person: OTHER,
      role: 'coordinator',
      scope: IN_SEASON,
      startsAt: new Date('2026-01-01T00:00:00Z'),
      endsAt: null,
      revokedAt: null,
      active: true,
    };
    const decision = checkRevoke(actorOf([seasonCoordinator, delegation]), facts, [], NOW);
    expect(decision.allowed).toBe(false);
  });

  test('the organisation Coordinator it was delegated from does (the control)', () => {
    expect(
      mayGrant(actorOf([row('coordinator', ORG)]), {
        role: 'coordinator',
        scope: IN_SEASON,
        to: OTHER,
      }),
    ).toEqual({ allowed: true });
  });
});

const ADMIN: Actor = {
  person: ACTOR,
  secondFactor: true,
  assignments: [
    { role: 'system_admin', staff: true, scope: ORG, grants: ROLE_GRANTS.system_admin },
  ],
};

const DEFINITIONS = new Map<string, RoleDefinition>(
  ROLE_KEYS.map((key) => [
    key,
    {
      key,
      name: key,
      system: true,
      automatic: ROLES[key].automatic,
      staff: ROLES[key].staff,
      scopes: ROLES[key].scopes,
      grants: ROLE_GRANTS[key],
    },
  ]),
);

function permissionsOf(key: string): string[] {
  return (DEFINITIONS.get(key)?.grants ?? []).map((grant) => grant.permission);
}

describe('checkPermissionsEdit keeps granters holding what they grant', () => {
  test('taking from the Coordinator a permission the Treasurer it grants holds is refused', () => {
    expect(grantedBy('coordinator')).toContain('treasurer');
    expect(permissionsOf('treasurer')).toContain('exports.money');
    const next = permissionsOf('coordinator').filter(
      (permission) => permission !== 'exports.money',
    );
    expect(
      checkPermissionsEdit(ADMIN, DEFINITIONS.get('coordinator'), next, DEFINITIONS),
    ).toMatchObject({ allowed: false, reason: 'granted-holds' });
  });

  test('taking from the Coordinator a permission no role it grants holds is allowed (the control)', () => {
    const others = new Set(
      grantedBy('coordinator')
        .filter((key) => key !== 'coordinator')
        .flatMap((key) => permissionsOf(key)),
    );
    const free = permissionsOf('coordinator').find((permission) => !others.has(permission));
    expect(free).toBeDefined();
    const next = permissionsOf('coordinator').filter((permission) => permission !== free);
    expect(
      checkPermissionsEdit(ADMIN, DEFINITIONS.get('coordinator'), next, DEFINITIONS),
    ).toMatchObject({ allowed: true, removed: [free] });
  });

  test('adding to the Editor a permission one of its granters holds only under a condition is refused', () => {
    const conditional = grantersOf('editor').some((granter) =>
      (DEFINITIONS.get(granter)?.grants ?? []).some(
        (grant) => grant.permission === 'expenses.review' && grant.conditions.length > 0,
      ),
    );
    expect(conditional).toBe(true);
    const next = [...permissionsOf('editor'), 'expenses.review'];
    expect(checkPermissionsEdit(ADMIN, DEFINITIONS.get('editor'), next, DEFINITIONS)).toMatchObject(
      {
        allowed: false,
        reason: 'beyond-granter',
      },
    );
  });

  test('adding to the Editor a permission every granter holds plainly is allowed (the control)', () => {
    const granters = grantersOf('editor').filter((granter) => granter !== 'system_admin');
    const plain = (key: string, permission: string) =>
      (DEFINITIONS.get(key)?.grants ?? []).some(
        (grant) => grant.permission === permission && grant.conditions.length === 0,
      );
    const candidate = permissionsOf(granters[0] ?? 'director').find(
      (permission) =>
        !permissionsOf('editor').includes(permission) &&
        granters.every((granter) => plain(granter, permission)) &&
        !grantedBy('editor').some((key) => key !== 'editor'),
    );
    if (candidate === undefined)
      throw new Error('no permission every granter of the Editor holds plainly');
    const next = [...permissionsOf('editor'), candidate];
    expect(checkPermissionsEdit(ADMIN, DEFINITIONS.get('editor'), next, DEFINITIONS)).toMatchObject(
      {
        allowed: true,
      },
    );
  });
});

// docs/slices/P1-24.md, 2.3, rule 10: a count over two people says of each what the list says.
describe('checkPermissionsEdit gives no counts of applications without the list', () => {
  const added: RoleDefinition = {
    key: 'helper',
    name: 'Helper',
    system: false,
    automatic: false,
    staff: true,
    scopes: ['season'],
    grants: [],
  };
  const edit = (next: readonly string[]) => checkPermissionsEdit(ADMIN, added, next, DEFINITIONS);

  test('the counts alone are refused, and so is taking the list from beside them', () => {
    expect(edit(['statistics.people'])).toEqual({ allowed: false, reason: 'counts-alone' });
    const without = permissionsOf('coordinator').filter((key) => key !== 'applications.read');
    expect(
      checkPermissionsEdit(ADMIN, DEFINITIONS.get('coordinator'), without, DEFINITIONS),
    ).toEqual({ allowed: false, reason: 'counts-alone' });
  });

  test('both, the list alone and neither are taken (the control)', () => {
    for (const next of [['statistics.people', 'applications.read'], ['applications.read'], []]) {
      expect(edit(next)).toMatchObject({ allowed: true });
    }
  });

  test('every role of the platform that counts them lists them', () => {
    for (const role of DEFINITIONS.keys()) {
      const held = permissionsOf(role);
      if (held.includes('statistics.people')) expect(held).toContain('applications.read');
    }
  });
});
