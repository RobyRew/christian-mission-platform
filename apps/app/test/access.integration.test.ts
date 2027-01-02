/**
 * Access against the seeded database (docs/slices/P1-23.md, section 5), from its sources: whom the field of "Give
 * access" finds, for whoever reads everybody and for whoever gives the roles of one season; to whom a grant goes that
 * names somebody by their id; what the sheet's answers are read as; and which leaders are listed (docs/slices/P1-24.md,
 * 2.3). Who may ask at all is the guard's (routes.test.ts, route-matrix.test.ts). Every name is invented.
 */
import type { APIContext } from 'astro';
import type { Actor } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import { delegate } from '@platform/db/delegations';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { SEED_CONTACTS, SEED_PEOPLE, SEED_REGIONS } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import type { Answer } from '../src/components/panel/complete-shape.ts';
import { loadRole } from '../src/components/role-definitions/definitions.ts';
import { act, type ActionDone } from '../src/components/roles/actions.ts';
import { loadScreen } from '../src/components/roles/load.ts';
import type { Screen } from '../src/components/roles/paths.ts';
import { type Posted, refusalOf } from '../src/components/roles/refusal.ts';
import type { FoundAccount } from '../src/factors.ts';
import { POST as find } from '../src/pages/admin/complete/access.ts';
import { loadSettings } from '../src/settings.ts';
import { whileSecret } from './support/secret.ts';

const LONG_TIMEOUT = 180_000;
const THIS_SEASON = '5eed0002-0000-4000-8000-000000000001';
/** The season of before, which the coordinator of the seed does not reach. */
const ELSEWHERE = '5eed0002-0000-4000-8000-000000000002';
const REGION = SEED_REGIONS[0]?.id ?? '';

let database: MigratedDatabase;
let app: pg.Pool;
const staff = new Map<string, Actor>();

const owner = <T>(work: (client: pg.Client) => Promise<T>): Promise<T> =>
  withClient(database.urls.admin, work);

function idOf(name: string): string {
  const found = SEED_PEOPLE.find((person) => person.givenName === name);
  if (found === undefined) throw new Error(`The seed has no ${name}`);
  return found.id;
}
const addressOf = (name: string): string =>
  SEED_CONTACTS.find((each) => each.personId === idOf(name))?.email ?? '';

function actorNamed(name: string): Actor {
  const actor = staff.get(name);
  if (actor === undefined) throw new Error(`${name} was not loaded`);
  return actor;
}

/** The invented person `name` holds `role` over the whole organisation. */
async function madeStaff(name: string, role: string): Promise<void> {
  const id = await owner(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ($1, 'Exemplu', 'staff') returning id::text`,
      [name],
    );
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, granted_by, reason, active)
       values ($1, $2, 'org', $3, 'Example', true)`,
      [rows[0]?.id, role, idOf('Ana')],
    );
    return rows[0]?.id ?? '';
  });
  const actor = await loadActor(app, id, { secondFactor: true });
  if (actor === undefined) throw new Error(`${name} is no actor`);
  staff.set(name, actor);
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 4);
  for (const name of ['Ana', 'Dan', 'Sam']) {
    const actor = await loadActor(app, idOf(name), { secondFactor: true });
    if (actor !== undefined) staff.set(name, actor);
  }
  // Roles made in the editor: one gives roles and reads nobody, one edits roles and gives none, one is held everywhere.
  await owner(async (client) => {
    await client.query('begin');
    await client.query(
      `insert into role (key, name, system, automatic, staff) values ('gives_only', 'Gives only', false, false, true), ('edits_only', 'Edits only', false, false, true),
              ('anywhere', 'Anywhere', false, false, true)`,
    );
    await client.query(
      `insert into role_scope (role, scope_type) values ('gives_only', 'org'), ('edits_only', 'org'), ('anywhere', 'org'), ('anywhere', 'season'), ('anywhere', 'region')`,
    );
    await client.query(
      `insert into role_permission (role, permission) values ('gives_only', 'roles.assign'), ('edits_only', 'roles.define'), ('anywhere', 'tasks.manage')`,
    );
    await client.query('commit');
  });
  await madeStaff('Corina', 'coordinator');
  await madeStaff('Gelu', 'gives_only');
  await madeStaff('Rodica', 'edits_only');
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

