import { describe, expect, test } from 'vitest';

import {
  type AssignmentFacts,
  checkChangeEnd,
  checkGrant,
  checkRevoke,
  GRANT_PERMISSION,
  initialActive,
  mayChange,
  standing,
  STORED_SCOPE_TYPES,
  waiting,
} from './assignments.ts';
import { type Actor } from './authorize.ts';
import { ROLES, type RoleKey } from './catalogue.ts';
import { ROLE_GRANTS } from './matrix.ts';
import { type Scope } from './scopes.ts';

// docs/slices/P1-02.md, decisions 4, 5, 6, 13, 14 and 18; acceptance tests 1 to 5.

const SEASON_A = '5ca1e000-0000-4000-8000-00000000000a';
const SEASON_B = '5ca1e000-0000-4000-8000-00000000000b';
const REGION_A = '5ca1e000-0000-4000-8000-0000000000a1';
const TEAM_A = '5ca1e000-0000-4000-8000-0000000000a2';
const GRANTER = '5ca1e001-0000-4000-8000-000000000001';
const GRANTEE = '5ca1e001-0000-4000-8000-000000000002';
const THIRD = '5ca1e001-0000-4000-8000-000000000003';

const ORG: Scope = { type: 'org' };
const IN_SEASON_A: Scope = { type: 'season', id: SEASON_A };
const IN_SEASON_B: Scope = { type: 'season', id: SEASON_B };
const IN_REGION_A: Scope = { type: 'region', id: REGION_A };
const IN_TEAM_A: Scope = { type: 'team', id: TEAM_A, season: SEASON_A };

const NOW = new Date('2026-06-01T12:00:00.000Z');
const MS = 1;
const DAY = 24 * 60 * 60 * 1000;
const BEFORE = new Date(NOW.getTime() - DAY);
const AFTER = new Date(NOW.getTime() + DAY);
const UNREADABLE = new Date(Number.NaN);

function actorHolding(role: RoleKey, scope: Scope, secondFactor = true, person = GRANTER): Actor {
  return {
    person,
    secondFactor,
    assignments: [{ role, staff: ROLES[role].staff, scope, grants: ROLE_GRANTS[role] }],
  };
}

let counter = 0;
function row(over: Partial<AssignmentFacts> = {}): AssignmentFacts {
  counter += 1;
  return {
    id: `5ca1e003-0000-4000-8000-${String(counter).padStart(12, '0')}`,
    person: GRANTEE,
    role: 'treasurer',
    scope: ORG,
    startsAt: BEFORE,
    endsAt: null,
    revokedAt: null,
    active: true,
    ...over,
  };
}

const allowed = { allowed: true };
const refused = (reason: string): { allowed: false; reason: string } => ({
  allowed: false,
  reason,
});

describe('constants', () => {
  test('the permission to assign roles is roles.assign', () => {
    expect(GRANT_PERMISSION).toBe('roles.assign');
  });

  test('the scopes that can be stored are the organisation, a season and a region', () => {
    expect([...STORED_SCOPE_TYPES]).toEqual(['org', 'season', 'region']);
  });
});

