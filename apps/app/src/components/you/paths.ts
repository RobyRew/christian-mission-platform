/**
 * The sections of a person's own settings, `/me` (docs/slices/P1-23.md, section 5.1), in the order they stand in, and
 * the address of each: the page with the section's name after `#`. The old pages lead on to these, and what was done
 * comes back to the section it was done in, by `?done=`.
 */
import { ME_PATH } from '../../shell/places.ts';
import { withQuery } from '../staff/paths.ts';

export const YOU_SECTIONS = [
  'appearance',
  'language',
  'notifications',
  'calendars',
  'sign-in',
  'stand-in',
  'keys',
  'device',
  'data',
] as const;
export type YouSection = (typeof YOU_SECTIONS)[number];

/** What a post says it did, and the section that says so. */
const DONE = {
  language: 'language',
  saved: 'notifications',
  device: 'notifications',
  removed: 'notifications',
  stopped: 'calendars',
  keys: 'keys',
  asked: 'data',
  withdrawn: 'data',
} as const satisfies Readonly<Record<string, YouSection>>;
export type YouDone = keyof typeof DONE;

/** What `?done=` of an address says was done; nothing for any other text. */
export function doneOf(url: URL): YouDone | undefined {
  const asked = url.searchParams.get('done');
  return asked !== null && Object.hasOwn(DONE, asked) ? (asked as YouDone) : undefined;
}

/** The section what was done belongs to. */
export function sectionOf(done: YouDone): YouSection {
  return DONE[done];
}

/** A section of the page, or a row of it, in the language of the address. */
export function youAddress(url: URL, at: YouSection | (string & {}), done?: YouDone): string {
  return `${withQuery(ME_PATH, url, done === undefined ? {} : { done })}#${at}`;
}
