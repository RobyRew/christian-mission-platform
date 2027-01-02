import { describe, expect, test } from 'vitest';

import {
  CONDITIONS,
  isPermissionKey,
  isRoleKey,
  opensSensitiveData,
  PERMISSION_KEYS,
  PERMISSIONS,
  type PermissionKey,
  ROLE_KEYS,
  type RoleKey,
} from './catalogue.ts';
import { MATRIX, ROLE_GRANTS, rowOf } from './matrix.ts';

// docs/slices/P0-02b.md, acceptance tests 5 to 9.

function holds(role: RoleKey): PermissionKey[] {
  return ROLE_GRANTS[role].map((grant) => grant.permission);
}

function conditionsOf(role: RoleKey, permission: PermissionKey): readonly string[] | undefined {
  return ROLE_GRANTS[role].find((grant) => grant.permission === permission)?.conditions;
}

describe('the catalogue', () => {
  test('names each permission as an area, a dot and what is done', () => {
    expect(PERMISSION_KEYS).toHaveLength(46);
    for (const key of PERMISSION_KEYS) {
      expect(key).toMatch(/^[a-z][a-z_]*\.[a-z][a-z_]*$/);
      expect(PERMISSIONS[key].does).not.toBe('');
    }
  });

  test('puts each permission in one row of the matrix, and leaves no row without one', () => {
    const rows = new Set(PERMISSION_KEYS.map((key) => PERMISSIONS[key].row));

    expect([...rows].sort((a, b) => a - b)).toEqual(MATRIX.map((row) => row.n));
    for (const key of PERMISSION_KEYS) {
      const used = Object.values(rowOf(key).cells).some(
        (cell) => cell.via === 'grant' && cell.permissions.includes(key),
      );
      expect(used, key).toBe(true);
    }
  });

  test('marks as sensitive the permissions that open class C3 data, and no other', () => {
    expect(PERMISSION_KEYS.filter(opensSensitiveData)).toEqual([
      'applications.read_medical',
      'applications.read_guardian',
      'applications.read_pastor',
      'applications.read_sensitive',
      'applications.notes',
      'conversations.read_supervised',
    ]);
  });

  test('tells its own keys from other words', () => {
    expect(isPermissionKey('applications.read')).toBe(true);
    expect(isPermissionKey('applications.everything')).toBe(false);
    expect(isPermissionKey('toString')).toBe(false);
    expect(isPermissionKey('__proto__')).toBe(false);
    expect(isRoleKey('coordinator')).toBe(true);
    expect(isRoleKey('volunteer')).toBe(false);
    expect(isRoleKey('constructor')).toBe(false);
  });

  test('names each role as the table of assignments takes it', () => {
    for (const role of ROLE_KEYS) expect(role).toMatch(/^[a-z][a-z0-9_]*$/);
  });
});

