/**
 * The search of the panel against the seeded database (components/search/find.ts, components/search/recent.ts;
 * docs/slices/P1-22.md, 3.2): what each member of staff finds, and what they are not shown. A kind is asked only of
 * whoever may open it and in the reach of its own list, a number stands only beside a person whose application or
 * record the reader may read, and the record of a search says that one was made and never for what. The staff are the
 * seed's; the leader is the one of the north team, whose role is made active here.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { PermissionKey } from '@platform/core/access/catalogue';
import { ROLE_GRANTS } from '@platform/core/access/matrix';
import type { Scope } from '@platform/core/access/scopes';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import { translator } from '@platform/i18n';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { readTold } from '../src/components/audit/acts.ts';
import { type Asking, type Found, MOST, search } from '../src/components/search/find.ts';
import type { Hit } from '../src/components/search/hits.ts';
import type { Opened } from '../src/components/search/opened.ts';
import { recent } from '../src/components/search/recent.ts';
import { SEARCH_PATH } from '../src/components/search/paths.ts';
import { panelFrame } from '../src/panel/season.ts';
import { whileSecret } from './support/secret.ts';

const LONG_TIMEOUT = 180_000;
const NADIA = '5eed0203-0001-4000-8000-000000000001';

let database: MigratedDatabase;
let app: pg.Pool;
const staff = new Map<string, Actor>();

/** Statements as the owner. */
async function owner<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, work);
}

function actorNamed(name: string): Actor {
  const actor = staff.get(name);
  if (actor === undefined) throw new Error(`${name} was not loaded`);
  return actor;
}

/** The search as `name` stands in the panel, in the season on the website. */
const askingOf = (name: string): Promise<Asking> => askingAs(actorNamed(name));

async function askingAs(actor: Actor): Promise<Asking> {
  const url = new URL(`https://app.example.org${SEARCH_PATH}`);
  const place = { pattern: SEARCH_PATH, params: {} };
  const locals = {
    requestId: 'example-request',
    services: () => ({ pool: app }),
  } as unknown as App.Locals;
  const frame = await panelFrame(locals, actor, place, url);
  const t = translator('en');
  return {
    pool: app,
    actor,
    context: {
      actor,
      place,
      t,
      url,
      season: frame.season && { id: frame.season.id, carried: frame.carried },
    },
    locale: 'en',
    t,
    seasons: frame.seasons,
    season: frame.season,
    requestId: 'example-request',
  };
}

const find = async (name: string, words: string, every = false): Promise<Found> =>
  search(await askingOf(name), words, every);

/** The names under a kind. */
const under = (found: Found, label: string): string[] =>
  (found.groups.find((group) => group.label === label)?.hits ?? []).map((hit) => hit.name);
const all = (found: Found): Hit[] => [
  ...found.groups.flatMap((group) => group.hits),
  ...found.near,
];

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  await owner(async (client) => {
    await client.query('begin');
    await client.query('alter table role_assignment disable trigger user');
    const { rowCount } = await client.query(
      `update role_assignment set active = true where person_id = $1 and role = 'team_leader'`,
      [NADIA],
    );
    expect(rowCount).toBe(1);
    await client.query('alter table role_assignment enable trigger user');
    await client.query('commit');
  });
  app = createPool(database.urls.app, 6);
  const ids = new Map(SEED_PEOPLE.map((person) => [person.givenName, person.id]));
  for (const [name, id] of [...ids, ['Nadia', NADIA] as const]) {
    const actor = await loadActor(app, id, { secondFactor: true });
    if (actor !== undefined) staff.set(name, actor);
  }
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

/** The last record there was when the test began: they are added to and never removed. */
let mark = '0';
beforeEach(async () => {
  mark = await owner(async (client) => {
    const { rows } = await client.query<{ last: string }>(
      'select coalesce(max(id), 0)::text as last from data_access_event',
    );
    return rows[0]?.last ?? '0';
  });
});

/** What the readings since then left in the record. */
const records = (): Promise<{ subject: string; filter: Record<string, unknown>; rows: number }[]> =>
  owner(async (client) => {
    const { rows } = await client.query<{
      subject: string;
      filter: Record<string, unknown>;
      rows: number;
    }>(
      'select subject, filter, row_count as rows from data_access_event where id > $1 order by id',
      [mark],
    );
    return rows;
  });

