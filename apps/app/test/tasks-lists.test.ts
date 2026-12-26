// How the tasks are parted, said and dated (components/tasks/lists.ts, words.ts; docs/plan/01-product.md, TSK-03;
// docs/slices/P1-22.md, 3.5). Which group a task is in is the database's word (packages/season/test/
// shared-tasks.integration.test.ts); here it is given. Every name is invented.
import { describe, expect, test } from 'vitest';

import { type Locale, translator } from '@platform/i18n';

import { dueChoices, linesOf, partsOf } from '../src/components/tasks/lists.ts';
import { choiceText, teamsText, whenText, whoText } from '../src/components/tasks/words.ts';
import {
  BUS,
  DARIA,
  INSURED,
  KEYS,
  LETTER,
  LIVADA,
  LUCIA,
  PAY,
  READER,
  SIZES,
  SOFIA,
  taskOf,
  TASKS,
  TENT,
  TODAY,
} from './support/tasks-world.ts';

const t = translator('en');

describe('the groups of a list', () => {
  test('stand as Late, This week and Later, and what is done apart', () => {
    const { open, done } = partsOf(TASKS);
    expect(open.map(({ group, lines }) => [group, lines.length])).toEqual([
      ['late', 3],
      ['week', 2],
      ['later', 3],
    ]);
    expect(done.map(({ task }) => task.title)).toEqual([TENT.title]);
  });

  test('a group without a task is left out', () => {
    expect(partsOf([SIZES]).open.map(({ group }) => group)).toEqual(['week']);
    expect(partsOf([TENT]).open).toEqual([]);
  });

  test('a task given to several teams is one line, where the most pressing of them stands', () => {
    const lines = linesOf(TASKS).filter(({ task }) => task.title === INSURED[0]?.title);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.teams).toHaveLength(7);
    // The first in the list is done: the line is written by one that is not.
    expect(INSURED[0]?.state).toBe('done');
    expect(lines[0]?.task.state).toBe('todo');
  });

  test('narrowed to one team it is that team’s own', () => {
    const [mine] = linesOf(TASKS.filter((task) => task.team === LIVADA.id && task.shared !== null));
    expect(mine?.teams).toEqual([]);
    expect(mine?.task.state).toBe('done');
  });
});

describe('the words of a line', () => {
  test.each([
    [BUS, '3 days late'],
    [LETTER, '1 day late'],
    [taskOf(40, 'Water the plants', LIVADA, 0), 'today'],
    [SIZES, 'by tomorrow'],
    [taskOf(41, 'Water the plants', LIVADA, 2), 'by Sunday'],
    [taskOf(42, 'Water the plants', LIVADA, 6), 'by Thursday'],
    [taskOf(43, 'Water the plants', LIVADA, 7), 'by 14 May'],
    [PAY, 'by 31 May'],
    [taskOf(44, 'Water the plants', LIVADA, 250), 'by 12 January 2028'],
    [KEYS, undefined],
    [TENT, undefined],
  ])('say by when: %#', (task, words) => {
    expect(whenText(t, task, 'en')).toBe(words);
  });

  test('the reader is You, and first; of more than two the first and the number of the others', () => {
    expect(whoText(t, [SOFIA, READER], 'en', READER.person)).toBe('You and Sofía');
    expect(whoText(t, [SOFIA, DARIA, LUCIA], 'en', undefined)).toBe('Sofía and 2 more');
    expect(whoText(t, [], 'en', undefined)).toBe('Nobody yet');
  });

  test('how many teams have done it is said in each language', () => {
    const shared = { done: 5, all: 7 };
    expect(teamsText(t, shared, 'en')).toBe('5 of 7 teams have done it');
    for (const locale of ['ro', 'es'] as const) {
      const said = teamsText(translator(locale), shared, locale);
      expect(said).toMatch(/5.*7/);
      expect(said).not.toContain('teams');
    }
  });
});

describe('the days a new task is given by', () => {
  const season = { trainingDay: '2027-07-10', startsOn: '2027-08-02' };

  test('are the next Friday, the training and the first day of the season', () => {
    const choices = dueChoices(TODAY, season);
    expect(choices.map(({ day }) => day)).toEqual(['2027-05-14', '2027-07-10', '2027-08-02']);
    expect(choices.map((choice) => choiceText(t, choice, 'en'))).toEqual([
      'Friday 14 May',
      'Training, 10 July',
      'Mission, 2 August',
    ]);
  });

  test('Friday is said by its name alone, but for a Friday, on which it is a week away', () => {
    const [monday] = dueChoices('2027-05-10', undefined);
    expect(monday).toEqual({ kind: 'weekday', day: '2027-05-14' });
    if (monday === undefined) throw new Error('No day is offered');
    expect(choiceText(t, monday, 'en')).toBe('Friday');
    const [friday] = dueChoices('2027-05-14', undefined);
    if (friday === undefined) throw new Error('No day is offered');
    expect(['en', 'ro', 'es'].map((each) => choiceText(t, friday, each as Locale))).toEqual([
      'Friday 21 May',
      'Vineri, 21 mai',
      'Viernes, 21 de mayo',
    ]);
  });

  test('a day that is past, today or already offered is not offered', () => {
    expect(dueChoices('2027-07-10', season).map(({ kind }) => kind)).toEqual([
      'weekday',
      'mission',
    ]);
    expect(dueChoices('2027-08-03', season).map(({ kind }) => kind)).toEqual(['weekday']);
    expect(dueChoices(TODAY, { trainingDay: '2027-05-14', startsOn: null })).toEqual([
      { kind: 'weekday', day: '2027-05-14', dated: true },
    ]);
    expect(dueChoices(TODAY, undefined)).toHaveLength(1);
  });
});
