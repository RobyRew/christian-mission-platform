import { describe, expect, test } from 'vitest';

import {
  AUTO_STATES,
  conditionsOf,
  isSeasonState,
  needsReadiness,
  nextState,
  personMay,
  PUBLIC_STATES,
  SEASON_STATES,
  type SeasonState,
} from './states.ts';

// docs/slices/P1-01.md, acceptance test 1 (part 1), with decisions 7 and 19 and "The state machine".

const ORDER: readonly SeasonState[] = [
  'draft',
  'announced',
  'registration_open',
  'preparation',
  'in_mission',
  'thanks',
  'archived',
];

describe('acceptance 1: the season state machine', () => {
  test('1: the seven states are listed in their order', () => {
    expect([...SEASON_STATES]).toEqual(ORDER);
  });

  test('1: nextState gives each state its successor and null for archived', () => {
    expect(nextState('draft')).toBe('announced');
    expect(nextState('announced')).toBe('registration_open');
    expect(nextState('registration_open')).toBe('preparation');
    expect(nextState('preparation')).toBe('in_mission');
    expect(nextState('in_mission')).toBe('thanks');
    expect(nextState('thanks')).toBe('archived');
    expect(nextState('archived')).toBeNull();
  });

  test('1: personMay allows exactly the six forward steps and draft to archived', () => {
    const allowed: string[] = [];
    for (const from of ORDER) {
      for (const to of ORDER) {
        if (personMay(from, to)) allowed.push(`${from}>${to}`);
      }
    }
    expect(allowed.sort()).toEqual(
      [
        'draft>announced',
        'announced>registration_open',
        'registration_open>preparation',
        'preparation>in_mission',
        'in_mission>thanks',
        'thanks>archived',
        'draft>archived',
      ].sort(),
    );
  });

  test('1: personMay refuses staying put, moving back and skipping a state', () => {
    expect(personMay('announced', 'announced')).toBe(false);
    expect(personMay('preparation', 'registration_open')).toBe(false);
    expect(personMay('archived', 'draft')).toBe(false);
    expect(personMay('announced', 'preparation')).toBe(false);
    expect(personMay('registration_open', 'archived')).toBe(false);
  });

  test('1: conditionsOf gives season_not_archived for six states and season_in_preparation_or_mission for two', () => {
    const notArchived = ORDER.filter((state) =>
      conditionsOf(state).includes('season_not_archived'),
    );
    const inPreparationOrMission = ORDER.filter((state) =>
      conditionsOf(state).includes('season_in_preparation_or_mission'),
    );
    expect(notArchived).toEqual([
      'draft',
      'announced',
      'registration_open',
      'preparation',
      'in_mission',
      'thanks',
    ]);
    expect(inPreparationOrMission).toEqual(['preparation', 'in_mission']);
  });

  test('1: conditionsOf gives no other condition', () => {
    expect(conditionsOf('archived')).toEqual([]);
    expect(conditionsOf('draft')).toEqual(['season_not_archived']);
    expect(conditionsOf('thanks')).toEqual(['season_not_archived']);
    expect([...conditionsOf('preparation')].sort()).toEqual(
      ['season_in_preparation_or_mission', 'season_not_archived'].sort(),
    );
    expect([...conditionsOf('in_mission')].sort()).toEqual(
      ['season_in_preparation_or_mission', 'season_not_archived'].sort(),
    );
  });

  test('1 (signatures): the public states, the states the worker may enter and the readiness rule', () => {
    expect([...PUBLIC_STATES]).toEqual([
      'announced',
      'registration_open',
      'preparation',
      'in_mission',
      'thanks',
    ]);
    expect([...AUTO_STATES]).toEqual(['registration_open', 'preparation', 'in_mission', 'thanks']);
    expect(ORDER.filter((state) => needsReadiness(state))).toEqual([...PUBLIC_STATES]);
  });

  test('1 (signatures): isSeasonState accepts the seven states and nothing else', () => {
    for (const state of ORDER) expect(isSeasonState(state)).toBe(true);
    expect(isSeasonState('Draft')).toBe(false);
    expect(isSeasonState('closed')).toBe(false);
    expect(isSeasonState('')).toBe(false);
    expect(isSeasonState(null)).toBe(false);
    expect(isSeasonState(1)).toBe(false);
  });
});
