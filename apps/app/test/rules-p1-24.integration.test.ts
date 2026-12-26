/**
 * "Closed is the same for everybody" (docs/slices/P1-24.md, section 2 and rule 1), over HTTP against the built service, on
 * a migrated and seeded database of the file's own: two people who applied with the same answers, one placed in a team
 * and one in none, ask every address the routes name, and the answers are compared byte for byte: the status, the
 * headers and the body, with each person's own name, email and ids written as one word.
 *
 * - While the hour is ahead, once it has come and nobody has pressed, and after a move that closed the team again, no
 *   address answers the two in different words.
 * - Once the person has opened their team it is named on its page: the comparison sees a difference where there is one.
 * - The forms of the tasks answer both alike for a task of the closed team and for one that does not exist.
 * - The placed person has what a team brings with it: a task, an event, a survey and a message sent to the team.
 *
 * A new route is in the comparison as soon as src/routes.ts names it. The pages are Astro routes and the integration
 * settings compile no `.astro` file, so the file starts the build of `apps/app` (`node .`): run
 * `npm run build -w @platform/app` before it. The provider is the session helper's stand-in. Every value is invented.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { type IncomingHttpHeaders, request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type FakeLogto, startFakeLogto } from '@robyrew/astro-logto/testing';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { IDENTITY_PATHS } from '../../../packages/core/src/identity.ts';
import { withClient } from '../../../packages/db/src/client.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { ROUTES } from '../src/routes.ts';

const LONG_TIMEOUT = 240_000;
const APP_DIRECTORY = fileURLToPath(new URL('..', import.meta.url));
const APP_ID = 'closed-teams-test-app';
const APP_SECRET = 'closed-teams-test-app-secret-0001';

const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NORTH = '5eed0203-0021-4000-8000-000000000001';
const RIVERSIDE = '5eed0203-0021-4000-8000-000000000002';
/** A person of the seed who is accepted and in no team: the two of this file are copies of them. */
const PATTERN = '5eed0203-0001-4000-8000-000000000009';
const NOBODY = '5eed0000-0000-4000-8000-00000000dead';
/** What the event of the team is called and where it is, which nothing else here holds. */
const MEETING = 'Lanterns by the old mill';
/** What the survey of the team is called, which nothing else here holds either. */
const SURVEY = 'Boats across the pond';

interface Someone {
  given: string;
  account: string;
  /** The ids that are this person's own: the person, their application and its key, and their two roles. */
  ids: readonly [string, string, string, string, string];
}
const idsOf = (who: number): Someone['ids'] => {
  const id = (kind: number): string =>
    `c105ed0${String(who)}-000${String(kind)}-4000-8000-000000000000`;
  return [id(1), id(2), id(3), id(4), id(5)];
};
/** Names of one length, so that a length says nothing of who asked. */
const WITHOUT: Someone = { given: 'Yzadora', account: 'user-yzadora', ids: idsOf(1) };
const PLACED: Someone = { given: 'Xzadora', account: 'user-xzadora', ids: idsOf(2) };
const PLACE = 'c105ed02-0006-4000-8000-000000000000';

const emailOf = (who: Someone): string => `${who.given.toLowerCase()}@example.org`;

let database: MigratedDatabase;
let provider: FakeLogto;
let service: ChildProcess | undefined;
let origin = '';
let output = '';
let files: string;
/** Every address of the comparison. */
let addresses: string[];

type Jar = Map<string, string>;
const jars = new Map<Someone, Jar>([
  [WITHOUT, new Map()],
  [PLACED, new Map()],
]);

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

/** One request of a person's browser, which keeps the cookies it is given; redirects are not followed. */
function ask(who: Someone, path: string, form?: Record<string, string>): Promise<Answer> {
  const jar = jars.get(who) ?? new Map<string, string>();
  const body = form === undefined ? undefined : new URLSearchParams(form).toString();
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      new URL(path, origin),
      {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'accept-language': 'en-GB,en;q=0.9',
          'x-forwarded-for': who === WITHOUT ? '203.0.113.1' : '203.0.113.2',
          cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '),
          ...(body === undefined
            ? {}
            : {
                origin,
                'content-type': 'application/x-www-form-urlencoded',
                'content-length': String(Buffer.byteLength(body)),
              }),
        },
      },
      (incoming) => {
        const parts: Buffer[] = [];
        incoming.on('data', (chunk: Buffer) => parts.push(chunk));
        incoming.on('error', reject);
        incoming.on('end', () => {
          for (const line of incoming.headers['set-cookie'] ?? []) {
            const [pair = ''] = line.split(';');
            const at = pair.indexOf('=');
            if (pair.slice(at + 1) === '') jar.delete(pair.slice(0, at));
            else jar.set(pair.slice(0, at), pair.slice(at + 1));
          }
          resolve({
            status: incoming.statusCode ?? 0,
            headers: incoming.headers,
            body: Buffer.concat(parts).toString('utf8'),
          });
        });
      },
    );
    outgoing.on('error', reject);
    outgoing.end(body);
  });
}