/** The season of before, which the coordinator of the seed does not reach. */
const ELSEWHERE = '5eed0002-0000-4000-8000-000000000002';

describe('people', () => {
  test('are found by a part of their name, without case and accents, with their team', async () => {
    const found = await find('Ana', 'SOFIA');
    expect(under(found, 'People')).toEqual(['Sofía Example']);
    const [sofia] = all(found);
    expect(sofia?.call).toBe('tel:+447700900202');
    expect(sofia?.write).toBe('mailto:sofia.example@example.org');
    const [nadia] = all(await find('Ana', 'example nadi'));
    expect(nadia?.name).toBe('Nadia Example');
    expect(nadia?.detail).toBe('33, leads Example Village North');
  });

  test('over every season one person comes once, and the directory adds who never applied', async () => {
    const found = await find('Ana', 'example mihai', true);
    expect(found.broken).toBe(false);
    expect(under(found, 'People')).toEqual(['Mihai Example']);
    const teo = all(await find('Ana', 'teo', true));
    expect(teo.map((hit) => [hit.name, hit.detail])).toEqual([['Teo Example', 'Never applied']]);
    expect(all(await find('Ana', 'teo'))).toEqual([]);
    // A coordinator of one season reads no directory.
    expect(all(await find('Sam', 'teo', true))).toEqual([]);
  });

  test('are those of the season in the frame, and of another only in every season and within reach', async () => {
    const [elena] = all(await find('Sam', 'elena'));
    expect(elena?.name).toBe('Elena Example');
    const id = elena?.key.split(' ')[1];
    const [{ season } = { season: '' }] = await owner(async (client) => {
      const { rows } = await client.query<{ season: string }>(
        'select season_id::text as season from application where id = $1',
        [id],
      );
      return rows;
    });
    const move = (to: string): Promise<void> =>
      owner(async (client) => {
        await client.query('begin');
        await client.query('set local session_replication_role = replica');
        await client.query('alter table application disable trigger user');
        await client.query('update application set season_id = $2 where id = $1', [id, to]);
        await client.query('alter table application enable trigger user');
        await client.query('commit');
      });
    await move(ELSEWHERE);
    try {
      expect(all(await find('Ana', 'elena'))).toEqual([]);
      const [there, ...others] = all(await find('Ana', 'elena', true));
      expect(there?.name).toBe('Elena Example');
      expect(there?.detail).toMatch(/2025$/);
      expect(others).toEqual([]);
      // The coordinator of the other season: neither found nor near, in every season neither.
      for (const every of [false, true]) {
        for (const words of ['elena', 'elenna']) {
          expect(all(await find('Sam', words, every)).map((hit) => hit.name)).not.toContain(
            'Elena Example',
          );
        }
      }
    } finally {
      await move(season);
    }
  });

  test('a name close to it is offered only when nothing was found', async () => {
    const near = await find('Ana', 'nadja');
    expect(near.groups).toEqual([]);
    expect(near.near.map((hit) => hit.name)).toEqual(['Nadia Example']);
    expect((await find('Ana', 'nadia')).near).toEqual([]);
    expect((await find('Ana', 'qqqq')).near).toEqual([]);
  });

  test('a leader finds no one, themselves neither: their own row is open to them everywhere', async () => {
    for (const words of ['nadia', 'nadja', 'sofia', 'carmen']) {
      for (const every of [false, true]) {
        const found = await find('Nadia', words, every);
        expect([words, all(found), found.broken]).toEqual([words, [], false]);
      }
    }
  });
});