describe('standing', () => {
  test('an active row that has begun, is not revoked and has no end stands', () => {
    expect(standing(row(), NOW)).toBe(true);
  });

  test('an inactive row does not stand', () => {
    expect(standing(row({ active: false }), NOW)).toBe(false);
  });

  test('a revoked row does not stand', () => {
    expect(standing(row({ revokedAt: BEFORE }), NOW)).toBe(false);
  });

  test('a row revoked at a moment after now still does not stand', () => {
    expect(standing(row({ revokedAt: AFTER }), NOW)).toBe(false);
  });

  test('a row that starts exactly now stands', () => {
    expect(standing(row({ startsAt: NOW }), NOW)).toBe(true);
  });

  test('a row that starts one millisecond after now has not begun', () => {
    expect(standing(row({ startsAt: new Date(NOW.getTime() + MS) }), NOW)).toBe(false);
  });

  test('a row that started one millisecond before now stands', () => {
    expect(standing(row({ startsAt: new Date(NOW.getTime() - MS) }), NOW)).toBe(true);
  });

  test('a row that ends exactly now does not stand', () => {
    expect(standing(row({ endsAt: NOW }), NOW)).toBe(false);
  });

  test('a row that ends one millisecond after now stands', () => {
    expect(standing(row({ endsAt: new Date(NOW.getTime() + MS) }), NOW)).toBe(true);
  });

  test('a row that ended one millisecond before now does not stand', () => {
    expect(standing(row({ endsAt: new Date(NOW.getTime() - MS) }), NOW)).toBe(false);
  });

  test('a moment that cannot be read as now means nothing stands', () => {
    expect(standing(row(), UNREADABLE)).toBe(false);
  });

  test('a start that cannot be read means the row does not stand', () => {
    expect(standing(row({ startsAt: UNREADABLE }), NOW)).toBe(false);
  });

  test('an end that cannot be read means the row does not stand', () => {
    expect(standing(row({ endsAt: UNREADABLE }), NOW)).toBe(false);
  });
});

describe('waiting', () => {
  test('an inactive row, not revoked and not ended, waits', () => {
    expect(waiting(row({ active: false }), NOW)).toBe(true);
  });

  test('an active row does not wait', () => {
    expect(waiting(row(), NOW)).toBe(false);
  });

  test('an inactive row that is revoked does not wait', () => {
    expect(waiting(row({ active: false, revokedAt: BEFORE }), NOW)).toBe(false);
  });

  test('an inactive row that ended before now does not wait', () => {
    expect(waiting(row({ active: false, endsAt: BEFORE }), NOW)).toBe(false);
  });

  test('an inactive row that ends exactly now does not wait', () => {
    expect(waiting(row({ active: false, endsAt: NOW }), NOW)).toBe(false);
  });

  test('an inactive row that ends one millisecond after now waits', () => {
    expect(waiting(row({ active: false, endsAt: new Date(NOW.getTime() + MS) }), NOW)).toBe(true);
  });

  test('an inactive row with an end in the future waits', () => {
    expect(waiting(row({ active: false, endsAt: AFTER }), NOW)).toBe(true);
  });

  test('an inactive row that starts later still waits', () => {
    expect(waiting(row({ active: false, startsAt: AFTER }), NOW)).toBe(true);
  });

  test('a moment that cannot be read as now means nothing waits', () => {
    expect(waiting(row({ active: false }), UNREADABLE)).toBe(false);
  });
});

describe('initialActive', () => {
  test('a staff role without a second factor is stored inactive', () => {
    expect(initialActive({ staff: true }, false)).toBe(false);
  });

  test('a staff role with a second factor is stored active', () => {
    expect(initialActive({ staff: true }, true)).toBe(true);
  });

  test('a role that is not staff is active without a second factor', () => {
    expect(initialActive({ staff: false }, false)).toBe(true);
  });

  test('a role that is not staff is active with a second factor', () => {
    expect(initialActive({ staff: false }, true)).toBe(true);
  });
});

