// What the pages of the teams read, and under which permission (apps/app/src/components/teams/load.ts, office.ts; P1-22,
// 3.5; P1-24, rule 5): the tasks and the cash of a team each under its own, for whoever holds it for the season alone; the
// leaders of the teams for the list of people only once the teams are out; and the season whose teams somebody reads.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { PLACES } from '@platform/core/access/harness';
import { readBoard } from '@platform/season/teams/board';
import { readOpening } from '@platform/season/teams/opening';
import { listTeams } from '@platform/season/teams/teams';
import { listAdvances } from '@platform/season/finance/advances';
import { listExpenses } from '@platform/season/finance/expenses';
import { listTasks } from '@platform/season/tasks/tasks';

import {
  loadMoveTargets,
  loadTeamPage,
  loadTeamsPage,
  loadTeamWork,
} from '../src/components/teams/load.ts';
import { seasonOfTeams } from '../src/components/teams/office.ts';
import type { PanelFrame } from '../src/panel/season.ts';
import type * as StaffOf from '../src/staff.ts';
import { actorNamed, LAST_YEAR, THIS_YEAR } from './support/shell-world.ts';
import { boardOf, NOW, openingOf, teamId } from './support/teams-world.ts';

/** The permission of every transaction, in order. */
const under: string[] = [];

vi.mock('../src/staff.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof StaffOf>()),
  asStaff: (...given: unknown[]) => {
    under.push(String(given[2]));
    return Promise.resolve(
      (given.at(-1) as (client: unknown) => unknown)({
        query: () => ({ rows: [{ state: 'preparation' }] }),
      }),
    );
  },
}));
vi.mock('@platform/season/teams/board', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readBoard: vi.fn(),
}));
vi.mock('@platform/season/teams/opening', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readOpening: vi.fn(),
}));
vi.mock('@platform/season/teams/teams', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listTeams: vi.fn(),
}));
vi.mock('@platform/season/tasks/tasks', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listTasks: vi.fn(),
}));
vi.mock('@platform/season/finance/advances', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listAdvances: vi.fn(),
}));
vi.mock('@platform/season/finance/expenses', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listExpenses: vi.fn(),
}));

const pool = {} as never;
const AT: { season: string; team: string } = { season: PLACES.seasonA, team: teamId(1) };

beforeEach(() => {
  under.length = 0;
  vi.mocked(readBoard).mockResolvedValue(boardOf());
  vi.mocked(listTeams).mockResolvedValue(boardOf().teams);
});

describe('the work of a team', () => {
  const work = async (persona: string, at = AT) => {
    vi.mocked(listTasks).mockResolvedValue([]);
    vi.mocked(listExpenses).mockResolvedValue([]);
    const advance = { voidedAt: null, currency: 'EUR', amountMinor: 5000 };
    vi.mocked(listAdvances).mockResolvedValue([
      { ...advance, leader: 'has-it', confirmedAt: NOW },
      { ...advance, leader: 'has-it', confirmedAt: NOW },
      { ...advance, leader: 'not-yet', confirmedAt: null },
      { ...advance, leader: 'gave-back', confirmedAt: NOW, voidedAt: NOW },
    ] as never);
    return loadTeamWork(pool, actorNamed(persona), at, 'request');
  };

  test('is read part by part, each under the permission it belongs to', async () => {
    const { tasks, cash } = await work('director');
    expect(under).toEqual(['tasks.manage', 'money.view']);
    expect(tasks).toEqual([]);
    expect(vi.mocked(listTasks).mock.calls[0]?.[1]).toEqual(AT);
    // Who holds it is whoever confirmed that they were handed it, once.
    expect(cash?.holders).toEqual(['has-it']);
  });

  test('leaves out what the reader does not hold for the season', async () => {
    expect((await work('treasurer of season A')).tasks).toBeUndefined();
    expect(under).toEqual(['money.view']);
    under.length = 0;
    expect(await work('treasurer of season A', { ...AT, season: PLACES.seasonB })).toEqual({
      tasks: undefined,
      cash: undefined,
    });
    expect(await work('team leader of team A')).toEqual({ tasks: undefined, cash: undefined });
    expect(under).toEqual([]);
  });

  test('a part that is not read leaves the other standing', async () => {
    vi.mocked(listTasks).mockRejectedValueOnce(new Error('not read'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const actor = actorNamed('director');
    vi.mocked(listAdvances).mockResolvedValue([]);
    const { tasks, cash } = await loadTeamWork(pool, actor, AT, 'request');
    expect(tasks).toBeUndefined();
    expect(cash).toEqual({ lines: [], holders: [] });
  });
});

// Whoever only reads the teams is not told whether a parent has agreed; the database goes by the permission
// (`team_people` of 0093_team_places.sql). No role of the table reads the teams of a season alone, one made in the role
// editor may.
describe('the teams of a season', () => {
  const director = actorNamed('director');
  const reader = {
    ...director,
    assignments: director.assignments.map((each) => ({
      ...each,
      role: 'made_in_the_editor',
      grants: each.grants.filter((grant) => grant.permission === 'teams.read'),
    })),
  };

  test('are read under the permission of whoever reads: to manage them, else to read them', async () => {
    vi.mocked(readOpening).mockResolvedValue(openingOf());
    for (const actor of [director, reader]) {
      await loadTeamsPage(pool, actor, PLACES.seasonA);
      await loadTeamPage(pool, actor, PLACES.seasonA, teamId(1));
    }
    expect(under).toEqual(['teams.manage', 'teams.manage', 'teams.read', 'teams.read']);
  });
});

describe('the teams for the list of people', () => {
  test('name no leader, and read nobody, while they are a secret', async () => {
    vi.mocked(readOpening).mockResolvedValue(openingOf());
    const targets = await loadMoveTargets(pool, actorNamed('director'), PLACES.seasonA);
    expect(under).toEqual(['teams.manage']);
    expect(targets.out).toBe(false);
    expect(targets.leaders.size).toBe(0);
    expect(readBoard).not.toHaveBeenCalled();
  });

  test('name them once the teams are out', async () => {
    vi.mocked(readOpening).mockResolvedValue(openingOf({ participants: 'placed' }));
    const targets = await loadMoveTargets(pool, actorNamed('director'), PLACES.seasonA);
    expect(targets.leaders.get(teamId(1))).toEqual(['Iris Padurean']);
    expect(targets.leaders.get(teamId(5))).toEqual([]);
  });
});

describe('the season whose teams somebody reads', () => {
  const frame = (season: object, ...seasons: object[]) =>
    ({ season, seasons, carried: false }) as unknown as PanelFrame;

  test('is the one in hand', () => {
    const actor = actorNamed('director');
    expect(seasonOfTeams(frame(LAST_YEAR, THIS_YEAR, LAST_YEAR), actor)).toBe(LAST_YEAR.id);
  });

  test('is none for whoever reads one team of it alone', () => {
    for (const persona of ['team leader of team A', 'missionary of season A']) {
      expect(
        seasonOfTeams(frame(THIS_YEAR, THIS_YEAR), actorNamed(persona)),
        persona,
      ).toBeUndefined();
    }
  });
});
