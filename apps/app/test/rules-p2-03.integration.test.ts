/**
 * Rules of P2-03 (docs/hardening.md, "P2-03 — teams and the assignment board") that live in the code of `app`:
 * the status of each refusal code, the route guards of the teams' pages, the board's save and the name of a
 * waiting team role. The seed gives the featured season (its teams open, Example Village North with a
 * waiting Team Leader, four accepted people in no team). Every person is invented.
 */
import { ORGANISATION } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { createPool, withClient } from '@platform/db/client';
import { withContext } from '@platform/db/context';
import { TeamError, type TeamErrorCode } from '@platform/season/teams/errors';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { announceActive, waitingRoles } from '../src/activation.ts';
import { performBoardAction } from '../src/components/teams/actions.ts';
import { refusalOf } from '../src/components/teams/refusal.ts';
import { type Guard, routeOf } from '../src/routes.ts';
import { loadSettings } from '../src/settings.ts';

const LONG_TIMEOUT = 90_000;
const SEASON = '5eed0002-0000-4000-8000-000000000001';
const SEASON_NAME = 'Summer Camps 2027';
const SEASON_NAME_RO = 'Tabere de vară 2027';
const NADIA = '5eed0203-0001-4000-8000-000000000001';

let database: MigratedDatabase;
let app: pg.Pool;
let actor: string;
let hill: string;
let unplaced: string[] = [];

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    const [row] = (await client.query(text, values)).rows as { value: T }[];
    if (row === undefined) throw new Error('The statement the test relies on returned no row');
    return row.value;
  });
}

