/**
 * The filters of the inbox's list, read from its address and written back into it (docs/slices/P1-09.md,
 * ruling 25): `status`, `kind`, `assignee` (`me`, `none`, or a person of `inboxPeople`), `spam` (`yes`) and
 * `page`. A value that names nothing is read as absent, so that every address draws a list.
 */
import type { InboxFilter, Status } from '@platform/contact/inbox';
import type { ContactKind } from '@platform/contact/fields';
import { normalId } from '@platform/core/access/scopes';

import { withQuery } from '../staff/paths.ts';

import { INBOX_PATH } from './paths.ts';

/** The statuses, in the order the filter offers them. */
export const STATUSES: readonly Status[] = ['new', 'open', 'closed'];

/** The kinds of message, in the order the filter offers them. */
export const KINDS: readonly ContactKind[] = ['message', 'location'];

/** The messages assigned to the reader, and those assigned to nobody. */
export const ME = 'me';
export const NOBODY = 'none';

/** A page's number in the address: a whole number from 1, of at most seven digits. */
const PAGE = /^[1-9][0-9]{0,6}$/;

/** The filter the address names. `people` are the ids of the people a message may be assigned to. */
export function filterOf(url: URL, people: ReadonlySet<string>): InboxFilter {
  const value = (name: string): string => url.searchParams.get(name) ?? '';
  const filter: InboxFilter = {};
  const status = STATUSES.find((each) => each === value('status'));
  if (status !== undefined) filter.status = status;
  const kind = KINDS.find((each) => each === value('kind'));
  if (kind !== undefined) filter.kind = kind;
  const assignee = value('assignee');
  if (assignee === ME || assignee === NOBODY) {
    filter.assignee = assignee;
  } else {
    const person = normalId(assignee);
    if (person !== undefined && people.has(person)) filter.assignee = person;
  }
  if (value('spam') === 'yes') filter.spam = true;
  if (PAGE.test(value('page'))) filter.page = Number(value('page'));
  return filter;
}

/** Whether a filter narrows the list: any of the four; the page's number narrows nothing. */
export function isNarrowed(filter: InboxFilter): boolean {
  return (
    filter.status !== undefined ||
    filter.kind !== undefined ||
    filter.assignee !== undefined ||
    filter.spam === true
  );
}

/** The address of the list with the same filters at `page`; the first page has no number. */
export function pageAddress(url: URL, filter: InboxFilter, page: number): string {
  const parameters: Record<string, string> = {};
  if (filter.status !== undefined) parameters['status'] = filter.status;
  if (filter.kind !== undefined) parameters['kind'] = filter.kind;
  if (filter.assignee !== undefined) parameters['assignee'] = filter.assignee;
  if (filter.spam === true) parameters['spam'] = 'yes';
  if (page > 1) parameters['page'] = String(page);
  return withQuery(INBOX_PATH, url, parameters);
}
