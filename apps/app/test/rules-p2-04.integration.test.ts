/**
 * Rules of P2-04 (docs/hardening.md, "The rules their builders named", "P2-04 — travel, contributions, the
 * T-shirt order") that live in the code of `app`: the guards of the routes of travel, contributions and the
 * T-shirt order (`src/routes.ts`) and the answers of the T-shirt file (`pages/admin/seasons/[season]/tshirts/
 * file.ts`). The seed gives Ana, a System Admin, and the season summer-camps-2027 with twelve accepted people.
 */
import type { Actor } from '@platform/core/access/authorize';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { loadContributionsPage } from '../src/components/trip/load.ts';
import { GET as tshirtFile } from '../src/pages/admin/seasons/[season]/tshirts/file.ts';
import { type Guard, routeOf } from '../src/routes.ts';

const LONG_TIMEOUT = 180_000;
const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NO_SEASON = '5eed0002-0000-4000-8000-0000000000ff';

let database: MigratedDatabase;
let app: pg.Pool;
let ana: Actor;
let accepted: number;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 4);
  const anaId = SEED_PEOPLE.find((person) => person.accountSub === 'user-ana')?.id;
  if (anaId === undefined) throw new Error('The seed holds no Ana');
  const loaded = await loadActor(app, anaId, { secondFactor: true });
  if (loaded === undefined) throw new Error('Ana of the seed is missing');
  ana = loaded;
  accepted = await withClient(database.urls.admin, async (client) =>
    Number(
      (
        await client.query<{ n: string }>(
          `select count(*)::text as n from application where season_id = $1 and status = 'accepted'`,
          [SEASON],
        )
      ).rows[0]?.n,
    ),
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

function guardOf(pattern: string, method: string): Guard | undefined {
  return (routeOf(pattern)?.methods as Record<string, Guard | undefined> | undefined)?.[method];
}

function permissionOf(pattern: string, method: string): Extract<Guard, { kind: 'permission' }> {
  const guard = guardOf(pattern, method);
  if (guard?.kind !== 'permission')
    throw new Error(`${pattern} ${method} holds no permission guard`);
  return guard;
}

describe('the guards of the routes of travel, contributions and the T-shirt order (routes.ts)', () => {
  test('/people/arrivals and the address it had ask applications.read held anywhere; only the first is posted to', () => {
    for (const [pattern, method] of [
      ['/people/arrivals', 'GET'],
      ['/people/arrivals', 'POST'],
      ['/admin/travel', 'GET'],
    ] as const) {
      const guard = permissionOf(pattern, method);
      expect([guard.permission, guard.anywhere], pattern).toEqual(['applications.read', true]);
    }
    expect(guardOf('/admin/travel', 'POST')).toBeUndefined();
  });

  test('/admin/contributions asks read_contribution to read and contributions.set to write, each held anywhere', () => {
    const read = permissionOf('/admin/contributions', 'GET');
    expect([read.permission, read.anywhere]).toEqual(['applications.read_contribution', true]);
    // Since docs/slices/P1-23.md they are read at an address of Money, and posted where they were.
    const view = permissionOf('/money/contributions', 'GET');
    expect([view.permission, view.anywhere]).toEqual(['applications.read_contribution', true]);
    expect(guardOf('/money/contributions', 'POST')).toBeUndefined();
    const write = permissionOf('/admin/contributions', 'POST');
    expect([write.permission, write.anywhere]).toEqual(['contributions.set', true]);
  });

  test('the T-shirt order and its file ask teams.read for the season the address names', () => {
    for (const pattern of [
      '/admin/seasons/[season]/tshirts',
      '/admin/seasons/[season]/tshirts/file',
    ]) {
      const guard = permissionOf(pattern, 'GET');
      expect(guard.permission).toBe('teams.read');
      expect(guard.anywhere).toBeUndefined();
      expect(guard.target({ season: SEASON })).toEqual({ season: SEASON });
      expect(guard.target({})).toBeUndefined();
      expect(guard.target({ season: 'not-an-id' })).toBeUndefined();
      expect(guardOf(pattern, 'POST')).toBeUndefined();
    }
  });

  test('/travel and /travel/[season] ask a session', () => {
    expect(guardOf('/travel', 'GET')).toEqual({ kind: 'session' });
    expect(guardOf('/travel/[season]', 'GET')).toEqual({ kind: 'session' });
    expect(guardOf('/travel/[season]', 'POST')).toEqual({ kind: 'session' });
  });
});

describe('the T-shirt file answers by its format and its season (tshirts/file.ts)', () => {
  async function get(season: string, query = ''): Promise<Response> {
    const locals = {
      access: { actor: ana },
      services: () => ({ pool: app }),
      requestId: 'example-request',
    };
    return tshirtFile({
      params: { season },
      url: new URL(`https://example.org/admin/seasons/${season}/tshirts/file${query}`),
      request: new Request('https://example.org/'),
      cookies: { get: () => undefined },
      locals,
    } as unknown as Parameters<typeof tshirtFile>[0]);
  }

  test('a format other than xlsx or csv answers 400', async () => {
    for (const query of ['?format=pdf', '?format=', '?format=XLSX', '?format=csv%20']) {
      const answer = await get(SEASON, query);
      expect(answer.status).toBe(400);
      expect(answer.headers.get('Content-Disposition')).toBeNull();
    }
  });

  test('a season that is not there, or an address that is no id, answers 404', async () => {
    expect((await get(NO_SEASON)).status).toBe(404);
    expect((await get(NO_SEASON, '?format=csv')).status).toBe(404);
    expect((await get('not-an-id')).status).toBe(404);
  });

  test('xlsx is the default and csv is asked for; each is an attachment of the season, with the order in it', async () => {
    const sheet = await get(SEASON);
    expect(sheet.status).toBe(200);
    expect(sheet.headers.get('Content-Type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(sheet.headers.get('Content-Disposition')).toBe(
      'attachment; filename="tshirts-summer-camps-2027.xlsx"',
    );
    expect(sheet.headers.get('Cache-Control')).toBe('no-store');
    // A workbook is a zip: it starts with the bytes PK.
    expect(
      Buffer.from(await sheet.arrayBuffer())
        .subarray(0, 2)
        .toString('latin1'),
    ).toBe('PK');

    const csv = await get(SEASON, '?format=csv');
    expect(csv.status).toBe(200);
    expect(csv.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(csv.headers.get('Content-Disposition')).toBe(
      'attachment; filename="tshirts-summer-camps-2027.csv"',
    );
    const text = await csv.text();
    // The totals row of the adults ends with the number of accepted people.
    const total = text
      .split('\r\n')
      .map((line) => line.split(','))
      .find((cells) => cells[0] === 'Total' && cells[4] !== '' && cells.length === 5);
    expect(total?.[4]).toBe(String(accepted));
  });
});

describe('what the page of contributions opens on, and what its figures count (components/trip/load.ts)', () => {
  test('opens on those still to pay when the address says nothing of the state, and says so', async () => {
    const page = await loadContributionsPage(app, ana, SEASON, {}, true);
    expect(page.state).toBe('pending');
    expect(page.rows.length).toBeGreaterThan(0);
    expect(page.rows.every((row) => row.state === 'pending')).toBe(true);
    expect(page.rows).toHaveLength(page.figures.counts.pending);
    expect(page.all.length).toBeGreaterThan(page.rows.length);
  });

  test('keeps the state asked, and everyone where the address asks for everyone', async () => {
    const paid = await loadContributionsPage(app, ana, SEASON, { state: 'paid' }, true);
    expect([paid.state, paid.rows.every((row) => row.state === 'paid')]).toEqual(['paid', true]);
    const everyone = await loadContributionsPage(app, ana, SEASON, {}, false);
    expect(everyone.state).toBeUndefined();
    expect(everyone.rows).toHaveLength(everyone.all.length);
  });

  test('its counts and its sums are those of the region asked, whatever the state', async () => {
    const whole = await loadContributionsPage(app, ana, SEASON, {});
    const counted: number[] = [];
    for (const region of whole.regions) {
      const page = await loadContributionsPage(app, ana, SEASON, {
        region: region.id,
        state: 'paid',
      });
      const everyone = await loadContributionsPage(app, ana, SEASON, { region: region.id });
      const total = Object.values(page.figures.counts).reduce((sum, count) => sum + count, 0);
      expect(total).toBe(everyone.rows.length);
      expect(page.figures).toEqual(everyone.figures);
      counted.push(total);
    }
    // More than one region has people, so that a count of one of them is not the whole season's.
    expect(counted.filter((count) => count > 0).length).toBeGreaterThan(1);
    expect(Math.max(...counted)).toBeLessThan(whole.all.length);
  });
});
