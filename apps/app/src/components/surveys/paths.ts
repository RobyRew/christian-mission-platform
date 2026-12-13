/**
 * The addresses of the pages of surveys (docs/slices/P3-07.md, "Routes and guards"). An id is written as the
 * database gives it; a page keeps `?lang=` through `withQuery` of components/staff/paths.ts.
 */

/** The surveys of the control panel. */
export const SURVEYS_PATH = '/admin/surveys';

/** A person's surveys in the portal. */
export const OWN_SURVEYS_PATH = '/surveys';

/** One survey: its words, audience, sending and closing. */
export function surveyPath(survey: string): string {
  return `${SURVEYS_PATH}/${encodeURIComponent(survey)}`;
}

/** The questions of a survey's season, edited with the builder. */
export function surveyQuestionsPath(survey: string): string {
  return `${surveyPath(survey)}/questions`;
}

/** A survey's results per question and per team. */
export function resultsPath(survey: string): string {
  return `${surveyPath(survey)}/results`;
}

/** The people a survey was sent to. */
export function responsesPath(survey: string): string {
  return `${surveyPath(survey)}/responses`;
}

/** One respondent's answers, by their assignment. */
export function responsePath(survey: string, assignment: string): string {
  return `${responsesPath(survey)}/${encodeURIComponent(assignment)}`;
}

/** The results as a file. */
export function exportPath(survey: string): string {
  return `${surveyPath(survey)}/export`;
}

/** One survey of the person, to answer. */
export function ownSurveyPath(survey: string): string {
  return `${OWN_SURVEYS_PATH}/${encodeURIComponent(survey)}`;
}
