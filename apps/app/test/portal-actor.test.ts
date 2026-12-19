// docs/hardening.md, review H4, P2-15.1: the portal's pages are guarded by the session alone, and the portal
// read the person's actor as if the session had a second factor. Two reads took that actor under a Team
// Leader's staff permissions: the teams' money on the dashboard (`money.view`, `loadPortalTeams`) and the
// team's travel on /portal/team (`applications.read`, `loadTeamTravel`). The actor is now read with the
// factor the session has, as the guard reads it, which the middleware sets for the request
// (`withSessionFactor`).
//
// The read of the actor is a stand-in that gives the actor of a persona of the access harness with the
// second factor it was asked for, as `readActor` does. Every id is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { type Actor, contextsFor, plainContext } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { readActor } from '@platform/db/actor';
import type pg from 'pg';

import { loadHome, loadMore, withSessionFactor } from '../src/components/portal/load.ts';

vi.mock('@platform/db/actor', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readActor: vi.fn() };
});

vi.mock('@platform/apply/portal/dashboard', () => ({
  readDashboard: () => Promise.resolve({ seasons: [], earlier: 0, announcements: [] }),
}));

vi.mock('@platform/season/thanks/past', () => ({
  readPastSeasons: () => Promise.resolve([]),
}));

const CLIENT = {} as unknown as pg.PoolClient;

/** The actor of the persona named `name`, without a second factor. */
function stored(name: string): Actor {
  const persona = PERSONAS.find((each) => each.name === name);
  const actor = persona === undefined ? undefined : actorOf(persona);
  if (actor === undefined) throw new Error(`No persona ${name}`);
  return { ...actor, secondFactor: false };
}

const LEADER = stored('team leader of team A');
const MISSIONARY = stored('missionary of season A');

/** The teams whose money the dashboard reads for `actor`, as `loadPortalTeams` picks them. */
function moneyTeams(actor: Actor | undefined): readonly string[] {
  return actor === undefined ? [] : plainContext(actor, 'money.view').teams;
}

/** The teams whose travel /portal/team reads for `actor`, as `loadTeamTravel` picks them. */
function travelTeams(actor: Actor | undefined): readonly string[] {
  return actor === undefined ? [] : contextsFor(actor, 'applications.read').flatMap((c) => c.teams);
}

/** The stand-in read gives `actor` with the second factor it is asked for. */
function reads(actor: Actor): void {
  vi.mocked(readActor).mockImplementation((_client, _id, options) =>
    Promise.resolve({ ...actor, secondFactor: options.secondFactor }),
  );
}

beforeEach(() => {
  vi.mocked(readActor).mockReset();
});

describe("the portal reads the actor with the session's second factor (P2-15.1)", () => {
  test.each([
    ['answers no', false],
    ['could not be learnt', 'unknown'],
  ] as const)(
    'a Team Leader whose session factor %s reads neither the money nor the travel of the team',
    async (_name, factor) => {
      reads(LEADER);

      const { actor } = await withSessionFactor(
        () => Promise.resolve(factor),
        () => loadMore(CLIENT, LEADER.person),
      );

      expect(actor?.secondFactor).toBe(false);
      expect(moneyTeams(actor)).toEqual([]);
      expect(travelTeams(actor)).toEqual([]);
    },
  );

  test('outside a request, with no factor set, the actor is read without one', async () => {
    reads(LEADER);

    const page = await loadHome(CLIENT, LEADER.person, new Date('2026-06-01T00:00:00Z'));

    expect(page.actor?.secondFactor).toBe(false);
    expect(moneyTeams(page.actor)).toEqual([]);
  });

  test('a Team Leader whose session has a second factor reads the money and the travel of the team', async () => {
    reads(LEADER);

    const { actor } = await withSessionFactor(
      () => Promise.resolve(true),
      () => loadMore(CLIENT, LEADER.person),
    );

    expect(actor?.secondFactor).toBe(true);
    expect(moneyTeams(actor)).toEqual([PLACES.teamA]);
    expect(travelTeams(actor)).toContain(PLACES.teamA);
  });

  test('a person without a staff role is read without asking the factor', async () => {
    reads(MISSIONARY);
    const ask = vi.fn(() => Promise.resolve(true as const));

    const { actor } = await withSessionFactor(ask, () => loadMore(CLIENT, MISSIONARY.person));

    expect(ask).not.toHaveBeenCalled();
    expect(actor?.person).toBe(MISSIONARY.person);
  });

  test('the factor is asked once per request', async () => {
    reads(LEADER);
    const ask = vi.fn(() => Promise.resolve(true as const));

    await withSessionFactor(ask, async () => {
      await loadMore(CLIENT, LEADER.person);
      await loadMore(CLIENT, LEADER.person);
    });

    expect(ask).toHaveBeenCalledTimes(1);
  });
});
