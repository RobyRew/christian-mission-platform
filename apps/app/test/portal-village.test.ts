// What the pages a leader opens in the village read before they draw: the travel form's fields as its chips and
// its box post them, the rows of the calendar, the line after a task was moved, the search of the resources.
// Names, places and addresses are invented.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

import type { SeasonDate } from '@platform/season/events/dates';
import type { OwnEvent } from '@platform/season/events/portal';
import type { KeptTask } from '@platform/season/sync/kept';
import type { SyncWrite } from '@platform/season/sync/writes';

import { joinOf, mapOf, monthsOf, type OwnEntry } from '../src/components/events/view.ts';
import { found, kindOf, searchOf } from '../src/components/portal-resources/filter.ts';
import { partWrites } from '../src/components/sync/refused.ts';
import { doneParameters, movedOf } from '../src/components/tasks/moved.ts';
import { savedValues, travelFieldsOf, travelValuesOf } from '../src/components/trip/actions.ts';
import { plainMoneyText } from '../src/components/trip/words.ts';

describe('the travel form as it is posted', () => {
  const posted = (entries: [string, string][]) => travelFieldsOf(new URLSearchParams(entries));

  test('a chip is the day, whatever the hidden date field still holds', () => {
    expect(
      posted([
        ['arrivalOn', '2027-08-01'],
        ['arrivalOn', '2027-07-20'],
      ]).arrivalOn,
    ).toBe('2027-08-01');
  });

  test('"Another day" posts an empty chip and leaves the day to the date field', () => {
    expect(
      posted([
        ['arrivalOn', ''],
        ['arrivalOn', '2027-07-20'],
      ]).arrivalOn,
    ).toBe('2027-07-20');
    expect(
      posted([
        ['arrivalOn', ''],
        ['arrivalOn', ''],
      ]).arrivalOn,
    ).toBe('');
  });

  test('a form of plain fields, as an earlier page posted it, is read as it was', () => {
    const fields = posted([
      ['departureOn', '2027-08-13'],
      ['arrivalPlace', 'Example Station'],
      ['departurePlace', 'Example Port'],
    ]);
    expect(fields).toMatchObject({ departureOn: '2027-08-13', departurePlace: 'Example Port' });
  });

  test('the box takes the place of the arrival for the departure, and is drawn ticked again', () => {
    const form = new URLSearchParams({
      arrivalPlace: 'Example Station',
      departurePlace: 'Example Port',
      samePlace: 'yes',
    });
    expect(travelFieldsOf(form).departurePlace).toBe('Example Station');
    expect(travelValuesOf(form)['samePlace']).toBe('yes');
  });

  test('a saved journey ticks the box only while both places are one', () => {
    const travel = {
      arrivalOn: '2027-08-01',
      arrivalTime: null,
      arrivalPlace: 'Example Station',
      departureOn: '2027-08-13',
      departureTime: null,
      departurePlace: 'Example Port',
      transport: 'car' as const,
      meeting: 'own_way' as const,
      details: null,
      special: null,
      version: 1,
      updatedAt: new Date('2027-01-01T00:00:00Z'),
    };
    expect(savedValues(null)).toEqual({});
    expect(savedValues(travel)['samePlace']).toBe('');
    expect(savedValues({ ...travel, departurePlace: 'Example Station' })['samePlace']).toBe('yes');
    // Neither place given: nothing says that they are the same.
    expect(savedValues({ ...travel, arrivalPlace: null, departurePlace: null })['samePlace']).toBe(
      '',
    );
  });

  test('the field of an hour takes the width its browser draws it in, and no width by hand', () => {
    // A system whose short hour has seconds draws "17:00:00" for a value of "17:00", 8.2rem wide with the padding.
    const css = readFileSync(
      fileURLToPath(new URL('../src/components/trip/trip.css', import.meta.url)),
      'utf8',
    );
    const rule = (selector: string): string =>
      css.split(`\n${selector} {`)[1]?.split('}')[0]?.trim() ?? '';
    expect(rule('.tr-input--time')).toMatch(/^flex: none;/);
    expect(rule('.tr-input--time input')).toMatch(/^width: auto;/);
    const least = /min-width: ([\d.]+)rem/.exec(rule('.tr-input--time input'))?.[1];
    expect(Number(least)).toBeGreaterThanOrEqual(8.2);
  });
});

test('an amount is written with its currency at the end, the fraction only when it has one', () => {
  expect(plainMoneyText('en', { amountMinor: 50000, currency: 'RON' })).toBe('500 RON');
  expect(plainMoneyText('en', { amountMinor: 50050, currency: 'RON' })).toBe('500.50 RON');
});

