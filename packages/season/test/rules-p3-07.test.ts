/**
 * Three rules of P3-07 that are pure functions of packages/season/src/surveys (docs/hardening.md, "The rules
 * their builders named", P3-07): `readSurveyInput` (surveys.ts), `readNotes` (own.ts) and `questionResult`
 * (results.ts). Each is asked with the input that must be refused or counted and the input beside it that
 * must pass. Every name is invented.
 */
import { definitionSchema, type Question } from '@platform/forms/definition';
import { leaderEvaluation } from '@platform/forms/starters';
import { describe, expect, test } from 'vitest';

import { SurveyError, surveyRefusalOf } from '../src/surveys/errors.ts';
import { readNotes } from '../src/surveys/own.ts';
import { questionResult, type SentResponse } from '../src/surveys/results.ts';
import { readSurveyInput } from '../src/surveys/surveys.ts';

const ID = '5eed0307-0000-4000-8000-000000000001';

type Given = Parameters<typeof readSurveyInput>[0];

/** A form that passes, to which a test adds the one thing at fault. */
function form(change: Partial<Given> = {}): Given {
  return {
    title: { en: 'Example survey' },
    intro: {},
    audience: { statuses: [], teams: [], regions: [], roles: [], people: [] },
    dailyNotes: 'yes',
    closesOn: '2027-08-20',
    ...change,
  };
}

/** The fields the input is refused for, or null when it passes. */
function faultsOf(given: Given): readonly string[] | null {
  try {
    readSurveyInput(given);
    return null;
  } catch (error) {
    if (error instanceof SurveyError && error.code === 'invalid') return error.fields;
    throw error;
  }
}

describe('readSurveyInput: English title required, lengths 120/1000, audience ids and words checked, closing day a calendar date', () => {
  test('the English title is required, in any other language it is optional', () => {
    expect(faultsOf(form())).toBeNull();
    expect(faultsOf(form({ title: { ro: 'Exemplu' } }))).toEqual(['title.en']);
    expect(faultsOf(form({ title: { en: '   ' } }))).toEqual(['title.en']);
    expect(faultsOf(form({ title: { en: 'Example', ro: 'Exemplu' } }))).toBeNull();
  });

  test('a title holds 120 characters and an introduction 1000', () => {
    expect(faultsOf(form({ title: { en: 'a'.repeat(120) } }))).toBeNull();
    expect(faultsOf(form({ title: { en: 'a'.repeat(121) } }))).toEqual(['title.en']);
    expect(faultsOf(form({ intro: { en: 'a'.repeat(1000) } }))).toBeNull();
    expect(faultsOf(form({ intro: { es: 'a'.repeat(1001) } }))).toEqual(['intro.es']);
  });

  test('the audience holds ids and words the lists know', () => {
    const audience = (change: Partial<Given['audience']>): Given['audience'] => ({
      ...form().audience,
      ...change,
    });
    expect(
      faultsOf(
        form({
          audience: audience({
            teams: [ID],
            people: [ID],
            statuses: ['accepted'],
            roles: ['team_leader'],
          }),
        }),
      ),
    ).toBeNull();
    expect(faultsOf(form({ audience: audience({ teams: ['not an id'] }) }))).toEqual(['teams']);
    expect(faultsOf(form({ audience: audience({ people: ['not an id'] }) }))).toEqual(['people']);
    expect(faultsOf(form({ audience: audience({ regions: ['x'] }) }))).toEqual(['regions']);
    expect(faultsOf(form({ audience: audience({ statuses: ['invented'] }) }))).toEqual([
      'statuses',
    ]);
    expect(faultsOf(form({ audience: audience({ roles: ['invented'] }) }))).toEqual(['roles']);
  });

  test('the closing day is a calendar date or empty', () => {
    expect(faultsOf(form({ closesOn: '2028-02-29' }))).toBeNull();
    expect(faultsOf(form({ closesOn: '' }))).toBeNull();
    expect(faultsOf(form({ closesOn: '2027-02-30' }))).toEqual(['closesOn']);
    expect(faultsOf(form({ closesOn: '20/08/2027' }))).toEqual(['closesOn']);
    expect(faultsOf(form({ closesOn: 20270820 }))).toEqual(['closesOn']);
  });
});

