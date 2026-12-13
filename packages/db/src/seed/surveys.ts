/**
 * The invented surveys of the featured season (docs/slices/P3-07.md): two published versions of its survey
 * questions (a short check-in, then the leader evaluation of `@platform/forms/starters`); the check-in, sent
 * to its twelve accepted people and closed, answered by eight of them; the leader evaluation, open for the
 * two team leaders, Radu having sent his answers and Nadia keeping a draft with the notes of two days; and a
 * draft for every accepted person, not yet sent.
 *
 * The ids of the season, Sam, the people and the teams are the ones data.ts and teams.ts give them; this
 * module repeats them as text so that it imports neither. The rows carry fixed moments of December 2026.
 */
import { leaderEvaluation, leaderKey, leaderOption } from '@platform/forms/starters';

import type { formDefinition, survey, surveyAssignment, surveyResponse } from '../schema.ts';

export type SeedSurveyForm = typeof formDefinition.$inferInsert & { id: string };
export type SeedSurvey = typeof survey.$inferInsert & { id: string };
export type SeedSurveyAssignment = typeof surveyAssignment.$inferInsert & { id: string };
export type SeedSurveyResponse = typeof surveyResponse.$inferInsert & { id: string };

/** What the surveys of the seed add, in the order `seed.ts` writes it. */
export interface SeedSurveys {
  forms: readonly SeedSurveyForm[];
  surveys: readonly SeedSurvey[];
  assignments: readonly SeedSurveyAssignment[];
  responses: readonly SeedSurveyResponse[];
}

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SAM = '5eed0001-0000-4000-8000-000000000004';

/** An id of this module: `5eed0307` (the slice), the kind of row, and its number. */
function id(kind: string, number: number): string {
  return `5eed0307-${kind}-4000-8000-${String(number).padStart(12, '0')}`;
}

/** The people of the teams (teams.ts): Nadia is 1, Radu 6. */
function person(number: number): string {
  return `5eed0203-0001-4000-8000-${String(number).padStart(12, '0')}`;
}

const TEAM_NORTH = '5eed0203-0021-4000-8000-000000000001';
const TEAM_RIVERSIDE = '5eed0203-0021-4000-8000-000000000002';

/** The team of each of the twelve when the surveys opened: 1 to 5 North, 6 to 8 Riverside, the rest none. */
function teamOf(number: number): string | null {
  if (number <= 5) return TEAM_NORTH;
  return number <= 8 ? TEAM_RIVERSIDE : null;
}

const CHECKIN_FORM = id('0001', 1);
const LEADER_FORM = id('0001', 2);
const CHECKIN = id('0002', 1);
const LEADER = id('0002', 2);
const FEEDBACK = id('0002', 3);

const PUBLISHED_AT = new Date('2026-12-01T09:00:00.000Z');
const CHECKIN_OPENED = new Date('2026-12-02T10:00:00.000Z');
const CHECKIN_CLOSED = new Date('2026-12-10T18:00:00.000Z');
const LEADER_PUBLISHED = new Date('2026-12-08T09:00:00.000Z');
const LEADER_OPENED = new Date('2026-12-09T10:00:00.000Z');

const READY = 'qcheckin001';
const TRAINING = 'qcheckin002';
const HELP = 'qcheckin003';

export const SEED_SURVEY_FORMS: readonly SeedSurveyForm[] = [
  {
    id: CHECKIN_FORM,
    seasonId: SUMMER_CAMPS,
    kind: 'survey',
    version: 1,
    status: 'published',
    schema: {
      questions: [
        {
          key: READY,
          type: 'rating',
          label: {
            en: 'How ready do you feel for the camp?',
            ro: 'Cât de pregătit te simți pentru tabără?',
            es: '¿Qué tan preparado te sientes para el campamento?',
          },
          required: true,
          class: 'C2',
          scale: 5,
        },
        {
          key: TRAINING,
          type: 'yes_no',
          label: {
            en: 'Will you come to the training day?',
            ro: 'Vii la ziua de instruire?',
            es: '¿Vendrás al día de formación?',
          },
          required: true,
          class: 'C2',
        },
        {
          key: HELP,
          type: 'long_text',
          label: {
            en: 'What would help you prepare?',
            ro: 'Ce te-ar ajuta să te pregătești?',
            es: '¿Qué te ayudaría a prepararte?',
          },
          required: false,
          class: 'C2',
          maxLength: 2000,
        },
      ],
    },
    createdBy: SAM,
    createdAt: PUBLISHED_AT,
    updatedAt: PUBLISHED_AT,
    publishedAt: PUBLISHED_AT,
    publishedBy: SAM,
  },
  {
    id: LEADER_FORM,
    seasonId: SUMMER_CAMPS,
    kind: 'survey',
    version: 2,
    status: 'published',
    schema: leaderEvaluation(),
    createdBy: SAM,
    createdAt: LEADER_PUBLISHED,
    updatedAt: LEADER_PUBLISHED,
    publishedAt: LEADER_PUBLISHED,
    publishedBy: SAM,
  },
];

