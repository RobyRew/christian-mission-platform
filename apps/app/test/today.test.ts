// What Today is and how it arranges a day (apps/app/src/components/portal/today.ts; docs/slices/P1-22.md, 3.11): which
// of its pages a season has, the day of the camp, the hours from the events alone, what there is to do today, what is
// late in the team, and the teams of the Receipt button. Every name is invented.
import { describe, expect, test } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import type { OwnEvent } from '@platform/season/events/portal';
import type { TaskCard } from '@platform/season/tasks/tasks';

import {
  dayLines,
  dayOfCamp,
  daysLate,
  daysToGo,
  hourSteps,
  hoursToday,
  lateOfOthers,
  receiptTeams,
  tasksToday,
  TODO_MOST,
  type TodaySeason,
  todayView,
  wordOfDay,
} from '../src/components/portal/today.ts';

function persona(name: string): Actor {
  const found = PERSONAS.find((each) => each.name === name);
  const actor = found === undefined ? undefined : actorOf(found);
  if (actor === undefined) throw new Error(`No persona ${name}`);
  return actor;
}
const LEADER = persona('team leader of team A');
const APPLICANT = persona('applicant of season A');

const SEASON: TodaySeason = {
  id: 'season-a',
  slug: 'example-season',
  name: { en: 'Example Season' },
  state: 'preparation',
  timeZone: 'Europe/Bucharest',
  trainingDay: '2027-07-10',
  trainingHour: '10:00',
  trainingVenue: 'Example Hall',
  startsOn: '2027-08-02',
  endsOn: '2027-08-13',
  evaluationDay: '2027-08-28',
  answersOn: '2027-06-10',
  travelDueOn: null,
  contributionDueOn: null,
  application: { next: 'accepted', sentOn: '2026-11-12' },
  today: '2027-05-12',
  daysLeft: 82,
  team: null,
};

describe('todayView', () => {
  const view = (over: Partial<TodaySeason>) => todayView({ ...SEASON, ...over });

  test('counts the days until camp, is the day itself at camp, and says where an answer is until it comes', () => {
    expect(view({})).toBe('before');
    expect(view({ state: 'in_mission', today: '2027-08-04' })).toBe('camp');
    for (const next of ['sent', 'review', 'waitlisted'] as const) {
      expect(view({ application: { next, sentOn: '2026-11-12' } }), next).toBe('waiting');
    }
  });

  test('a day between the first and the last is of the camp, whether or not somebody moved the season on', () => {
    expect(view({ today: '2027-08-01' })).toBe('before');
    expect(view({ today: '2027-08-02' })).toBe('camp');
    expect(view({ today: '2027-08-13' })).toBe('camp');
    // A season moved on early, or not moved on yet after its last day.
    expect(view({ state: 'in_mission', today: '2027-08-01' })).toBe('camp');
    expect(view({ state: 'in_mission', today: '2027-08-14' })).toBe('camp');
  });

  test('a person of a team with no application of their own has the page of the season too', () => {
    expect(view({ application: null })).toBe('before');
  });

  test('a draft, a decision that is no place and a season in thanks are cards and no page of today', () => {
    for (const next of ['send', 'closed', 'declined', 'withdrawn'] as const) {
      expect(view({ application: { next, sentOn: null } }), next).toBeUndefined();
    }
    expect(view({ state: 'thanks', today: '2027-08-20' })).toBeUndefined();
    // Somebody who waits has no day at camp.
    const waits = { application: { next: 'review', sentOn: null } as const, today: '2027-08-04' };
    expect(view({ ...waits, state: 'in_mission' })).toBe('waiting');
  });
});

describe('daysToGo', () => {
  test('the day before the mission is one day, though fewer hours are left than a day has', () => {
    expect(daysToGo({ daysLeft: 82 })).toBe(82);
    expect(daysToGo({ daysLeft: 0 })).toBe(1);
    expect(daysToGo({ daysLeft: null })).toBeUndefined();
  });
});

describe('wordOfDay', () => {
  const said = (season: string, at: string) => ({ season, createdAt: new Date(at) });
  const today = { ...SEASON, today: '2027-08-04' };

  test('is the announcement of today, by the day of the season, and none of another day', () => {
    // Half past nine in the evening in London is the next day in Bucharest.
    const word = said('season-a', '2027-08-03T21:30:00Z');
    expect(wordOfDay([word], today)).toBe(word);
    expect(wordOfDay([said('season-a', '2027-08-03T20:30:00Z')], today)).toBeUndefined();
  });

  test('is of the season of the page, though another season said something later', () => {
    const word = said('season-a', '2027-08-04T06:00:00Z');
    expect(wordOfDay([said('season-b', '2027-08-04T08:00:00Z'), word], today)).toBe(word);
    expect(wordOfDay([said('season-b', '2027-08-04T08:00:00Z')], today)).toBeUndefined();
  });
});