describe('readNotes: one note per mission day, at most 2000 characters, empty is none', () => {
  const days = ['2027-08-02', '2027-08-03', '2027-08-04'];

  test('a note is read for each mission day and only for them', () => {
    const given: Record<string, string> = {
      '2027-08-02': 'First note',
      '2027-08-03': 'Second note',
      '2027-09-01': 'A day outside the mission',
    };
    expect(readNotes(days, (day) => given[day] ?? null)).toEqual({
      '2027-08-02': 'First note',
      '2027-08-03': 'Second note',
    });
  });

  test('an empty note is none, a note of 2000 characters passes and one of 2001 is refused', () => {
    expect(readNotes(days, (day) => (day === '2027-08-02' ? '   ' : ''))).toEqual({});
    expect(readNotes(days, (day) => (day === '2027-08-02' ? 'a'.repeat(2000) : null))).toEqual({
      '2027-08-02': 'a'.repeat(2000),
    });
    let refusal: unknown = null;
    try {
      readNotes(days, (day) => (day === '2027-08-03' ? 'a'.repeat(2001) : null));
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(SurveyError);
    expect(refusal).toMatchObject({ code: 'invalid', fields: ['day.2027-08-03'] });
  });
});

describe('questionResult', () => {
  const definition = definitionSchema.parse({
    questions: [
      { key: 'qrating0001', type: 'rating', scale: 5, label: { en: 'Example rating' } },
      {
        key: 'qchoice0001',
        type: 'single_choice',
        label: { en: 'Example choice' },
        options: [
          { key: 'oone0000001', label: { en: 'One' } },
          { key: 'otwo0000002', label: { en: 'Two' } },
        ],
      },
      {
        key: 'qmulti00001',
        type: 'multiple_choice',
        label: { en: 'Example many' },
        options: [
          { key: 'oone0000001', label: { en: 'One' } },
          { key: 'otwo0000002', label: { en: 'Two' } },
        ],
      },
      { key: 'qyesno00001', type: 'yes_no', label: { en: 'Example yes or no' } },
      { key: 'qtext000001', type: 'short_text', label: { en: 'Example words' } },
    ],
  });
  function question(key: string): Question {
    const found = definition.questions.find((each) => each.key === key);
    if (found === undefined) throw new Error(`No question ${key}`);
    return found;
  }
  function response(assignment: string, answers: SentResponse['answers']): SentResponse {
    return { assignment, answers, days: {}, sentAt: null };
  }

  test('a rating gives its average and one tally for each value of the scale', () => {
    const result = questionResult(
      question('qrating0001'),
      [
        response('a1', { qrating0001: 4 }),
        response('a2', { qrating0001: 4 }),
        response('a3', { qrating0001: 1 }),
        response('a4', {}),
      ],
      'en',
    );
    expect(result).toMatchObject({ kind: 'rating', answered: 3, average: 3 });
    if (result.kind !== 'rating') throw new Error('Not a rating result');
    expect(result.tallies).toEqual([
      { value: '1', count: 1 },
      { value: '2', count: 0 },
      { value: '3', count: 0 },
      { value: '4', count: 2 },
      { value: '5', count: 0 },
    ]);
  });

  test('a choice is counted by option, a multiple choice once for each option chosen', () => {
    const single = questionResult(
      question('qchoice0001'),
      [
        response('a1', { qchoice0001: 'oone0000001' }),
        response('a2', { qchoice0001: 'oone0000001' }),
        response('a3', { qchoice0001: 'otwo0000002' }),
      ],
      'en',
    );
    expect(single).toMatchObject({ kind: 'choice', answered: 3 });
    if (single.kind !== 'choice') throw new Error('Not a choice result');
    expect(single.tallies).toEqual([
      { value: 'oone0000001', count: 2 },
      { value: 'otwo0000002', count: 1 },
    ]);
    const many = questionResult(
      question('qmulti00001'),
      [
        response('a1', { qmulti00001: ['oone0000001', 'otwo0000002'] }),
        response('a2', { qmulti00001: ['otwo0000002'] }),
      ],
      'en',
    );
    if (many.kind !== 'choice') throw new Error('Not a choice result');
    expect(many.answered).toBe(2);
    expect(many.tallies).toEqual([
      { value: 'oone0000001', count: 1 },
      { value: 'otwo0000002', count: 2 },
    ]);
  });

  test('yes and no are counted apart and an unanswered question is left out', () => {
    const result = questionResult(
      question('qyesno00001'),
      [
        response('a1', { qyesno00001: true }),
        response('a2', { qyesno00001: true }),
        response('a3', { qyesno00001: false }),
        response('a4', {}),
      ],
      'en',
    );
    if (result.kind !== 'choice') throw new Error('Not a choice result');
    expect(result.answered).toBe(3);
    expect(result.tallies).toEqual([
      { value: 'yes', count: 2 },
      { value: 'no', count: 1 },
    ]);
  });

  test('text answers come with the assignment that gave them', () => {
    const result = questionResult(
      question('qtext000001'),
      [
        response('a1', { qtext000001: 'First words' }),
        response('a2', { qtext000001: '' }),
        response('a3', { qtext000001: 'Second words' }),
      ],
      'en',
    );
    expect(result).toMatchObject({
      kind: 'text',
      answered: 2,
      texts: [
        { assignment: 'a1', text: 'First words' },
        { assignment: 'a3', text: 'Second words' },
      ],
    });
  });
});

describe('leaderEvaluation passes definitionSchema with fixed keys qleader0001..0018', () => {
  test('the questions pass the schema of a definition and hold the keys 1 to 18, in order', () => {
    const definition = leaderEvaluation();
    expect(definitionSchema.safeParse(definition).success).toBe(true);
    const wanted = Array.from(
      { length: 18 },
      (_, index) => `qleader${String(index + 1).padStart(4, '0')}`,
    );
    expect(definition.questions.map((question) => question.key)).toEqual(wanted);
  });
});

describe('surveyRefusalOf maps each named guard of 0049 to its code, 23505 to stale, 23503 and 42501 to not_found', () => {
  const guards: [string, string, readonly string[]][] = [
    ['survey_not_draft', 'not_draft', []],
    ['survey_archived', 'archived', []],
    ['survey_state', 'not_open', []],
    ['survey_fixed', 'not_draft', []],
    ['survey_questions', 'no_questions', []],
    ['survey_assignment_open', 'not_open', []],
    ['survey_assignment_fixed', 'not_draft', []],
    ['survey_assignment_audience', 'stale', []],
    ['survey_response_sent', 'sent', []],
    ['survey_response_closed', 'closed', []],
    ['survey_response_assignment', 'not_found', []],
    ['survey_response_version', 'stale', []],
    ['survey_response_kept', 'sent', []],
    ['survey_response_fixed', 'stale', []],
    ['survey_response_days', 'invalid', ['days']],
  ];

  test.each(guards)('the check %s is %s', (constraint, code, fields) => {
    const refusal = surveyRefusalOf({ code: '23514', constraint });
    expect([refusal?.code, refusal?.fields]).toEqual([code, fields]);
  });

  test('a duplicate is stale, a foreign key and a privilege are not_found, and a database error of another kind is left alone', () => {
    expect(surveyRefusalOf({ code: '23505' })?.code).toBe('stale');
    expect(surveyRefusalOf({ code: '23503' })?.code).toBe('not_found');
    expect(surveyRefusalOf({ code: '42501' })?.code).toBe('not_found');
    expect(surveyRefusalOf({ code: '08006' })).toBeUndefined();
  });
});
