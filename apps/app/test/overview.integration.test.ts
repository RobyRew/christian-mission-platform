/**
 * The numbers of the overview against the seeded database (src/panel/overview.ts): what waits for each member
 * of staff is counted as the list its row opens lists it, under the permission of that list, and no number
 * counts a row the person may not open. The staff are the seed's: a System Admin, the Director, the Treasurer
 * and the season's Coordinator, and a Coordinator of one region this file adds.
 */
import type { Actor } from '@platform/core/access/authorize';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import { listAdvances } from '@platform/season/finance/advances';
import { listReviewQueue, listReviewSeasons } from '@platform/season/finance/review';
import { listTasks } from '@platform/season/tasks/tasks';
import { listRequests } from '@platform/apply/portal/requests';
import { listTestimonials } from '@platform/showcase/testimonials';
import type { View } from '@platform/apply/staff/view';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { SEED_PEOPLE, SEED_REGIONS } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { readNeighbours, readTable } from '../src/components/applications/load.ts';
import { sees } from '../src/panel/nav.ts';
import {
  CONSENT_MISSING,
  type OverviewNumbers,
  readOverview,
  type SeasonCount,
  TO_DECIDE,
} from '../src/panel/overview.ts';
import { asStaff, asStaffHolding } from '../src/staff.ts';

const LONG_TIMEOUT = 180_000;
const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NAMES = ['Ana', 'Dan', 'Teo', 'Sam', 'Mara'] as const;

let database: MigratedDatabase;
let app: pg.Pool;
const staff = new Map<string, Actor>();

function idOf(name: string): string {
  const id = SEED_PEOPLE.find((person) => person.givenName === name)?.id;
  if (id === undefined) throw new Error(`The seed holds no ${name}`);
  return id;
}

