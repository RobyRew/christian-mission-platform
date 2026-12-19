import { describe, expect, test } from 'vitest';

import { type AssignmentFacts } from './assignments.ts';
import { type Actor, actorFrom, type RoleRecord } from './authorize.ts';
import { ROLE_KEYS, ROLES } from './catalogue.ts';
import {
  checkNewRole,
  checkPermissionsEdit,
  grantOfAdded,
  type GrantedAssignment,
  keyOfName,
  mayDefine,
  type RoleDefinition,
  staleGrants,
} from './definitions.ts';
import {
  checkDelegate,
  checkRevokeDelegation,
  type DelegationFacts,
  type DelegationRequest,
  maySource,
} from './delegation.ts';
import { type DefinedRole, mayGrant } from './grants.ts';
import { ROLE_GRANTS } from './matrix.ts';
import { type Scope } from './scopes.ts';

// Rules of P2-11 (docs/hardening.md, "The rules their builders named"), read from their sentences: who
// delegates and what a delegation may ask, who revokes one, what the role editor may change and who may
// grant a role it added.

const NOW = new Date('2026-12-14T12:00:00Z');
const LATER = new Date('2027-03-01T00:00:00Z');
const SOURCE_END = new Date('2027-06-01T00:00:00Z');
const ME = '5ca1e001-0000-4000-8000-000000000001';
const THEM = '5ca1e001-0000-4000-8000-000000000002';
const THIRD = '5ca1e001-0000-4000-8000-000000000003';
const SEASON = '5ca1e000-0000-4000-8000-00000000000a';
const ORG: Scope = { type: 'org' };
const IN_SEASON: Scope = { type: 'season', id: SEASON };

function actor(secondFactor = true): Actor {
  return { person: ME, secondFactor, assignments: [] };
}

function source(overrides: Partial<DelegationFacts> = {}): DelegationFacts {
  return {
    id: '5ca1e002-0000-4000-8000-000000000001',
    person: ME,
    role: 'coordinator',
    scope: ORG,
    startsAt: new Date('2026-01-01T00:00:00Z'),
    endsAt: SOURCE_END,
    revokedAt: null,
    active: true,
    delegatedFrom: null,
    permission: null,
    grantedBy: THIRD,
    ...overrides,
  };
}

const ASK: DelegationRequest = { to: THEM, permission: null, startsAt: null, endsAt: null };
const ROLE_PERMISSIONS = ['applications.read', 'tasks.manage'];

describe('who delegates, and from what (maySource)', () => {
  test.each(['coordinator', 'treasurer', 'regional_coordinator'])(
    'a %s with a second factor delegates from a standing assignment of their own',
    (role) => {
      expect(maySource(actor(), source({ role }), NOW)).toMatchObject({ allowed: true });
    },
  );

  test.each(['director', 'editor', 'system_admin', 'missionary'])(
    'a %s does not delegate',
    (role) => {
      expect(maySource(actor(), source({ role }), NOW)).toEqual({
        allowed: false,
        reason: 'not-delegated',
      });
    },
  );

  test('a delegation, of the whole role or of one permission, is not delegated again', () => {
    expect(maySource(actor(), source({ delegatedFrom: THIRD }), NOW)).toEqual({
      allowed: false,
      reason: 'delegation',
    });
    expect(maySource(actor(), source({ permission: 'tasks.manage' }), NOW)).toEqual({
      allowed: false,
      reason: 'delegation',
    });
  });

  test('an assignment of somebody else, or one that does not stand, is no source', () => {
    expect(maySource(actor(), source({ person: THEM }), NOW)).toEqual({
      allowed: false,
      reason: 'not-yours',
    });
    expect(maySource(actor(), source({ active: false }), NOW)).toEqual({
      allowed: false,
      reason: 'not-standing',
    });
    expect(
      maySource(actor(), source({ revokedAt: new Date('2026-06-01T00:00:00Z') }), NOW),
    ).toEqual({ allowed: false, reason: 'not-standing' });
  });

  test('without a second factor the same source is refused with second-factor', () => {
    expect(maySource(actor(false), source(), NOW)).toEqual({
      allowed: false,
      reason: 'second-factor',
    });
  });
});

