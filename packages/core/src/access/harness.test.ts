import { describe, expect, test } from 'vitest';

import { authorize } from './authorize.ts';
import { PERMISSION_KEYS, ROLE_KEYS } from './catalogue.ts';
import {
  actorOf,
  cellOf,
  expectedAccess,
  PERSONAS,
  PLACES,
  TARGET_A,
  TARGET_B,
} from './harness.ts';
import { ORGANISATION, type Target } from './scopes.ts';

// docs/slices/P0-02b.md, acceptance tests 21 to 23.

const TARGETS: [string, Target][] = [
  ['the organisation', ORGANISATION],
  ['something in season A, region A and team A', TARGET_A],
  ['something in season B, region B and team B', TARGET_B],
  ['season A', { season: PLACES.seasonA }],
  ['region A', { region: PLACES.regionA }],
  ['team A', { team: PLACES.teamA }],
  ['season A and team B', { season: PLACES.seasonA, team: PLACES.teamB }],
];

describe('the personas', () => {
  test('are a visitor, an account without a role, and every role at least once', () => {
    expect(PERSONAS.map((who) => who.name)).toContain('visitor');
    expect(PERSONAS.map((who) => who.name)).toContain('account without a role');
    expect(
      [...new Set(PERSONAS.flatMap((who) => (who.role === undefined ? [] : [who.role])))].sort(),
    ).toEqual([...ROLE_KEYS].sort());
  });

  test('have names and ids of their own', () => {
    const names = PERSONAS.map((who) => who.name);
    const people = PERSONAS.flatMap((who) => (who.person === undefined ? [] : [who.person]));

    expect(new Set(names).size).toBe(names.length);
    expect(new Set(people).size).toBe(people.length);
    for (const person of people) {
      expect(person).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });

  test('the visitor has no session, and the account an actor without a role', () => {
    const [visitor, account] = PERSONAS;
    if (visitor === undefined || account === undefined)
      throw new Error('The personas are missing.');

    expect(actorOf(visitor)).toBeUndefined();
    expect(actorOf(account)).toEqual({
      person: account.person,
      secondFactor: false,
      assignments: [],
    });
  });
});

describe('authorize and the matrix read cell by cell', () => {
  for (const who of PERSONAS) {
    const actor = actorOf(who);
    if (actor === undefined) continue;

    test(`agree on every permission and target for the ${who.name}`, () => {
      const disagreements: string[] = [];
      let allowed = 0;
      for (const permission of PERMISSION_KEYS) {
        for (const [name, target] of TARGETS) {
          const expected = expectedAccess(who, permission, target);
          const decision = authorize(actor, permission, target);
          if (expected.allowed) allowed += 1;
          // A persona holds one role, so an allowed decision has one way: its conditions are the cell's.
          const same =
            expected.allowed && decision.allowed
              ? decision.alternatives.length === 1 &&
                JSON.stringify(decision.alternatives[0]?.conditions) ===
                  JSON.stringify(expected.conditions)
              : expected.allowed === decision.allowed;
          if (!same) {
            disagreements.push(
              `${permission} on ${name}: the matrix says ${JSON.stringify(expected)}`,
            );
          }
        }
      }

      expect(disagreements).toEqual([]);
      // The comparison is of something: a role allows some of it, a session without one none.
      const none = who.role === undefined || who.name.endsWith('without a second factor');
      expect(allowed > 0).toBe(!none);
    });
  }

  test('says no for the visitor and for the account without a role', () => {
    for (const who of PERSONAS.slice(0, 2)) {
      for (const permission of PERMISSION_KEYS) {
        expect(expectedAccess(who, permission, TARGET_A)).toEqual({ allowed: false });
      }
    }
  });

  test('keeps a role held elsewhere out: season B, not season A', () => {
    const elsewhere = PERSONAS.find((who) => who.name === 'coordinator of season B');
    const here = PERSONAS.find((who) => who.name === 'coordinator of season A');
    if (elsewhere === undefined || here === undefined) throw new Error('The personas are missing.');

    expect(expectedAccess(here, 'applications.decide', TARGET_A)).toEqual({
      allowed: true,
      conditions: [],
    });
    expect(expectedAccess(elsewhere, 'applications.decide', TARGET_A)).toEqual({ allowed: false });
    expect(expectedAccess(elsewhere, 'applications.decide', TARGET_B).allowed).toBe(true);
  });

  const named = (name: string): (typeof PERSONAS)[number] => {
    const found = PERSONAS.find((who) => who.name === name);
    if (found === undefined) throw new Error(`There is no persona named ${name}.`);
    return found;
  };

  test('says under which conditions a yes holds, as the notes of the matrix have it', () => {
    expect(expectedAccess(named('system admin'), 'applications.read_medical', TARGET_A)).toEqual({
      allowed: true,
      conditions: ['reason'],
    });
    expect(expectedAccess(named('director'), 'applications.read_medical', TARGET_A)).toEqual({
      allowed: true,
      conditions: ['application_submitted', 'season_not_archived'],
    });
    expect(expectedAccess(named('team leader of team A'), 'applications.read', TARGET_A)).toEqual({
      allowed: true,
      conditions: ['assignments_published'],
    });
    expect(expectedAccess(named('treasurer of season A'), 'inbox.manage', ORGANISATION)).toEqual({
      allowed: true,
      conditions: ['addressed_to_actor'],
    });
  });

  test("gives a team's leaders the season's portal and the team's tasks, and a regional coordinator any season's portal", () => {
    const leader = named('team leader of team A');
    const season: Target = { season: PLACES.seasonA };

    expect(expectedAccess(leader, 'portal.read', season).allowed).toBe(true);
    expect(expectedAccess(leader, 'portal.read', TARGET_B).allowed).toBe(false);
    expect(expectedAccess(leader, 'tasks.manage', season).allowed).toBe(false);
    expect(expectedAccess(leader, 'tasks.manage', TARGET_A).allowed).toBe(true);
    expect(expectedAccess(named('assistant leader of team A'), 'chat.use', season).allowed).toBe(
      true,
    );
    expect(
      expectedAccess(named('regional coordinator of region A'), 'portal.read', TARGET_B).allowed,
    ).toBe(true);
  });

  test("says of what is a person's own, or a member's, that it is no permission, and which it is", () => {
    const missionary = named('missionary of season A');

    expect(expectedAccess(missionary, 'portal.team', TARGET_A)).toEqual({ allowed: false });
    expect(cellOf(missionary, 'portal.team')).toMatchObject({ mark: 'full', via: 'member' });
    expect(cellOf(missionary, 'teams.read')).toMatchObject({ mark: 'limited', via: 'member' });
    expect(cellOf(missionary, 'applications.read')).toMatchObject({ via: 'self' });
    expect(cellOf(missionary, 'budgets.set')).toBeUndefined();
    expect(cellOf(named('visitor'), 'portal.read')).toBeUndefined();
  });
});