describe('checkGrant', () => {
  const sysadmin = actorHolding('system_admin', ORG);
  const request = (over: Record<string, unknown> = {}) => ({
    role: 'director',
    scope: ORG,
    to: GRANTEE,
    endsAt: null as Date | null,
    ...over,
  });

  test('a System Admin may grant a Director in the organisation with no end', () => {
    expect(checkGrant(sysadmin, request(), [], NOW)).toEqual(allowed);
  });

  test('a System Admin may grant a Coordinator in a season with an end after now', () => {
    expect(
      checkGrant(
        sysadmin,
        request({ role: 'coordinator', scope: IN_SEASON_A, endsAt: AFTER }),
        [],
        NOW,
      ),
    ).toEqual(allowed);
  });

  test('an unknown role is refused with unknown-role', () => {
    expect(checkGrant(sysadmin, request({ role: 'wizard' }), [], NOW)).toEqual(
      refused('unknown-role'),
    );
  });

  test('a role name in capitals is refused with unknown-role', () => {
    expect(checkGrant(sysadmin, request({ role: 'Director' }), [], NOW)).toEqual(
      refused('unknown-role'),
    );
  });

  test('a grantee that is no id is refused with person', () => {
    expect(checkGrant(sysadmin, request({ to: 'someone' }), [], NOW)).toEqual(refused('person'));
  });

  test('a grantee id in capitals is refused with person', () => {
    expect(checkGrant(sysadmin, request({ to: GRANTEE.toUpperCase() }), [], NOW)).toEqual(
      refused('person'),
    );
  });

  test('an automatic role is refused with automatic', () => {
    expect(
      checkGrant(sysadmin, request({ role: 'missionary', scope: IN_SEASON_A }), [], NOW),
    ).toEqual(refused('automatic'));
  });

  test('a grant to oneself is refused with self', () => {
    expect(checkGrant(sysadmin, request({ to: GRANTER }), [], NOW)).toEqual(refused('self'));
  });

  test('a scope the role is not held in is refused with scope', () => {
    expect(
      checkGrant(sysadmin, request({ role: 'director', scope: IN_SEASON_A }), [], NOW),
    ).toEqual(refused('scope'));
  });

  test('a scope that is not whole is refused with scope', () => {
    expect(
      checkGrant(sysadmin, request({ role: 'coordinator', scope: { type: 'season' } }), [], NOW),
    ).toEqual(refused('scope'));
  });

  test('a Director granting a Director is refused with not-in-table', () => {
    expect(checkGrant(actorHolding('director', ORG), request(), [], NOW)).toEqual(
      refused('not-in-table'),
    );
  });

  test('a Coordinator of season A granting a Treasurer of season B is refused with not-in-table', () => {
    expect(
      checkGrant(
        actorHolding('coordinator', IN_SEASON_A),
        request({ role: 'treasurer', scope: IN_SEASON_B }),
        [],
        NOW,
      ),
    ).toEqual(refused('not-in-table'));
  });

  test('a Coordinator of season A granting a Treasurer of season A is allowed', () => {
    expect(
      checkGrant(
        actorHolding('coordinator', IN_SEASON_A),
        request({ role: 'treasurer', scope: IN_SEASON_A }),
        [],
        NOW,
      ),
    ).toEqual(allowed);
  });

  test('a granter without a second factor is refused with second-factor', () => {
    expect(checkGrant(actorHolding('system_admin', ORG, false), request(), [], NOW)).toEqual(
      refused('second-factor'),
    );
  });

  // Changed by P1-01 (decision 4): a region's assignment is stored.
  test('a region scope is allowed for a granter who may grant it', () => {
    expect(
      checkGrant(sysadmin, request({ role: 'regional_coordinator', scope: IN_REGION_A }), [], NOW),
    ).toEqual(allowed);
  });

  // Changed after the review: no granted role is held in a team, so the table of who can grant what
  // refuses a team before the question of what the table can store is reached.
  test('a team scope is refused by the grant table: a role held in a team is automatic, another is not held in one', () => {
    expect(
      checkGrant(sysadmin, request({ role: 'team_leader', scope: IN_TEAM_A }), [], NOW),
    ).toEqual(refused('automatic'));
    expect(checkGrant(sysadmin, request({ role: 'editor', scope: IN_TEAM_A }), [], NOW)).toEqual(
      refused('scope'),
    );
  });

  test('a region scope without a second factor gives the second-factor refusal first', () => {
    expect(
      checkGrant(
        actorHolding('system_admin', ORG, false),
        request({ role: 'regional_coordinator', scope: IN_REGION_A }),
        [],
        NOW,
      ),
    ).toEqual(refused('second-factor'));
  });

  test('an end exactly now is refused with end', () => {
    expect(checkGrant(sysadmin, request({ endsAt: NOW }), [], NOW)).toEqual(refused('end'));
  });

  test('an end one millisecond before now is refused with end', () => {
    expect(
      checkGrant(sysadmin, request({ endsAt: new Date(NOW.getTime() - MS) }), [], NOW),
    ).toEqual(refused('end'));
  });

  test('an end one millisecond after now is allowed', () => {
    expect(
      checkGrant(sysadmin, request({ endsAt: new Date(NOW.getTime() + MS) }), [], NOW),
    ).toEqual(allowed);
  });

  test('an end that cannot be read is refused with end', () => {
    expect(checkGrant(sysadmin, request({ endsAt: UNREADABLE }), [], NOW)).toEqual(refused('end'));
  });

  // Changed by P1-01 (decision 4): a region is stored, so the end is what is refused.
  test('an end in the past on a region scope is refused with end', () => {
    expect(
      checkGrant(
        sysadmin,
        request({ role: 'regional_coordinator', scope: IN_REGION_A, endsAt: BEFORE }),
        [],
        NOW,
      ),
    ).toEqual(refused('end'));
  });

  test('a standing assignment of the same role and region is refused with already-held', () => {
    const regional = { role: 'regional_coordinator', scope: IN_REGION_A };
    expect(checkGrant(sysadmin, request(regional), [row(regional)], NOW)).toEqual(
      refused('already-held'),
    );
  });

  test('a standing assignment of the same role and scope is refused with already-held', () => {
    expect(checkGrant(sysadmin, request(), [row({ role: 'director' })], NOW)).toEqual(
      refused('already-held'),
    );
  });

  test('a waiting assignment of the same role and scope is refused with already-held', () => {
    expect(
      checkGrant(sysadmin, request(), [row({ role: 'director', active: false })], NOW),
    ).toEqual(refused('already-held'));
  });

  test('a standing assignment that ends in the future is refused with already-held', () => {
    expect(
      checkGrant(sysadmin, request(), [row({ role: 'director', endsAt: AFTER })], NOW),
    ).toEqual(refused('already-held'));
  });

  test('an assignment that ended does not stop a new grant', () => {
    expect(
      checkGrant(sysadmin, request(), [row({ role: 'director', endsAt: BEFORE })], NOW),
    ).toEqual(allowed);
  });

  test('an assignment that ends exactly now does not stop a new grant', () => {
    expect(checkGrant(sysadmin, request(), [row({ role: 'director', endsAt: NOW })], NOW)).toEqual(
      allowed,
    );
  });

  test('a revoked assignment does not stop a new grant', () => {
    expect(
      checkGrant(sysadmin, request(), [row({ role: 'director', revokedAt: BEFORE })], NOW),
    ).toEqual(allowed);
  });

  test('a revoked inactive assignment does not stop a new grant', () => {
    expect(
      checkGrant(
        sysadmin,
        request(),
        [row({ role: 'director', active: false, revokedAt: BEFORE })],
        NOW,
      ),
    ).toEqual(allowed);
  });

  test('a held assignment in another scope does not stop a grant', () => {
    expect(
      checkGrant(
        sysadmin,
        request({ role: 'coordinator', scope: IN_SEASON_A }),
        [row({ role: 'coordinator', scope: IN_SEASON_B })],
        NOW,
      ),
    ).toEqual(allowed);
  });

  test('a held assignment in the same season stops a grant', () => {
    expect(
      checkGrant(
        sysadmin,
        request({ role: 'coordinator', scope: IN_SEASON_A }),
        [row({ role: 'coordinator', scope: IN_SEASON_A })],
        NOW,
      ),
    ).toEqual(refused('already-held'));
  });

  test('a held assignment of the organisation does not stop a grant in a season', () => {
    expect(
      checkGrant(
        sysadmin,
        request({ role: 'coordinator', scope: IN_SEASON_A }),
        [row({ role: 'coordinator', scope: ORG })],
        NOW,
      ),
    ).toEqual(allowed);
  });

  test('an end before now is refused with end before already-held is looked at', () => {
    expect(
      checkGrant(sysadmin, request({ endsAt: BEFORE }), [row({ role: 'director' })], NOW),
    ).toEqual(refused('end'));
  });

  test('a moment now that cannot be read throws', () => {
    expect(() => checkGrant(sysadmin, request(), [], UNREADABLE)).toThrow();
  });
});