describe('dayOfCamp', () => {
  test('counts from the first day to the last, both among them, and is nothing outside', () => {
    const on = (today: string) => dayOfCamp({ ...SEASON, today });
    expect(on('2027-08-02')).toEqual({ day: 1, days: 12 });
    expect(on('2027-08-04')).toEqual({ day: 3, days: 12 });
    expect(on('2027-08-13')).toEqual({ day: 12, days: 12 });
    expect(on('2027-08-01')).toBeUndefined();
    expect(on('2027-08-14')).toBeUndefined();
    expect(dayOfCamp({ ...SEASON, today: '2027-08-04', endsOn: null })).toBeUndefined();
  });
});

const event = (id: string, from: string, to: string, over: Partial<OwnEvent> = {}): OwnEvent => ({
  id,
  kind: 'meeting',
  visibility: 'season',
  title: { en: id },
  description: null,
  place: null,
  startsAt: new Date(`2027-08-04T${from}:00Z`),
  endsAt: new Date(`2027-08-04T${to}:00Z`),
  allDay: false,
  timeZone: 'Europe/Bucharest',
  cancelled: false,
  seasonName: null,
  regionName: null,
  ...over,
});
/** 11:20 in Bucharest. */
const NOW = new Date('2027-08-04T08:20:00Z');

describe('hoursToday', () => {
  test('are the events with an hour today, the soonest first', () => {
    const lunch = event('lunch', '10:00', '11:00');
    const prayer = event('prayer', '04:30', '05:30');
    expect(hoursToday([lunch, prayer], NOW)).toEqual([prayer, lunch]);
  });

  test('leave out what is cancelled, what lasts a whole day and what begins on another day', () => {
    const others = [
      event('cancelled', '10:00', '11:00', { cancelled: true }),
      event('all day', '00:00', '20:00', { allDay: true }),
      event('yesterday', '10:00', '11:00', { startsAt: new Date('2027-08-03T10:00:00Z') }),
      event('tomorrow', '10:00', '11:00', { startsAt: new Date('2027-08-05T10:00:00Z') }),
      // 22:00 in UTC is past midnight in Bucharest.
      event('night', '22:00', '23:00'),
    ];
    expect(hoursToday(others, NOW)).toEqual([]);
  });

  test('without an event there is no hour: none is made up', () => {
    expect(hourSteps(hoursToday([], NOW), NOW, { title: String, until: String })).toEqual([]);
  });
});

describe('hourSteps', () => {
  const words = {
    title: (one: OwnEvent) => one.title.en,
    until: (hour: string) => `Until ${hour}`,
  };
  const DAY = [
    event('prayer', '04:30', '05:30', { place: 'Dining hall' }),
    event('bible', '06:30', '07:30'),
    event('games', '08:00', '09:00', { place: 'School yard' }),
    event('lunch', '10:00', '11:00', { place: 'Dining hall' }),
  ];

  test('says the hours of the place of the event, which are over, which is now and until when', () => {
    expect(hourSteps(DAY, NOW, words)).toEqual([
      { name: 'prayer', when: '07:30', state: 'done', note: 'Dining hall' },
      { name: 'bible', when: '09:30', state: 'done', note: undefined },
      {
        name: 'games',
        when: '11:00',
        state: 'now',
        note: 'Until 12:00. School yard',
        today: 20 / 120,
      },
      { name: 'lunch', when: '13:00', state: 'next', note: 'Dining hall' },
    ]);
  });

  test('between two events nothing is now, and the sun stands on the way to the next', () => {
    const steps = hourSteps(DAY, new Date('2027-08-04T09:30:00Z'), words);
    expect(steps.map((step) => step.state)).toEqual(['done', 'done', 'done', 'next']);
    expect(steps[2]?.today).toBeCloseTo(0.75);
  });

  test('before the first the day has no sun yet, and of two that last at once the later is now', () => {
    const early = hourSteps(DAY, new Date('2027-08-04T03:00:00Z'), words);
    expect(early.every((step) => step.state === 'next' && step.today === undefined)).toBe(true);
    const twice = [event('camp fire', '08:00', '12:00'), event('songs', '08:10', '08:40')];
    expect(hourSteps(twice, NOW, words).map((step) => step.state)).toEqual(['done', 'now']);
  });
});

