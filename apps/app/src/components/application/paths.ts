/**
 * The addresses the pages of what was sent draw and redirect to (docs/slices/P1-12.md, part 3, rulings 41 to
 * 50). Each keeps the language its page was opened in with `?lang=` and leaves every other parameter behind,
 * as the staff's pages do (`withQuery`).
 */
import type { StepKey } from '@platform/apply/steps';

import { withQuery } from '../staff/paths.ts';

/** The list of the seasons that take applications. */
export const APPLY_PATH = '/apply';

/** The list of a person's applications. */
export const APPLICATIONS_PATH = '/applications';

/** The page of one season: its steps, its review or its status. */
export function seasonPath(slug: string): string {
  return `${APPLY_PATH}/${slug}`;
}

/** The page of one season, opened at a step of the form or at the review. */
export function stepAddress(slug: string, step: StepKey, url: URL): string {
  return withQuery(seasonPath(slug), url, { step });
}

/** The season's dates as a calendar file. */
export function calendarAddress(slug: string, url: URL): string {
  return withQuery(`${seasonPath(slug)}/dates.ics`, url);
}

/** What the status page says was just done, each read from the address a post was answered with. */
export type Done = 'sent' | 'saved' | 'withdrawn' | 'asked' | 'no-email';

/** The parameters that name what was just done, with the values they take. */
const DONE: Readonly<Record<Done, Readonly<Record<string, string>>>> = {
  sent: { sent: '1' },
  saved: { saved: '1' },
  withdrawn: { withdrawn: '1' },
  asked: { asked: '1' },
  'no-email': { asked: 'no-email' },
};

/** The status page of a season, saying `done` when one is given. */
export function statusAddress(slug: string, url: URL, done?: Done): string {
  return withQuery(seasonPath(slug), url, done === undefined ? {} : DONE[done]);
}

export function isDone(value: unknown): value is Done {
  return typeof value === 'string' && Object.hasOwn(DONE, value);
}

/** What the address of the status page says was just done, or `undefined` when it says nothing. */
export function doneOf(url: URL): Done | undefined {
  for (const [done, parameters] of Object.entries(DONE)) {
    const named = Object.entries(parameters).every(
      ([name, value]) => url.searchParams.get(name) === value,
    );
    if (named && isDone(done)) return done;
  }
  return undefined;
}
