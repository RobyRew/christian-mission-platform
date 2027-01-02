/**
 * What is open in the place Website, as its address says it (docs/slices/P1-23.md, section 4): the part that is written
 * in, the language, the state of the season the opening is written for, and what stands at the right in place of the
 * fields. Every press of the editor is an address, so that it does the same without a script.
 */
import { BLOCK_KEY, type PageKey } from '@platform/content/blocks';
import type { HomeState } from '@platform/home/compose';
import { isLocale, type Locale } from '@platform/i18n';

import { withQuery } from '../staff/paths.ts';

import { isOpeningState, OPENING } from './canvas-cards.ts';
import { canvasPath, websitePath } from './paths.ts';

/** What stands in place of the fields, or over them: the versions, the questions, the page itself on a phone. */
const SHOWS = ['versions', 'publish', 'discard', 'page'] as const;
export type Shows = (typeof SHOWS)[number];

export interface View {
  /** The key of the part that is open, `OPENING` for the opening of a home page that has none of its own. */
  part: string | undefined;
  /** The language that is written. */
  text: Locale;
  shows: Shows | undefined;
  /** The version that is looked at. */
  version: number | undefined;
  state: HomeState | undefined;
  /** The season in hand, when the address carries one. */
  season: string | undefined;
}

/** The number of a version as an address writes it. */
export function versionNumber(text: string | null): number | undefined {
  return text !== null && /^[1-9][0-9]{0,8}$/.test(text) ? Number(text) : undefined;
}

/** What the address asks for; whatever is out of its form is as if it were not there. */
export function viewOf(url: URL): View {
  const query = url.searchParams;
  const part = query.get('part') ?? '';
  const text = query.get('text');
  const shows = SHOWS.find((each) => each === query.get('show'));
  const state = query.get('state');
  const season = query.get('season');
  return {
    part: part === OPENING || BLOCK_KEY.test(part) ? part : undefined,
    text: isLocale(text) ? text : 'en',
    shows,
    version: versionNumber(query.get('version')),
    state: isOpeningState(state) ? state : undefined,
    season: season !== null && /^[\w-]{1,100}$/.test(season) ? season : undefined,
  };
}

/** The parameters of `view`, the ones that are as they are anyway left out. */
function parametersOf(view: Partial<View>): Record<string, string> {
  return {
    ...(view.part === undefined ? {} : { part: view.part }),
    ...(view.text === undefined || view.text === 'en' ? {} : { text: view.text }),
    ...(view.shows === undefined ? {} : { show: view.shows }),
    ...(view.version === undefined ? {} : { version: String(view.version) }),
    ...(view.state === undefined ? {} : { state: view.state }),
    ...(view.season === undefined ? {} : { season: view.season }),
  };
}

/** The editor of `key` with `view`; `more` is what an answer says once (`done`, `error`, `left`). */
export function editorHref(
  key: PageKey,
  url: URL,
  view: Partial<View>,
  more: Readonly<Record<string, string>> = {},
): string {
  return withQuery(websitePath(key), url, { ...parametersOf(view), ...more });
}

/** What `season` says at the top of Home, open in the editor of that page (docs/slices/P1-22.md, 3.8). */
export function openingHref(
  url: URL,
  season: string,
  more: Readonly<Record<string, string>> = {},
): string {
  return editorHref('home', url, { part: OPENING, season }, more);
}

/** `path` with what the address of a form has to carry, so that its answer comes back to the same view. */
export function postHref(path: string, url: URL, view: Partial<View>): string {
  return withQuery(path, url, parametersOf(view));
}

/** The page in its frame, in the language, the state and the version of `view`, brought to the part that is open. */
export function canvasHref(key: PageKey, url: URL, view: View): string {
  const { shows, ...rest } = view;
  const address = withQuery(canvasPath(key), url, parametersOf(rest));
  return view.part === undefined || shows === 'versions' ? address : `${address}#card-${view.part}`;
}
