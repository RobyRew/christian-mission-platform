/**
 * The merge posted from a person's page (docs/slices/P2-01.md, choice 2; ADM-03): its form names the two records
 * in `pair` and the one that stands in the button's `target`, so the record folded in is the other of the two.
 * The route of `app`, over a migrated and seeded database, on two records made here.
 */
import type { Actor } from '@platform/core/access/authorize';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';

import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { POST as merge } from '../src/pages/admin/people/[person]/merge.ts';

const LONG_TIMEOUT = 180_000;

let database: MigratedDatabase;
let app: pg.Pool;
let ana: Actor;
let one: string;
let other: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 4);
  const id = SEED_PEOPLE.find((person) => person.accountSub === 'user-ana')?.id;
  if (id === undefined) throw new Error('The seed holds no Ana');
  const loaded = await loadActor(app, id, { secondFactor: true });
  if (loaded === undefined) throw new Error('Ana of the seed is missing');
  ana = loaded;
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

/** A person without an account, as an imported list brings one. */
async function addPerson(): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source)
       values ('Ilvana', 'Trestovar', 'imported') returning id::text as id`,
    );
    const id = rows[0]?.id;
    if (id === undefined) throw new Error('No person was added');
    return id;
  });
}

/** The record each of the two is folded into, in the order asked, null while it stands. */
async function mergedInto(...people: string[]): Promise<(string | null)[]> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ id: string; into: string | null }>(
      'select id::text as id, merged_into::text as into from person where id = any($1::uuid[])',
      [people],
    );
    return people.map((id) => rows.find((row) => row.id === id)?.into ?? null);
  });
}

async function post(person: string, fields: [string, string][], query = ''): Promise<Response> {
  const url = new URL(`https://app.example.org/admin/people/${person}/merge${query}`);
  const body = new URLSearchParams(fields).toString();
  return merge({
    params: { person },
    url,
    request: new Request(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(body.length),
      },
      body,
    }),
    locals: { access: { actor: ana }, services: () => ({ pool: app }) },
  } as unknown as Parameters<typeof merge>[0]);
}

beforeEach(async () => {
  one = await addPerson();
  other = await addPerson();
});

test('the pressed target stands, whichever of the pair it is, and the answer leads to its page', async () => {
  const answer = await post(
    one,
    [
      ['pair', one],
      ['pair', other],
      ['confirm', 'yes'],
      ['target', other],
    ],
    '?lang=es',
  );
  expect(answer.status).toBe(303);
  const address = new URL(answer.headers.get('Location') ?? '', 'https://app.example.org');
  expect(address.pathname).toBe(`/admin/people/${other}`);
  expect(Object.fromEntries(address.searchParams)).toEqual({ done: 'merge', lang: 'es' });
  expect(await mergedInto(one, other)).toEqual([other, null]);
});

test('the page’s own person stands when its button is pressed', async () => {
  const answer = await post(one, [
    ['pair', one],
    ['pair', other],
    ['confirm', 'yes'],
    ['target', one],
  ]);
  expect(answer.headers.get('Location')).toBe(`/admin/people/${one}?done=merge`);
  expect(await mergedInto(one, other)).toEqual([null, one]);
});

test('without the box, both stand and the page says why', async () => {
  const answer = await post(one, [
    ['pair', one],
    ['pair', other],
    ['target', one],
  ]);
  expect(answer.status).toBe(303);
  expect(answer.headers.get('Location')).toBe(`/admin/people/${one}?error=invalid`);
  expect(await mergedInto(one, other)).toEqual([null, null]);
});

test('a pair without the person of the address merges nothing', async () => {
  const third = await addPerson();
  const answer = await post(third, [
    ['pair', one],
    ['pair', other],
    ['confirm', 'yes'],
    ['target', one],
  ]);
  expect(answer.headers.get('Location')).toBe(`/admin/people/${third}?error=not_found`);
  expect(await mergedInto(one, other, third)).toEqual([null, null, null]);
});
