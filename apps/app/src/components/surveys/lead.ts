/**
 * Where the addresses surveys had before `/messages` lead (docs/slices/P1-23.md, section 4): each in one step, after its
 * own guard, with the season and the language it was opened in and what it asked for. What is no id of a survey leads
 * nowhere: its page answers 404, so that nothing typed after the address reaches a `Location`.
 */
import { normalId } from '@platform/core/access/scopes';

import { ADD_PARAMETER, QUESTION_PARAMETER } from '../form-builder/paths.ts';
import { withQuery } from '../staff/paths.ts';
import { NEW_SURVEY, SURVEYS_PATH, surveyPath } from './paths.ts';
import { everyParameter, everySeason } from './view.ts';

/** The list, with the sheet of a new survey when the address asked for it. */
export function listFrom(url: URL): string {
  const adds = url.searchParams.get('add') === NEW_SURVEY.add;
  const path = withQuery(SURVEYS_PATH, url, {
    ...everyParameter(everySeason(url)),
    ...(adds ? { add: NEW_SURVEY.add } : {}),
  });
  return adds ? `${path}#${NEW_SURVEY.at}` : path;
}

/** One survey, with what the address of before was the page of; `undefined` for what is no id. */
export function surveyFrom(
  url: URL,
  survey: string | undefined,
  more: Readonly<Record<string, string>> = {},
  part?: string,
): string | undefined {
  const id = normalId(survey ?? '');
  if (id === undefined) return undefined;
  const path = withQuery(surveyPath(id), url, { ...everyParameter(everySeason(url)), ...more });
  return part === undefined ? path : `${path}#${part}`;
}

/** The parameters of the builder of its questions: the one a link opened, or the type of a new one. */
export function builderParameters(url: URL): Record<string, string> {
  return Object.fromEntries(
    [QUESTION_PARAMETER, ADD_PARAMETER].flatMap((name) => {
      const value = url.searchParams.get(name);
      return value !== null && /^[\w-]{1,60}$/.test(value) ? [[name, value]] : [];
    }),
  );
}