export const SEED_SURVEY_ROWS_SURVEYS: readonly SeedSurvey[] = [
  {
    id: CHECKIN,
    seasonId: SUMMER_CAMPS,
    title: {
      en: 'Before the camp: a check-in',
      ro: 'Înainte de tabără: cum stai',
      es: 'Antes del campamento: ¿cómo vas?',
    },
    intro: { en: 'Three short questions, so that we know how to help you prepare.' },
    audience: { statuses: ['accepted'] },
    dailyNotes: false,
    closesOn: '2026-12-10',
    state: 'closed',
    formDefinitionId: CHECKIN_FORM,
    openedAt: CHECKIN_OPENED,
    openedBy: SAM,
    closedAt: CHECKIN_CLOSED,
    remindedAt: new Date('2026-12-06T10:00:00.000Z'),
    reminders: 1,
    createdBy: SAM,
    version: 4,
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    updatedAt: CHECKIN_CLOSED,
  },
  {
    id: LEADER,
    seasonId: SUMMER_CAMPS,
    title: {
      en: 'Leader evaluation',
      ro: 'Evaluarea liderilor',
      es: 'Evaluación de los líderes',
    },
    intro: {
      en: 'Tell us how your camp went. Write a note for each mission day as you go, and send everything when the camp ends.',
      ro: 'Spune-ne cum a fost tabăra ta. Scrie o notă pentru fiecare zi de misiune pe parcurs și trimite totul la sfârșitul taberei.',
      es: 'Cuéntanos cómo fue tu campamento. Escribe una nota de cada día de misión sobre la marcha y envíalo todo al final del campamento.',
    },
    audience: { roles: ['team_leader'] },
    dailyNotes: true,
    closesOn: '2027-08-20',
    state: 'open',
    formDefinitionId: LEADER_FORM,
    openedAt: LEADER_OPENED,
    openedBy: SAM,
    createdBy: SAM,
    version: 3,
    createdAt: new Date('2026-12-08T10:00:00.000Z'),
    updatedAt: LEADER_OPENED,
  },
  {
    id: FEEDBACK,
    seasonId: SUMMER_CAMPS,
    title: { en: 'After the camp: your feedback' },
    audience: { statuses: ['accepted'] },
    dailyNotes: false,
    state: 'draft',
    createdBy: SAM,
    createdAt: new Date('2026-12-11T10:00:00.000Z'),
    updatedAt: new Date('2026-12-11T10:00:00.000Z'),
  },
];

/** The check-in's twelve, then the two leaders of the evaluation. */
export const SEED_SURVEY_ASSIGNMENTS: readonly SeedSurveyAssignment[] = [
  ...Array.from({ length: 12 }, (_, index) => ({
    id: id('0003', index + 1),
    surveyId: CHECKIN,
    seasonId: SUMMER_CAMPS,
    personId: person(index + 1),
    teamId: teamOf(index + 1),
    invitedAt: CHECKIN_OPENED,
    remindedAt: [5, 8, 11, 12].includes(index + 1) ? new Date('2026-12-06T10:00:00.000Z') : null,
    createdAt: CHECKIN_OPENED,
  })),
  {
    id: id('0003', 13),
    surveyId: LEADER,
    seasonId: SUMMER_CAMPS,
    personId: person(1),
    teamId: TEAM_NORTH,
    invitedAt: LEADER_OPENED,
    createdAt: LEADER_OPENED,
  },
  {
    id: id('0003', 14),
    surveyId: LEADER,
    seasonId: SUMMER_CAMPS,
    personId: person(6),
    teamId: TEAM_RIVERSIDE,
    invitedAt: LEADER_OPENED,
    createdAt: LEADER_OPENED,
  },
];