describe('what the roles hold, read out of the matrix', () => {
  test('a System Admin holds every permission, the sensitive ones through the reason step only', () => {
    expect([...holds('system_admin')].sort()).toEqual([...PERMISSION_KEYS].sort());
    for (const key of PERMISSION_KEYS) {
      expect(conditionsOf('system_admin', key), key).toEqual(
        opensSensitiveData(key) ? ['reason'] : [],
      );
    }
  });

  test('a Director holds every permission but the system panels and the role definitions', () => {
    const without = PERMISSION_KEYS.filter(
      (key) => key !== 'system.manage' && key !== 'roles.define',
    );

    expect([...holds('director')].sort()).toEqual([...without].sort());
  });

  test('no role but the System Admin goes through the reason step', () => {
    for (const role of ROLE_KEYS.filter((each) => each !== 'system_admin')) {
      for (const grant of ROLE_GRANTS[role]) {
        expect(grant.conditions, `${role} ${grant.permission}`).not.toContain('reason');
      }
    }
  });

  test('an Assistant Leader holds nothing that opens medical details, sensitive data or money (note 3)', () => {
    const money: PermissionKey[] = [
      'budgets.set',
      'money.view',
      'advances.record',
      'contributions.set',
      'expenses.enter',
      'expenses.review',
      'reconciliation.close',
      'statistics.money',
      'exports.money',
    ];
    const held = holds('assistant_leader');

    for (const key of held) expect(opensSensitiveData(key), key).toBe(false);
    for (const key of money) expect(held, key).not.toContain(key);
    expect([...held].sort()).toEqual(
      [
        'chat.use',
        'checklists.use',
        'portal.read',
        'portal.team',
        'tasks.manage',
        'teams.read',
        'testimonials.submit',
      ].sort(),
    );
  });

  test('an Editor holds nothing that opens personal data (note 4)', () => {
    expect([...holds('editor')].sort()).toEqual(
      [
        'checklists.use',
        'content.manage',
        'events.manage',
        'portal.read',
        'programme.manage',
        'statistics.visits',
        'testimonials.moderate',
        'testimonials.submit',
      ].sort(),
    );
  });

  test('a limited cell gives the narrower permission, not the whole row', () => {
    expect(holds('treasurer')).toContain('applications.read_contribution');
    expect(holds('treasurer')).not.toContain('applications.read');
    expect(holds('regional_coordinator')).toContain('events.manage');
    expect(holds('regional_coordinator')).not.toContain('content.manage');
    expect(holds('regional_coordinator')).toContain('campaigns.send');
    expect(holds('regional_coordinator')).not.toContain('newsletter.manage');
    expect(holds('treasurer')).toContain('statistics.money');
    expect(holds('treasurer')).not.toContain('statistics.people');
    expect(holds('regional_coordinator')).toContain('exports.people');
    expect(holds('regional_coordinator')).not.toContain('exports.money');
  });

  test('a cell the plan limits by a state or a fact carries that as a condition', () => {
    expect(conditionsOf('team_leader', 'applications.read')).toEqual(['assignments_published']);
    // The day of their own team, and no other event (docs/slices/P1-22.md, question 7).
    expect(conditionsOf('team_leader', 'programme.manage')).toEqual(['assignments_published']);
    expect(holds('team_leader')).not.toContain('events.manage');
    expect(holds('assistant_leader')).not.toContain('programme.manage');
    expect(conditionsOf('team_leader', 'applications.read_medical')).toEqual([
      'season_in_preparation_or_mission',
    ]);
    expect(conditionsOf('team_leader', 'conversations.read_supervised')).toEqual(['minors_only']);
    // Note 1 has two halves: from the application's submission, until the season is archived.
    expect(conditionsOf('director', 'applications.read_medical')).toEqual([
      'application_submitted',
      'season_not_archived',
    ]);
    expect(conditionsOf('coordinator', 'applications.read_medical')).toEqual([
      'application_submitted',
      'season_not_archived',
    ]);
    expect(conditionsOf('director', 'expenses.review')).toEqual(['entered_by_treasurer']);
    expect(conditionsOf('coordinator', 'expenses.review')).toEqual(['entered_by_treasurer']);
    expect(conditionsOf('treasurer', 'expenses.review')).toEqual([]);
    expect(conditionsOf('treasurer', 'inbox.manage')).toEqual(['addressed_to_actor']);
    expect(conditionsOf('regional_coordinator', 'inbox.manage')).toEqual(['addressed_to_actor']);
    expect(conditionsOf('coordinator', 'inbox.manage')).toEqual([]);
  });

  test('every condition is one of the list, and every one of the list is used', () => {
    const used = new Set<string>();
    for (const role of ROLE_KEYS) {
      for (const grant of ROLE_GRANTS[role]) {
        for (const condition of grant.conditions) {
          expect(CONDITIONS as readonly string[]).toContain(condition);
          used.add(condition);
        }
      }
    }

    expect([...used].sort()).toEqual([...CONDITIONS].sort());
  });

  test("what is a person's own, or a member's, gives no permission", () => {
    // Their own application, medical details and task; the team they are in.
    expect([...holds('applicant')]).toEqual(['checklists.use']);
    expect([...holds('missionary')].sort()).toEqual(
      ['chat.use', 'checklists.use', 'portal.read', 'testimonials.submit'].sort(),
    );
    expect([...holds('alumni')].sort()).toEqual(
      ['chat.use', 'checklists.use', 'portal.read', 'testimonials.submit'].sort(),
    );
    const cell = MATRIX[4]?.cells.applicant;
    expect(cell).toMatchObject({ mark: 'limited', via: 'self', words: 'own' });
    expect(MATRIX[31]?.cells.missionary).toMatchObject({ mark: 'full', via: 'member' });
  });

  test('a permission reaches further than its role only where the plan says yes of something wider', () => {
    const wider = ROLE_KEYS.flatMap((role) =>
      ROLE_GRANTS[role]
        .filter((grant) => grant.reach !== 'scope')
        .map((grant) => `${role} ${grant.permission} ${grant.reach}`),
    );

    expect(wider.sort()).toEqual(
      [
        // The portal, the rules, the chat and a testimonial are the season's; the leaders' role is the team's.
        'team_leader testimonials.submit season',
        'team_leader checklists.use season',
        'team_leader portal.read season',
        'team_leader chat.use season',
        'assistant_leader testimonials.submit season',
        'assistant_leader checklists.use season',
        'assistant_leader portal.read season',
        'assistant_leader chat.use season',
        // No season's rules and no message lie in a region.
        'regional_coordinator checklists.use org',
        'regional_coordinator portal.read org',
        'regional_coordinator inbox.manage org',
        'treasurer inbox.manage org',
      ].sort(),
    );
  });

  test('a role holds a permission once', () => {
    for (const role of ROLE_KEYS) {
      const held = holds(role);
      expect(new Set(held).size, role).toBe(held.length);
    }
  });
});
