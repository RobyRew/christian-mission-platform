// Hardening review H2, P2-04.3 (docs/slices/P2-15.md, choice 4): the travel of a Team Leader's team is read
// under the context that carries the team, the one held under `assignments_published`. It was read under
// the first context that fitted, the plain one for a leader who also holds `applications.read` plainly
// elsewhere (a Regional Coordinator), whose list of teams is empty: the members of other regions were then
// drawn as having given no travel.
//
// The transaction and the read are stand-ins: what is checked is the context each team is read under. Every
// id is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { AccessContext, Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { readTeamTravel } from '@platform/apply/trip/travel';
import type { OwnTeam } from '@platform/season/teams/portal';
import type pg from 'pg';

import { loadTeamTravel } from '../src/components/teams/load.ts';

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});

vi.mock('@platform/apply/trip/travel', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readTeamTravel: vi.fn() };
});

const POOL = {} as unknown as pg.Pool;
const CLIENT = { name: 'stand-in client' };
const MEMBER = '5eed0204-0000-4000-8000-000000000001';

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return { ...actor, secondFactor: true };
}

/** A Team Leader of team A who is also the Regional Coordinator of region A. */
function leaderAndRegional(): Actor {
  const leader = persona('team leader of team A');
  const regional = persona('regional coordinator of region A');
  return { ...leader, assignments: [...leader.assignments, ...regional.assignments] };
}

const TEAM_A: OwnTeam = {
  team: PLACES.teamA,
  season: { id: PLACES.seasonA, slug: 'season-a', name: { en: 'Season A' }, state: 'in_mission' },
  name: 'Team Example',
  location: { name: 'Example Camp', place: null },
  albumUrl: null,
  expectedChildren: null,
  ageGroups: [],
  function: 'leader',
  leaderWaits: false,
  roster: [
    {
      person: MEMBER,
      givenName: 'Orlen',
      familyName: 'Vastavy',
      function: 'member',
      email: null,
      phone: null,
      own: false,
    },
  ],
} as unknown as OwnTeam;

/** The contexts the transactions were opened with, in order. */
const opened: AccessContext[] = [];

beforeEach(() => {
  opened.length = 0;
  vi.mocked(withContext).mockReset();
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    context: { actor: AccessContext },
    work: (client: unknown) => Promise<unknown>,
  ) => {
    opened.push(context.actor);
    return work(CLIENT);
  }) as unknown as typeof withContext);
  vi.mocked(readTeamTravel).mockReset();
  vi.mocked(readTeamTravel).mockResolvedValue(new Map());
});

describe('loadTeamTravel', () => {
  test('reads a leader’s team under the context that names it, though they hold the read plainly elsewhere', async () => {
    const found = await loadTeamTravel(POOL, leaderAndRegional(), [TEAM_A]);
    expect(opened).toHaveLength(1);
    expect(opened[0]?.conditions).toEqual(['assignments_published']);
    expect(opened[0]?.teams).toEqual([PLACES.teamA]);
    expect(readTeamTravel).toHaveBeenCalledWith(CLIENT, PLACES.seasonA, [MEMBER]);
    expect([...found.keys()]).toEqual([PLACES.teamA]);
  });

  test('reads a Team Leader’s team under the same context when it is their only way', async () => {
    await loadTeamTravel(POOL, persona('team leader of team A'), [TEAM_A]);
    expect(opened.map((context) => context.teams)).toEqual([[PLACES.teamA]]);
  });

  test('reads under the plain context a team the reader holds plainly', async () => {
    await loadTeamTravel(POOL, persona('coordinator of season A'), [TEAM_A]);
    expect(opened).toHaveLength(1);
    expect(opened[0]?.conditions).toEqual([]);
    expect(opened[0]?.seasons).toEqual([PLACES.seasonA]);
  });

  test('opens no transaction for a reader who reads no team’s travel', async () => {
    const found = await loadTeamTravel(POOL, persona('missionary of season A'), [TEAM_A]);
    expect(opened).toEqual([]);
    expect(found.size).toBe(0);
  });
});