const task = (id: string, over: Partial<TaskCard> = {}): TaskCard => ({
  id,
  team: 'team-a',
  teamName: 'Example Village',
  season: 'season-a',
  title: `Task ${id}`,
  dueOn: null,
  state: 'todo',
  version: 1,
  overdue: false,
  dueToday: false,
  assignees: [],
  namesPeople: true,
  checks: { done: 0, all: 0 },
  mine: true,
  attachment: false,
  ...over,
});
const ids = (tasks: readonly TaskCard[]) => tasks.map((one) => one.id);

describe('the tasks of today', () => {
  test('are the late ones, those of today and those without a day; not what is ahead, nor what is done', () => {
    const mine = [
      task('undated'),
      task('ahead', { dueOn: '2027-08-06' }),
      task('today', { dueOn: '2027-08-04', dueToday: true }),
      task('late', { dueOn: '2027-08-03', overdue: true }),
      task('later', { dueOn: '2027-08-01', overdue: true }),
      task('done', { dueOn: '2027-08-04', state: 'done' }),
    ];
    expect(ids(tasksToday(mine))).toEqual(['later', 'late', 'today', 'undated']);
  });

  test("a leader reads what is late and somebody else's, the longest late first", () => {
    const team = [
      task('own', { dueOn: '2027-08-01', overdue: true }),
      task('late', { dueOn: '2027-08-03', overdue: true, mine: false }),
      task('later', { dueOn: '2027-08-02', overdue: true, mine: false }),
      task('today', { dueOn: '2027-08-04', dueToday: true, mine: false }),
    ];
    expect(ids(lateOfOthers(team))).toEqual(['later', 'late']);
  });

  test('a late task says for how many days, one at least', () => {
    expect(daysLate({ dueOn: '2027-07-31' }, '2027-08-04')).toBe(4);
    expect(daysLate({ dueOn: '2027-08-04' }, '2027-08-04')).toBe(1);
    expect(daysLate({ dueOn: null }, '2027-08-04')).toBe(1);
  });
});

describe('dayLines', () => {
  const many = (name: string, count: number) =>
    Array.from({ length: count }, (_, index) => task(`${name}${String(index + 1)}`));
  const drawn = (late: number, mine: number, others: number) => {
    const { first, more } = dayLines(
      many('late', late),
      many('mine', mine),
      many('other', others).map(({ id }) => id),
    );
    const name = (line: (typeof first)[number]) =>
      line.kind === 'other' ? line.other : line.task.id;
    return { first: first.map(name), more: more.map(name) };
  };

  test('draws what is late with others, then the own tasks, then the rest, when they are few', () => {
    expect(drawn(1, 2, 1)).toEqual({ first: ['late1', 'mine1', 'mine2', 'other1'], more: [] });
    expect(drawn(0, 0, 0)).toEqual({ first: [], more: [] });
    // One line more than the most: the button would take its place.
    expect(drawn(3, 3, 1).more).toEqual([]);
  });

  test("much late work of others leaves room for the leader's own tasks", () => {
    const { first, more } = drawn(24, 30, 2);
    expect(first).toEqual(['late1', 'late2', 'late3', 'mine1', 'mine2', 'mine3']);
    expect(first.length + more.length).toBe(56);
    expect(new Set([...first, ...more]).size).toBe(56);
  });

  test('with few of their own, or none, the late work of others takes the lines that are left', () => {
    expect(drawn(24, 1, 0).first).toEqual(['late1', 'late2', 'late3', 'late4', 'late5', 'mine1']);
    expect(drawn(24, 0, 0).first).toHaveLength(TODO_MOST);
    expect(drawn(0, 30, 0).first).toHaveLength(TODO_MOST);
    expect(drawn(2, 30, 0).first).toEqual(['late1', 'late2', 'mine1', 'mine2', 'mine3', 'mine4']);
  });
});

describe('receiptTeams', () => {
  const leads = { leads: [PLACES.teamA, PLACES.teamB] };

  test('are the teams the person leads where they may enter an expense, as the button of the bar', () => {
    expect(receiptTeams(LEADER, leads)).toEqual([PLACES.teamA]);
    // The money waits for the second step, and so does the camera.
    expect(receiptTeams({ ...LEADER, secondFactor: false }, leads)).toEqual([]);
    expect(receiptTeams(APPLICANT, leads)).toEqual([]);
    expect(receiptTeams(undefined, leads)).toEqual([]);
    expect(receiptTeams(LEADER, undefined)).toEqual([]);
  });
});
