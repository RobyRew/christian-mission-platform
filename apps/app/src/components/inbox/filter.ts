/**
 * What the list of the inbox shows (docs/slices/P1-23.md, section 10): its four chips, Everything, Yours, Closed and
 * Spam, and the page, read from the address and written back into it. A chip keeps the name its filter had in an address
 * saved before (`assignee=me`, `status=closed`, `spam=yes`; docs/slices/P1-09.md, ruling 25). A value that names nothing
 * is read as absent, so that every address draws a list.
 */
import type { InboxFilter, Status } from '@platform/contact/inbox';

import { FROM, FROM_TODAY, isFromToday } from '../today/from.ts';

/** The statuses a post may name. */
export const STATUSES: readonly Status[] = ['new', 'open', 'closed'];

/** The messages of the reader, and in a post those of nobody. */
export const ME = 'me';
export const NOBODY = 'none';

/** The chips, in their order. */
export const CHIPS = ['all', 'mine', 'closed', 'spam'] as const;
export type Chip = (typeof CHIPS)[number];

/** What each chip asks of the store, and says in the address. */
const ASKS: Readonly<Record<Chip, InboxFilter>> = {
  all: {},
  mine: { assignee: ME },
  closed: { status: 'closed' },
  spam: { spam: true },
};
const NAMES: Readonly<Record<Chip, Readonly<Record<string, string>>>> = {
  all: {},
  mine: { assignee: ME },
  closed: { status: 'closed' },
  spam: { spam: 'yes' },
};

/** The list the address names. */
export interface ListView {
  chip: Chip;
  /** From 1. */
  page: number;
}

/** A page's number in the address: a whole number from 1, of at most seven digits. */
const PAGE = /^[1-9][0-9]{0,6}$/;

/** The list an address names. */
export function viewOf(url: URL): ListView {
  const { searchParams } = url;
  const chip =
    CHIPS.filter((each) => each !== 'all').find((each) =>
      Object.entries(NAMES[each]).every(([name, value]) => searchParams.get(name) === value),
    ) ?? 'all';
  const page = searchParams.get('page') ?? '';
  return { chip, page: PAGE.test(page) ? Number(page) : 1 };
}

/** What the store is asked for a list. */
export function filterOf({ chip, page }: ListView): InboxFilter {
  return page === 1 ? { ...ASKS[chip] } : { ...ASKS[chip], page };
}

/** How the address says a list: `/messages` alone is Everything from its first page. */
export function viewParameters({ chip, page }: ListView): Record<string, string> {
  return page === 1 ? { ...NAMES[chip] } : { ...NAMES[chip], page: String(page) };
}

/** What the address of an open message keeps: the list it was opened from, which is Today's or one of these. */
export function keptOf(url: URL): Record<string, string> {
  return isFromToday(url) ? { [FROM]: FROM_TODAY } : viewParameters(viewOf(url));
}