/**
 * An answer as text, with what is the person's own written alike for both, and without what is new in every answer: the
 * date, the cookie and the ids and nonces made for it. An id of the database stays as it is.
 */
function written(answer: Answer, who: Someone): string {
  const headers = Object.entries(answer.headers).filter(
    ([name]) => !['date', 'set-cookie', 'x-request-id'].includes(name),
  );
  let text = `${String(answer.status)}\n${JSON.stringify(headers)}\n${answer.body}`;
  for (const [index, id] of who.ids.entries()) text = text.replaceAll(id, `own-${String(index)}`);
  return text
    .replaceAll(who.given, 'Given')
    .replaceAll(who.given.toLowerCase(), 'given')
    .replaceAll(`>${who.given.slice(0, 1)}E<`, '>GE<')
    .replace(/nonce(-|=")[\w+/=-]+/g, 'nonce')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) =>
      id.startsWith('5eed') || id.startsWith('c105ed') ? id : 'made-now',
    );
}

/** The addresses at which the two are answered in different words. */
async function toldApart(): Promise<string[]> {
  const apart: string[] = [];
  for (const path of addresses) {
    const [without, placed] = await Promise.all([ask(WITHOUT, path), ask(PLACED, path)]);
    if (written(without, WITHOUT) !== written(placed, PLACED)) apart.push(path);
  }
  return apart;
}

function sql(text: string, values: unknown[] = []): Promise<Record<string, unknown>[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as Record<string, unknown>[],
  );
}

/** Copies the rows `where` finds of a table, with some of their columns written anew. */
async function copyRows(
  client: pg.Client,
  table: string,
  where: string,
  value: string,
  columns: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `insert into ${table}
     select (jsonb_populate_record(r, $2::jsonb)).* from ${table} r where ${where} = $1
     on conflict do nothing`,
    [value, JSON.stringify(columns)],
  );
}

async function writePeople(client: pg.Client): Promise<void> {
  const roles = (
    await client.query<{ id: string }>(
      'select id::text as id from role_assignment where person_id = $1 order by role',
      [PATTERN],
    )
  ).rows;
  expect(roles).toHaveLength(2);
  const [application] = (
    await client.query<{ core: object }>('select core from application where person_id = $1', [
      PATTERN,
    ])
  ).rows;
  const answers = application?.core ?? {};
  for (const who of [WITHOUT, PLACED]) {
    const [person, applied, key, ...assignments] = who.ids;
    await copyRows(client, 'person', 'r.id', PATTERN, {
      id: person,
      given_name: who.given,
      account_sub: who.account,
      locale: 'en',
    });
    await copyRows(client, 'person_contact', 'r.person_id', PATTERN, {
      person_id: person,
      email: emailOf(who),
    });
    for (const [index, role] of roles.entries()) {
      await copyRows(client, 'role_assignment', 'r.id', role.id, {
        id: assignments[index] ?? '',
        person_id: person,
      });
    }
    await copyRows(client, 'application', 'r.person_id', PATTERN, {
      id: applied,
      person_id: person,
      idempotency_key: key,
      core: { ...answers, givenName: who.given },
    });
  }
  const [placed] = PLACED.ids;
  await client.query(
    `insert into team_member (id, team_id, season_id, person_id, function) values ($1, $2, $3, $4, 'helper')`,
    [PLACE, NORTH, SEASON, placed],
  );
  await client.query(
    `insert into task_assignee (task_id, team_id, person_id) select id, team_id, $2 from task where team_id = $1`,
    [NORTH, placed],
  );
  await client.query(
    `insert into event (title, place, visibility, season_id, team_id, starts_at, ends_at, kind, time_zone)
     select jsonb_build_object('en', $3::text, 'ro', $3::text, 'es', $3::text), $3, 'team', $1, $2,
            now() + interval '3 days', now() + interval '3 days 1 hour', kind, time_zone
       from event limit 1`,
    [SEASON, NORTH, MEETING],
  );
  const audience = JSON.stringify({ teams: [NORTH] });
  await client.query(
    `with asked as (
       insert into survey (season_id, title, audience, closes_on, form_definition_id, state, opened_at)
       select $1, jsonb_build_object('en', $3::text, 'ro', $3::text, 'es', $3::text), $2::jsonb,
              (now() + interval '9 days')::date, f.id, 'open', now()
         from form_definition f
        where f.season_id = $1 and f.kind = 'survey' and f.status = 'published'
        order by f.version desc limit 1
       returning id
     )
     insert into survey_assignment (survey_id, season_id, person_id, invited_at) select id, $1, $4, now() from asked`,
    [SEASON, audience, SURVEY, placed],
  );
  await client.query(
    `with message as (
       insert into campaign (name, season_id, audience, subject, body)
       values ('Example', $1, $2::jsonb, '{"en":"Example"}', '{"en":"Example"}') returning id
     )
     insert into campaign_recipient (campaign_id, person_id, email, locale, given_name, state)
     select id, $3, $4, 'en', $5, 'waiting' from message`,
    [SEASON, audience, placed, emailOf(PLACED), PLACED.given],
  );
  // The seed's teams are open: nothing of this season has been opened here.
  await client.query(
    'update team_member set opened_at = null, opened_how = null, notified_at = null where season_id = $1',
    [SEASON],
  );
  await client.query('delete from team_opening where season_id = $1', [SEASON]);
  await client.query(
    'select team_roles_sync(person_id, season_id) from team_member where season_id = $1',
    [SEASON],
  );
}