/** What the field finds for `name`, as it asks. */
async function found(name: string, words: string, season?: string): Promise<Answer[]> {
  const query = season === undefined ? '' : `?season=${season}`;
  const url = new URL(`https://app.example.org/admin/complete/access${query}`);
  const actor = actorNamed(name);
  const body = new URLSearchParams({ words }).toString();
  const answer = await find({
    url,
    request: new Request(url, {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(body.length),
      },
    }),
    cookies: { get: () => undefined },
    locals: {
      requestId: 'example-request',
      access: { session: { sub: 'example' }, person: actor.person, actor, decision: undefined },
      services: () => ({ pool: app }),
    },
  } as unknown as APIContext);
  expect(answer.status).toBe(200);
  expect(answer.headers.get('cache-control')).toBe('no-store');
  return ((await answer.json()) as { answers: Answer[] }).answers;
}
const namesOf = async (...asked: Parameters<typeof found>): Promise<string[]> =>
  (await found(...asked)).map((each) => each.name);

describe('whom the field of "Give access" finds', () => {
  test('is everybody, by name and years, for whoever reads everybody', async () => {
    const [sofia] = await found('Ana', 'sofia');
    expect(sofia).toMatchObject({ value: idOf('Sofía'), name: 'Sofía Example', initials: 'SE' });
    expect(await namesOf('Dan', 'mara')).toEqual(['Mara Example']);
    expect(JSON.stringify(await found('Ana', 'example'))).not.toMatch(/7700900|@|tel:|mailto:/);
  });

  test('is never the one who asks, nor somebody suspended', async () => {
    expect(await namesOf('Ana', 'ana')).not.toContain('Ana Example');
    expect(await namesOf('Dan', 'ana example')).toContain('Ana Example');
    await owner(async (client) => {
      await client.query(
        `insert into person (given_name, family_name, source) values ('Sela', 'Exemplu', 'staff')`,
      );
    });
    expect(await namesOf('Ana', 'sela')).toEqual(['Sela Exemplu']);
    await owner(async (client) => {
      await client.query('begin');
      await client.query(
        `select set_config('platform.at', now()::text, true), set_config('platform.person', $1, true),
                set_config('platform.permissions', 'system.manage', true)`,
        [idOf('Ana')],
      );
      await client.query(
        `update person set suspended_at = now(), suspended_by = $1 where given_name = 'Sela'`,
        [idOf('Ana')],
      );
      await client.query('commit');
    });
    expect(await namesOf('Ana', 'sela')).toEqual([]);
  });

  test('is nobody suspended either for whoever gives the roles of one season', async () => {
    const setTo = (value: 'now()' | 'null', by: string | null) =>
      owner(async (client) => {
        await client.query('begin');
        await client.query(
          `select set_config('platform.at', now()::text, true), set_config('platform.person', $1, true),
                  set_config('platform.permissions', 'system.manage', true)`,
          [idOf('Ana')],
        );
        await client.query(
          `update person set suspended_at = ${value}, suspended_by = $2 where id = $1`,
          [idOf('Sofía'), by],
        );
        await client.query('commit');
      });
    await setTo('now()', idOf('Ana'));
    try {
      expect(await namesOf('Sam', 'sofia')).toEqual([]);
    } finally {
      await setTo('null', null);
    }
    expect(await namesOf('Sam', 'sofia')).toEqual(['Sofía Example']);
  });

  test('is the season’s own people for whoever gives the roles of one season, whatever season the address names', async () => {
    expect(await namesOf('Sam', 'sofia')).toEqual(['Sofía Example']);
    // Of the staff and of the other season nobody is found, and nothing says that they are there.
    expect(await namesOf('Sam', 'dan')).toEqual([]);
    // The address of a season out of reach is answered of their own.
    expect(await namesOf('Sam', 'sofia', ELSEWHERE)).toEqual(['Sofía Example']);
  });

  test('is nobody for whoever gives roles and may not read people', async () => {
    expect(await namesOf('Gelu', 'example')).toEqual([]);
  });

  test('says no team and no village, whether the teams are out or a secret', async () => {
    const out = [await found('Ana', 'nadia'), await found('Sam', 'nadia')];
    const secret = await whileSecret(database.urls.admin, async () => [
      await found('Ana', 'nadia'),
      await found('Sam', 'nadia'),
    ]);
    expect(out.every((answers) => answers.length > 0)).toBe(true);
    expect(secret).toEqual(out);
    expect(JSON.stringify(out)).not.toContain('Village');
  });
});

