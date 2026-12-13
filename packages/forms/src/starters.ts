/**
 * The questions a survey can start from (docs/slices/P3-07.md; SUR-01): the leader evaluation, given to team
 * leaders as the camp ends, eighteen questions of ratings, choices and text. Its words are message keys of
 * `@platform/i18n` (`survey.leader.*`) in the three languages; its keys are fixed, so that the seed's answers
 * and a season's draft started from it name the same questions. A season edits its copy with the builder.
 */
import { LOCALES, translate, type MessageKey } from '@platform/i18n';

import { type Definition, definitionSchema, type Question } from './definition.ts';

/** A text of every language, from one message key. */
function words(key: MessageKey): { en: string; ro: string; es: string } {
  const [en, ro, es] = LOCALES.map((locale) => translate(locale, key));
  return { en: en ?? '', ro: ro ?? '', es: es ?? '' };
}

/** The key of the leader evaluation's question `number`: `q` and ten characters. */
export function leaderKey(number: number): string {
  return `qleader${String(number).padStart(4, '0')}`;
}

/** The key of option `option` of question `number`: `o` and ten characters. */
export function leaderOption(number: number, option: number): string {
  return `oleader${String(number).padStart(2, '0')}${String(option).padStart(2, '0')}`;
}

function rating(number: number, label: MessageKey): Question {
  return {
    key: leaderKey(number),
    type: 'rating',
    label: words(label),
    required: true,
    class: 'C2',
    scale: 5,
  };
}

function longText(number: number, label: MessageKey, required: boolean): Question {
  return {
    key: leaderKey(number),
    type: 'long_text',
    label: words(label),
    required,
    class: 'C2',
    maxLength: 2000,
  };
}

function yesNo(number: number, label: MessageKey): Question {
  return {
    key: leaderKey(number),
    type: 'yes_no',
    label: words(label),
    required: true,
    class: 'C2',
  };
}

function options(number: number, labels: readonly MessageKey[]) {
  return labels.map((label, index) => ({
    key: leaderOption(number, index + 1),
    label: words(label),
  }));
}

/**
 * The leader evaluation, checked by `definitionSchema` as a draft's questions are: ratings of 1 to 5 first,
 * then choices, then what the leader writes.
 */
export function leaderEvaluation(): Definition {
  const questions: Question[] = [
    rating(1, 'survey.leader.q1'),
    rating(2, 'survey.leader.q2'),
    rating(3, 'survey.leader.q3'),
    rating(4, 'survey.leader.q4'),
    rating(5, 'survey.leader.q5'),
    rating(6, 'survey.leader.q6'),
    rating(7, 'survey.leader.q7'),
    rating(8, 'survey.leader.q8'),
    rating(9, 'survey.leader.q9'),
    {
      key: leaderKey(10),
      type: 'single_choice',
      label: words('survey.leader.q10'),
      required: true,
      class: 'C2',
      options: options(10, [
        'survey.leader.q10.o1',
        'survey.leader.q10.o2',
        'survey.leader.q10.o3',
        'survey.leader.q10.o4',
      ]),
    },
    {
      key: leaderKey(11),
      type: 'multiple_choice',
      label: words('survey.leader.q11'),
      required: false,
      class: 'C2',
      options: options(11, [
        'survey.leader.q11.o1',
        'survey.leader.q11.o2',
        'survey.leader.q11.o3',
        'survey.leader.q11.o4',
        'survey.leader.q11.o5',
        'survey.leader.q11.o6',
      ]),
    },
    yesNo(12, 'survey.leader.q12'),
    yesNo(13, 'survey.leader.q13'),
    longText(14, 'survey.leader.q14', true),
    longText(15, 'survey.leader.q15', true),
    longText(16, 'survey.leader.q16', false),
    {
      key: leaderKey(17),
      type: 'short_text',
      label: words('survey.leader.q17'),
      required: false,
      class: 'C2',
      maxLength: 200,
    },
    longText(18, 'survey.leader.q18', false),
  ];
  return definitionSchema.parse({ questions });
}
