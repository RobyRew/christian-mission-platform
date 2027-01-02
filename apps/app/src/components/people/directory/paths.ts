/**
 * The addresses of All people (docs/slices/P1-23.md, section 4): the list at /everyone, and the three posts of its
 * ticked rows, each at an address of its own behind its own guard. The list's address holds the chip, the filters and
 * the page as they are, and the words of a search sealed (./find.ts).
 */
import { type EveryoneView, everyoneParams, everyoneViewOf } from '@platform/apply/people/everyone';
import type { Entry } from '@platform/apply/people/invite';
import { normalId } from '@platform/core/access/scopes';
import { LANGUAGE_PARAMETER } from '@platform/i18n';

import { languageOf, seasonCarried, withQuery } from '../../staff/paths.ts';
import { personPath } from '../paths.ts';

export const EVERYONE_PATH = '/everyone';
/** Where the search and the filters are posted: the address the list had, whose `GET` leads on to it. */
export const NARROW_PATH = '/admin/people';
export const INVITE_PATH = '/everyone/invite';
export const WRITE_PATH = '/everyone/write';
export const EXPORT_PATH = '/everyone/export';
export const EXPORT_FILE_PATH = '/everyone/export/file';

/** The parameter with the sealed words of a search. */
export const FIND = 'find';
/** The parameter with a row that is ticked, as its box posts it (`ITEM`). */
export const TICK = 'tick';
/** The field a box posts. */
export const ITEM = 'item';

/** What an address asks the list for. */
export interface Asked {
  view: EveryoneView;
  /** The sealed words, as the address had them. */
  find: string | undefined;
}

export function askedOf(url: URL): Asked {
  return {
    view: everyoneViewOf(url.searchParams),
    find: url.searchParams.get(FIND) ?? undefined,
  };
}

/** `path` for what is asked, with the season the frame carries and the language of `url` when it has one. */
export function everyoneAddress(
  url: URL,
  asked: Asked,
  extra: Readonly<Record<string, string | readonly string[]>> = {},
  path: string = EVERYONE_PATH,
): string {
  const params = everyoneParams(asked.view);
  if (asked.find !== undefined) params.set(FIND, asked.find);
  for (const [name, value] of Object.entries(extra)) {
    for (const each of typeof value === 'string' ? [value] : value) params.append(name, each);
  }
  const season = seasonCarried(url);
  if (season !== undefined) params.set('season', season);
  const language = languageOf(url);
  if (language !== undefined) params.set(LANGUAGE_PARAMETER, language);
  const text = params.toString();
  return text === '' ? path : `${path}?${text}`;
}

/** The parameter of a person's address with what their list was asked for, for the way back to it. */
const LIST = 'list';

/** The page of `person`, opened from the list as it is asked. */
export function personFrom(url: URL, asked: Asked, person: string): string {
  const params = everyoneParams(asked.view);
  if (asked.find !== undefined) params.set(FIND, asked.find);
  const list = params.toString();
  return withQuery(personPath(person), url, list === '' ? {} : { [LIST]: list });
}

/** The list a person was opened from; what the address says of it is read as the list reads its own. */
export function cameFrom(url: URL): string {
  const list = new URL(EVERYONE_PATH, url);
  list.search = url.searchParams.get(LIST) ?? '';
  return everyoneAddress(url, askedOf(list));
}

// ---------------------------------------------------------------------------------------------------------
// The ticked rows
// ---------------------------------------------------------------------------------------------------------

/** Before the id of an address of the news; the id of a person stands alone. */
const ADDRESS = 'mail:';

/** What the box of a row posts. */
export function itemOf(entry: Entry): string {
  return entry.kind === 'person' ? entry.id : `${ADDRESS}${entry.id}`;
}

/** The row a posted value stands for; undefined when it is out of form. */
export function entryOf(item: string): Entry | undefined {
  const address = item.startsWith(ADDRESS);
  const id = normalId(address ? item.slice(ADDRESS.length) : item);
  return id === undefined ? undefined : { kind: address ? 'address' : 'person', id };
}