// ---- A grant ----

const ORG: Screen = { kind: 'org' };
const SEASON: Screen = { kind: 'season', season: THIS_SEASON };
const settings = loadSettings({
  APP_ORIGIN: 'https://app.example.org',
  WEB_ORIGIN: 'https://www.example.org',
  ORG_NAME: 'Example Mission',
  APP_SESSION_SECRET: 'an-invented-session-secret-of-the-access-test',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'access-test',
  IDP_APP_SECRET: 'an-invented-application-secret',
  IDP_WEBHOOK_SIGNING_KEY: 'access-test-signing-key',
  IDP_READER_APP_ID: 'access-test-reader',
  IDP_READER_APP_SECRET: 'an-invented-reader-secret',
  DATABASE_APP_URL: 'postgresql://app@127.0.0.1/access_test',
});

/** The accounts of the sign-in service, by address; an address that is not here has none. */
const accounts = new Map<string, FoundAccount>();
const asked: string[] = [];

const give = (
  name: string,
  screen: Screen,
  fields: Readonly<Record<string, string>>,
): Promise<ActionDone> => send(name, screen, { action: 'grant' }, fields);

function send(
  name: string,
  screen: Screen,
  posted: Posted,
  fields: Readonly<Record<string, string>> = {},
): Promise<ActionDone> {
  return act(new URLSearchParams({ ...posted, ...fields }), posted, {
    screen,
    actor: actorNamed(name),
    pool: app,
    settings,
    log: createLogger({ service: 'app', write: () => undefined }),
    findAccount: (email) => {
      asked.push(email);
      return Promise.resolve(accounts.get(email) ?? null);
    },
    takeToken: () => ({ allowed: true, retryAfterSeconds: 0 }),
  });
}

/** Nobody here uses this address. */
const TO = { person: '', email: 'mina@example.org' };

/** What the page draws of a grant that was refused: the fields at fault, or the rule. */
const refused = (...given: Parameters<typeof give>): Promise<unknown> =>
  refusedAs({ action: 'grant' }, give(...given));

async function refusedAs(posted: Posted, sent: Promise<ActionDone>): Promise<unknown> {
  const error = await sent.then(
    (done) => new Error(`It was done: ${done.done}`),
    (thrown: unknown) => thrown,
  );
  const refusal = refusalOf(error, posted, { requestId: 'example', page: 'access' });
  return refusal.kind === 'invalid'
    ? Object.fromEntries(refusal.faults)
    : 'reason' in refusal
      ? refusal.reason
      : refusal.kind;
}

/** The roles and the invitations there are, and how many messages wait. */
async function written(): Promise<string[]> {
  return owner(async (client) => {
    const { rows } = await client.query<{ line: string }>(
      `select concat_ws(' ', 'role', person_id, role, scope_type, season_id, region_id, ends_at) as line from role_assignment
       union all
       select concat_ws(' ', 'invitation', role, scope_type, season_id, region_id, ends_at, id) from role_invitation
       union all
       select concat_ws(' ', 'message', kind, recipient) from email_outbox where kind like 'role.%'
       order by line`,
    );
    return rows.map(({ line }) => line);
  });
}
async function added(work: () => Promise<unknown>): Promise<string[]> {
  const before = await written();
  await work();
  const left = [...before];
  return (await written()).filter((line) => {
    const at = left.indexOf(line);
    if (at < 0) return true;
    left.splice(at, 1);
    return false;
  });
}