describe('what a delegation asks (checkDelegate)', () => {
  function check(
    request: Partial<DelegationRequest>,
    held: readonly DelegationFacts[] = [],
    from: DelegationFacts = source(),
  ) {
    return checkDelegate(actor(), from, { ...ASK, ...request }, ROLE_PERMISSIONS, held, NOW);
  }

  test('a permission the role does not hold is refused; one it holds is taken', () => {
    expect(check({ permission: 'budgets.set' })).toEqual({ allowed: false, reason: 'permission' });
    expect(check({ permission: 'tasks.manage' })).toMatchObject({ allowed: true });
  });

  test('a start in the past is refused; now and a later start are taken', () => {
    expect(check({ startsAt: new Date('2026-12-14T11:59:59Z') })).toEqual({
      allowed: false,
      reason: 'start',
    });
    expect(check({ startsAt: NOW })).toMatchObject({ allowed: true, startsAt: NOW });
    expect(check({ startsAt: LATER })).toMatchObject({ allowed: true, startsAt: LATER });
  });

  test('an end not after the start is refused; one after it is taken', () => {
    expect(check({ startsAt: LATER, endsAt: LATER })).toEqual({ allowed: false, reason: 'end' });
    expect(check({ startsAt: LATER, endsAt: NOW })).toEqual({ allowed: false, reason: 'end' });
    expect(check({ startsAt: LATER, endsAt: new Date('2027-04-01T00:00:00Z') })).toMatchObject({
      allowed: true,
    });
  });

  test('an end after the end of the source is refused; the end of the source is taken', () => {
    expect(check({ endsAt: new Date('2027-06-01T00:00:01Z') })).toEqual({
      allowed: false,
      reason: 'end',
    });
    expect(check({ endsAt: SOURCE_END })).toMatchObject({ allowed: true, endsAt: SOURCE_END });
  });

  test('no end means the end of the source; a source with no end gives none', () => {
    expect(check({})).toMatchObject({ allowed: true, endsAt: SOURCE_END });
    expect(check({}, [], source({ endsAt: null }))).toMatchObject({ allowed: true, endsAt: null });
  });

  test('nobody delegates to themselves', () => {
    expect(check({ to: ME })).toEqual({ allowed: false, reason: 'self' });
    expect(check({ to: THEM })).toMatchObject({ allowed: true });
  });

  test('a delegate who holds the role there, or that permission of it, is refused', () => {
    const whole = source({ id: THIRD, person: THEM, delegatedFrom: null, permission: null });
    const one = source({ id: THIRD, person: THEM, delegatedFrom: ME, permission: 'tasks.manage' });
    expect(check({}, [whole])).toEqual({ allowed: false, reason: 'already-held' });
    expect(check({ permission: 'tasks.manage' }, [one])).toEqual({
      allowed: false,
      reason: 'already-held',
    });
    // The controls: another permission, another scope, another role, a revoked row.
    expect(check({ permission: 'applications.read' }, [one])).toMatchObject({ allowed: true });
    expect(check({}, [{ ...whole, scope: IN_SEASON }])).toMatchObject({ allowed: true });
    expect(check({}, [{ ...whole, role: 'treasurer' }])).toMatchObject({ allowed: true });
    expect(check({}, [{ ...whole, revokedAt: new Date('2026-06-01T00:00:00Z') }])).toMatchObject({
      allowed: true,
    });
  });
});

describe('who revokes a delegation (checkRevokeDelegation)', () => {
  const delegation = (overrides: Partial<DelegationFacts> = {}) =>
    source({ person: THEM, delegatedFrom: THIRD, grantedBy: ME, endsAt: SOURCE_END, ...overrides });

  test('its delegator revokes it', () => {
    expect(checkRevokeDelegation(actor(), delegation(), NOW)).toEqual({ allowed: true });
  });

  test('somebody else, and a row that is no delegation, are not found', () => {
    expect(checkRevokeDelegation(actor(), delegation({ grantedBy: THIRD }), NOW)).toEqual({
      allowed: false,
      reason: 'not-found',
    });
    expect(checkRevokeDelegation(actor(), delegation({ delegatedFrom: null }), NOW)).toEqual({
      allowed: false,
      reason: 'not-found',
    });
  });

  test('a revoked one is revoked, an ended one is ended', () => {
    const past = new Date('2026-06-01T00:00:00Z');
    expect(checkRevokeDelegation(actor(), delegation({ revokedAt: past }), NOW)).toEqual({
      allowed: false,
      reason: 'revoked',
    });
    expect(checkRevokeDelegation(actor(), delegation({ endsAt: past }), NOW)).toEqual({
      allowed: false,
      reason: 'ended',
    });
  });
});