function actorNamed(name: string): Actor {
  const actor = staff.get(name);
  if (actor === undefined) throw new Error(`${name} was not loaded`);
  return actor;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  const region = SEED_REGIONS[0]?.id;
  if (region === undefined) throw new Error('The seed holds no region');
  // Mara, a System Admin of the seed, becomes the Coordinator of one region and nothing else.
  await withClient(database.urls.admin, async (client) => {
    await client.query(
      `update role_assignment set revoked_at = now(), revoked_by = $2
        where person_id = $1 and revoked_at is null`,
      [idOf('Mara'), idOf('Ana')],
    );
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, region_id, granted_by, reason, active)
       values ($1, 'regional_coordinator', 'region', $2, $3, 'Example', true)`,
      [idOf('Mara'), region, idOf('Ana')],
    );
  });
  app = createPool(database.urls.app, 6);
  for (const name of NAMES) {
    const actor = await loadActor(app, idOf(name), { secondFactor: true });
    if (actor === undefined) throw new Error(`${name} of the seed is missing`);
    staff.set(name, actor);
  }
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

function overviewOf(actor: Actor): Promise<OverviewNumbers> {
  return readOverview(
    app,
    actor,
    (pattern, params = {}) => sees(actor, pattern, params),
    'example-request',
  );
}

/** The rows of a reading by season, which was asked and did not fail. */
function bySeason(reading: OverviewNumbers['toDecide']): SeasonCount[] {
  if (!Array.isArray(reading)) throw new Error(`The number was ${String(reading)}`);
  return reading;
}

describe('each number of the overview is the number of rows of the list its row opens', () => {
  test.each(NAMES)('for %s: applications to decide and minors without a consent', async (name) => {
    const actor = actorNamed(name);
    const numbers = await overviewOf(actor);
    const views: [OverviewNumbers['toDecide'], View][] = [
      [numbers.toDecide, TO_DECIDE],
      [numbers.consentMissing, CONSENT_MISSING],
    ];
    for (const [reading, view] of views) {
      if (!sees(actor, '/admin/applications', {})) {
        expect(reading).toBeUndefined();
        continue;
      }
      const counts = bySeason(reading);
      const table = await readTable(app, actor, {
        view: { ...view, season: SEASON },
        locale: 'en',
      });
      expect(counts.find((row) => row.season === SEASON)?.count ?? 0).toBe(table.total);
      expect(table.rows.every((row) => view.status.includes(row.status))).toBe(true);
    }
  });

  test.each(NAMES)('for %s: expenses, advances, requests, testimonials and tasks', async (name) => {
    const actor = actorNamed(name);
    const numbers = await overviewOf(actor);
    if (sees(actor, '/admin/money/review', {})) {
      const queued = await asStaffHolding(
        app,
        actor,
        'expenses.review',
        ['entered_by_treasurer'],
        async (client) => {
          let all = 0;
          for (const season of await listReviewSeasons(client)) {
            all += (await listReviewQueue(client, season.id, actor.person)).length;
          }
          return all;
        },
      );
      const counted = bySeason(numbers.expenses).reduce((sum, row) => sum + row.count, 0);
      expect(counted).toBe(queued);
    } else expect(numbers.expenses).toBeUndefined();

    if (sees(actor, '/admin/money/advances', {})) {
      const advances = await asStaff(app, actor, 'money.view', (client) =>
        listAdvances(client, SEASON),
      );
      const open = advances.filter((each) => each.confirmedAt === null && each.voidedAt === null);
      const counted = bySeason(numbers.advances).find((row) => row.season === SEASON)?.count ?? 0;
      expect(counted).toBe(open.length);
    } else expect(numbers.advances).toBeUndefined();

    if (sees(actor, '/admin/requests', {})) {
      const requests = await asStaff(app, actor, 'exports.people', listRequests);
      expect(numbers.requests).toMatchObject({
        count: requests.filter((each) => each.state === 'open').length,
      });
    } else expect(numbers.requests).toBeUndefined();

    if (sees(actor, '/admin/testimonials', {})) {
      const waiting = await asStaff(app, actor, 'testimonials.moderate', (client) =>
        listTestimonials(client, 'pending'),
      );
      expect(numbers.testimonials).toBe(waiting.length);
    } else expect(numbers.testimonials).toBeUndefined();

    if (sees(actor, '/admin/seasons/[season]/tasks', { season: SEASON })) {
      const tasks = await asStaff(app, actor, 'tasks.manage', (client) =>
        listTasks(client, { season: SEASON }, actor.person),
      );
      const counted = bySeason(numbers.tasks).find((row) => row.season === SEASON)?.count ?? 0;
      expect(counted).toBe(tasks.filter((task) => task.overdue).length);
    } else if (numbers.tasks !== undefined) expect(numbers.tasks).toEqual([]);
  });

  test('a Coordinator of one region counts the applications of that region alone', async () => {
    const ana = bySeason((await overviewOf(actorNamed('Ana'))).toDecide);
    const region = await overviewOf(actorNamed('Mara'));
    const inRegion = await withClient(database.urls.admin, async (client) =>
      Number(
        (
          await client.query<{ n: string }>(
            `select count(*)::text as n from application
              where season_id = $1 and region_id = $2 and status in ('submitted', 'in_review')`,
            [SEASON, SEED_REGIONS[0]?.id],
          )
        ).rows[0]?.n,
      ),
    );
    expect(bySeason(region.toDecide).reduce((sum, row) => sum + row.count, 0)).toBe(inRegion);
    expect(ana.reduce((sum, row) => sum + row.count, 0)).toBeGreaterThanOrEqual(inRegion);
    // What her roles do not open is not asked.
    for (const name of ['seasons', 'expenses', 'advances', 'requests', 'failedJobs'] as const) {
      expect(region[name], name).toBeUndefined();
    }
    if (region.current === undefined || region.current === null || region.current === 'failed') {
      throw new Error('The season in progress was not read');
    }
    const table = await readTable(app, actorNamed('Mara'), {
      view: { ...TO_DECIDE, status: [], season: SEASON },
      locale: 'en',
    });
    expect(region.current.applications?.sent).toBe(table.total);
  });
});

describe('the season in progress', () => {
  test('is the featured one, with its state, its next date and the applications in reach', async () => {
    const { current } = await overviewOf(actorNamed('Ana'));
    if (current === undefined || current === null || current === 'failed') {
      throw new Error('The season in progress was not read');
    }
    expect(current.id).toBe(SEASON);
    expect(current.state).toBe('registration_open');
    expect(current.next === null || current.next.day >= '2026').toBe(true);
    expect(current.applications?.accepted).toBeLessThanOrEqual(current.applications?.sent ?? 0);
  });
});

describe('the applications before and after one in its list (readNeighbours)', () => {
  const where = { requestId: 'example-request', page: 'applications.detail' };

  test('follow the order of the view, and none is outside the reader’s reach', async () => {
    const actor = actorNamed('Mara');
    const view: View = { ...TO_DECIDE, status: [], season: SEASON };
    const { rows } = await readTable(app, actor, { view, locale: 'en' });
    const ids = rows.map((row) => row.id);
    expect(ids.length).toBeGreaterThan(2);
    for (const [index, id] of ids.entries()) {
      expect(await readNeighbours(app, actor, { id, view, locale: 'en', where })).toEqual({
        previous: ids[index - 1] ?? null,
        next: ids[index + 1] ?? null,
        place: index + 1,
        total: ids.length,
      });
    }
  });

  test('are none for an application the view does not hold, or an id that is none', async () => {
    const actor = actorNamed('Ana');
    const accepted: View = { ...TO_DECIDE, status: ['accepted'] };
    const { rows } = await readTable(app, actor, { view: TO_DECIDE, locale: 'en' });
    const id = rows[0]?.id ?? '';
    expect(await readNeighbours(app, actor, { id, view: accepted, locale: 'en', where })).toBe(
      undefined,
    );
    expect(
      await readNeighbours(app, actor, { id: 'not-an-id', view: accepted, locale: 'en', where }),
    ).toBe(undefined);
  });
});
