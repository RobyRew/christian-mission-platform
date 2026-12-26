// P2-15, the links between the parts, in `app`: the choice of what waits on the dashboard
// (apps/app/src/components/portal/waiting.ts), the loader of the dashboard, and who reads the travel of a
// team (apps/app/src/components/teams/load.ts). Every id and name is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Detail } from '@platform/apply/staff/detail';
import { readApplicationContribution } from '@platform/apply/trip/contributions';
import { type OwnTrip, readApplicationTravel } from '@platform/apply/trip/travel';
import type { Condition } from '@platform/core/access/catalogue';
import { type Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import type { OwnSeasonSummary } from '@platform/season/checklists/own';
import type { OwnEvent } from '@platform/season/events/portal';
import { teamsInOrder } from '@platform/season/teams/order';
import { teamOfPerson } from '@platform/season/teams/teams';
import type { OwnSurvey } from '@platform/season/surveys/own';
import type { TaskCard } from '@platform/season/tasks/tasks';
import type pg from 'pg';

import { type OwnRole, waitingRoles } from '../src/activation.ts';
import { asOwn } from '../src/applicant.ts';
import { readTripParts } from '../src/components/applications/load.ts';
import { loadChecklists } from '../src/components/checklists/load.ts';
import { loadOwnCalendar } from '../src/components/events/load.ts';
import { loadPortalTeams } from '../src/components/finance/load.ts';
import {
  checklistsWithItems,
  loadWaiting,
  nextEvents,
  nothingWaits,
  rulesToRead,
  surveysToAnswer,
  tasksDue,
  travelToGive,
} from '../src/components/portal/waiting.ts';
import { loadOwnSurveys } from '../src/components/surveys/load.ts';
import { loadToFix } from '../src/components/sync/load.ts';
import type { ToFix } from '../src/components/sync/refused.ts';
import { loadMyTasks } from '../src/components/tasks/load.ts';
import { readsTeamTravel } from '../src/components/teams/load.ts';
import { asStaff } from '../src/staff.ts';
import { loadOwnTrips } from '../src/components/trip/load.ts';

vi.mock('../src/components/trip/load.ts', () => ({ loadOwnTrips: vi.fn() }));
vi.mock('../src/components/checklists/load.ts', () => ({ loadChecklists: vi.fn() }));
vi.mock('../src/components/events/load.ts', () => ({ loadOwnCalendar: vi.fn() }));
vi.mock('../src/components/surveys/load.ts', () => ({ loadOwnSurveys: vi.fn() }));
vi.mock('../src/components/tasks/load.ts', () => ({ loadMyTasks: vi.fn() }));
vi.mock('../src/components/finance/load.ts', () => ({ loadPortalTeams: vi.fn() }));
vi.mock('../src/components/sync/load.ts', () => ({ loadToFix: vi.fn() }));
vi.mock('../src/activation.ts', () => ({ waitingRoles: vi.fn() }));
vi.mock('../src/applicant.ts', () => ({ asOwn: vi.fn() }));
vi.mock('../src/staff.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, asStaff: vi.fn() };
});
vi.mock('@platform/apply/trip/travel', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readApplicationTravel: vi.fn() };
});
vi.mock('@platform/apply/trip/contributions', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readApplicationContribution: vi.fn() };
});
vi.mock('@platform/season/teams/teams', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, teamOfPerson: vi.fn() };
});
vi.mock('@platform/season/teams/order', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, teamsInOrder: vi.fn() };
});

const POOL = {} as unknown as pg.Pool;
const PERSON = '5eed0215-0000-4000-8000-000000000001';

function persona(name: string, secondFactor = true): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return { ...actor, secondFactor };
}

function trip(id: string, over: Partial<OwnTrip>): OwnTrip {
  return {
    application: id,
    open: true,
    travel: null,
    contribution: { state: 'pending', expected: null, note: null },
    ...over,
  } as unknown as OwnTrip;
}

function summary(id: string, state: string, items: number): OwnSeasonSummary {
  return { id, state, items, ticked: 0 } as unknown as OwnSeasonSummary;
}

function survey(id: string, open: boolean, state: string): OwnSurvey {
  return { assignment: id, open, state } as unknown as OwnSurvey;
}

function task(id: string, state: string, dueOn: string | null): TaskCard {
  return { id, state, dueOn } as unknown as TaskCard;
}

function event(id: string, startsAt: string, endsAt: string, cancelled = false): OwnEvent {
  return {
    id,
    cancelled,
    startsAt: new Date(startsAt),
    endsAt: new Date(endsAt),
  } as unknown as OwnEvent;
}