beforeEach(async () => {
  accounts.clear();
  asked.length = 0;
  await owner(async (client) => {
    await client.query(`delete from email_outbox where kind like 'role.%'`);
  });
});

const linked = (name: string, sub: string): Promise<unknown> =>
  owner((client) =>
    client.query('update person set account_sub = $2 where id = $1', [idOf(name), sub]),
  );

describe('a grant to somebody who was chosen', () => {
  const EDITOR = { role: 'editor', long: 'always', season: THIS_SEASON };

  test('goes to that person, by the account of the address the platform holds', async () => {
    await linked('Sofía', 'user-sofia');
    accounts.set(addressOf('Sofía'), { sub: 'user-sofia', secondFactor: true });
    const now = await added(() => give('Ana', ORG, { person: idOf('Sofía'), ...EDITOR }));
    expect(now).toEqual([`role ${idOf('Sofía')} editor org`]);
    expect(asked).toEqual([addressOf('Sofía')]);
  });

  test('invites the address of one who has no account', async () => {
    const now = await added(() => give('Ana', ORG, { person: idOf('Andrei'), ...EDITOR }));
    expect(now).toEqual([
      expect.stringMatching(/^invitation editor org /),
      `message role.invitation ${addressOf('Andrei')}`,
    ]);
  });

  test('goes to nobody else when the address is another person’s account, or theirs has another address', async () => {
    await linked('Sofía', 'user-sofia');
    const now = await added(async () => {
      accounts.set(addressOf('Claire'), { sub: 'user-sofia', secondFactor: true });
      expect(await refused('Ana', ORG, { person: idOf('Claire'), ...EDITOR })).toEqual({
        person: 'noAddress',
      });
      expect(await refused('Ana', ORG, { person: idOf('Sofía'), ...EDITOR })).toEqual({
        person: 'noAddress',
      });
    });
    expect(now).toEqual([]);
  });

  test('writes to no address that stopped being theirs, and to the one an import wrote while nobody else proved it', async () => {
    const set = (name: string, email: string, at: 'now()' | 'null'): Promise<unknown> =>
      owner((client) =>
        client.query(
          `update person_contact set email = $2, verified_at = ${at} where person_id = $1`,
          [idOf(name), email],
        ),
      );
    const imported = { person: idOf('Ioan'), ...EDITOR };
    expect(await added(() => give('Ana', ORG, imported))).toContain(
      `message role.invitation ${addressOf('Ioan')}`,
    );
    asked.length = 0;
    const now = await added(async () => {
      // As the database leaves it when another account proves the address (0081_one_page_application.sql).
      await set('Andrei', addressOf('Andrei'), 'null');
      expect(await refused('Ana', ORG, { person: idOf('Andrei'), ...EDITOR })).toEqual({
        person: 'noAddress',
      });
      await set('Andrei', addressOf('Ioan'), 'now()');
      expect(await refused('Ana', ORG, imported)).toEqual({ person: 'noAddress' });
      await set('Andrei', addressOf('Andrei'), 'now()');
    });
    expect([now, asked]).toEqual([[], []]);
  });

  test('is given once by two forms sent at the same moment', async () => {
    await linked('Claire', 'user-claire');
    accounts.set(addressOf('Claire'), { sub: 'user-claire', secondFactor: true });
    const fields = { person: idOf('Claire'), ...EDITOR };
    let ends: string[] = [];
    const now = await added(async () => {
      const both = await Promise.allSettled([give('Ana', ORG, fields), give('Dan', ORG, fields)]);
      ends = both.map((each) =>
        each.status === 'fulfilled' ? each.value.done : (each.reason as Error).message,
      );
    });
    expect(now).toEqual([`role ${idOf('Claire')} editor org`]);
    expect(ends.filter((each) => each === 'grant')).toHaveLength(1);
  });

  test('is refused to oneself', async () => {
    accounts.set(addressOf('Ana'), { sub: 'user-ana', secondFactor: true });
    expect(await refused('Ana', ORG, { person: idOf('Ana'), ...EDITOR })).toBe('self');
  });

  test('finds nobody out of the reach of whoever gives, and asks the sign-in service for no address of theirs', async () => {
    const now = await added(async () => {
      for (const person of [idOf('Dan'), idOf('Mara'), '0b6f1c52-8d7e-4a43-9a51-3f2c1e0d9b11']) {
        expect(await refused('Sam', SEASON, { person, role: 'treasurer' }), person).toEqual({
          person: 'noAddress',
        });
        expect(await refused('Gelu', ORG, { person, role: 'gives_only', long: 'always' })).toEqual({
          person: 'noAddress',
        });
      }
    });
    expect(now).toEqual([]);
    expect(asked).toEqual([]);
  });

  test('says who is meant: an address beside the one chosen is refused', async () => {
    const both = { person: idOf('Sofía'), email: 'somebody.else@example.org' };
    const now = await added(async () => {
      expect(await refused('Ana', ORG, { ...both, ...EDITOR })).toEqual({ person: 'who' });
    });
    expect(now).toEqual([]);
    expect(await refused('Ana', ORG, { person: '', email: '', ...EDITOR })).toEqual({
      person: 'who',
    });
  });
});