/** The addresses the routes name, a parameter given what the placed person's team has, and an id of nobody. */
async function everyAddress(): Promise<string[]> {
  const values = async (text: string): Promise<string[]> =>
    (await sql(text)).map((row) => String(row['id']));
  const known: Record<string, string[]> = {
    season: [SEASON, 'summer-camps-2027'],
    team: [NORTH],
    task: await values(`select id from task where team_id = '${NORTH}' order by id limit 1`),
    event: await values('select id from event where team_id is not null'),
    survey: [
      ...(await values('select id from survey order by id limit 1')),
      ...(await values(`select id from survey where audience -> 'teams' ? '${NORTH}'`)),
    ],
    resource: await values('select id from resource order by id limit 1'),
    location: await values(`select location_id as id from team where id = '${NORTH}'`),
  };
  const found = new Set<string>([
    `/portal/team?team=${NORTH}`,
    `/portal/team/tasks?team=${NORTH}`,
    `/portal/tasks?team=${NORTH}`,
    '/calendar?view=month',
    '/?lang=ro',
    '/portal/team?lang=es',
  ]);
  for (const [pattern, entry] of Object.entries(ROUTES)) {
    if (entry.methods.GET === undefined || pattern.startsWith('/auth/')) continue;
    let paths = [pattern];
    for (const [parameter, name = ''] of pattern.matchAll(/\[(?:\.\.\.)?(\w+)\]/g)) {
      paths = paths.flatMap((path) =>
        [...(known[name] ?? []), NOBODY].map((value) => path.replace(parameter, value)),
      );
    }
    for (const path of paths) found.add(path);
  }
  return [...found];
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

async function startService(): Promise<void> {
  const port = await freePort();
  origin = `http://127.0.0.1:${String(port)}`;
  const started = spawn(process.execPath, ['.'], {
    cwd: APP_DIRECTORY,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      DATABASE_ADMIN_URL: '',
      DATABASE_MIGRATOR_URL: '',
      DATABASE_WEB_URL: '',
      DATABASE_WORKER_URL: '',
      DATABASE_BACKUP_URL: '',
      C3_MASTER_KEY: '',
      C3_MASTER_KEY_ID: '',
      APP_SIGNIN_ALLOWED_SUBS: '',
      APP_TRUSTED_PROXIES: '127.0.0.1',
      APP_ORIGIN: origin,
      WEB_ORIGIN: 'https://www.example.org',
      ORG_NAME: 'Example Mission',
      APP_SESSION_SECRET: 'an-invented-session-secret-of-the-closed-teams-test',
      IDP_ENDPOINT: provider.endpoint,
      IDP_APP_ID: APP_ID,
      IDP_APP_SECRET: APP_SECRET,
      IDP_WEBHOOK_SIGNING_KEY: 'closed-teams-test-signing-key-0001',
      IDP_READER_APP_ID: 'closed-teams-test-reader',
      IDP_READER_APP_SECRET: 'closed-teams-test-reader-secret-0001',
      IDP_MANAGEMENT_RESOURCE: 'https://id.example.org/api',
      IDP_MANAGEMENT_ENDPOINT: provider.endpoint,
      DATABASE_APP_URL: database.urls.app,
      FILES_PRIVATE_DIR: join(files, 'private'),
      FILES_PUBLIC_DIR: join(files, 'public'),
      HOST: '127.0.0.1',
      PORT: String(port),
    },
  });
  const keep = (chunk: Buffer): void => {
    output += chunk.toString('utf8');
  };
  service = started;
  started.stdout.on('data', keep);
  started.stderr.on('data', keep);
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (started.exitCode !== null) throw new Error(`app stopped at its start:\n${output}`);
    const probe = await ask(WITHOUT, '/healthz').catch(() => undefined);
    if (probe?.status === 200) return;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 100);
    });
  }
  throw new Error(`app did not answer its probe within 60 seconds:\n${output}`);
}

