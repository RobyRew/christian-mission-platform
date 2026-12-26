// What Today is and how it arranges a day (apps/app/src/components/portal/today.ts; docs/slices/P1-22.md, 3.11;
// docs/slices/P1-23.md, section 7): which of its pages a season has, the day of the camp, the hours from the events alone,
// what there is to do today, what is late in the team, whom to call, and the teams of the Receipt button. Every name is
// invented.
import { describe, expect, test } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import type { OwnEvent } from '@platform/season/events/portal';
import type { TaskCard } from '@platform/season/tasks/tasks';
import type { RosterEntry } from '@platform/season/teams/portal';
import type { Step } from '@platform/ui/dated-line';

import {
  BEHIND_FROM,
  callOf,
  dayOfCamp,
  daysLate,
  daysToGo,
  firstLines,
  hoursBehind,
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

  test('counts the days until camp, is the day itself at camp, and is the application until it is accepted', () => {
    expect(view({})).toBe('before');
    expect(view({ state: 'in_mission', today: '2027-08-04' })).toBe('camp');
    const without = ['sent', 'review', 'waitlisted', 'send', 'closed', 'declined', 'withdrawn'];
    for (const next of without as NonNullable<TodaySeason['application']>['next'][]) {
      expect(view({ application: { next, sentOn: '2026-11-12' } }), next).toBe('application');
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

  test('a season in thanks is the page of just back for whoever went, and none for anybody else', () => {
    const thanks = { state: 'thanks', today: '2027-08-20' };
    expect(view(thanks)).toBe('after');
    expect(view({ ...thanks, application: null })).toBe('after');
    for (const next of ['declined', 'withdrawn', 'waitlisted'] as const) {
      expect(view({ ...thanks, application: { next, sentOn: null } }), next).toBeUndefined();
    }
  });

  test('somebody who waits has no day at camp', () => {
    const waits = { application: { next: 'sent', sentOn: null } as const, today: '2027-08-04' };
    expect(view({ ...waits, state: 'in_mission' })).toBe('application');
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
    until: (hour: string, place: string | undefined) =>
      place === undefined ? `until ${hour}` : `${place}, until ${hour}`,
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
        note: 'School yard, until 12:00',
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

describe('the hours behind', () => {
  const step = (name: string, state: Step['state'], today?: number): Step => ({
    name,
    state,
    ...(today === undefined ? {} : { today }),
  });
  const done = (count: number) =>
    Array.from({ length: count }, (_, index) => step(`done${String(index + 1)}`, 'done'));
  const names = (steps: readonly Step[]) => steps.map(({ name }) => name);

  test('are one line that opens once there are four, so that what is on now stands first', () => {
    const line = [...done(BEHIND_FROM), step('now', 'now', 0.5), step('next', 'next')];
    const { behind, ahead } = hoursBehind(line);
    expect(names(behind)).toEqual(['done1', 'done2', 'done3', 'done4']);
    expect(names(ahead)).toEqual(['now', 'next']);
    const few = [...done(BEHIND_FROM - 1), step('now', 'now', 0.5)];
    expect(hoursBehind(few)).toEqual({ behind: [], ahead: few });
  });

  test('leave the hour the sun stands after on the line, and are all of a day that is over', () => {
    const between = [...done(4), step('last', 'done', 0.75), step('next', 'next')];
    expect(names(hoursBehind(between).ahead)).toEqual(['last', 'next']);
    expect(names(hoursBehind(done(5)).behind)).toHaveLength(5);
    expect(hoursBehind(done(5)).ahead).toEqual([]);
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

  test('keep what was done of today in sight, under what is still to do', () => {
    const mine = [
      task('done', { dueOn: '2027-08-04', state: 'done' }),
      task('done before', { dueOn: '2027-08-03', state: 'done' }),
      task('done undated', { state: 'done' }),
      task('today', { dueOn: '2027-08-04', dueToday: true }),
    ];
    expect(ids(tasksToday(mine, '2027-08-04'))).toEqual(['today', 'done']);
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

describe('firstLines', () => {
  const lines = (count: number) => Array.from({ length: count }, (_, index) => index);

  test('draws six and folds the rest, but not one line alone, whose place the button would take', () => {
    expect(firstLines(lines(0))).toEqual({ first: [], more: [] });
    expect(firstLines(lines(TODO_MOST + 1)).more).toEqual([]);
    const { first, more } = firstLines(lines(30));
    expect([first.length, more.length]).toEqual([TODO_MOST, 24]);
    expect([...first, ...more]).toEqual(lines(30));
  });
});

describe('callOf', () => {
  const entry = (
    givenName: string,
    works: RosterEntry['function'],
    phone: string | null,
    own = false,
  ): RosterEntry => ({
    person: `person-${givenName}`,
    givenName,
    familyName: 'Example',
    function: works,
    email: null,
    phone,
    own,
  });

  test('is whoever leads the team, or an assistant leader where the leader gave no number', () => {
    const member = entry('Tom', 'helper', '+40700000003');
    const assistant = entry('Ada', 'assistant_leader', '+40700000002');
    expect(
      callOf({ roster: [member, assistant, entry('Pavel', 'leader', '+40700000001')] }),
    ).toEqual({
      name: 'Pavel',
      phone: '+40700000001',
    });
    expect(callOf({ roster: [member, assistant, entry('Pavel', 'leader', null)] })?.name).toBe(
      'Ada',
    );
  });

  test('is never the reader, nor somebody who does not lead', () => {
    expect(callOf({ roster: [entry('Pavel', 'leader', '+40700000001', true)] })).toBeUndefined();
    expect(callOf({ roster: [entry('Tom', 'helper', '+40700000003')] })).toBeUndefined();
    expect(callOf(undefined)).toBeUndefined();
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
