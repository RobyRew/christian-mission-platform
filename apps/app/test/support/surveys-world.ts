/**
 * What the tests of the surveys' pages read (docs/slices/P1-22.md, 3.7): the questions of a season, a survey in each of
 * its states, the people one was sent to with how far each is, and what they said. The pages are given these in the place
 * of `src/components/surveys/load.ts`. Every name is invented.
 */
import { PLACES } from '@platform/core/access/harness';
import { definitionSchema } from '@platform/forms/definition';
import type { OwnSurveyPage } from '@platform/season/surveys/own';
import {
  questionResult,
  type Respondent,
  type SentResponse,
  type SurveyResults,
} from '@platform/season/surveys/results';
import type { Survey } from '@platform/season/surveys/surveys';

import type { SurveyPage } from '../../src/components/surveys/load.ts';
import { LAST_YEAR, THIS_YEAR } from './shell-world.ts';

export const SURVEY = '5eed0c08-0000-4000-8000-000000000001';
export const EARLIER = '5eed0c08-0000-4000-8000-000000000002';
export const LAST_SUMMER = '5eed0c08-0000-4000-8000-000000000003';
export const LANTERN = '5eed0c08-0000-4000-8000-0000000000a1';
export const HARBOUR = '5eed0c08-0000-4000-8000-0000000000b1';
/** The day the tests are read on. */
export const NOW = new Date('2027-06-09T10:20:00Z');

export const DEFINITION = definitionSchema.parse({
  questions: [
    {
      key: 'qready00001',
      type: 'rating',
      label: { en: 'How ready do you feel?', ro: 'Ești gata?', es: '¿Estás listo?' },
      required: true,
      class: 'C2',
      scale: 5,
    },
    {
      key: 'qneed000001',
      type: 'multiple_choice',
      label: { en: 'What do you still need?', ro: 'De ce mai ai nevoie?' },
      required: false,
      class: 'C2',
      options: [
        { key: 'osongs00001', label: { en: 'The songs', ro: 'Cântecele', es: 'Las canciones' } },
        { key: 'olessons001', label: { en: 'The lessons', ro: 'Lecțiile', es: 'Las lecciones' } },
      ],
    },
    {
      key: 'qask0000001',
      type: 'long_text',
      label: { en: 'What would you ask?', ro: 'Ce ai întreba?', es: '¿Qué preguntarías?' },
      required: false,
      class: 'C2',
      maxLength: 1000,
    },
  ],
});

export const DRAFT: Survey = {
  id: SURVEY,
  season: PLACES.seasonA,
  seasonSlug: THIS_YEAR.slug,
  seasonName: THIS_YEAR.name,
  seasonState: 'preparation',
  timeZone: 'UTC',
  startsOn: '2027-08-02',
  endsOn: '2027-08-04',
  title: { en: 'Before the camp', ro: 'Înainte de tabără' },
  intro: { en: 'Three short questions.' },
  audience: { statuses: ['accepted'], teams: [], regions: [], roles: [], people: [] },
  dailyNotes: false,
  closesOn: '2027-06-20',
  state: 'draft',
  formDefinition: null,
  questionsVersion: null,
  openedAt: null,
  closedAt: null,
  remindedAt: null,
  reminders: 0,
  version: 3,
  createdAt: new Date('2027-05-28T07:00:00Z'),
  ended: false,
  people: 0,
  sent: 0,
};
export const OPEN: Survey = {
  ...DRAFT,
  state: 'open',
  formDefinition: '5eed0c08-0000-4000-8000-0000000000f1',
  questionsVersion: 1,
  openedAt: new Date('2027-06-01T07:00:00Z'),
  remindedAt: new Date('2027-06-07T07:05:00Z'),
  reminders: 1,
  people: 5,
  sent: 2,
};
export const CLOSED: Survey = {
  ...OPEN,
  state: 'closed',
  closedAt: new Date('2027-06-08T18:00:00Z'),
  ended: false,
  sent: 2,
};
/** The other rows of the list: one of this season, and one of the season before. */
export const OTHERS: readonly Survey[] = [
  { ...CLOSED, id: EARLIER, title: { en: 'The spring meeting' } },
  {
    ...CLOSED,
    id: LAST_SUMMER,
    title: { en: 'Leader evaluation' },
    season: LAST_YEAR.id,
    seasonName: LAST_YEAR.name,
    seasonState: 'archived',
  },
];