describe('travelToGive', () => {
  test('keeps an open trip with no travel and drops a closed one and one that has travel', () => {
    const waiting = trip('a', {});
    const closed = trip('b', { open: false });
    const given = trip('c', { travel: {} as unknown as OwnTrip['travel'] });
    expect(travelToGive([waiting, closed, given]).map((each) => each.application)).toEqual(['a']);
  });
});

describe('checklistsWithItems', () => {
  test('skips a season in thanks or archived and one without items', () => {
    const seasons = [
      summary('open', 'in_mission', 2),
      summary('thanks', 'thanks', 2),
      summary('archived', 'archived', 2),
      summary('empty', 'in_mission', 0),
    ];
    expect(checklistsWithItems(seasons).map((each) => each.id)).toEqual(['open']);
  });
});

describe('rulesToRead', () => {
  const rules = {} as unknown as NonNullable<Parameters<typeof rulesToRead>[0]['rules']>;
  const day = new Date('2027-01-10T12:00:00Z');

  test('tells rules never read from rules that changed, and asks nothing of who read them', () => {
    expect(rulesToRead({ rules, acknowledgedAt: null, earlierAt: null })).toBe('unread');
    expect(rulesToRead({ rules, acknowledgedAt: null, earlierAt: day })).toBe('changed');
    expect(rulesToRead({ rules, acknowledgedAt: day, earlierAt: null })).toBeNull();
    // No rules are published: there is nothing to read.
    expect(rulesToRead({ rules: null, acknowledgedAt: null, earlierAt: null })).toBeNull();
  });
});

describe('surveysToAnswer', () => {
  test('keeps an open survey not sent, drops a sent one and a closed one', () => {
    const list = [
      survey('draft', true, 'draft'),
      survey('none', true, 'none'),
      survey('sent', true, 'sent'),
      survey('closed', false, 'none'),
    ];
    expect(surveysToAnswer(list).map((each) => each.assignment)).toEqual(['draft', 'none']);
  });
});

describe('tasksDue', () => {
  test('drops a done task and one with no due day, sorts the soonest first', () => {
    const list = [
      task('late', 'open', '2027-03-09'),
      task('done', 'done', '2027-01-01'),
      task('nodue', 'open', null),
      task('soon', 'open', '2027-02-01'),
    ];
    const due = tasksDue(list);
    expect(due.tasks.map((each) => each.id)).toEqual(['soon', 'late']);
    expect(due.more).toBe(false);
  });

  test('draws at most five and flags that more are due; six are more, five are not', () => {
    const six = ['01', '02', '03', '04', '05', '06'].map((day) =>
      task(day, 'open', `2027-02-${day}`),
    );
    const over = tasksDue(six);
    expect(over.tasks.map((each) => each.id)).toEqual(['01', '02', '03', '04', '05']);
    expect(over.more).toBe(true);
    // What "More" says that waits is every task due, not the ones the dashboard draws.
    expect(over.all).toBe(6);
    const exact = tasksDue(six.slice(0, 5));
    expect(exact.tasks).toHaveLength(5);
    expect(exact.more).toBe(false);
  });
});

describe('nextEvents', () => {
  const now = new Date('2027-02-10T12:00:00Z');

  test('drops a cancelled event and one that ended, keeps one under way, soonest first', () => {
    const list = [
      event('later', '2027-02-20T10:00:00Z', '2027-02-20T11:00:00Z'),
      event('cancelled', '2027-02-11T10:00:00Z', '2027-02-11T11:00:00Z', true),
      event('ended', '2027-02-01T10:00:00Z', '2027-02-01T11:00:00Z'),
      event('under-way', '2027-02-10T09:00:00Z', '2027-02-10T18:00:00Z'),
    ];
    expect(nextEvents(list, now).map((each) => each.id)).toEqual(['under-way', 'later']);
  });

  test('draws at most three', () => {
    const list = ['11', '12', '13', '14'].map((day) =>
      event(day, `2027-02-${day}T10:00:00Z`, `2027-02-${day}T11:00:00Z`),
    );
    expect(nextEvents(list, now).map((each) => each.id)).toEqual(['11', '12', '13']);
  });
});

