/**
 * The addresses of surveys (docs/slices/P1-23.md, section 4; docs/slices/P3-07.md, "Routes and guards"): the list, which
 * is a view of Messages, one survey, where its forms post, its file, and the page of whoever answers it. An id is
 * written as the database gives it; a page keeps `?lang=` and the season of the frame through `withQuery` of
 * ../staff/paths.ts.
 */
import { MESSAGES_PATH } from '../messages/paths.ts';

/** The surveys, a view of Messages. */
export const SURVEYS_PATH = `${MESSAGES_PATH}/surveys`;

/** The pattern of the page of one survey, for the places that name a page. */
export const SURVEY_PATTERN = `${SURVEYS_PATH}/[survey]`;

/** Where they stood before: the address leads on, and the form of a new survey posts there still. */
export const SURVEYS_POST = '/admin/surveys';

/** A person's own surveys: the address leads to Today, which names those that wait. */
export const OWN_SURVEYS_PATH = '/surveys';

/** One survey, a page that follows its state. */
export function surveyPath(survey: string): string {
  return `${SURVEYS_PATH}/${encodeURIComponent(survey)}`;
}

/** Where the forms of a survey post. */
export function surveyPost(survey: string): string {
  return `${SURVEYS_POST}/${encodeURIComponent(survey)}`;
}

/** Where the forms of its season's questions post. */
export function surveyQuestionsPost(survey: string): string {
  return `${surveyPost(survey)}/questions`;
}

/** The results as a file. */
export function exportPath(survey: string): string {
  return `${surveyPost(survey)}/export`;
}

/** One survey of the person, to answer. */
export function ownSurveyPath(survey: string): string {
  return `${OWN_SURVEYS_PATH}/${encodeURIComponent(survey)}`;
}

/** The parts of a survey's page an address of before leads to. */
export const QUESTIONS_ANCHOR = 'questions';
export const ANSWERS_ANCHOR = 'answers';

/** The form of a new survey: what asks the list for it, and its id there (../../shell/make.ts names the same). */
export const NEW_SURVEY = { add: 'survey', at: 'survey-new' } as const;