describe('the rows of the calendar', () => {
  const event = (id: string, startsAt: string, more: Partial<OwnEvent> = {}): OwnEvent => ({
    id,
    kind: 'meeting',
    visibility: 'season',
    title: { en: `Event ${id}` },
    description: null,
    place: null,
    startsAt: new Date(startsAt),
    endsAt: new Date(new Date(startsAt).getTime() + 3_600_000),
    allDay: false,
    timeZone: 'Europe/Bucharest',
    cancelled: false,
    seasonName: { en: 'Example season' },
    regionName: null,
    ...more,
  });
  const months = (events: OwnEntry[], today = '2027-06-04') =>
    monthsOf(events, { locale: 'en', today });

  test('a cancelled event stands after the next that is not, never first', () => {
    const drawn = months([
      event('off', '2027-06-05T07:00:00Z', { cancelled: true }),
      event('on', '2027-07-10T07:00:00Z'),
      event('last', '2027-07-12T07:00:00Z', { cancelled: true }),
    ]);
    expect(drawn.map((month) => month.title)).toEqual(['July 2027']);
    expect(drawn[0]?.rows.map((row) => row.event.id)).toEqual(['on', 'off', 'last']);
  });

  test('a calendar of cancelled events alone still lists them', () => {
    expect(
      months([event('off', '2027-06-05T07:00:00Z', { cancelled: true })])[0]?.rows,
    ).toHaveLength(1);
  });

  test('hours are on a clock of 24 hours, the zone said only when it is another one', () => {
    const [month] = months([
      event('here', '2027-06-05T07:00:00Z'),
      event('away', '2027-06-06T07:00:00Z', { timeZone: 'Europe/Madrid' }),
    ]);
    expect(month?.rows[0]?.time).toBe('10:00–11:00');
    expect(month?.rows[1]?.time).toBe('09:00–10:00 (GMT+2)');
    expect(month?.rows[0]?.soon).toBe('Tomorrow');
  });

  test('an event of several days shows its days and its first hour, never two hours of two days', () => {
    const [month] = months([
      event('away', '2027-06-25T15:00:00Z', { endsAt: new Date('2027-06-27T11:00:00Z') }),
      event('week', '2027-06-06T21:00:00Z', {
        endsAt: new Date('2027-06-11T21:00:00Z'),
        allDay: true,
      }),
    ]);
    expect(month?.rows[0]).toMatchObject({
      time: '25–27 Jun, 18:00',
      date: 'Friday 25 June, 18:00 – Sunday, 27 June 2027, 14:00',
    });
    expect(month?.rows[1]?.time).toBe('7–11 Jun');
  });

  test('the season is named only on a calendar of two', () => {
    const one = months([event('a', '2027-06-05T07:00:00Z')]);
    expect(one[0]?.rows[0]?.facts).not.toContain('Example season');
    const two = months([
      event('a', '2027-06-05T07:00:00Z'),
      event('b', '2027-06-06T07:00:00Z', { seasonName: { en: 'Another season' } }),
    ]);
    expect(two[0]?.rows.map((row) => row.facts.at(-1))).toEqual([
      'Example season',
      'Another season',
    ]);
  });

  test('a day of a season says which season, but for the season itself, whose name is its title', () => {
    const day = (date: SeasonDate['date'], title: string, startsAt: string): SeasonDate => ({
      ...event(date, startsAt),
      id: `season-a-${date}`,
      date,
      title: { en: title },
      allDay: true,
      seasonName: { en: 'Example season' },
      version: 1,
      updatedAt: new Date('2027-01-01T00:00:00Z'),
    });
    const rows = months([
      day('travel', 'Last day to say how you arrive', '2027-06-04T21:00:00Z'),
      day('mission', 'Example season', '2027-06-09T21:00:00Z'),
    ]).flatMap((month) => month.rows);
    expect(rows.map(({ event: { title }, facts }) => [title, facts])).toEqual([
      ['Last day to say how you arrive', ['Example season']],
      ['Example season', []],
    ]);
  });

  test('a place is found on a map, and a call is joined', () => {
    expect(mapOf('Example Church Hall')).toContain('query=Example+Church+Hall');
    for (const place of [null, 'Online', 'En línea', 'https://meet.example.org/a']) {
      expect(mapOf(place)).toBeUndefined();
    }
    expect(joinOf('Online', 'Join at https://meet.example.org/a.')).toBe(
      'https://meet.example.org/a',
    );
    expect(joinOf('Online', 'http://meet.example.org/a')).toBeUndefined();
    const [month] = months([
      event('own', '2027-06-05T07:00:00Z', { place: 'https://meet.example.org/a' }),
      event('all', '2027-06-06T07:00:00Z', { visibility: 'public', place: 'Example Hall' }),
    ]);
    expect(month?.rows[0]).toMatchObject({
      join: 'https://meet.example.org/a',
      place: 'Online',
    });
  });
});

