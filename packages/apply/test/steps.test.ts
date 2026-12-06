/**
 * Acceptance test 5 of docs/slices/P1-12.md (decision 14): the steps in order are `about`, `contact`,
 * `church`, `help`, `health`, `guardian` (only when minor), `dependents` (always: the yes or no is there),
 * `season` (only when the version has questions), `consents`, `review`.
 */
import { describe, expect, test } from 'vitest';

import { isStepKey, STEP_KEYS, stepsFor } from '../src/steps.ts';

const ADULT_NO_QUESTIONS = [
  'about',
  'contact',
  'church',
  'help',
  'health',
  'dependents',
  'consents',
  'review',
];

describe('test 5: stepsFor', () => {
  test('an adult with no questions: no guardian step, no season step', () => {
    expect(stepsFor({ minor: false, hasDependents: false, questions: 0 })).toEqual(
      ADULT_NO_QUESTIONS,
    );
  });

  test('a minor: the guardian step right after health', () => {
    expect(stepsFor({ minor: true, hasDependents: false, questions: 0 })).toEqual([
      'about',
      'contact',
      'church',
      'help',
      'health',
      'guardian',
      'dependents',
      'consents',
      'review',
    ]);
  });

  test('a version with questions: the season step right after dependents', () => {
    expect(stepsFor({ minor: false, hasDependents: false, questions: 1 })).toEqual([
      'about',
      'contact',
      'church',
      'help',
      'health',
      'dependents',
      'season',
      'consents',
      'review',
    ]);
    expect(stepsFor({ minor: false, hasDependents: false, questions: 40 })).toEqual(
      stepsFor({ minor: false, hasDependents: false, questions: 1 }),
    );
  });

  test('a minor with questions: all ten steps in order', () => {
    expect(stepsFor({ minor: true, hasDependents: true, questions: 3 })).toEqual([
      'about',
      'contact',
      'church',
      'help',
      'health',
      'guardian',
      'dependents',
      'season',
      'consents',
      'review',
    ]);
  });

  test('the dependents step whether the answer is yes, no or not given', () => {
    for (const hasDependents of [true, false, undefined]) {
      const steps = stepsFor({ minor: false, hasDependents, questions: 0 });
      expect(steps, String(hasDependents)).toEqual(ADULT_NO_QUESTIONS);
    }
  });

  test('for every combination: guardian only when minor, season only with questions, review last', () => {
    for (const minor of [true, false]) {
      for (const hasDependents of [true, false, undefined]) {
        for (const questions of [0, 1, 7]) {
          const label = `${String(minor)} ${String(hasDependents)} ${String(questions)}`;
          const steps = stepsFor({ minor, hasDependents, questions });
          expect(steps.includes('guardian'), label).toBe(minor);
          expect(steps.includes('season'), label).toBe(questions > 0);
          expect(steps.includes('dependents'), label).toBe(true);
          expect(steps[0], label).toBe('about');
          expect(steps.at(-1), label).toBe('review');
          expect(steps.at(-2), label).toBe('consents');
          expect(new Set(steps).size, label).toBe(steps.length);
        }
      }
    }
  });
});

describe('isStepKey', () => {
  test('is true for each of the ten steps', () => {
    expect(STEP_KEYS).toHaveLength(10);
    for (const step of STEP_KEYS) expect(isStepKey(step), step).toBe(true);
  });

  test('is false for any other value, a text that names no step included', () => {
    for (const value of [
      '',
      'payment',
      'step',
      'Contact',
      ' about',
      'review ',
      'guardians',
      0,
      null,
    ]) {
      expect(isStepKey(value), JSON.stringify(value)).toBe(false);
    }
    expect(isStepKey(undefined)).toBe(false);
    expect(isStepKey(['about'])).toBe(false);
  });
});