describe('each kind for whoever may open it', () => {
  test('a Treasurer finds contributions and the money of a team, with no number and no address', async () => {
    const found = await find('Teo', 'sofia');
    expect(found.groups.map((group) => group.label)).toEqual(['Contributions']);
    const [sofia] = all(found);
    expect(sofia?.name).toBe('Sofía Example');
    expect([sofia?.call, sofia?.write]).toEqual([undefined, undefined]);
    expect(sofia?.href).toMatch(/^\/admin\/contributions\?.*#row-/);
    expect(JSON.stringify(found)).not.toMatch(/7700900|sofia\.example@/);

    const team = all(await find('Teo', 'north'));
    expect(team.map((hit) => [hit.name, hit.detail])).toEqual([
      ['Example Village North', 'The money of this team'],
    ]);
    expect(JSON.stringify(team)).not.toContain('Nadia');
  });

  test('messages by who wrote them, and only for whoever answers them; spam is not among them', async () => {
    expect(under(await find('Ana', 'nora'), 'Messages')).toEqual(['Nora Example']);
    for (const name of ['Sam', 'Teo', 'Nadia']) {
      expect(under(await find(name, 'nora'), 'Messages')).toEqual([]);
    }
    expect(all(await find('Ana', 'best offers'))).toEqual([]);
  });

  test('expenses by their shop, a leader those of their own team', async () => {
    expect(under(await find('Teo', 'telecom'), 'Expenses')).toEqual(['Example Telecom']);
    expect(all(await find('Nadia', 'telecom'))).toEqual([]);
    expect(under(await find('Nadia', 'craft'), 'Expenses')).toEqual(['Example Craft Stall']);
  });

  test('a coordinator of one season finds nothing of another, in every season neither', async () => {
    await owner(async (client) => {
      await client.query('begin');
      // Its season is archived, whose teams a trigger keeps as they are.
      await client.query('alter table team disable trigger user');
      await client.query(
        `insert into team (season_id, location_id, name)
         select $1, id, 'Example Faraway' from location order by id limit 1`,
        [ELSEWHERE],
      );
      await client.query('alter table team enable trigger user');
      await client.query('commit');
    });
    expect(under(await find('Ana', 'faraway', true), 'Teams and places')).toEqual([
      'Example Faraway',
    ]);
    expect(all(await find('Ana', 'faraway'))).toEqual([]);
    expect(all(await find('Sam', 'faraway', true))).toEqual([]);
  });

  test('a team and a place stand in one group, and a face has the colour of its team', async () => {
    const found = await find('Ana', 'example village north');
    const [team, ...others] =
      found.groups.find((each) => each.label === 'Teams and places')?.hits ?? [];
    expect(team?.key).toMatch(/^team /);
    expect(others.map((hit) => hit.key.split(' ')[0])).toEqual(['location']);
    expect(team?.face).toMatchObject({ team: expect.any(String) as string });
    const [nadia] = all(await find('Ana', 'nadia'));
    expect(nadia?.face).toMatchObject({ team: team?.face?.team });
    // The Treasurer reads no team: what they find of it has no colour, which would be one more thing to read.
    const [money] = all(await find('Teo', 'north'));
    expect(money?.face?.team).toBeUndefined();
  });

  // docs/slices/P1-24.md, 2.3, rule 5: a found person does not stand beside a team that is a secret, nor in its colour.
  test('while the teams are a secret a person is found as placed, and a team without who leads it', async () => {
    const seen = await whileSecret(database.urls.admin, async () => {
      const asking = await askingOf('Ana');
      const nadia = await find('Ana', 'example nadi');
      const [hit] = all(nadia);
      const [kind = '', id = ''] = (hit?.key ?? '').split(' ');
      return {
        nadia,
        team: await find('Ana', 'example village north'),
        last: await recent(asking, [{ kind, id }] as Parameters<typeof recent>[1]),
      };
    });
    const [nadia] = all(seen.nadia);
    expect(nadia).toMatchObject({ name: 'Nadia Example', detail: '33, accepted, placed' });
    expect(nadia?.face?.team).toBeUndefined();
    expect(JSON.stringify(seen.nadia)).not.toContain('Village North');
    expect(JSON.stringify(seen.last)).toContain('Nadia Example');
    expect(JSON.stringify(seen.last)).not.toContain('Village North');
    const [team] = seen.team.groups.find((each) => each.label === 'Teams and places')?.hits ?? [];
    expect(team?.key).toMatch(/^team /);
    expect(JSON.stringify(team)).not.toMatch(/Nadia|Sof/);
    // The control: once they are out the same words find both together.
    const [open] =
      (await find('Ana', 'example village north')).groups.find(
        (each) => each.label === 'Teams and places',
      )?.hits ?? [];
    expect(JSON.stringify(open)).toContain('Nadia');
  });

  test('things to do stand after what was found, for whoever may do them', async () => {
    expect(under(await find('Ana', 'new team'), 'Do')).toEqual(['New team']);
    expect(under(await find('Teo', 'mark contribution'), 'Do')).toEqual([
      'Mark a contribution as paid',
    ]);
    expect(under(await find('Teo', 'new team'), 'Do')).toEqual([]);
    expect(under(await find('Nadia', 'mark contribution'), 'Do')).toEqual([]);
  });

  /** Somebody of the staff who holds `role`, or `permissions` alone as a role made in the editor gives them. */
  const holding = (
    scope: Scope,
    held: { role: 'regional_coordinator' | 'coordinator' } | { permissions: PermissionKey[] },
    secondFactor = true,
  ): Actor => ({
    person: '5ca1e001-0000-4000-8000-0000000000aa',
    secondFactor,
    assignments: [
      {
        role: 'role' in held ? held.role : 'made_in_the_editor',
        staff: true,
        scope,
        grants:
          'role' in held
            ? ROLE_GRANTS[held.role]
            : held.permissions.map((permission) => ({
                permission,
                conditions: [],
                reach: 'scope' as const,
              })),
      },
    ],
  });
  const findAs = async (actor: Actor, words: string): Promise<Found> =>
    search(await askingAs(actor), words, true);

  test('a coordinator of a region finds its people, near names among them, and nobody of another', async () => {
    const [here, there] = await owner(async (client) => {
      const { rows } = await client.query<{ name: string; region: string }>(
        `select core ->> 'givenName' as name, region_id::text as region from application
          where core ->> 'givenName' in ('Mihai', 'Noah') order by 1`,
      );
      return rows;
    });
    const actor = holding(
      { type: 'region', id: here?.region ?? '' },
      { role: 'regional_coordinator' },
    );
    expect(there?.region).not.toBe(here?.region);
    expect(all(await findAs(actor, 'mihai')).map((hit) => hit.name)).toEqual(['Mihai Example']);
    for (const words of ['noah', 'noa', 'noahh']) {
      expect(all(await findAs(actor, words)).map((hit) => hit.name)).not.toContain('Noah Example');
    }
  });

  test('a role made in the editor finds the kinds its permissions open and no other', async () => {
    const kinds = async (...permissions: PermissionKey[]): Promise<string[]> =>
      (await findAs(holding({ type: 'org' }, { permissions }), 'example')).groups.map(
        (group) => group.label,
      );
    expect(await kinds('inbox.manage')).toEqual(['Messages']);
    expect(await kinds('teams.read')).toEqual(['Teams and places']);
    expect(await kinds('applications.read_contribution')).toEqual(['Contributions']);
    expect(await kinds('money.view')).toEqual(['Teams and places', 'Expenses']);
    expect(await kinds()).toEqual([]);
  });

  test('without the second factor a coordinator finds nothing', async () => {
    const actor = holding({ type: 'org' }, { role: 'coordinator' }, false);
    for (const words of ['example', 'locations', 'nadja']) {
      expect(all(await findAs(actor, words)), words).toEqual([]);
    }
  });

  test('who is not staff finds nothing at all', async () => {
    for (const words of ['example', 'reconciliation', 'locations', 'north']) {
      expect(all(await find('Elena', words, true))).toEqual([]);
    }
  });
});

describe('what a search tells beyond its lines', () => {
  test('at most eight, one of each kind before the second of any, and no word of more', async () => {
    for (const name of ['Ana', 'Sam', 'Teo', 'Nadia']) {
      const found = await find(name, 'example', true);
      expect(all(found).length).toBeLessThanOrEqual(MOST);
      expect(found.broken).toBe(false);
    }
    const found = await find('Ana', 'example');
    expect(all(found)).toHaveLength(MOST);
    expect(found.groups.map((group) => group.label)).toEqual([
      'People',
      'Teams and places',
      'Messages',
      'Expenses',
    ]);
    expect(Object.keys(found).sort()).toEqual([
      'broken',
      'every',
      'groups',
      'near',
      'typed',
      'words',
    ]);
  });

  test('the record says that people were searched, and never for what', async () => {
    await find('Ana', 'sofia');
    await find('Teo', 'sofia', true);
    await find('Ana', 'nadja');
    const left = await records();
    expect(left.length).toBeGreaterThan(3);
    expect(left.map((each) => each.subject)).toContain('application');
    for (const each of left) expect(each.filter['search']).toBe(true);
    expect(JSON.stringify(left).toLowerCase()).not.toMatch(/sof|nad/);
    // Whom it found would say it too: a record names the seasons it looked in and nothing else by its id.
    expect(left.map((each) => each.subject)).toContain('team_member');
    const seasons = await owner(async (client) =>
      (await client.query<{ id: string }>('select id::text as id from season')).rows.map(
        (row) => row.id,
      ),
    );
    const named = JSON.stringify(left).match(/[0-9a-f]{8}-[0-9a-f-]{27}/g) ?? [];
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((id) => !seasons.includes(id))).toEqual([]);
  });

  test('the history tells each of its records as a search and never as a page that was opened', async () => {
    await find('Ana', 'example', true);
    await find('Teo', 'example', true);
    const told = (await records()).map((each) =>
      readTold({ kind: 'read', subject: each.subject, filter: each.filter }),
    );
    expect(told.length).toBeGreaterThan(5);
    for (const each of told) expect(each).toMatchObject({ did: 'searched', ids: [] });
  });

  /** The statements a search sends, one after another. */
  async function statementsOf(name: string, words: string): Promise<string[]> {
    const asking = await askingOf(name);
    const sent = vi.spyOn(pg.Client.prototype, 'query');
    await search(asking, words, true);
    const statements = sent.mock.calls.map(([first]: unknown[]) =>
      typeof first === 'string' ? first : (first as { text: string }).text,
    );
    sent.mockRestore();
    return statements;
  }

  test('a leader who asks for a name there is and for one there is not is answered by the same work', async () => {
    // Neither the answer nor the time it takes tells one from the other: no statement looks among people for them.
    const there = await statementsOf('Nadia', 'sofia');
    const nowhere = await statementsOf('Nadia', 'qqqqq');
    expect(there.length).toBeGreaterThan(3);
    expect(there).toEqual(nowhere);
    expect(there.filter((sql) => /\bfrom (application|person)\b/i.test(sql))).toEqual([]);
    expect(await find('Nadia', 'sofia')).toEqual({
      ...(await find('Nadia', 'qqqqq')),
      typed: 'sofia',
      words: ['sofia'],
    });
  });

  test('the Treasurer leaves no record of a kind that is closed to them', async () => {
    await find('Teo', 'example', true);
    const left = await records();
    const subjects = left.map((each) => each.subject);
    for (const closed of ['application', 'person', 'team_member', 'campaign']) {
      expect(subjects).not.toContain(closed);
    }
    // The inbox is theirs for what is addressed to them, which is nothing in the seed.
    expect(
      left.filter((each) => each.subject === 'contact_message').map((each) => each.rows),
    ).toEqual([0]);
  });
});