describe('a one-permission delegation gives only that permission (actorFrom)', () => {
  const records = new Map<string, RoleRecord>(
    ROLE_KEYS.map((key) => [key, { staff: ROLES[key].staff, grants: ROLE_GRANTS[key] }]),
  );
  const row = (permission: string | null) => ({
    role: 'coordinator',
    scopeType: 'org',
    scopeId: null,
    startsAt: new Date('2026-01-01T00:00:00Z'),
    endsAt: null,
    revokedAt: null,
    active: true,
    permission,
  });
  const held = (permission: string | null) =>
    actorFrom({
      person: ME,
      secondFactor: true,
      assignments: [row(permission)],
      roles: records,
      now: NOW,
    }).assignments.flatMap((assignment) => assignment.grants.map((grant) => grant.permission));

  test('the row of one permission holds that permission and no other of the role', () => {
    expect(held('tasks.manage')).toEqual(['tasks.manage']);
  });

  test('the row of the whole role holds every permission of the role (the control)', () => {
    const all = held(null);
    expect(all).toContain('tasks.manage');
    expect(all.length).toBeGreaterThan(1);
  });
});

// The role editor.

const ADMIN: Actor = {
  person: ME,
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

describe('the role editor is for the System Admin only (mayDefine)', () => {
  test('a System Admin with a second factor may; without one the answer is second-factor', () => {
    expect(mayDefine(ADMIN)).toEqual({ allowed: true });
    expect(mayDefine({ ...ADMIN, secondFactor: false })).toMatchObject({
      allowed: false,
      reason: 'second-factor',
    });
  });

  test('a Director may not, and no edit is allowed to them', () => {
    const director: Actor = {
      person: ME,
      secondFactor: true,
      assignments: [{ role: 'director', staff: true, scope: ORG, grants: ROLE_GRANTS.director }],
    };
    expect(mayDefine(director)).toMatchObject({ allowed: false, reason: 'no-permission' });
    expect(checkNewRole(director, { name: 'Example', scopes: ['org'] }, new Set())).toMatchObject({
      allowed: false,
      reason: 'no-permission',
    });
  });
});

describe('the System Admin permission set is fixed (checkPermissionsEdit)', () => {
  const admin = DEFINITIONS.get('system_admin');
  const current = (admin?.grants ?? []).map((grant) => grant.permission);

  test('taking a permission from, or adding one to, the System Admin is refused as fixed', () => {
    expect(current.length).toBeGreaterThan(1);
    expect(checkPermissionsEdit(ADMIN, admin, current.slice(1), DEFINITIONS)).toMatchObject({
      allowed: false,
      reason: 'fixed',
    });
    expect(checkPermissionsEdit(ADMIN, admin, current, DEFINITIONS)).toMatchObject({
      allowed: false,
      reason: 'fixed',
    });
  });

  test('the same edit with no change on another role is taken (the control)', () => {
    const editor = DEFINITIONS.get('editor');
    const same = (editor?.grants ?? []).map((grant) => grant.permission);
    expect(checkPermissionsEdit(ADMIN, editor, same, DEFINITIONS)).toMatchObject({ allowed: true });
  });
});

describe('what an added permission is stored with (grantOfAdded)', () => {
  test('a C3 permission carries the reason condition, another none; both reach the scope', () => {
    expect(grantOfAdded('applications.read_pastor')).toEqual({
      permission: 'applications.read_pastor',
      conditions: ['reason'],
      reach: 'scope',
    });
    expect(grantOfAdded('applications.read')).toEqual({
      permission: 'applications.read',
      conditions: [],
      reach: 'scope',
    });
  });
});

describe('the key and the checks of an added role (keyOfName, checkNewRole)', () => {
  const make = (input: { name: string; scopes: string[] }, taken: string[] = []) =>
    checkNewRole(ADMIN, input, new Set(taken));

  test('the key is the name in lower case without accents, words joined by an underscore', () => {
    expect(keyOfName('Tesorería  Local')).toBe('tesoreria_local');
    expect(make({ name: 'Prayer Team', scopes: ['org'] })).toMatchObject({
      allowed: true,
      key: 'prayer_team',
    });
  });

  test('an empty name, one over 100 characters and one with a control character are refused', () => {
    expect(make({ name: '   ', scopes: ['org'] })).toMatchObject({ reason: 'name' });
    expect(make({ name: 'a'.repeat(101), scopes: ['org'] })).toMatchObject({ reason: 'name' });
    expect(make({ name: 'Prayer\u0007Team', scopes: ['org'] })).toMatchObject({ reason: 'name' });
    expect(make({ name: 'a'.repeat(100), scopes: ['org'] })).toMatchObject({ allowed: true });
  });

  test('a name that gives no key is refused', () => {
    expect(make({ name: '1234', scopes: ['org'] })).toMatchObject({ reason: 'key' });
  });

  test('a taken key is refused, the same name with the key free is taken', () => {
    expect(make({ name: 'Prayer Team', scopes: ['org'] }, ['prayer_team'])).toMatchObject({
      reason: 'taken',
    });
    expect(make({ name: 'Treasurer', scopes: ['org'] }, ['treasurer'])).toMatchObject({
      reason: 'taken',
    });
  });

  test('scopes: none, repeated or outside org/season/region are refused', () => {
    expect(make({ name: 'Example', scopes: [] })).toMatchObject({ reason: 'scopes' });
    expect(make({ name: 'Example', scopes: ['org', 'org'] })).toMatchObject({ reason: 'scopes' });
    expect(make({ name: 'Example', scopes: ['team'] })).toMatchObject({ reason: 'scopes' });
    expect(make({ name: 'Example', scopes: ['org', 'season', 'region'] })).toMatchObject({
      allowed: true,
      scopes: ['org', 'season', 'region'],
    });
  });
});

describe('who grants an added role (mayGrant with a defined role)', () => {
  const ADDED: DefinedRole = {
    key: 'prayer_team',
    system: false,
    automatic: false,
    staff: true,
    scopes: ['org', 'season'],
    grants: [
      { permission: 'roles.assign', conditions: [] },
      { permission: 'applications.read', conditions: [] },
    ],
  };
  const holder = (
    role: string,
    scope: Scope,
    keep: (permission: string) => boolean,
    secondFactor = true,
  ): Actor => ({
    person: ME,
    secondFactor,
    assignments: [
      {
        role,
        staff: true,
        scope,
        grants: ROLE_GRANTS[role as keyof typeof ROLE_GRANTS].filter((grant) =>
          keep(grant.permission),
        ),
      },
    ],
  });
  const ask = { role: 'prayer_team', scope: ORG, to: THEM };

  test('someone with roles.assign and every permission of the role grants it', () => {
    expect(
      mayGrant(
        holder('director', ORG, () => true),
        ask,
        ADDED,
      ),
    ).toEqual({ allowed: true });
  });

  test('someone missing one permission of the role is refused, as is one missing roles.assign', () => {
    expect(
      mayGrant(
        holder('director', ORG, (p) => p !== 'applications.read'),
        ask,
        ADDED,
      ),
    ).toEqual({ allowed: false, reason: 'not-in-table' });
    expect(
      mayGrant(
        holder('director', ORG, (p) => p !== 'roles.assign'),
        ask,
        ADDED,
      ),
    ).toEqual({
      allowed: false,
      reason: 'not-in-table',
    });
  });

  test('a holder of a permission only under a condition the role lacks is refused', () => {
    const conditional: DefinedRole = {
      ...ADDED,
      grants: [
        { permission: 'roles.assign', conditions: [] },
        { permission: 'expenses.review', conditions: [] },
      ],
    };
    const carrying: DefinedRole = {
      ...conditional,
      grants: [
        { permission: 'roles.assign', conditions: [] },
        { permission: 'expenses.review', conditions: ['entered_by_treasurer'] },
      ],
    };
    const director = holder('director', ORG, () => true);
    expect(mayGrant(director, ask, conditional)).toEqual({
      allowed: false,
      reason: 'not-in-table',
    });
    expect(mayGrant(director, ask, carrying)).toEqual({ allowed: true });
  });

  test('without a second factor the report is second-factor; the same holder with one is allowed', () => {
    expect(
      mayGrant(
        holder('director', ORG, () => true, false),
        ask,
        ADDED,
      ),
    ).toEqual({
      allowed: false,
      reason: 'second-factor',
    });
    expect(
      mayGrant(
        holder('director', ORG, () => true, true),
        ask,
        ADDED,
      ),
    ).toEqual({
      allowed: true,
    });
  });
});

describe('the stale-grants list (staleGrants)', () => {
  const ADDED_ROLE: RoleDefinition = {
    key: 'prayer_team',
    name: 'Prayer Team',
    system: false,
    automatic: false,
    staff: true,
    scopes: ['org'],
    grants: [
      { permission: 'roles.assign', conditions: [], reach: 'scope' },
      { permission: 'applications.read', conditions: [], reach: 'scope' },
    ],
  };
  const GRANTER_FULL: Actor = {
    person: THIRD,
    secondFactor: true,
    assignments: [{ role: 'director', staff: true, scope: ORG, grants: ROLE_GRANTS.director }],
  };
  const GRANTER_LESS: Actor = {
    ...GRANTER_FULL,
    assignments: [
      {
        role: 'director',
        staff: true,
        scope: ORG,
        grants: ROLE_GRANTS.director.filter((grant) => grant.permission !== 'applications.read'),
      },
    ],
  };
  const base: AssignmentFacts = {
    id: '5ca1e002-0000-4000-8000-000000000009',
    person: THEM,
    role: 'prayer_team',
    scope: ORG,
    startsAt: new Date('2026-01-01T00:00:00Z'),
    endsAt: null,
    revokedAt: null,
    active: true,
  };
  const grantedRow = (overrides: Partial<GrantedAssignment> = {}): GrantedAssignment => ({
    ...base,
    grantedBy: THIRD,
    delegatedFrom: null,
    ...overrides,
  });
  const listed = (rows: GrantedAssignment[], granter: Actor, role: RoleDefinition = ADDED_ROLE) =>
    staleGrants(role, rows, new Map([[THIRD, granter]]), NOW);

  test('a standing row whose granter no longer holds a permission is listed; one that does, is not', () => {
    const row = grantedRow();
    expect(listed([row], GRANTER_LESS)).toEqual([row]);
    expect(listed([row], GRANTER_FULL)).toEqual([]);
  });

  test('a waiting row is listed; a revoked and an ended row are not', () => {
    const waitingRow = grantedRow({ active: false });
    expect(listed([waitingRow], GRANTER_LESS)).toEqual([waitingRow]);
    expect(
      listed([grantedRow({ revokedAt: new Date('2026-06-01T00:00:00Z') })], GRANTER_LESS),
    ).toEqual([]);
    expect(
      listed([grantedRow({ endsAt: new Date('2026-06-01T00:00:00Z') })], GRANTER_LESS),
    ).toEqual([]);
  });

  test('a delegation of the role is never listed', () => {
    expect(listed([grantedRow({ delegatedFrom: ME })], GRANTER_LESS)).toEqual([]);
  });

  test('a built-in role is never listed', () => {
    const coordinator = DEFINITIONS.get('coordinator');
    if (coordinator === undefined) throw new Error('no coordinator');
    const nobody: Actor = { person: THIRD, secondFactor: true, assignments: [] };
    const row = grantedRow({ role: 'coordinator' });
    expect(listed([row], nobody, coordinator)).toEqual([]);
    // The control: the same row of a role that was added, with a granter who holds nothing, is listed.
    expect(listed([grantedRow()], nobody)).toHaveLength(1);
  });
});
