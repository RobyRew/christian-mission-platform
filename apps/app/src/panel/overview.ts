/**
 * The numbers of the control panel's overview (docs/slices/P1-18.md, decision 10): where the database
 * already has one, how many seasons are in each state, how many messages of the inbox are new, how many
 * pages have a draft and how many resources are not published. Each is read in a transaction of its own
 * under the person's own context, with the permission of the route its tile opens, as that route reads
 * (`asStaff`, and `asStaffHolding` for the inbox, whose guard holds `addressed_to_actor`): the database
 * counts only the rows the person may read. A number whose page the person does not see is not asked; one
 * that fails is told as not read, and the others are drawn all the same.
 *
 * Counting reads no row's content, so no read is recorded (the inbox's list records its own reads).
 */
import type { Actor } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import { isSeasonState, SEASON_STATES, type SeasonState } from '@platform/core/season/states';
import type pg from 'pg';

import { asStaff, asStaffHolding } from '../staff.ts';

const log = createLogger({ service: 'app' });

/** Anything that runs a statement: a client of a transaction. */
interface Queryable {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: unknown[] }>;
}

/** How many seasons are in one state. */
export interface StateCount {
  state: SeasonState;
  count: number;
}

/** The seasons the context reads, counted by state, in the order of the states; a state with none left out. */
export async function seasonsByState(client: Queryable): Promise<StateCount[]> {
  const result = await client.query(
    'select state, count(*)::integer as count from season group by state',
  );
  const counts = new Map<SeasonState, number>();
  for (const row of result.rows as { state: unknown; count: unknown }[]) {
    if (isSeasonState(row.state) && typeof row.count === 'number') counts.set(row.state, row.count);
  }
  return SEASON_STATES.flatMap((state) => {
    const count = counts.get(state);
    return count === undefined ? [] : [{ state, count }];
  });
}

/** The number a statement of one `count` column gives. */
async function countOf(client: Queryable, text: string, values: readonly unknown[] = []) {
  const result = await client.query(text, values);
  const [row] = result.rows as { count?: unknown }[];
  return typeof row?.count === 'number' ? row.count : 0;
}

/** The messages of the inbox the context reads that are new and not marked spam. */
export function newMessages(client: Queryable): Promise<number> {
  return countOf(
    client,
    'select count(*)::integer as count from contact_message where status = $1 and spam_at is null',
    ['new'],
  );
}

/** The pages of the public site that have a draft, which is not yet what the site shows. */
export function pageDrafts(client: Queryable): Promise<number> {
  return countOf(
    client,
    'select count(distinct page_id)::integer as count from page_revision where status = $1',
    ['draft'],
  );
}

/** The resources that are not published. */
export function unpublishedResources(client: Queryable): Promise<number> {
  return countOf(
    client,
    'select count(*)::integer as count from resource where published_at is null',
  );
}

/** A number of the overview: its value, `failed` when it could not be read, nothing when not asked. */
export type Reading<T> = T | 'failed' | undefined;

export interface OverviewNumbers {
  seasons: Reading<StateCount[]>;
  newMessages: Reading<number>;
  pageDrafts: Reading<number>;
  unpublishedResources: Reading<number>;
}

/** Which pages the person sees, by their pattern in the manifest (src/panel/nav.ts, `sees`). */
export type Sees = (pattern: string) => boolean;

/** Runs one reading when `asked`, and tells a failure as `failed`, logged by its name. */
async function reading<T>(
  asked: boolean,
  name: string,
  requestId: string,
  read: () => Promise<T>,
): Promise<Reading<T>> {
  if (!asked) return undefined;
  try {
    return await read();
  } catch (error) {
    log.warn('overview number not read', {
      requestId,
      number: name,
      error: error instanceof Error ? error.name : 'unknown',
    });
    return 'failed';
  }
}

/** The numbers of the overview for `actor`: each one whose page `sees` lets the person open. */
export async function readOverview(
  pool: pg.Pool,
  actor: Actor,
  sees: Sees,
  requestId: string,
): Promise<OverviewNumbers> {
  const content = sees('/admin/pages');
  const [seasons, messages, drafts, resources] = await Promise.all([
    reading(sees('/admin/seasons'), 'seasons', requestId, () =>
      asStaff(pool, actor, 'seasons.manage', seasonsByState),
    ),
    reading(sees('/admin/inbox'), 'newMessages', requestId, () =>
      asStaffHolding(pool, actor, 'inbox.manage', ['addressed_to_actor'], newMessages),
    ),
    reading(content, 'pageDrafts', requestId, () =>
      asStaff(pool, actor, 'content.manage', pageDrafts),
    ),
    reading(sees('/admin/resources'), 'unpublishedResources', requestId, () =>
      asStaff(pool, actor, 'content.manage', unpublishedResources),
    ),
  ]);
  return {
    seasons,
    newMessages: messages,
    pageDrafts: drafts,
    unpublishedResources: resources,
  };
}