function person(place: number, given: string, more: Partial<Respondent>): Respondent {
  return {
    assignment: `5eed0c08-0000-4000-8000-0000000001${String(place).padStart(2, '0')}`,
    person: `5eed0c08-0000-4000-8000-0000000002${String(place).padStart(2, '0')}`,
    givenName: given,
    familyName: 'Example',
    team: LANTERN,
    teamName: 'Team Lantern',
    placed: false,
    invitedAt: new Date('2027-06-01T07:00:00Z'),
    remindedAt: null,
    state: 'none',
    sentAt: null,
    ...more,
  };
}
/** Two who answered, one who began, one who was written to, and one no email reaches. */
export const RESPONDENTS: readonly Respondent[] = [
  person(1, 'Ana', { state: 'sent', sentAt: new Date('2027-06-02T09:00:00Z') }),
  person(2, 'Bogdan', {
    state: 'sent',
    sentAt: new Date('2027-06-03T09:00:00Z'),
    team: HARBOUR,
    teamName: 'Team Harbour',
  }),
  person(3, 'Clara', { state: 'draft', remindedAt: new Date('2027-06-07T07:05:00Z') }),
  person(4, 'Dan', {}),
  person(5, 'Eva', { invitedAt: null, team: HARBOUR, teamName: 'Team Harbour' }),
];
const [ANA, BOGDAN] = RESPONDENTS;
if (ANA === undefined || BOGDAN === undefined) throw new Error('Two answered');
export const ANSWERED = { ANA, BOGDAN };

export const RESPONSES: readonly SentResponse[] = [
  {
    assignment: ANA.assignment,
    sentAt: ANA.sentAt,
    answers: { qready00001: 4, qneed000001: ['osongs00001'], qask0000001: 'Where do we sleep?' },
    days: { '2027-08-02': 'We arrived at noon.' },
  },
  {
    assignment: BOGDAN.assignment,
    sentAt: BOGDAN.sentAt,
    answers: { qready00001: 1, qneed000001: ['osongs00001', 'olessons001'] },
    days: {},
  },
];

/** What was said, of every team or of one. */
export function resultsOf(survey: Survey, team: string | null = null): SurveyResults {
  const own = (each: Respondent): boolean => team === null || each.team === team;
  const chosen = RESPONSES.filter((response) =>
    RESPONDENTS.some((each) => each.assignment === response.assignment && own(each)),
  );
  return {
    survey,
    definition: DEFINITION,
    respondents: [...RESPONDENTS],
    team,
    sent: chosen.length,
    questions: DEFINITION.questions.map((question) => questionResult(question, chosen, 'en')),
    teams: [
      {
        team: LANTERN,
        name: 'Team Lantern',
        secret: false,
        people: 3,
        sent: 1,
        averages: [4],
        own: false,
      },
      {
        team: HARBOUR,
        name: 'Team Harbour',
        secret: false,
        people: 2,
        sent: 1,
        averages: [1],
        own: false,
      },
    ],
  };
}

const stored = (version: number, status: string) => ({
  id: `5eed0c08-0000-4000-8000-0000000000d${String(version)}`,
  seasonId: PLACES.seasonA,
  kind: 'survey',
  version,
  status,
  definition: DEFINITION,
  createdBy: null,
  createdAt: NOW,
  updatedAt: NOW,
  publishedAt: null,
  publishedBy: null,
});

/** A draft, whose season's questions are changed and not published yet. */
export function draftPage(
  survey: Partial<Survey> = {},
  more: Partial<SurveyPage> = {},
): SurveyPage {
  return {
    survey: { ...DRAFT, ...survey },
    asks: { definition: DEFINITION, drafted: true, names: 'draft-of-an-example:1' },
    unsupported: [],
    questions: {
      season: THIS_YEAR,
      archived: false,
      versions: [],
      draft: stored(2, 'draft'),
      current: stored(1, 'published'),
      changed: true,
    } as unknown as SurveyPage['questions'],
    teams: [],
    regions: [],
    people: [],
    audience: RESPONDENTS.map(({ person, givenName, familyName, team, teamName, invitedAt }) => ({
      person,
      givenName,
      familyName,
      team,
      teamName,
      placed: false,
      reachable: invitedAt !== null,
    })),
    secrets: [],
    respondents: [],
    results: undefined,
    answer: undefined,
    ...more,
  };
}

/** A survey that was sent. */
export function sentPage(survey: Survey, more: Partial<SurveyPage> = {}): SurveyPage {
  return {
    survey,
    asks: { definition: DEFINITION, drafted: false, names: 'version-of-an-example' },
    unsupported: [],
    questions: null,
    teams: [],
    regions: [],
    people: [],
    audience: [],
    secrets: [],
    respondents: [...RESPONDENTS],
    results: undefined,
    answer: undefined,
    ...more,
  };
}

/** The survey as somebody it was sent to reads it. */
export function ownPage(
  more: Partial<OwnSurveyPage> = {},
  survey: Partial<Survey> = {},
): OwnSurveyPage {
  return {
    survey: { ...OPEN, ...survey },
    assignment: ANSWERED.ANA.assignment,
    open: true,
    state: 'none',
    sentAt: null,
    definition: DEFINITION,
    days: [],
    answers: {},
    notes: {},
    version: null,
    ...more,
  };
}
