/**
 * The addresses of the history (docs/slices/P1-23.md, section 4): one list under Settings, narrowed by its address, so
 * that a link reproduces it (ADM-07), its file, and the people its field completes with. The three addresses it had
 * lead on to it; the emails sent before name them.
 */
import { HISTORY_SHOWS, type HistoryFilter } from '@platform/db/reports/audit';

import { withQuery } from '../staff/paths.ts';
import { dayOf } from './words.ts';
import { thingBefore } from './things.ts';

export const HISTORY_PATH = '/settings/history';
export const HISTORY_FILE_PATH = '/settings/history/file';
export const HISTORY_PEOPLE_PATH = '/settings/history/people';

/** What an address says of a filter, without the place in the list. */
export function askedOf(filter: Partial<HistoryFilter>): Record<string, string> {
  const { show, who, about, what, from, to } = filter;
  const asked = { show: show === 'everything' ? undefined : show, who, about, what, from, to };
  return Object.fromEntries(
    Object.entries(asked).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

/** The history under a filter. */
export function historyAddress(
  url: URL,
  filter: Partial<HistoryFilter> = {},
  before?: string,
): string {
  return withQuery(HISTORY_PATH, url, {
    ...askedOf(filter),
    ...(before === undefined ? {} : { before }),
  });
}

/** Who opened what is of one person: where "Who opened this" on their page leads. */
export const openedAddress = (url: URL, about: string): string =>
  historyAddress(url, { show: 'opened', about });

/** The filter an old address stands for: the list of the changes, of the reads and exports, or of the reasons. */
export function filterBefore(
  list: 'changes' | 'access' | 'reasons',
  params: URLSearchParams,
  now: Date,
): Partial<HistoryFilter> {
  const said = (name: string): string | undefined => {
    const value = params.get(name)?.trim();
    return value === undefined || value === '' ? undefined : value;
  };
  if (list === 'reasons') return { show: 'reasons' };
  const kind = said('kind');
  const thing = said(list === 'changes' ? 'action' : 'subject');
  const days = Number(said('days'));
  const person = said('person');
  const show = list === 'changes' ? 'changes' : kind === 'export' ? 'exported' : 'opened';
  const what = thing === undefined ? undefined : thingBefore(thing);
  return {
    show: HISTORY_SHOWS.find((each) => each === show) ?? 'everything',
    ...(person === undefined ? {} : { who: person }),
    ...(what === undefined ? {} : { what }),
    ...(Number.isInteger(days) && days > 0 && days < 1000
      ? { from: dayOf(new Date(now.getTime() - days * 24 * 60 * 60 * 1000)) }
      : {}),
  };
}
