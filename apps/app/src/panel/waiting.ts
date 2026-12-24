/**
 * How many things wait for a person (docs/slices/P1-22.md, sections 2 and 3.3): the number beside Today, and the
 * number of each season in the list of the season button.
 *
 * It counts what the person can act on, by the statements of ./overview.ts, each in a transaction of its own with
 * the permission of the page its row opens. An application, an expense, a message, a request, a task past its day, a
 * testimonial, a page with a draft and a material not published are one each. What stands on Today in one row for all
 * of its kind, parents who have not agreed, cash not confirmed, failed work of the server, is one thing to do.
 * Applications to answer are counted for whoever may decide them, and for nobody else.
 *
 * Counting reads no row's content, so no read is recorded. A number that is not whole is not said: when one reading
 * fails there is none.
 */
import type { PermissionKey } from '@platform/core/access/catalogue';
import { type Actor, authorize } from '@platform/core/access/authorize';
import type pg from 'pg';

import { failure } from '../components/staff/refusal.ts';
import { asStaff, asStaffHolding } from '../staff.ts';
import { sees } from './nav.ts';
import {
  advancesToConfirm,
  applicationsOf,
  CONSENT_MISSING,
  expensesToReview,
  failedJobs,
  newMessages,
  openRequests,
  overdueTasks,
  pageDrafts,
  pendingTestimonials,
  SEASON_TASKS,
  type SeasonCount,
  TO_DECIDE,
  unpublishedResources,
} from './overview.ts';

/** What waits: in each season by its id, and in the organisation. */
export interface Waits {
  seasons: ReadonlyMap<string, number>;
  organisation: number;
}

/** What one reading gives: rows of seasons, or a number of the organisation's. */
type Counted = readonly SeasonCount[] | number;

/** One row for a whole kind: a season has something of it, or not. */
const asOne = (rows: readonly SeasonCount[]): SeasonCount[] =>
  rows.map((row) => ({ ...row, count: Math.min(row.count, 1) }));

/** The readings the person's roles ask for. */
function readingsOf(pool: pg.Pool, actor: Actor): (() => Promise<Counted>)[] {
  const opens = (pattern: string, params = {}): boolean => sees(actor, pattern, params);
  const readings: (() => Promise<Counted>)[] = [];
  const add = (asked: boolean, read: () => Promise<Counted>): void => {
    if (asked) readings.push(read);
  };
  const by =
    (permission: PermissionKey, work: (client: pg.PoolClient) => Promise<Counted>) =>
    (): Promise<Counted> =>
      asStaff(pool, actor, permission, work);

  add(
    opens('/admin/applications'),
    by('applications.read', async (client) => [
      ...(await applicationsOf(client, TO_DECIDE)).filter(
        ({ season }) => authorize(actor, 'applications.decide', { season }).allowed,
      ),
      ...asOne(await applicationsOf(client, CONSENT_MISSING)),
    ]),
  );
  add(opens('/admin/money/review'), () =>
    asStaffHolding(pool, actor, 'expenses.review', ['entered_by_treasurer'], (client) =>
      expensesToReview(client, actor.person),
    ),
  );
  add(
    opens('/admin/money/advances'),
    by('money.view', async (client) => asOne(await advancesToConfirm(client))),
  );
  add(
    opens(SEASON_TASKS),
    by('tasks.manage', async (client) =>
      (await overdueTasks(client)).filter(({ season }) => opens(SEASON_TASKS, { season })),
    ),
  );
  add(opens('/admin/inbox'), () =>
    asStaffHolding(pool, actor, 'inbox.manage', ['addressed_to_actor'], newMessages),
  );
  add(
    opens('/admin/requests'),
    by('exports.people', async (client) => (await openRequests(client)).count),
  );
  add(opens('/admin/testimonials'), by('testimonials.moderate', pendingTestimonials));
  add(
    opens('/admin/pages'),
    by(
      'content.manage',
      async (client) => (await pageDrafts(client)) + (await unpublishedResources(client)),
    ),
  );
  add(
    opens('/admin/system'),
    by('system.manage', async (client) => Math.min(await failedJobs(client), 1)),
  );
  return readings;
}

/** How many readings run at once: a page of the panel leaves connections to the others. */
const LANES = 3;

/** What waits for `actor`; nothing when one of the numbers could not be read. */
export async function readWaits(
  pool: pg.Pool | undefined,
  actor: Actor,
  requestId: string,
): Promise<Waits | undefined> {
  if (pool === undefined) return undefined;
  const left = readingsOf(pool, actor);
  const seasons = new Map<string, number>();
  let organisation = 0;
  const lane = async (): Promise<void> => {
    for (let read = left.shift(); read !== undefined; read = left.shift()) {
      const counted = await read();
      if (typeof counted === 'number') organisation += counted;
      else for (const { season, count } of counted) add(season, count);
    }
  };
  const add = (season: string, count: number): void => {
    seasons.set(season, (seasons.get(season) ?? 0) + count);
  };
  try {
    await Promise.all(Array.from({ length: LANES }, lane));
  } catch (error) {
    failure(error, 'what waits not counted', { requestId, page: 'panel.waiting' });
    return undefined;
  }
  return { seasons, organisation };
}

/** The number beside Today: what waits in the season of the frame and in the organisation. */
export function waitsToday(waits: Waits | undefined, season: string | undefined): number {
  if (waits === undefined) return 0;
  return waits.organisation + (season === undefined ? 0 : (waits.seasons.get(season) ?? 0));
}