async function signIn(who: Someone): Promise<void> {
  const begun = await ask(who, IDENTITY_PATHS.signIn);
  const authorization = new URL(begun.headers.location ?? '', origin);
  const callback = new URL(provider.authorize(authorization.href, who.account));
  const done = await ask(who, `${callback.pathname}${callback.search}`);
  expect([302, 303], output).toContain(done.status);
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  await withClient(database.urls.admin, writePeople);
  provider = await startFakeLogto({
    apps: { [APP_ID]: APP_SECRET },
    users: [WITHOUT, PLACED].map((who) => ({
      id: who.account,
      username: who.account.replace(/-/g, '_'),
      name: `${who.given} Example`,
      primaryEmail: emailOf(who),
      secondFactor: false,
      skipMfaOnSignIn: true,
      bindsSecondFactor: false,
    })),
  });
  files = await mkdtemp(join(tmpdir(), 'closed-teams-test-'));
  await startService();
  await signIn(WITHOUT);
  await signIn(PLACED);
  addresses = await everyAddress();
}, LONG_TIMEOUT);

afterAll(async () => {
  const running = service;
  if (running?.exitCode === null) {
    const exited = new Promise<void>((resolve) => {
      running.once('exit', () => {
        resolve();
      });
    });
    running.kill('SIGTERM');
    await exited;
  }
  await provider.close();
  await database.drop();
  await rm(files, { recursive: true, force: true });
}, LONG_TIMEOUT);

describe('a closed team at every address', () => {
  test(
    'an hour ahead: somebody placed and somebody in no team are answered alike',
    async () => {
      await sql(
        `insert into team_opening (season_id, way, opens_at, countdown)
         values ($1, 'hour', now() + interval '9 days', true)`,
        [SEASON],
      );
      // The addresses are really asked, by people who are signed in.
      expect(addresses.length).toBeGreaterThan(200);
      expect((await ask(PLACED, '/portal/team')).status).toBe(200);
      expect((await ask(PLACED, '/calendar')).status).toBe(200);
      expect(await toldApart()).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test('a task of the closed team is no other than one that does not exist', async () => {
    const [row] = await sql('select id, version from task where team_id = $1 order by id limit 1', [
      NORTH,
    ]);
    const form = { action: 'state', state: 'done', version: String(row?.['version']) };
    const answers = [];
    for (const who of [WITHOUT, PLACED]) {
      for (const task of [String(row?.['id']), NOBODY]) {
        const answer = written(await ask(who, '/portal/tasks', { ...form, task }), who);
        answers.push(answer.replaceAll(task, 'the task'));
      }
    }
    expect(new Set(answers).size).toBe(1);
    expect(
      (await sql('select state from task where id = $1', [row?.['id']]))[0]?.['state'],
    ).not.toBe('done');
  });

  test(
    'the hour has come and nobody has pressed: still alike',
    async () => {
      await sql(
        `update team_opening set opens_at = now() - interval '1 hour', countdown = false where season_id = $1`,
        [SEASON],
      );
      expect(await toldApart()).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'opened, the team is named; moved to another team afterwards, they are answered alike again',
    async () => {
      await sql(`update team_member set opened_at = now(), opened_how = 'pressed' where id = $1`, [
        PLACE,
      ]);
      const [name] = (await sql('select name from team where id = $1', [NORTH])).map((row) =>
        String(row['name']),
      );
      expect((await ask(PLACED, '/portal/team')).body).toContain(name);
      expect((await ask(PLACED, '/calendar')).body).toContain(MEETING);
      // The surveys to answer stand on Today, where `/surveys` leads on.
      expect((await ask(PLACED, '/')).body).toContain(SURVEY);
      expect(await toldApart()).toEqual(expect.arrayContaining(['/', '/portal/team', '/calendar']));

      await sql('update team_member set team_id = $2 where id = $1', [PLACE, RIVERSIDE]);
      expect(await toldApart()).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});