/** The eight who answered the check-in: their number, rating, training day, and what would help. */
const CHECKINS: readonly [number, number, boolean, string | null][] = [
  [1, 4, true, 'A list of the songs in advance, so the team can learn them.'],
  [2, 5, true, null],
  [3, 3, false, 'I work that Saturday; a recording of the training would help.'],
  [4, 4, true, null],
  [6, 5, true, 'More time with the lessons before we leave.'],
  [7, 2, true, 'I have not led a craft before. A short guide would help.'],
  [9, 4, false, null],
  [10, 3, true, 'Knowing who else travels from my city.'],
];

const RADU_ANSWERS: Record<string, unknown> = {
  [leaderKey(1)]: 5,
  [leaderKey(2)]: 4,
  [leaderKey(3)]: 4,
  [leaderKey(4)]: 3,
  [leaderKey(5)]: 5,
  [leaderKey(6)]: 4,
  [leaderKey(7)]: 3,
  [leaderKey(8)]: 5,
  [leaderKey(9)]: 4,
  [leaderKey(10)]: leaderOption(10, 2),
  [leaderKey(11)]: [leaderOption(11, 1), leaderOption(11, 4), leaderOption(11, 6)],
  [leaderKey(12)]: true,
  [leaderKey(13)]: false,
  [leaderKey(14)]: 'The songs in the morning brought the whole village to the school yard.',
  [leaderKey(15)]: 'Bring more craft material; we ran out on the fourth day.',
  [leaderKey(17)]: 'Example Victor',
};

const NADIA_ANSWERS: Record<string, unknown> = {
  [leaderKey(1)]: 4,
  [leaderKey(2)]: 5,
  [leaderKey(3)]: 3,
  [leaderKey(14)]: 'The children asked for the Bible lesson again on the second day.',
};

export const SEED_SURVEY_RESPONSES: readonly SeedSurveyResponse[] = [
  ...CHECKINS.map(([number, ready, training, help], index) => {
    const sentAt = new Date(Date.UTC(2026, 11, 3 + (index % 6), 9 + index, 0, 0));
    return {
      id: id('0004', index + 1),
      surveyId: CHECKIN,
      seasonId: SUMMER_CAMPS,
      assignmentId: id('0003', number),
      personId: person(number),
      formDefinitionId: CHECKIN_FORM,
      answers: {
        [READY]: ready,
        [TRAINING]: training,
        ...(help === null ? {} : { [HELP]: help }),
      },
      days: {},
      state: 'sent',
      sentAt,
      createdAt: sentAt,
      updatedAt: sentAt,
    };
  }),
  {
    id: id('0004', 9),
    surveyId: LEADER,
    seasonId: SUMMER_CAMPS,
    assignmentId: id('0003', 14),
    personId: person(6),
    formDefinitionId: LEADER_FORM,
    answers: RADU_ANSWERS,
    days: {
      '2027-08-02': 'First day: forty children came, more than we planned for.',
      '2027-08-03': 'Rain in the afternoon; the games moved inside the church hall.',
    },
    state: 'sent',
    sentAt: new Date('2026-12-12T16:00:00.000Z'),
    version: 3,
    createdAt: new Date('2026-12-10T08:00:00.000Z'),
    updatedAt: new Date('2026-12-12T16:00:00.000Z'),
  },
  {
    id: id('0004', 10),
    surveyId: LEADER,
    seasonId: SUMMER_CAMPS,
    assignmentId: id('0003', 13),
    personId: person(1),
    formDefinitionId: LEADER_FORM,
    answers: NADIA_ANSWERS,
    days: {
      '2027-08-02': 'A calm start. The team found its places quickly.',
      '2027-08-03': 'Two new families came after the visits.',
    },
    state: 'draft',
    version: 2,
    createdAt: new Date('2026-12-11T08:00:00.000Z'),
    updatedAt: new Date('2026-12-12T08:00:00.000Z'),
  },
];

export const SEED_SURVEYS: SeedSurveys = {
  forms: SEED_SURVEY_FORMS,
  surveys: SEED_SURVEY_ROWS_SURVEYS,
  assignments: SEED_SURVEY_ASSIGNMENTS,
  responses: SEED_SURVEY_RESPONSES,
};

/** No surveys: for a seed of other rows. */
export const NO_SURVEYS: SeedSurveys = { forms: [], surveys: [], assignments: [], responses: [] };