describe('mayChange', () => {
  const sysadmin = actorHolding('system_admin', ORG);

  test('a System Admin may change a Treasurer assignment of someone else', () => {
    expect(mayChange(sysadmin, row())).toEqual(allowed);
  });

  test('a revoked row is refused with revoked', () => {
    expect(mayChange(sysadmin, row({ revokedAt: BEFORE }))).toEqual(refused('revoked'));
  });

  test('a revoked row of the granter themselves is refused with revoked before self', () => {
    expect(mayChange(sysadmin, row({ person: GRANTER, revokedAt: BEFORE }))).toEqual(
      refused('revoked'),
    );
  });

  test("a person's own row is refused with self", () => {
    expect(mayChange(sysadmin, row({ person: GRANTER }))).toEqual(refused('self'));
  });

  test("a System Admin's own System Admin row is refused with self", () => {
    expect(mayChange(sysadmin, row({ person: GRANTER, role: 'system_admin' }))).toEqual(
      refused('self'),
    );
  });

  test('an automatic role is refused with automatic', () => {
    expect(mayChange(sysadmin, row({ role: 'missionary', scope: IN_SEASON_A }))).toEqual(
      refused('automatic'),
    );
  });

  test("a Director on a System Admin's row is refused with not-in-table", () => {
    expect(mayChange(actorHolding('director', ORG), row({ role: 'system_admin' }))).toEqual(
      refused('not-in-table'),
    );
  });

  test("a Director on a Director's row is refused with not-in-table", () => {
    expect(mayChange(actorHolding('director', ORG), row({ role: 'director' }))).toEqual(
      refused('not-in-table'),
    );
  });

  test('a Director may change a Treasurer row', () => {
    expect(mayChange(actorHolding('director', ORG), row())).toEqual(allowed);
  });

  test('a System Admin may change another System Admin row', () => {
    expect(mayChange(sysadmin, row({ role: 'system_admin' }))).toEqual(allowed);
  });

  test('a Coordinator of season A on a Treasurer of season B is refused with not-in-table', () => {
    expect(
      mayChange(
        actorHolding('coordinator', IN_SEASON_A),
        row({ role: 'treasurer', scope: IN_SEASON_B }),
      ),
    ).toEqual(refused('not-in-table'));
  });

  test('a Coordinator of season A may change a Treasurer of season A', () => {
    expect(
      mayChange(
        actorHolding('coordinator', IN_SEASON_A),
        row({ role: 'treasurer', scope: IN_SEASON_A }),
      ),
    ).toEqual(allowed);
  });

  test('a granter without a second factor is refused with second-factor', () => {
    expect(mayChange(actorHolding('system_admin', ORG, false), row())).toEqual(
      refused('second-factor'),
    );
  });

  test('a Treasurer may change nothing', () => {
    expect(mayChange(actorHolding('treasurer', ORG), row({ role: 'editor' }))).toEqual(
      refused('not-in-table'),
    );
  });

  test('a row of a region is judged by the table, not refused for being unstored', () => {
    expect(mayChange(sysadmin, row({ role: 'regional_coordinator', scope: IN_REGION_A }))).toEqual(
      allowed,
    );
  });

  test('a row that has ended is still allowed by mayChange', () => {
    expect(mayChange(sysadmin, row({ endsAt: BEFORE }))).toEqual(allowed);
  });
});