describe('loadWaiting', () => {
  const now = new Date('2027-02-10T12:00:00Z');
  const where = { now, requestId: 'req-example' };
  const money = [{ team: 'team-example', asks: { confirm: 1, answer: 0 } }] as unknown as Awaited<
    ReturnType<typeof loadPortalTeams>
  >;
  const seasons = [summary('open', 'in_mission', 1)];

  beforeEach(() => {
    vi.mocked(loadOwnTrips).mockResolvedValue([trip('a', {})]);
    vi.mocked(loadChecklists).mockResolvedValue({
      own: { rules: {}, acknowledgedAt: null, earlierAt: null },
      seasons,
    } as unknown as Awaited<ReturnType<typeof loadChecklists>>);
    vi.mocked(waitingRoles).mockResolvedValue([]);
    vi.mocked(asOwn).mockResolvedValue(new Set());
    vi.mocked(loadToFix).mockResolvedValue([]);
    vi.mocked(loadOwnCalendar).mockResolvedValue([]);
    vi.mocked(loadOwnSurveys).mockResolvedValue([]);
    vi.mocked(loadMyTasks).mockResolvedValue({ tasks: [] } as unknown as Awaited<
      ReturnType<typeof loadMyTasks>
    >);
    vi.mocked(loadPortalTeams).mockResolvedValue(money);
  });

  test('a failing part is empty and the others stand', async () => {
    vi.mocked(loadOwnSurveys).mockRejectedValue(new Error('boom'));
    const waiting = await loadWaiting(POOL, PERSON, persona('team leader of team A'), where);
    expect(waiting.surveys).toEqual([]);
    expect(waiting.travel).toHaveLength(1);
    expect(waiting.money).toEqual(money);
  });

  test('checklists are read under plain checklists.use only', async () => {
    const leader = await loadWaiting(POOL, PERSON, persona('team leader of team A'), where);
    expect(leader.checklists).toHaveLength(1);
    vi.mocked(loadChecklists).mockClear();
    const none = await loadWaiting(POOL, PERSON, persona('account without a role', false), where);
    expect(none.checklists).toEqual([]);
    expect(loadChecklists).not.toHaveBeenCalled();
    expect(leader.rules).toBe('unread');
    expect(none.rules).toBeNull();
  });

  test('the roles that wait for the second step are those that have begun, in no archived season', async () => {
    const role = (id: string, begins?: Date): OwnRole => ({
      id,
      role: 'team_leader',
      scope: { type: 'team', name: { en: 'Example Village' }, season: { en: 'Example Summer' } },
      ...(begins === undefined ? {} : { begins }),
    });
    vi.mocked(waitingRoles).mockResolvedValue([
      role('now'),
      role('over'),
      role('later', new Date('2027-05-01')),
    ]);
    // What the statement gives over a database is held in home-waiting.integration.test.ts.
    vi.mocked(asOwn).mockResolvedValue(new Set(['over']));
    const waiting = await loadWaiting(POOL, PERSON, undefined, where);
    expect(waiting.roles.map((each) => each.id)).toEqual(['now']);
  });

  test('the writes not saved are those of the list to put right, and their failure hides nothing else', async () => {
    const toFix = [{ path: '/portal/tasks' }] as unknown as ToFix[];
    vi.mocked(loadToFix).mockResolvedValue(toFix);
    expect((await loadWaiting(POOL, PERSON, undefined, where)).refused).toBe(toFix);
    vi.mocked(loadToFix).mockRejectedValue(new Error('boom'));
    const waiting = await loadWaiting(POOL, PERSON, undefined, where);
    expect(waiting.refused).toEqual([]);
    expect(waiting.travel).toHaveLength(1);
  });

  test('money is read only with an actor', async () => {
    const without = await loadWaiting(POOL, PERSON, undefined, where);
    expect(without.money).toEqual([]);
    expect(loadPortalTeams).not.toHaveBeenCalled();
    expect(without.checklists).toEqual([]);
    const withActor = await loadWaiting(POOL, PERSON, persona('team leader of team A'), where);
    expect(withActor.money).toEqual(money);
  });

  test('a team whose money asks nothing leaves nothing waiting, and one that asks does not', async () => {
    vi.mocked(loadOwnTrips).mockResolvedValue([]);
    vi.mocked(loadChecklists).mockResolvedValue({
      own: { rules: null, acknowledgedAt: null, earlierAt: null },
      seasons: [],
    });
    const leader = persona('team leader of team A');
    expect(nothingWaits(await loadWaiting(POOL, PERSON, leader, where))).toBe(false);
    vi.mocked(loadPortalTeams).mockResolvedValue([
      { team: 'team-example', asks: { confirm: 0, answer: 0 } },
    ] as unknown as Awaited<ReturnType<typeof loadPortalTeams>>);
    expect(nothingWaits(await loadWaiting(POOL, PERSON, leader, where))).toBe(true);
  });
});

