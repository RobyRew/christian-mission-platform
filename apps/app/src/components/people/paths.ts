/**
 * The addresses of the people directory and of the list of churches (docs/slices/P2-01.md, "Routes and
 * guards"). A page opened with `?lang=` keeps it in what it draws (`withQuery`).
 */
import { type PeopleView, peopleViewParams } from '@platform/apply/people/directory';

import { languageOf, seasonCarried } from '../staff/paths.ts';

export const PEOPLE_PATH = '/admin/people';
export const CHURCHES_PATH = '/admin/churches';

/** A person's page. */
export function personPath(person: string): string {
  return `${PEOPLE_PATH}/${encodeURIComponent(person)}`;
}

/** Where a person's page posts a merge. */
export function mergePath(person: string): string {
  return `${personPath(person)}/merge`;
}

/** Where a person's page posts a suspension or its lifting. */
export function suspensionPath(person: string): string {
  return `${personPath(person)}/suspension`;
}

/** The list's address for `view`, with the season the frame carries and the language of `url` when it has one. */
export function peopleAddress(view: PeopleView, url: URL): string {
  const params = peopleViewParams(view);
  const season = seasonCarried(url);
  if (season !== undefined) params.set('season', season);
  const language = languageOf(url);
  if (language !== undefined) params.set('lang', language);
  const text = params.toString();
  return text === '' ? PEOPLE_PATH : `${PEOPLE_PATH}?${text}`;
}