describe('how long, and where', () => {
  const lineOf = async (name: string, fields: Record<string, string>): Promise<string> =>
    (await added(() => give(name, ORG, { ...TO, ...fields })))
      .filter((line) => line.startsWith('invitation'))
      .map((line) => line.split(' ').slice(1, -1).join(' '))
      .join();

  test('is one season, for good or until a day, as it was answered', async () => {
    const role = { role: 'treasurer', season: THIS_SEASON };
    expect(await lineOf('Ana', { ...role, long: 'season' })).toBe(
      `treasurer season ${THIS_SEASON}`,
    );
    expect(await lineOf('Ana', { ...role, long: 'always' })).toBe('treasurer org');
    expect(await lineOf('Ana', { ...role, long: 'day', end: '2099-06-30' })).toMatch(
      /^treasurer org 2099-07-01/,
    );
  });

  test('is never for good by leaving the question out', async () => {
    const now = await added(async () => {
      for (const long of [{}, { long: '' }, { long: 'ever' }]) {
        const fields = { ...TO, role: 'treasurer', season: THIS_SEASON, ...long };
        expect(await refused('Ana', ORG, fields), JSON.stringify(long)).toEqual({ long: 'long' });
      }
      // The season the sheet was drawn with is gone.
      for (const season of ['', 'nothing', '0b6f1c52-8d7e-4a43-9a51-3f2c1e0d9b11']) {
        const fields = { ...TO, role: 'treasurer', season, long: 'season' };
        expect(await refused('Ana', ORG, fields), season).toEqual({ long: 'long' });
      }
    });
    expect(now).toEqual([]);
  });

  test('is the region that was named, of a role of one region', async () => {
    const role = { role: 'regional_coordinator', season: THIS_SEASON, long: 'season' };
    expect(await lineOf('Ana', { ...role, region: REGION })).toBe(
      `regional_coordinator region ${REGION}`,
    );
    for (const region of ['', 'east', '0b6f1c52-8d7e-4a43-9a51-3f2c1e0d9b11']) {
      expect(await refused('Ana', ORG, { ...TO, ...role, region }), region).toEqual({
        region: 'region',
      });
    }
  });

  test('is not one season alone for a role that is given in one region', async () => {
    const role = { role: 'anywhere', season: THIS_SEASON };
    const inRegion = { ...role, region: REGION };
    const now = await added(async () => {
      expect(await refused('Ana', ORG, { ...TO, ...inRegion, long: 'season' })).toEqual({
        long: 'longRegion',
      });
      expect(await refused('Ana', ORG, { ...TO, ...inRegion })).toEqual({ long: 'long' });
    });
    expect(now).toEqual([]);
    expect(await lineOf('Ana', { ...inRegion, long: 'always' })).toBe(`anywhere region ${REGION}`);
    expect(await lineOf('Ana', { ...role, region: '', long: 'season' })).toBe(
      `anywhere season ${THIS_SEASON}`,
    );
  });

  test('gives nobody what the giver may not give', async () => {
    const now = await added(async () => {
      for (const [name, role] of [
        ['Dan', 'director'],
        ['Dan', 'system_admin'],
        ['Corina', 'director'],
        ['Gelu', 'editor'],
        ['Ana', 'team_leader'],
        ['Ana', 'missionary'],
      ] as const) {
        const fields = { ...TO, role, long: 'always', season: THIS_SEASON };
        expect(await refused(name, ORG, fields), `${name}: ${role}`).toEqual({ role: 'role' });
      }
      // The coordinator of one season: neither their own role, nor another season, nor the whole organisation.
      expect(await refused('Sam', SEASON, { ...TO, role: 'coordinator' })).toEqual({
        role: 'role',
      });
      for (const scope of ['org', `season:${ELSEWHERE}`, `region:${REGION}`]) {
        expect(await refused('Sam', SEASON, { ...TO, role: 'treasurer', scope }), scope).toEqual({
          scope: 'scope',
        });
      }
    });
    expect(now).toEqual([]);
    // Without a place in the form the season of the screen is the only one there is.
    const given = await added(() =>
      give('Sam', SEASON, { ...TO, role: 'treasurer', long: 'always', season: ELSEWHERE }),
    );
    expect(given.find((line) => line.startsWith('invitation'))).toContain(
      `treasurer season ${THIS_SEASON}`,
    );
  });
});

