/**
 * The addresses the pages of what was sent draw and redirect to (docs/slices/P1-12.md, part 3, rulings 41 to
 * 50). Each keeps the language its page was opened in with `?lang=` and leaves every other parameter behind,
 * as the staff's pages do (`withQuery`).
 */
import { SLUG, SLUG_MAX } from '@platform/season/input';

import { withQuery } from '../staff/paths.ts';

/** The list of the seasons that take applications. */
export const APPLY_PATH = '/apply';

/** A person's own applications: the one they have, or the list of several. */
export const APPLICATIONS_PATH = '/applications';

/**
 * The parameter of `APPLICATIONS_PATH` that names the season whose application is asked for: the emails about an
 * application carry it (`applicationLink` of `@platform/apply/application`), and so do the links of a season's page.
 */
export const SEASON_PARAMETER = 'season';

/** The season the address of `APPLICATIONS_PATH` names, when it is a slug. */
export function seasonAsked(url: URL): string | undefined {
  const slug = url.searchParams.get(SEASON_PARAMETER);
  return slug !== null && slug.length <= SLUG_MAX && SLUG.test(slug) ? slug : undefined;
}

/**
 * The parameter that asks for the person's applications by name. The bare address leads to the start of the app for
 * somebody signed in (docs/slices/P1-23.md, section 2; src/door.ts, `startInstead`), so a link to them carries it.
 */
export const LIST_PARAMETER = 'list';

/** A person's applications, for a link that says so: the one they have, or the list of several. */
export const OWN_APPLICATIONS = `${APPLICATIONS_PATH}?${LIST_PARAMETER}=all`;

/** `OWN_APPLICATIONS` in the language of `url`. */
export function ownApplicationsAddress(url: URL): string {
  return withQuery(APPLICATIONS_PATH, url, { [LIST_PARAMETER]: 'all' });
}

/** `APPLICATIONS_PATH` for the application of `slug`, or without one for whichever the person has. */
export function applicationsAddress(url: URL, slug: string | undefined): string {
  return withQuery(APPLICATIONS_PATH, url, slug === undefined ? {} : { [SEASON_PARAMETER]: slug });
}

/** The page of one season: its form, or the status of what was sent. */
export function seasonPath(slug: string): string {
  return `${APPLY_PATH}/${slug}`;
}

/** The season's dates as a calendar file. */
export function calendarAddress(slug: string, url: URL): string {
  return withQuery(`${seasonPath(slug)}/dates.ics`, url);
}

/** The private view of a file the person gave, with the language of `url`. */
export function fileAddress(slug: string, url: URL, asset: string): string {
  return withQuery(`${seasonPath(slug)}/file/${asset}`, url);
}

/** What the status page says was just done, each read from the address a post was answered with. */
export type Done = 'sent' | 'saved' | 'withdrawn' | 'asked' | 'no-email' | 'travel';

/** The parameters that name what was just done, with the values they take. */
const DONE: Readonly<Record<Done, Readonly<Record<string, string>>>> = {
  sent: { sent: '1' },
  saved: { saved: '1' },
  withdrawn: { withdrawn: '1' },
  asked: { asked: '1' },
  'no-email': { asked: 'no-email' },
  travel: { travel: '1' },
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