describe('the last things opened', () => {
  test("are named by the reader of each in the person's own reach, the last first", async () => {
    const [sofia] = all(await find('Ana', 'sofia'));
    const [north] = all(await find('Ana', 'village north'));
    const [shop] = all(await find('Ana', 'print shop'));
    const id = (hit: Hit | undefined): string => hit?.key.split(' ')[1] ?? '';
    const opened: Opened[] = [
      { kind: 'expense', id: id(shop) },
      { kind: 'page', pattern: '/admin/locations' },
      { kind: 'application', id: id(sofia) },
      { kind: 'team', id: id(north) },
      { kind: 'application', id: '5eed0000-0000-4000-8000-00000000dead' },
      // Of the directory alone: a coordinator of one season does not read it.
      { kind: 'person', id: actorNamed('Teo').person },
    ];
    const names = async (name: string): Promise<string[]> =>
      (await recent(await askingOf(name), opened)).map((hit) => hit.name);
    expect(await names('Ana')).toEqual([
      'Example Print Shop',
      'Locations',
      'Sofía Example',
      'Example Village North',
      'Teo Example',
    ]);
    // The same ids in the hands of others: what they may not open is left out.
    expect(await names('Teo')).toEqual(['Example Print Shop']);
    expect(await names('Sam')).toEqual((await names('Ana')).slice(0, 4));
    expect(await names('Elena')).toEqual([]);
    for (const each of await records()) {
      expect(each.filter).not.toHaveProperty('application');
      expect(JSON.stringify(each.filter)).not.toContain(id(sofia));
    }
  });
});