describe('the line after a task was moved', () => {
  const TASK = '5ca1e000-0000-4000-8000-000000000001';
  const task = { id: TASK, title: 'Example task', version: 3, state: 'done' as const };
  const at = (query: string) => new URL(`https://app.example.org/portal/tasks?${query}`);

  test('the address names the task and the state it came from, for a move alone', () => {
    const form = new URLSearchParams({ from: 'doing' });
    expect(doneParameters(form, { done: 'task.state', task: TASK })).toEqual({
      done: 'task.state',
      task: TASK,
      from: 'doing',
    });
    expect(doneParameters(form, { done: 'task.item', task: TASK })).toEqual({ done: 'task.item' });
    expect(
      doneParameters(new URLSearchParams({ from: 'gone' }), { done: 'task.state', task: TASK }),
    ).toEqual({ done: 'task.state' });
  });

  test('the way back is offered with the version just read, for a task the reader was given', () => {
    expect(movedOf(at(`done=task.state&task=${TASK}&from=doing`), [task])).toEqual({
      ...task,
      from: 'doing',
    });
    expect(movedOf(at(`done=task.state&task=${TASK}&from=doing`), [])).toBeUndefined();
    // Already put back, or an address made by hand.
    expect(movedOf(at(`done=task.state&task=${TASK}&from=done`), [task])).toBeUndefined();
    expect(movedOf(at(`done=task.state&task=${TASK}&from=x`), [task])).toBeUndefined();
    expect(movedOf(at(`task=${TASK}&from=doing`), [task])).toBeUndefined();
  });
});

describe('the refused writes of a device', () => {
  const now = new Date('2027-06-10T12:00:00Z');
  const write = (key: string, more: Partial<SyncWrite> = {}): SyncWrite => ({
    key,
    kind: 'task',
    label: 'Sarcină · Example task',
    madeAt: new Date('2027-06-09T12:00:00Z'),
    sentAt: new Date('2027-06-09T12:00:00Z'),
    outcome: 'refused',
    reason: 'tasks.stale',
    link: null,
    ...more,
  });
  const kept = (state: 'doing' | 'done'): KeptTask => ({
    id: '5ca1e000-0000-4000-8000-000000000001',
    team: 'team',
    teamName: 'Example Village',
    title: 'Example task',
    dueOn: null,
    state,
    version: 1,
    overdue: false,
    dueToday: false,
    items: [],
  });
  const part = (writes: SyncWrite[], tasks: KeptTask[] = [], again: string[] = []) => {
    const { toFix, history } = partWrites(writes, { tasks, again: new Set(again), now });
    return { toFix: toFix.map(({ path }) => path), history: history.map(({ key }) => key) };
  };

  test('one that can be put right leads to its task, whatever the language of its line', () => {
    expect(part([write('a')], [kept('doing')])).toEqual({
      toFix: ['/portal/team/tasks/5ca1e000-0000-4000-8000-000000000001'],
      history: [],
    });
    expect(part([write('a')]).toFix).toEqual(['/portal/tasks']);
  });

  test('one that is settled is a line of the history: done since, taken later, or a week old', () => {
    expect(part([write('a')], [kept('done')]).history).toEqual(['a']);
    expect(part([write('a')], [kept('doing')], ['a']).history).toEqual(['a']);
    expect(part([write('a', { sentAt: new Date('2027-06-01T12:00:00Z') })]).history).toEqual(['a']);
  });

  test('one nobody can put right is no thing to do; an expense always is, for the money was spent', () => {
    expect(part([write('a', { kind: 'checklist', reason: 'checklists.not_on_list' })])).toEqual({
      toFix: [],
      history: ['a'],
    });
    expect(part([write('a', { kind: 'expense', reason: 'finance.archived' })]).toFix).toEqual([
      '/portal/money',
    ]);
  });
});

test('the search of the resources reads letters without accents, and every word', () => {
  expect(found('Cântecul dimineții, cu mișcări', 'cantec miscari')).toBe(true);
  expect(found('Morning song with actions', 'song lesson')).toBe(false);
  expect(found('Morning song', '')).toBe(true);
  expect(searchOf(`  ${'a'.repeat(200)}`)).toHaveLength(80);
  expect(kindOf('song')).toBe('song');
  expect(kindOf('video')).toBeUndefined();
});