describe('a page that stayed open after the role behind it was taken back', () => {
  test('gives nobody anything, and takes back, ends and cancels nothing', async () => {
    await madeStaff('Petru', 'director');
    const open = async (): Promise<string> =>
      owner(async (client) => {
        const { rows } = await client.query<{ id: string }>(
          `select id::text from role_invitation where revoked_at is null and accepted_at is null
            order by created_at desc, id limit 1`,
        );
        return rows[0]?.id ?? '';
      });
    await give('Petru', ORG, { ...TO, role: 'editor', long: 'always' });
    const invitation = await open();
    await owner((client) =>
      client.query(
        `update role_assignment set revoked_at = now(), revoked_by = $1 where person_id = $2`,
        [idOf('Ana'), actorNamed('Petru').person],
      ),
    );
    const held = await owner(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `select id::text from role_assignment where role = 'gives_only' and revoked_at is null`,
      );
      return rows[0]?.id ?? '';
    });
    const now = await added(async () => {
      const fields = { ...TO, role: 'editor', long: 'always' };
      expect(await refused('Petru', ORG, fields)).toBe('not-in-table');
      for (const posted of [
        { action: 'revoke', id: held },
        { action: 'end', id: held },
        { action: 'cancel', id: invitation },
      ] as const) {
        const answer = await refusedAs(
          posted,
          send('Petru', ORG, posted, posted.action === 'end' ? { end: '2030-01-01' } : {}),
        );
        expect(answer, posted.action).toBe('not-in-table');
      }
    });
    expect(now).toEqual([]);
    expect(await open()).toBe(invitation);
  });
});