describe('checkRevoke', () => {
  // The actor is a System Admin, so their own row is among the System Admin rows the caller passes.
  const actorPerson = GRANTER;
  const sysadmin = actorHolding('system_admin', ORG);
  const own = (over: Partial<AssignmentFacts> = {}): AssignmentFacts =>
    row({ person: actorPerson, role: 'system_admin', ...over });
  const target = (over: Partial<AssignmentFacts> = {}): AssignmentFacts =>
    row({ person: GRANTEE, role: 'system_admin', ...over });

  test('a revocation of a Treasurer is allowed with no System Admin rows at all', () => {
    expect(checkRevoke(sysadmin, row(), [], NOW)).toEqual(allowed);
  });

  test('a revoked row is refused with revoked', () => {
    expect(checkRevoke(sysadmin, row({ revokedAt: BEFORE }), [], NOW)).toEqual(refused('revoked'));
  });

  test('a person revoking their own row is refused with self', () => {
    const mine = own();
    expect(checkRevoke(sysadmin, mine, [mine, target()], NOW)).toEqual(refused('self'));
  });

  test('a Director revoking a System Admin is refused with not-in-table', () => {
    const them = target();
    expect(checkRevoke(actorHolding('director', ORG), them, [them, own()], NOW)).toEqual(
      refused('not-in-table'),
    );
  });

  test('a row that has ended is refused with ended', () => {
    expect(checkRevoke(sysadmin, row({ endsAt: BEFORE }), [], NOW)).toEqual(refused('ended'));
  });

  test('a row that ends exactly now is refused with ended', () => {
    expect(checkRevoke(sysadmin, row({ endsAt: NOW }), [], NOW)).toEqual(refused('ended'));
  });

  test('a row that ends one millisecond after now is not refused as ended', () => {
    expect(checkRevoke(sysadmin, row({ endsAt: new Date(NOW.getTime() + MS) }), [], NOW)).toEqual(
      allowed,
    );
  });

  test('self is given before ended', () => {
    expect(checkRevoke(sysadmin, row({ person: GRANTER, endsAt: BEFORE }), [], NOW)).toEqual(
      refused('self'),
    );
  });

  test('the only standing System Admin without an end is refused with last-system-admin', () => {
    const them = target();
    expect(checkRevoke(sysadmin, them, [them], NOW)).toEqual(refused('last-system-admin'));
  });

  test('another standing System Admin without an end allows the revocation', () => {
    const them = target();
    expect(checkRevoke(sysadmin, them, [them, own()], NOW)).toEqual(allowed);
  });

  test('a third standing System Admin allows the revocation', () => {
    const them = target();
    expect(
      checkRevoke(sysadmin, them, [them, row({ person: THIRD, role: 'system_admin' })], NOW),
    ).toEqual(allowed);
  });

  test('a System Admin with an end does not count as the other', () => {
    const them = target();
    expect(checkRevoke(sysadmin, them, [them, own({ endsAt: AFTER })], NOW)).toEqual(
      refused('last-system-admin'),
    );
  });

  test('an inactive System Admin does not count as the other', () => {
    const them = target();
    expect(checkRevoke(sysadmin, them, [them, own({ active: false })], NOW)).toEqual(
      refused('last-system-admin'),
    );
  });

  test('a revoked System Admin does not count as the other', () => {
    const them = target();
    expect(checkRevoke(sysadmin, them, [them, own({ revokedAt: BEFORE })], NOW)).toEqual(
      refused('last-system-admin'),
    );
  });

  test('an ended System Admin does not count as the other', () => {
    const them = target();
    expect(checkRevoke(sysadmin, them, [them, own({ endsAt: BEFORE })], NOW)).toEqual(
      refused('last-system-admin'),
    );
  });

  test('a System Admin who has not begun does not count as the other', () => {
    const them = target();
    expect(checkRevoke(sysadmin, them, [them, own({ startsAt: AFTER })], NOW)).toEqual(
      refused('last-system-admin'),
    );
  });

  test('a System Admin whose end is exactly now does not count as the other', () => {
    const them = target();
    expect(checkRevoke(sysadmin, them, [them, own({ endsAt: NOW })], NOW)).toEqual(
      refused('last-system-admin'),
    );
  });

  test('a standing System Admin starting exactly now counts as the other', () => {
    const them = target();
    expect(checkRevoke(sysadmin, them, [them, own({ startsAt: NOW })], NOW)).toEqual(allowed);
  });

  test('the row itself does not count as the other', () => {
    const them = target();
    expect(checkRevoke(sysadmin, them, [them, them], NOW)).toEqual(refused('last-system-admin'));
  });

  test('a waiting System Admin row can be revoked while another stands', () => {
    const them = target({ active: false });
    expect(checkRevoke(sysadmin, them, [them, own()], NOW)).toEqual(allowed);
  });

  test('a System Admin row with an end can be revoked while another stands', () => {
    const them = target({ endsAt: AFTER });
    expect(checkRevoke(sysadmin, them, [them, own()], NOW)).toEqual(allowed);
  });

  test('two System Admins of whom one waits: the standing one cannot be revoked by the other', () => {
    const them = target();
    expect(checkRevoke(sysadmin, them, [them, own({ active: false })], NOW)).toEqual(
      refused('last-system-admin'),
    );
  });

  test('a Director row is not counted as a System Admin row', () => {
    const them = target();
    expect(
      checkRevoke(sysadmin, them, [them, row({ person: THIRD, role: 'director' })], NOW),
    ).toEqual(refused('last-system-admin'));
  });

  test('a moment that cannot be read throws', () => {
    expect(() => checkRevoke(sysadmin, row(), [], UNREADABLE)).toThrow();
  });
});