describe('readsTeamTravel', () => {
  const team = { season: PLACES.seasonA, team: PLACES.teamA };

  test('is true for applications.read held plainly and for the one under assignments_published alone', () => {
    expect(readsTeamTravel(persona('director'), team)).toBe(true);
    expect(readsTeamTravel(persona('team leader of team A'), team)).toBe(true);
  });

  /** The director whose applications.read is held under the conditions named. */
  function readingUnder(conditions: Condition[]): Actor {
    const base = persona('director');
    return {
      ...base,
      assignments: base.assignments.map((assignment) => ({
        ...assignment,
        grants: assignment.grants.map((grant) =>
          grant.permission === 'applications.read' ? { ...grant, conditions } : grant,
        ),
      })),
    };
  }

  test('is true under assignments_published alone, false under it with another condition or under another one', () => {
    expect(readsTeamTravel(readingUnder(['assignments_published']), team)).toBe(true);
    expect(
      readsTeamTravel(readingUnder(['assignments_published', 'season_not_archived']), team),
    ).toBe(false);
    expect(readsTeamTravel(readingUnder(['season_not_archived']), team)).toBe(false);
  });

  test('is false for an assistant leader, an applicant, an account without a role and nobody', () => {
    expect(readsTeamTravel(persona('assistant leader of team A', false), team)).toBe(false);
    expect(readsTeamTravel(persona('applicant of season A', false), team)).toBe(false);
    expect(readsTeamTravel(persona('account without a role', false), team)).toBe(false);
    expect(readsTeamTravel(undefined, team)).toBe(false);
  });
});

describe('readTripParts', () => {
  const where = { requestId: 'req-example', page: 'application' };
  const DETAIL = {
    id: 'app-example',
    status: 'accepted',
    season: { id: PLACES.seasonA },
    region: null,
  } as unknown as Detail;
  const TEAM = { id: 'team-example' } as unknown as Awaited<ReturnType<typeof teamOfPerson>>;
  const CONTRIBUTION = { application: 'app-example' } as unknown as Awaited<
    ReturnType<typeof readApplicationContribution>
  >;
  const asked: string[] = [];

  /** The director with the permissions named taken out of what its role grants. */
  function director(without: readonly string[] = []): Actor {
    const base = persona('director');
    return {
      ...base,
      assignments: base.assignments.map((assignment) => ({
        ...assignment,
        grants: assignment.grants.filter((grant) => !without.includes(grant.permission)),
      })),
    };
  }

  beforeEach(() => {
    asked.length = 0;
    vi.mocked(asStaff).mockImplementation((_pool, _actor, permission, work) => {
      asked.push(permission);
      return work({} as unknown as pg.PoolClient);
    });
    vi.mocked(readApplicationTravel).mockResolvedValue({ person: 'person-example', travel: null });
    vi.mocked(teamOfPerson).mockResolvedValue(TEAM);
    vi.mocked(teamsInOrder).mockResolvedValue([
      { id: 'team-of-another', out: true },
      { id: 'team-example', order: 1, out: true },
    ] as unknown as Awaited<ReturnType<typeof teamsInOrder>>);
    vi.mocked(readApplicationContribution).mockResolvedValue(CONTRIBUTION);
  });

  test('gives nothing for an application that is not accepted and reads nothing', async () => {
    const waiting = { ...DETAIL, status: 'submitted' } as unknown as Detail;
    const parts = await readTripParts(POOL, director(), waiting, where);
    expect(parts).toEqual({
      accepted: false,
      team: { state: 'none' },
      travel: { state: 'none' },
      contribution: { state: 'none' },
    });
    expect(asked).toEqual([]);
  });

  test('each part asks its own permission', async () => {
    const parts = await readTripParts(POOL, director(), DETAIL, where);
    expect(asked).toEqual(['applications.read', 'teams.read', 'applications.read_contribution']);
    expect(parts.travel).toEqual({ state: 'open', value: null });
    // With its place among the teams of the season, which gives it its colour.
    expect(parts.team).toEqual({ state: 'open', value: { ...TEAM, order: 1 } });
    expect(parts.contribution).toEqual({ state: 'open', value: CONTRIBUTION });
  });

  test('the contribution falls back from read_contribution to contributions.set', async () => {
    const parts = await readTripParts(
      POOL,
      director(['applications.read_contribution']),
      DETAIL,
      where,
    );
    expect(asked).toContain('contributions.set');
    expect(asked).not.toContain('applications.read_contribution');
    expect(parts.contribution.state).toBe('open');
  });

  test('a part the actor does not open is none and is not read', async () => {
    const parts = await readTripParts(
      POOL,
      director(['teams.read', 'applications.read_contribution', 'contributions.set']),
      DETAIL,
      where,
    );
    expect(parts.team).toEqual({ state: 'none' });
    expect(parts.contribution).toEqual({ state: 'none' });
    expect(parts.travel.state).toBe('open');
    expect(asked).toEqual(['applications.read']);
  });

  test('a failed read is failed and the other parts stand', async () => {
    vi.mocked(readApplicationContribution).mockRejectedValue(new Error('boom'));
    const parts = await readTripParts(POOL, director(), DETAIL, where);
    expect(parts.contribution).toEqual({ state: 'failed' });
    expect(parts.travel.state).toBe('open');
    expect(parts.team.state).toBe('open');
  });
});