describe('whoever stands in for a role of one season', () => {
  const END = (id: string): Posted => ({ action: 'revoke', id });
  const ENDED = `select a.revoked_at is not null as over, a.revoked_by::text as by,
                        (select count(*)::integer from audit_event e
                          where e.action = 'role_assignment.revoke' and e.entity_id = a.id::text) as told
                   from role_assignment a where a.id = $1::uuid`;
  const stateOf = (id: string): Promise<unknown> =>
    owner(async (client) => (await client.query<Record<string, unknown>>(ENDED, [id])).rows[0]);

  test('is ended by the page of that season, where Access posts it, by whoever may take the role back', async () => {
    const sam = actorNamed('Sam');
    const source = await owner(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `select id::text from role_assignment where person_id = $1 and role = 'coordinator'
            and season_id = $2 and revoked_at is null and delegated_from is null`,
        [sam.person, THIS_SEASON],
      );
      return rows[0]?.id ?? '';
    });
    const { id } = await delegate(app, sam, {
      source,
      to: idOf('Andrei'),
      permission: null,
      startsAt: null,
      endsAt: null,
      secondFactor: true,
    });
    const standing = { over: false, by: null, told: 0 };

    // Not by the page of the organisation, nor by another season's: the role is held in neither.
    for (const screen of [ORG, { kind: 'season', season: ELSEWHERE } as const]) {
      expect(await refusedAs(END(id), send('Ana', screen, END(id)))).toBe('not_found');
    }
    expect(await stateOf(id)).toEqual(standing);

    expect((await send('Ana', SEASON, END(id))).done).toBe('revoke');
    expect(await stateOf(id)).toEqual({ over: true, by: idOf('Ana'), told: 1 });
    // The role that was lent stands as it did.
    expect(await stateOf(source)).toEqual(standing);
  });
});

describe('who is listed', () => {
  const screenOf = (name: string, screen: Screen, season?: string) =>
    loadScreen(app, actorNamed(name), screen, { all: true, season });

  test('leads a team only while the teams are out, and only for whoever may read them', async () => {
    const leaders = async (name: string, screen: Screen): Promise<number> =>
      (await screenOf(name, screen, THIS_SEASON)).leaders.length;
    const out = await leaders('Ana', ORG);
    expect(out).toBeGreaterThan(0);
    expect(await leaders('Sam', SEASON)).toBe(out);
    expect(await leaders('Gelu', ORG)).toBe(0);
    await whileSecret(database.urls.admin, async () => {
      expect(await leaders('Ana', ORG)).toBe(0);
      expect(await leaders('Sam', SEASON)).toBe(0);
      // Nor by their role, whichever way it is asked for.
      const { assignments } = await screenOf('Ana', ORG, THIS_SEASON);
      expect(assignments.map(({ role }) => role)).not.toContain('team_leader');
    });
  });

  test('is of one season alone for its coordinator', async () => {
    const { assignments } = await screenOf('Sam', SEASON);
    expect(assignments.length).toBeGreaterThan(0);
    for (const { scope } of assignments) expect(scope).toEqual({ type: 'season', id: THIS_SEASON });
    const other = await screenOf('Sam', { kind: 'season', season: ELSEWHERE });
    expect([other.assignments, other.leaders, other.choices]).toEqual([[], [], []]);
  });
});

describe('a role of the editor', () => {
  test('is checked for grants that no longer stand by whoever gives roles, and names none to whoever gives none', async () => {
    const given = (role: string): Promise<unknown> =>
      owner((client) =>
        client.query(
          `insert into role_assignment (person_id, role, scope_type, granted_by, reason, active)
           values ($1, $2, 'org', $3, 'Example', true)`,
          [idOf('Teo'), role, idOf('Sam')],
        ),
      );
    // Sam, a coordinator of one season, gives nothing for the organisation.
    await given('edits_only');
    const seen = await loadRole(app, actorNamed('Ana'), 'edits_only');
    expect(seen?.stale.map(({ givenName }) => givenName)).toEqual(['Teo']);
    const own = await loadRole(app, actorNamed('Rodica'), 'edits_only');
    expect([own?.role.name, own?.stale, own?.places]).toEqual(['Edits only', [], undefined]);
  });
});