describe('checkChangeEnd', () => {
  const sysadmin = actorHolding('system_admin', ORG);
  const own = (over: Partial<AssignmentFacts> = {}): AssignmentFacts =>
    row({ person: GRANTER, role: 'system_admin', ...over });
  const target = (over: Partial<AssignmentFacts> = {}): AssignmentFacts =>
    row({ person: GRANTEE, role: 'system_admin', ...over });

  test('an end after now on a Treasurer is allowed', () => {
    expect(checkChangeEnd(sysadmin, row(), AFTER, [], NOW)).toEqual(allowed);
  });

  test('clearing the end of a Treasurer is allowed', () => {
    expect(checkChangeEnd(sysadmin, row({ endsAt: AFTER }), null, [], NOW)).toEqual(allowed);
  });

  test('a revoked row is refused with revoked', () => {
    expect(checkChangeEnd(sysadmin, row({ revokedAt: BEFORE }), AFTER, [], NOW)).toEqual(
      refused('revoked'),
    );
  });

  test('a person changing the end of their own row is refused with self', () => {
    const mine = own();
    expect(checkChangeEnd(sysadmin, mine, AFTER, [mine, target()], NOW)).toEqual(refused('self'));
  });

  test('a person clearing the end of their own System Admin row is refused with self', () => {
    const mine = own({ endsAt: AFTER });
    expect(checkChangeEnd(sysadmin, mine, null, [mine, target()], NOW)).toEqual(refused('self'));
  });

  test('a Director changing the end of a System Admin is refused with not-in-table', () => {
    const them = target();
    expect(checkChangeEnd(actorHolding('director', ORG), them, AFTER, [them, own()], NOW)).toEqual(
      refused('not-in-table'),
    );
  });

  test('a row that has ended is refused with ended', () => {
    expect(checkChangeEnd(sysadmin, row({ endsAt: BEFORE }), AFTER, [], NOW)).toEqual(
      refused('ended'),
    );
  });

  test('a row that ends exactly now is refused with ended', () => {
    expect(checkChangeEnd(sysadmin, row({ endsAt: NOW }), AFTER, [], NOW)).toEqual(
      refused('ended'),
    );
  });

  test('ended is given before end', () => {
    expect(checkChangeEnd(sysadmin, row({ endsAt: BEFORE }), BEFORE, [], NOW)).toEqual(
      refused('ended'),
    );
  });

  test('an end exactly now is refused with end', () => {
    expect(checkChangeEnd(sysadmin, row(), NOW, [], NOW)).toEqual(refused('end'));
  });

  test('an end one millisecond before now is refused with end', () => {
    expect(checkChangeEnd(sysadmin, row(), new Date(NOW.getTime() - MS), [], NOW)).toEqual(
      refused('end'),
    );
  });

  test('an end one millisecond after now is allowed', () => {
    expect(checkChangeEnd(sysadmin, row(), new Date(NOW.getTime() + MS), [], NOW)).toEqual(allowed);
  });

  test('an end that cannot be read is refused with end', () => {
    expect(checkChangeEnd(sysadmin, row(), UNREADABLE, [], NOW)).toEqual(refused('end'));
  });

  test('an end equal to the start of the row is refused with end', () => {
    const start = new Date(NOW.getTime() + 2 * DAY);
    expect(checkChangeEnd(sysadmin, row({ startsAt: start }), start, [], NOW)).toEqual(
      refused('end'),
    );
  });

  test('an end before the start of the row is refused with end', () => {
    const start = new Date(NOW.getTime() + 2 * DAY);
    expect(
      checkChangeEnd(sysadmin, row({ startsAt: start }), new Date(start.getTime() - MS), [], NOW),
    ).toEqual(refused('end'));
  });

  test('an end one millisecond after the start of a row that starts later is allowed', () => {
    const start = new Date(NOW.getTime() + 2 * DAY);
    expect(
      checkChangeEnd(sysadmin, row({ startsAt: start }), new Date(start.getTime() + MS), [], NOW),
    ).toEqual(allowed);
  });

  test('an end before the start is refused with end before last-system-admin is looked at', () => {
    const them = target();
    expect(checkChangeEnd(sysadmin, them, BEFORE, [them], NOW)).toEqual(refused('end'));
  });

  test('an end given to the only standing System Admin without an end is refused with last-system-admin', () => {
    const them = target();
    expect(checkChangeEnd(sysadmin, them, AFTER, [them], NOW)).toEqual(
      refused('last-system-admin'),
    );
  });

  test('an end given to a System Admin is allowed while another standing one without an end exists', () => {
    const them = target();
    expect(checkChangeEnd(sysadmin, them, AFTER, [them, own()], NOW)).toEqual(allowed);
  });

  test('an end given when the other System Admin has an end is refused with last-system-admin', () => {
    const them = target();
    expect(checkChangeEnd(sysadmin, them, AFTER, [them, own({ endsAt: AFTER })], NOW)).toEqual(
      refused('last-system-admin'),
    );
  });

  test('an end given when the other System Admin is inactive is refused with last-system-admin', () => {
    const them = target();
    expect(checkChangeEnd(sysadmin, them, AFTER, [them, own({ active: false })], NOW)).toEqual(
      refused('last-system-admin'),
    );
  });

  test('an end given when the other System Admin is revoked is refused with last-system-admin', () => {
    const them = target();
    expect(checkChangeEnd(sysadmin, them, AFTER, [them, own({ revokedAt: BEFORE })], NOW)).toEqual(
      refused('last-system-admin'),
    );
  });

  test('an end given when the other System Admin has ended is refused with last-system-admin', () => {
    const them = target();
    expect(checkChangeEnd(sysadmin, them, AFTER, [them, own({ endsAt: BEFORE })], NOW)).toEqual(
      refused('last-system-admin'),
    );
  });

  test('lengthening the end of the only System Admin that has one is never last-system-admin', () => {
    const them = target({ endsAt: AFTER });
    expect(checkChangeEnd(sysadmin, them, new Date(AFTER.getTime() + DAY), [them], NOW)).toEqual(
      allowed,
    );
  });

  test('shortening the end of the only System Admin that has one is never last-system-admin', () => {
    const them = target({ endsAt: new Date(NOW.getTime() + 2 * DAY) });
    expect(checkChangeEnd(sysadmin, them, AFTER, [them], NOW)).toEqual(allowed);
  });

  test('clearing the end of the only System Admin is never last-system-admin', () => {
    const them = target({ endsAt: AFTER });
    expect(checkChangeEnd(sysadmin, them, null, [them], NOW)).toEqual(allowed);
  });

  test('clearing the end of a System Admin that has none is never last-system-admin', () => {
    const them = target();
    expect(checkChangeEnd(sysadmin, them, null, [them], NOW)).toEqual(allowed);
  });

  test('giving an end to a waiting System Admin is allowed while another stands', () => {
    const them = target({ active: false });
    expect(checkChangeEnd(sysadmin, them, AFTER, [them, own()], NOW)).toEqual(allowed);
  });

  test('giving an end to a Treasurer is not stopped by the System Admin count', () => {
    expect(checkChangeEnd(sysadmin, row(), AFTER, [own({ active: false })], NOW)).toEqual(allowed);
  });

  test('a moment now that cannot be read throws', () => {
    expect(() => checkChangeEnd(sysadmin, row(), AFTER, [], UNREADABLE)).toThrow();
  });
});
