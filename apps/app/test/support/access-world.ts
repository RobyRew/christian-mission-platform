/**
 * Who holds what in the tests of Access (docs/slices/P1-23.md, section 5): six people always in the office, one of them
 * without a second step twice, a Coordinator of one season, two teams with their leaders, one who stands in for another,
 * one open invitation and one role that is over. The roles are the platform's, as the matrix gives them. Every name is
 * invented.
 */
import { PLACES } from '@platform/core/access/harness';
import { ROLE_KEYS, ROLES } from '@platform/core/access/catalogue';
import type { RoleDefinition } from '@platform/core/access/definitions';
import { ROLE_GRANTS } from '@platform/core/access/matrix';
import type { Scope } from '@platform/core/access/scopes';
import type { InvitationView } from '@platform/db/invitations';
import type { AssignmentView } from '@platform/db/roles';
import type { Region } from '@platform/season/store';
import type { Leads } from '@platform/season/teams/leads';

import { DIRECTOR, actorNamed } from './shell-world.ts';

const idOf = (kind: string, number: number): string =>
  `5eed0d3${kind}-0000-4000-8000-${String(number).padStart(12, '0')}`;
export const holderOf = (number: number): string => idOf('a', number);
export const roleOf = (number: number): string => idOf('b', number);
export const INVITED = idOf('c', 1);

export const ORG: Scope = { type: 'org' };
export const IN_SEASON: Scope = { type: 'season', id: PLACES.seasonA };

/** The one who reads: the Director of the harness, or whoever else a test signs in. */
export const READER = actorNamed(DIRECTOR.persona).person;

/** One role somebody holds. `over` changes what a test is about. */
export function held(number: number, over: Partial<AssignmentView> = {}): AssignmentView {
  return {
    id: roleOf(number),
    person: holderOf(number),
    role: 'editor',
    scope: ORG,
    startsAt: new Date('2024-02-01T09:00:00Z'),
    endsAt: null,
    revokedAt: null,
    active: true,
    givenName: 'Ana',
    familyName: 'Exemplu',
    grantedBy: null,
    revokedBy: null,
    reason: null,
    waiting: false,
    delegatedFrom: null,
    permission: null,
    rests: false,
    ...over,
  };
}

export const REGIONS = [
  { id: PLACES.regionA, slug: 'romania', name: { en: 'Romania', ro: 'România', es: 'Rumanía' } },
  { id: PLACES.regionB, slug: 'spain', name: { en: 'Spain', ro: 'Spania', es: 'España' } },
] as unknown as Region[];

/** The roles that stand, in no order. */
export function standing(): AssignmentView[] {
  const year = (y: number): Date => new Date(`${String(y)}-02-01T09:00:00Z`);
  return [
    held(4, {
      givenName: 'Vera',
      familyName: 'Arroyal',
      startsAt: year(2026),
      waiting: true,
      active: false,
    }),
    held(1, {
      person: READER,
      givenName: DIRECTOR.given,
      familyName: DIRECTOR.family,
      role: 'director',
    }),
    held(2, { givenName: 'Paula', familyName: 'Cedru', role: 'system_admin' }),
    held(3, {
      givenName: 'Teo',
      familyName: 'Riscal',
      role: 'treasurer',
      startsAt: year(2025),
      grantedBy: READER,
      reason: 'Keeps the books',
    }),
    held(5, {
      givenName: 'Ioan',
      familyName: 'Frunză',
      role: 'regional_coordinator',
      scope: { type: 'region', id: PLACES.regionA },
    }),
    held(6, {
      givenName: 'Berta',
      familyName: 'Olmo',
      role: 'regional_coordinator',
      scope: { type: 'region', id: PLACES.regionB },
      waiting: true,
      active: false,
    }),
    held(7, {
      givenName: 'Irina',
      familyName: 'Salcie',
      role: 'coordinator',
      scope: IN_SEASON,
      startsAt: year(2027),
    }),
    held(8, {
      givenName: 'Ana',
      familyName: 'Marin',
      role: 'treasurer',
      delegatedFrom: roleOf(3),
      grantedBy: holderOf(3),
      endsAt: new Date('2027-06-20T00:00:00Z'),
      startsAt: new Date('2027-06-01T00:00:00Z'),
    }),
  ];
}

/** One that was taken back, beside those that stand. */
export const TAKEN_BACK = held(9, {
  givenName: 'Costin',
  familyName: 'Exemplu',
  revokedAt: new Date('2027-05-05T10:00:00Z'),
  revokedBy: holderOf(2),
  active: false,
});

export function invitation(over: Partial<InvitationView> = {}): InvitationView {
  return {
    id: INVITED,
    role: 'editor',
    scope: ORG,
    masked: 'd•••@example.org',
    endsAt: null,
    expiresAt: new Date('2027-06-20T09:00:00Z'),
    createdAt: new Date('2027-06-13T09:00:00Z'),
    inviterGivenName: 'Paula',
    inviterFamilyName: 'Cedru',
    ...over,
  } as InvitationView;
}

export const LEADERS: Leads[] = (
  [
    ['Iris', 'Pădure', 'Trei Fântâni'],
    ['Radu', 'Câmpie', 'Livada Veche'],
  ] as const
).map(([givenName, familyName, team], order) => ({
  person: holderOf(20 + order),
  givenName,
  familyName,
  team,
  order,
}));

/** The platform's roles as the tables hold them, by key, with those a test adds. */
export function definitions(...added: readonly RoleDefinition[]): Map<string, RoleDefinition> {
  const own = ROLE_KEYS.map((key): [string, RoleDefinition] => [
    key,
    {
      key,
      name: key,
      system: true,
      automatic: ROLES[key].automatic,
      staff: ROLES[key].staff,
      scopes: [...ROLES[key].scopes],
      grants: ROLE_GRANTS[key].map(({ permission, conditions, reach }) => ({
        permission,
        conditions: [...conditions],
        reach,
      })),
    },
  ]);
  return new Map([...own, ...added.map((role): [string, RoleDefinition] => [role.key, role])]);
}

/** A role somebody made in the editor. */
export const MADE: RoleDefinition = {
  key: 'kitchen_lead',
  name: 'Kitchen lead',
  system: false,
  automatic: false,
  staff: true,
  scopes: ['season'],
  grants: [{ permission: 'tasks.manage', conditions: [], reach: 'scope' }],
};

/** What the reads of names answer: everybody above by their id. */
export function named(): { id: string; given_name: string; family_name: string }[] {
  return [...standing(), TAKEN_BACK].map((view) => ({
    id: view.person,
    given_name: view.givenName,
    family_name: view.familyName,
  }));
}