function unplacedPerson(index: number): string {
  const person = unplaced[index];
  if (person === undefined) throw new Error('The seed gives too few accepted people in no team');
  return person;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 4);
  actor = await adminValue<string>(
    `insert into person (given_name, family_name, source) values ('Ilie', 'Example', 'staff')
     returning id::text as value`,
  );
  hill = await adminValue<string>(
    `select id::text as value from team where season_id = $1 and name = 'Example Hill'`,
    [SEASON],
  );
  unplaced = await withClient(database.urls.admin, async (client) =>
    (
      (
        await client.query(
          `select a.person_id::text as person from application a
            where a.season_id = $1 and a.status = 'accepted'
              and not exists (select from team_member m where m.season_id = a.season_id
                               and m.person_id = a.person_id)
            order by a.person_id`,
          [SEASON],
        )
      ).rows as { person: string }[]
    ).map((row) => row.person),
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('refusal codes map to a status (refusal.ts)', () => {
  const where = { requestId: 'test', page: 'teams' };
  const expected: [TeamErrorCode, number][] = [
    ['not_found', 404],
    ['invalid', 422],
    ['stale', 409],
    ['taken', 409],
    ['not_candidate', 409],
    ['self', 409],
    ['archived', 409],
    ['in_use', 409],
    ['known', 409],
  ];

  test.each(expected)('%s is answered %i, with the fields at fault', (code, status) => {
    const refusal = refusalOf(new TeamError(code, ['name']), where);
    expect(refusal).toEqual({ kind: 'refused', code, fields: ['name'], status });
    expect(refusalOf(new TeamError(code), where)).toMatchObject({ fields: [], status });
  });
});

describe('the route guards of the teams (routes.ts)', () => {
  const guardOf = (pattern: string, method: string): Guard | undefined =>
    (routeOf(pattern)?.methods as Record<string, Guard | undefined> | undefined)?.[method];
  const season = '5eed0002-0000-4000-8000-000000000001';

  test.each([
    ['/admin/seasons/[season]/teams', 'GET', 'teams.read'],
    ['/admin/seasons/[season]/teams', 'POST', 'teams.manage'],
    ['/admin/seasons/[season]/teams/board', 'GET', 'teams.manage'],
    ['/admin/seasons/[season]/teams/board', 'POST', 'teams.manage'],
    ['/admin/seasons/[season]/teams/[team]', 'GET', 'teams.read'],
    ['/admin/seasons/[season]/teams/[team]', 'POST', 'teams.manage'],
  ])('%s %s asks %s for the season the address names', (pattern, method, permission) => {
    const guard = guardOf(pattern, method);
    if (guard?.kind !== 'permission') throw new Error(`${pattern} ${method} holds no permission`);
    expect(guard.permission).toBe(permission);
    expect(guard.anywhere === true).toBe(false);
    expect(guard.target({ season, team: hill })).toEqual({ season });
    expect(guard.target({ season: 'not-an-id' })).toBeUndefined();
    expect(guard.target({})).toBeUndefined();
  });

  test('the locations ask teams.manage in any place, for both methods', () => {
    for (const method of ['GET', 'POST']) {
      const guard = guardOf('/admin/locations', method);
      if (guard?.kind !== 'permission') throw new Error(`/admin/locations ${method} holds none`);
      expect(guard.permission).toBe('teams.manage');
      expect(guard.anywhere).toBe(true);
      expect(guard.target({})).toEqual(ORGANISATION);
    }
  });

  test("a member's own team page is behind the session alone", () => {
    expect(guardOf('/portal/team', 'GET')?.kind).toBe('session');
    expect(guardOf('/portal/team', 'POST')).toBeUndefined();
  });
});

describe("the board's save (performBoardAction)", () => {
  const manage = {
    actor: {
      person: '',
      purpose: 'teams.manage',
      permissions: [] as string[],
      regions: [] as string[],
      seasons: [SEASON],
      teams: [] as string[],
    },
  };
  const save = (form: Record<string, string>): Promise<string> =>
    withContext(app, { actor: { ...manage.actor, person: actor } }, (client) =>
      performBoardAction(client, { season: SEASON, form: new URLSearchParams(form) }),
    );
  const levelOf = (person: string): Promise<number | null> =>
    adminValue<number | null>(
      'select experience_level::integer as value from person where id = $1',
      [person],
    );

  test('a level is written only when it differs from the one the form was drawn with', async () => {
    const same = unplacedPerson(0);
    await save({
      action: 'save',
      person: same,
      team: hill,
      function: 'helper',
      level: '2',
      levelWas: '2',
    });
    expect(await levelOf(same)).toBeNull();
    const other = unplacedPerson(1);
    await save({
      action: 'save',
      person: other,
      team: hill,
      function: 'helper',
      level: '2',
      levelWas: '',
    });
    expect(await levelOf(other)).toBe(2);
    // Both were placed: the function and the team were saved either way.
    const placed = await adminValue<number>(
      'select count(*)::integer as value from team_member where team_id = $1 and person_id = any ($2::uuid[])',
      [hill, [same, other]],
    );
    expect(placed).toBe(2);
  });

  test('a save with no team takes the member out', async () => {
    const person = unplacedPerson(2);
    await save({ action: 'save', person, team: hill, function: 'helper' });
    const member = await adminValue<string>(
      'select id::text as value from team_member where person_id = $1 and season_id = $2',
      [person, SEASON],
    );
    expect(await save({ action: 'save', person: unplacedPerson(3), team: '', member: '' })).toBe(
      'save',
    );
    expect(await save({ action: 'save', person, team: '', member })).toBe('save');
    const left = await adminValue<number>(
      'select count(*)::integer as value from team_member where person_id = $1 and season_id = $2',
      [person, SEASON],
    );
    expect(left).toBe(0);
  });
});

describe('the name of a waiting team role (activation.ts)', () => {
  test("the second-factor page names the team of a waiting Team Leader by the team's name", async () => {
    const roles = await waitingRoles(app, NADIA);
    expect(roles.map((role) => [role.role, role.scope])).toEqual([
      [
        'team_leader',
        {
          type: 'team',
          name: { en: 'Example Village North' },
          season: expect.objectContaining({ en: SEASON_NAME }) as unknown,
        },
      ],
    ]);
  });

  test('the email of an active team role names the season, and never the team or its village', async () => {
    const roles = await waitingRoles(app, NADIA);
    const settings = loadSettings({
      APP_ORIGIN: 'https://app.example.org',
      APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
      IDP_ENDPOINT: 'https://id.example.org',
      IDP_APP_ID: 'example-app-id',
      IDP_APP_SECRET: 'example-app-secret-0001',
      IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
      IDP_READER_APP_ID: 'example-reader-id',
      IDP_READER_APP_SECRET: 'example-reader-secret-0001',
      WEB_ORIGIN: 'https://example.org',
      DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
      ORG_NAME: 'Example Mission',
    });
    const queued = await announceActive({
      pool: app,
      person: NADIA,
      roles,
      recipient: 'nadia.example@example.org',
      queuedBy: 'person',
      settings,
      logger: createLogger({ service: 'app', write: () => undefined }),
    });
    expect(queued).toBe(1);
    const text = await adminValue<string>(
      `select concat_ws(' ', subject, body_text, body_html) as value from email_outbox
        where kind = 'role.active'`,
    );
    expect(text).toContain(SEASON_NAME_RO);
    expect(text).not.toContain('Example Village');
  });

  test('a role of a team that is closed to its person is named nowhere', async () => {
    // The opening is taken away behind the functions that would take the role back with it.
    await adminValue(`delete from team_opening where season_id = $1 returning 1 as value`, [
      SEASON,
    ]);
    expect(await waitingRoles(app, NADIA)).toEqual([]);
  });
});
