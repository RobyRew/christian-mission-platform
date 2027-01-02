/**
 * "Closed is the same for everybody" (docs/slices/P1-24.md, section 2 and rule 1), over HTTP against the built service, on
 * a migrated and seeded database of the file's own: three people who applied with the same answers, one placed in a team,
 * one placed in another and one in none, ask every address the routes name, and the answers are compared byte for byte:
 * the status, the headers and the body, with each person's own name, email and ids written as one word.
 *
 * - The walk goes through the table of src/routes.ts itself: every address that is read, every parameter with what is
 *   known of the first team and with an id of nobody, and every address that takes a post, sent nothing and sent the
 *   ids of the team. A new route is in it as soon as the table names it; one with a parameter of a new name fails here
 *   until `readKnown` says what of a closed team it could be asked for.
 * - What reaches a person outside the pages is in it too: every job of the worker is run, and the notices, the emails,
 *   what the chat is told, the calendar link, the copy of their data and the link of a parent are compared
 *   (./support/outside.ts).
 * - While the hour is ahead nothing answers the three in different words, and no more once a leader was told early.
 * - Once it has come and nobody has pressed, and after a move that closed the team again, whoever is placed is answered
 *   as whoever is placed elsewhere. Whoever has no team reads that the office is still choosing (section 3), at the
 *   addresses that say the state of the season's door and at no other. A parent who agreed reads the village.
 * - Until the press, no answer holds the village, a team, a name or an id of its people, a colour of a team, or what the
 *   team brings with it: a task, an event, a survey and a message, which whoever is placed has here.
 * - Once the person has opened their team it is named on its page: the comparison and the search see a difference where
 *   there is one. And each function of the database that keeps a team from the three is loosened once, and the walk sees
 *   it (`SEEN_AT`).
 * - One right of the office lent to the three finds them no team by the search or by a field that completes; every form
 *   their pages offer is answered to all alike, and those of the tasks for a task of the closed team as for none.
 *
 * The pages are Astro routes and the integration settings compile no `.astro` file, so the file starts the build of
 * `apps/app` (`node .`): run `npm run build -w @platform/app` before it. The provider is the session helper's stand-in.
 * Every value is invented.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import {
  createServer as createHttpServer,
  type IncomingHttpHeaders,
  request as httpRequest,
  type Server,
} from 'node:http';
import { type AddressInfo, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type FakeLogto, startFakeLogto } from '@robyrew/astro-logto/testing';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { IDENTITY_PATHS } from '../../../packages/core/src/identity.ts';
import { createKeys, loadMasterKey } from '../../../packages/db/src/c3/core.ts';
import { withClient } from '../../../packages/db/src/client.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { ROUTES } from '../src/routes.ts';

import { askingLess } from './support/looser.ts';
import { type Outside, startOutside, unzipped } from './support/outside.ts';

const LONG_TIMEOUT = 240_000;
const APP_DIRECTORY = fileURLToPath(new URL('..', import.meta.url));
const APP_ID = 'closed-teams-test-app';
const APP_SECRET = 'closed-teams-test-app-secret-0001';
/** What applying needs of a deployment: without it the application's own addresses answer 503, alike for anybody. */
const MASTER = { C3_MASTER_KEY: randomBytes(32).toString('base64'), C3_MASTER_KEY_ID: 'closed-1' };
const APPLYING = {
  ...MASTER,
  APP_FORM_SECRET: randomBytes(32).toString('base64'),
  RATE_COUNTER_SECRET: randomBytes(32).toString('base64'),
  MAIL_ADDRESS_SECRET: randomBytes(32).toString('base64'),
};

const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NORTH = '5eed0203-0021-4000-8000-000000000001';
const RIVERSIDE = '5eed0203-0021-4000-8000-000000000002';
/** The addresses that say how the season's door stands for the person: their team, their Today and their trip. */
const DOOR_ADDRESSES = ['/', '/home', '/team', '/trip/summer-camps-2027'];
/** A person of the seed who is accepted and in no team: the three of this file are copies of them. */
const PATTERN = '5eed0203-0001-4000-8000-000000000009';
const NOBODY = '5eed0000-0000-4000-8000-00000000dead';
/** What the event of each team is called and where it is, which nothing else here holds. */
const MEETING = { [NORTH]: 'Lanterns by the old mill', [RIVERSIDE]: 'Kites on the long hill' };
/** What the survey of each team, and the message to it, are called, which nothing else here holds either. */
const SURVEY = { [NORTH]: 'Boats across the pond', [RIVERSIDE]: 'Bread from the brick oven' };

interface Someone {
  given: string;
  account: string;
  /** The ids that are this person's own: the person, their application and its key, and their two roles. */
  ids: readonly [string, string, string, string, string];
  /** Somebody under 18 who is placed as they are, for whom they agreed: the person, the application, its key and roles. */
  child: { given: string; ids: Someone['ids'] };
  /** What an address holds of theirs alone, by the word that stands for it in the addresses of the walk. */
  own: Map<string, string>;
}
const idsOf = (who: number, of = 'c105ed0'): Someone['ids'] => {
  const id = (kind: number): string =>
    `${of}${String(who)}-000${String(kind)}-4000-8000-000000000000`;
  return [id(1), id(2), id(3), id(4), id(5)];
};
/** The 32 bytes of an invented link, which its address writes in base64url and the database keeps hashed. */
const linkOf = (of: string): Buffer => createHash('sha256').update(of).digest();
const hashOf = (link: string): Buffer =>
  createHash('sha256').update(Buffer.from(link, 'base64url')).digest();
/** Names of one length, so that a length says nothing of who asked. */
const someone = (who: number, letter: string): Someone => ({
  given: `${letter}zadora`,
  account: `user-${letter.toLowerCase()}zadora`,
  ids: idsOf(who),
  child: { given: `${letter}omelia`, ids: idsOf(who, 'c105ed1') },
  own: new Map([
    ['own-feed', linkOf(`calendar ${letter}`).toString('base64url')],
    ['own-link', linkOf(`parent ${letter}`).toString('base64url')],
    // The newest copy of their data and the newest notice, once the walk has them made.
    ['own-copy', NOBODY],
    ['own-notice', NOBODY],
  ]),
});
const WITHOUT = someone(1, 'Y');
const PLACED = someone(2, 'X');
const ELSEWHERE = someone(3, 'W');
const PEOPLE = [WITHOUT, PLACED, ELSEWHERE] as const;
/** Who is placed, and in which team; the one under 18 beside each is of the same. */
const PLACES = [
  { who: PLACED, team: NORTH },
  { who: ELSEWHERE, team: RIVERSIDE },
] as const;
/** Whoever fetches the three from the airport: a leader of the seed, of the first team. */
const FETCHER = '5eed0203-0001-4000-8000-000000000001';
/** Who holds the office's own acts here: a Director of the seed. */
const OFFICE = '5eed0001-0000-4000-8000-000000000003';

const emailOf = (who: Someone): string => `${who.given.toLowerCase()}@example.org`;

let database: MigratedDatabase;
let provider: FakeLogto;
let service: ChildProcess | undefined;
/** The provider's list of the second factors of an account, which its stand-in does not have. */
let factors: Server;
let factorsAt = '';
let origin = '';
let output = '';
let files: string;
let outside: Outside;
/** Every address that is read in the comparison, and every one that takes a post with the forms it is sent. */
let addresses: string[];
let posts: Map<string, Readonly<Record<string, Form>>>;
/** How many rounds were asked: each comes from addresses of its own, so that no limit of posts counts two together. */
let rounds = 0;
/** How long a copy of one's own data is kept, in days (0055_data_lifecycle.sql); it says until when. */
const KEPT_DAYS = 7;
/** When the file began: a moment after it is of this run, and stands as one word in what is compared. */
const begun = Date.now();

type Jar = Map<string, string>;
const jars = new Map<Someone, Jar>(PEOPLE.map((who) => [who, new Map<string, string>()]));
/** What no answer may hold before the press. */
let secrets: string[];

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

type Form = readonly (readonly [string, string])[] | Readonly<Record<string, string>>;

/**
 * One request of a person's browser, which keeps the cookies it is given; redirects are not followed. A word of `own`
 * in the address is what is theirs.
 */
function ask(who: Someone, address: string, form?: Form): Promise<Answer> {
  const jar = jars.get(who) ?? new Map<string, string>();
  const path = address.replace(/\bown-\w+/g, (word) => who.own.get(word) ?? word);
  const body =
    form === undefined ? undefined : new URLSearchParams(form as Record<string, string>).toString();
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      new URL(path, origin),
      {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'accept-language': 'en-GB,en;q=0.9',
          'x-forwarded-for': `203.0.113.${String(PEOPLE.indexOf(who) * 80 + (rounds % 80) + 1)}`,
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
            body: textOf(incoming.headers, Buffer.concat(parts)),
          });
        });
      },
    );
    outgoing.on('error', reject);
    outgoing.end(body);
  });
}

/** What an answer holds as text; of a file that is packed, the files in it. */
function textOf(headers: IncomingHttpHeaders, body: Buffer): string {
  return headers['content-type'] === 'application/zip' ? unzipped(body) : body.toString('utf8');
}

/**
 * A text with what is the person's own written alike for all, and without what is new in every answer: the ids, the
 * nonces and the moments of this run, the hour the server drew the countdown at, and the token of a form of the
 * application, which is sealed anew each time. An id of the database stays as it is.
 */
function alike(said: string, who: Someone): string {
  let text = said;
  for (const [word, value] of who.own) if (value !== NOBODY) text = text.replaceAll(value, word);
  for (const [index, id] of who.ids.entries()) text = text.replaceAll(id, `own-${String(index)}`);
  for (const [index, id] of who.child.ids.entries()) {
    text = text.replaceAll(id, `child-${String(index)}`);
  }
  return (
    text
      .replaceAll(who.given, 'Given')
      .replaceAll(who.child.given, 'Child')
      .replaceAll(who.given.toLowerCase(), 'given')
      .replaceAll(`>${who.given.slice(0, 1)}E<`, '>GE<')
      .replace(/nonce(-|=")[\w+/=-]+/g, 'nonce')
      .replace(/data-now="\d+"/g, 'data-now')
      .replace(/name="token" value="[\w.-]+"/g, 'token')
      .replace(/ticket=[\w-]+/g, 'ticket')
      .replace(/[\w-]{43}\.ics/g, 'new-feed.ics')
      // The minute a session was last used, and how large a copy is, which depends on how its ids and hours pack.
      .replace(/Today, \d\d:\d\d/g, 'Today, now')
      .replace(/, [\d.,]+ kB/g, ', size')
      .replace(/DTSTAMP:\w+/g, 'DTSTAMP')
      .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)/g, (moment) => {
        const at = Date.parse(moment);
        // What a row made here is kept until has the microseconds of its making; an hour somebody set has none.
        const until = Date.now() + (/\.\d{4,}/.test(moment) ? KEPT_DAYS * 86_400_000 : 0);
        return at >= begun && at <= until ? 'now' : moment;
      })
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) =>
        id.startsWith('5eed') || id.startsWith('c105ed') ? id : 'made-now',
      )
  );
}

/** An answer as text, written `alike`: its status, its headers, its cookies by their name and length, and its body. */
function written(answer: Answer, who: Someone): string {
  // Of a file that is packed the length is of how its ids and hours pack; what it holds is compared itself.
  const packed = answer.headers['content-type'] === 'application/zip' ? ['content-length'] : [];
  const headers = Object.entries(answer.headers).filter(
    ([name]) => !['date', 'set-cookie', 'x-request-id', ...packed].includes(name),
  );
  const cookies = (answer.headers['set-cookie'] ?? []).map((line) =>
    line.replace(/=([^;]*)/, (_, value: string) => `=${String(value.length)}`),
  );
  return alike(
    `${String(answer.status)}\n${JSON.stringify([headers, cookies])}\n${answer.body}`,
    who,
  );
}

/** What each of `people` is answered at every address, or by everything else that reaches them. */
type Round = Map<string, Map<Someone, string>>;

/** Asks each of `people` alike, and keeps what they were answered under the name of the question. */
async function put(
  round: Round,
  question: string,
  people: readonly Someone[],
  answer: (who: Someone) => Promise<string>,
): Promise<void> {
  round.set(
    question,
    new Map(await Promise.all(people.map(async (who) => [who, await answer(who)] as const))),
  );
}

/** What each of `people` is answered at `paths`. */
async function askEach(people: readonly Someone[], paths: readonly string[]): Promise<Round> {
  const round: Round = new Map();
  rounds += 1;
  for (const path of paths) {
    await put(round, path, people, async (who) => written(await ask(who, path), who));
  }
  return round;
}

async function askAll(people: readonly Someone[]): Promise<Round> {
  const round = await askEach(people, addresses);
  for (const [path, forms] of posts) {
    for (const [name, form] of Object.entries(forms)) {
      await put(round, `POST ${path} ${name}`, people, async (who) =>
        written(await ask(who, path, form), who),
      );
    }
  }
  return round;
}

/**
 * Runs the worker's jobs and gives what reached each of `people` outside the pages. Their notices and the copy of their
 * data are then at their own addresses, which the round after this one asks.
 */
async function reachAll(people: readonly Someone[]): Promise<Round> {
  expect(await outside.work()).toEqual([]);
  for (const who of people) {
    const [person] = who.ids;
    who.own.set('own-copy', await outside.copy(person));
    const [notice] = await sql(
      'select id::text as id from notification where person_id = $1 order by created_at desc, id limit 1',
      [person],
    );
    who.own.set('own-notice', notice === undefined ? NOBODY : String(notice['id']));
  }
  const round: Round = new Map();
  await put(round, 'the notices and the emails', people, async (who) =>
    alike(await outside.told(who.ids[0], emailOf(who)), who),
  );
  await put(round, 'the chat', people, (who) =>
    Promise.resolve(alike(outside.chat(who.ids[0]), who)),
  );
  return round;
}

/** What reached them, and what every address answers them then. */
async function walk(people: readonly Someone[]): Promise<Round> {
  return new Map([...(await reachAll(people)), ...(await askAll(people))]);
}

/** The addresses at which the two are answered in different words. */
function toldApart(round: Round, one: Someone, other: Someone): string[] {
  return [...round].filter(([, said]) => said.get(one) !== said.get(other)).map(([path]) => path);
}

/** What of the secrets the answers hold, with the address. An id the person wrote in the address is their own word. */
function saidOf(round: Round): string[] {
  const found: string[] = [];
  for (const [path, answers] of round) {
    for (const [who, text] of answers) {
      for (const secret of secrets) {
        if (!path.includes(secret) && text.includes(secret)) {
          found.push(`${who.given} at ${path}: ${secret}`);
        }
      }
    }
  }
  return found;
}

/** The two teams, where they go, who is in them, and the marks a page would show one of them by. */
async function readSecrets(): Promise<string[]> {
  const rows = await sql(
    `select unnest(array[t.id::text, t.name, l.id::text, l.name, l.place]) as said
       from team t join location l on l.id = t.location_id where t.id = any ($1::uuid[])
     union
     select unnest(array[p.id::text, p.given_name || ' ' || p.family_name, m.id::text])
       from team_member m join person p on p.id = m.person_id
      where m.team_id = any ($1::uuid[]) and p.id <> all ($2::uuid[])
     union
     select m.id::text from team_member m where m.team_id = any ($1::uuid[])`,
    [[NORTH, RIVERSIDE], PEOPLE.flatMap((who) => [who.ids[0], who.child.ids[0]])],
  );
  return [
    ...rows.map((row) => row['said']).filter((said) => typeof said === 'string' && said !== ''),
    ...Object.values(MEETING),
    ...Object.values(SURVEY),
    'data-team="',
  ] as string[];
}

/** The name of a team. */
async function nameOf(team: string): Promise<string> {
  const [row] = await sql('select name from team where id = $1', [team]);
  return String(row?.['name']);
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

/** What a team brings whoever is in it, once the office has placed them: its tasks, an event, a survey and a message. */
async function writePlace(
  client: pg.Client,
  { who, team }: (typeof PLACES)[number],
): Promise<void> {
  const [placed] = who.ids;
  await client.query(
    `insert into task_assignee (task_id, team_id, person_id) select id, team_id, $2 from task where team_id = $1`,
    [team, placed],
  );
  // Within the day, so that it is reminded of; and a task of the team falls due.
  await client.query(
    `insert into event (title, place, visibility, season_id, team_id, starts_at, ends_at, kind, time_zone)
     select jsonb_build_object('en', $3::text, 'ro', $3::text, 'es', $3::text), $3, 'team', $1, $2,
            now() + interval '20 hours', now() + interval '21 hours', kind, time_zone
       from event limit 1`,
    [SEASON, team, MEETING[team]],
  );
  await client.query('update task set due_on = current_date + 1 where team_id = $1', [team]);
  const audience = JSON.stringify({ teams: [team] });
  await client.query(
    `with asked as (
       insert into survey (season_id, title, audience, closes_on, form_definition_id, state, opened_at)
       select $1, jsonb_build_object('en', $3::text, 'ro', $3::text, 'es', $3::text), $2::jsonb,
              (now() + interval '1 day')::date, f.id, 'open', now() - interval '9 days'
         from form_definition f
        where f.season_id = $1 and f.kind = 'survey' and f.status = 'published'
        order by f.version desc limit 1
       returning id
     )
     insert into survey_assignment (survey_id, season_id, person_id, invited_at)
     select id, $1, $4, now() - interval '9 days' from asked`,
    [SEASON, audience, SURVEY[team], placed],
  );
  await client.query(
    `with message as (
       insert into campaign (name, season_id, audience, subject, body)
       values ($5, $1, $2::jsonb, jsonb_build_object('en', $5::text), jsonb_build_object('en', $5::text))
       returning id
     )
     insert into campaign_recipient (campaign_id, person_id, email, locale, given_name, state)
     select id, $3, $4, 'en', $6, 'waiting' from message`,
    [SEASON, audience, placed, emailOf(who), SURVEY[team], who.given],
  );
}

/** The parent's part: they agreed by the link in their address, for somebody under 18 who is placed as `who` is. */
async function writeParent(client: pg.Client, who: Someone): Promise<void> {
  const [child, applied] = who.child.ids;
  // As the consent of a minor and the minority stand once a parent has agreed (0021_application.sql).
  await client.query(`alter table application disable trigger user`);
  await client.query('update application set minor = true where id = $1', [applied]);
  await client.query(`alter table application enable trigger user`);
  await client.query(`alter table consent disable trigger user`);
  await client.query(
    `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by)
     select $1, $2, kind, 'text:consent.' || kind || '@0123456789abcdef', 'en', true, 'guardian'
       from unnest(array['guardian_processing', 'guardian_rules']) kind`,
    [child, applied],
  );
  await client.query(`alter table consent enable trigger user`);
  await client.query(
    `insert into guardian_consent_request (application_id, created_by, token_hash, locale, used_at, outcome)
     values ($1, $2, $3, 'en', now(), 'given')`,
    [applied, child, hashOf(who.own.get('own-link') ?? '')],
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
  // The wish of the person they are copied from names somebody of a team; theirs names nobody.
  const answers = { ...application?.core, serveWith: 'Whoever sings' };
  for (const { given, ids, account, email } of PEOPLE.flatMap((who) => [
    { given: who.given, ids: who.ids, account: who.account, email: emailOf(who) },
    { ...who.child, account: null, email: `${who.child.given.toLowerCase()}@example.org` },
  ])) {
    const [person, applied, key, ...assignments] = ids;
    await copyRows(client, 'person', 'r.id', PATTERN, {
      id: person,
      given_name: given,
      account_sub: account,
      locale: 'en',
    });
    await copyRows(client, 'person_contact', 'r.person_id', PATTERN, { person_id: person, email });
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
      core: { ...answers, givenName: given },
    });
  }
  // Whoever fetches them from the airport is of a team (0091_arrivals_figures.sql), and the same person for all.
  for (const who of PEOPLE) {
    const [person, applied] = who.ids;
    await client.query(
      `insert into travel_details (application_id, season_id, person_id, arrival_on, departure_on, transport, meeting,
                                   fetcher_id, fetch_set_by, fetch_set_at)
       select $1, $2, $3, s.starts_on, s.ends_on, 'plane', 'pickup', $4, $5, now() from season s where s.id = $2`,
      [applied, SEASON, person, FETCHER, OFFICE],
    );
    await client.query(
      `insert into calendar_feed_token (person_id, token_hash, made_for) values ($1, $2, 'google')`,
      [person, hashOf(who.own.get('own-feed') ?? '')],
    );
    await writeParent(client, who);
  }
}

/** What stood open in the seed is a secret again until an hour that is ahead, and the office places them. */
async function placePeople(): Promise<void> {
  await plan(AHEAD);
  for (const { who, team } of PLACES) {
    for (const [person] of [who.ids, who.child.ids]) await outside.place(person, team);
  }
  await withClient(database.urls.admin, async (client) => {
    for (const place of PLACES) await writePlace(client, place);
  });
}

/** Nobody was told anything yet: what a round before this one left with a person is no difference of this one. */
async function forget(): Promise<void> {
  await outside.uncopy(PEOPLE.map((who) => who.ids[0]));
  await withClient(database.urls.admin, async (client) => {
    // The marks are the jobs' own; no rule of the tables is asked about taking them away.
    await client.query('set session_replication_role = replica');
    await client.query('delete from notification where person_id = any ($1::uuid[])', [
      PEOPLE.flatMap((who) => [who.ids[0], who.child.ids[0]]),
    ]);
    await client.query('delete from email_outbox where lower(recipient) = any ($1::text[])', [
      PEOPLE.map(emailOf),
    ]);
    await client.query('update event set reminded_for = null');
    await client.query('update survey set reminded_at = null, reminders = 0');
    await client.query('update survey_assignment set reminded_at = null');
    await client.query('update task_assignee set due_told_on = null');
  });
}

/** Takes away that somebody has opened their team, with what came with it. */
async function close(who: Someone): Promise<void> {
  await sql('update team_member set opened_at = null, opened_how = null where person_id = $1', [
    who.ids[0],
  ]);
  await sql('select team_roles_sync($1, $2)', [who.ids[0], SEASON]);
}

/** What the office has planned for the season, each value as SQL, with every mark of an opening taken away before it. */
async function plan(set: Readonly<Record<string, string>> = {}): Promise<void> {
  await forget();
  await sql(
    `update team_member set opened_at = null, opened_how = null, notified_at = null, knew_at = null where season_id = $1`,
    [SEASON],
  );
  await sql('update team set opened_at = null, opened_by = null where season_id = $1', [SEASON]);
  await sql('delete from team_opening where season_id = $1', [SEASON]);
  const names = Object.keys(set);
  if (names.length > 0) {
    await sql(
      `insert into team_opening (season_id, ${names.join(', ')}) values ($1, ${Object.values(set).join(', ')})`,
      [SEASON],
    );
  }
  await sql('select team_roles_sync(person_id, season_id) from team_member where season_id = $1', [
    SEASON,
  ]);
}

/** The people were placed an hour ago: a place that can still be taken back is told to nobody (0089_team_opening.sql). */
async function sinceAnHour(): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await client.query('set session_replication_role = replica');
    await client.query(
      `update team_member set updated_at = now() - interval '1 hour' where season_id = $1`,
      [SEASON],
    );
    await client.query('set session_replication_role = origin');
  });
}

const AHEAD = { way: `'hour'`, opens_at: `now() + interval '9 days'`, countdown: 'true' };
const CAME = { way: `'now'`, opens_at: `now() - interval '1 hour'` };

/** The page of one's own team, and the address it had, whose post is the press (docs/slices/P1-23.md, section 4). */
const TEAM = '/team';
const PRESS = '/portal/team';
/** My trip of the season, whose slug `readKnown` gives `/trip/[season]`. */
const MY_TRIP = '/trip/summer-camps-2027';

/** A value for each parameter an address of the table can hold; `own-` stands for what is each person's own. */
async function readKnown(): Promise<Record<string, readonly string[]>> {
  const values = async (text: string): Promise<string[]> =>
    (await sql(text)).map((row) => String(row['id']));
  const [leader = NOBODY] = await values(
    `select person_id as id from team_member where team_id = '${NORTH}' and function = 'leader'`,
  );
  const applied = await values(
    `select id from application where season_id = '${SEASON}' and person_id = '${leader}'`,
  );
  const none: readonly string[] = [];
  return {
    // What the team of the first placed person has, and who leads it.
    team: [NORTH],
    task: await values(`select id from task where team_id = '${NORTH}' order by id limit 1`),
    event: await values('select id from event where team_id is not null'),
    survey: [
      ...(await values('select id from survey order by id limit 1')),
      ...(await values(`select id from survey where audience -> 'teams' ? '${NORTH}'`)),
    ],
    assignment: await values(`select id from survey_assignment where team_id = '${NORTH}' limit 1`),
    campaign: await values(`select id from campaign where audience -> 'teams' ? '${NORTH}'`),
    location: await values(`select location_id as id from team where id = '${NORTH}'`),
    person: [leader],
    application: applied,
    document: await values('select id from document order by id limit 1'),
    testimonial: await values(`select id from testimonial where author_id = '${leader}'`),
    expense: await values(`select id from expense where team_id = '${NORTH}' order by id limit 1`),
    receipt: await values(`select id from receipt_file where team_id = '${NORTH}' limit 1`),
    // What is a season's or the organisation's.
    season: [SEASON, 'summer-camps-2027'],
    resource: await values('select id from resource order by id limit 1'),
    locale: ['en'],
    key: ['team.ready', 'home'],
    version: ['1'],
    icon: ['icon-192.png'],
    role: ['team_leader'],
    request: await values('select id from data_request order by id limit 1'),
    // What is the person's own.
    export: ['own-copy'],
    token: ['own-feed', 'own-link'],
    notification: ['own-notice'],
    // Files and rows that name no team: an id of nobody stands for them.
    asset: none,
    width: ['480'],
    format: ['webp'],
    name: none,
    item: none,
    id: none,
    capture: none,
    pack: none,
  };
}

/** The addresses of a pattern of the table, each parameter given what is known of it, and an id of nobody. */
function addressesOf(pattern: string, known: Record<string, readonly string[]>): string[] {
  let paths = [pattern];
  for (const [parameter, name = ''] of pattern.matchAll(/\[(?:\.\.\.)?(\w+)\]/g)) {
    const values = known[name];
    // A page added with a parameter of a new name: say above what of a closed team it could be asked for.
    if (values === undefined)
      throw new Error(`readKnown gives nothing for [${name}] of ${pattern}`);
    paths = paths.flatMap((path) =>
      [...values, NOBODY].map((value) => path.replace(parameter, value)),
    );
  }
  return paths;
}

/** Every address of the table by the methods it answers, and the forms a post is sent with. */
async function readAddresses(): Promise<void> {
  const known = await readKnown();
  const read = new Set<string>([
    `/team?team=${NORTH}`,
    `/team/tasks?show=all&team=${NORTH}`,
    `/team/tasks?show=mine&team=${NORTH}`,
    `/portal/team?team=${NORTH}`,
    `/portal/team/tasks?team=${NORTH}`,
    `/portal/tasks?team=${NORTH}`,
    '/calendar?view=month',
    '/?lang=ro',
    '/team?lang=es',
    '/team?see=sunrise',
    '/team?early=1',
    '/portal/team?see=sunrise',
  ]);
  const [task = NOBODY] = known['task'] ?? [];
  const [{ version } = {}] = await sql('select version from task where id = $1', [task]);
  // Whoever writes the requests by hand names what they would like to know of in every field they have seen.
  const named = {
    task,
    team: NORTH,
    season: SEASON,
    id: task,
    event: known['event']?.[0] ?? NOBODY,
    survey: known['survey']?.at(-1) ?? NOBODY,
    location: known['location']?.[0] ?? NOBODY,
    person: known['person']?.[0] ?? NOBODY,
    application: known['application']?.[0] ?? NOBODY,
    member: NORTH,
    version: String(version),
    expected: String(version),
    state: 'done',
    words: 'North',
    q: 'North',
  };
  const forms = { 'with nothing': {}, 'with ids of a team': named };
  posts = new Map();
  for (const [pattern, { methods }] of Object.entries(ROUTES)) {
    // The addresses of the sign-in are the session's: they are where a round would end.
    if (pattern.startsWith('/auth/')) continue;
    for (const path of addressesOf(pattern, known)) {
      if (methods.GET !== undefined) read.add(path);
      if (methods.POST !== undefined) posts.set(path, forms);
    }
  }
  // The press goes last, for the walk is of the time before it.
  posts.delete(PRESS);
  posts.set(PRESS, forms);
  addresses = [...read];
}

async function startFactors(): Promise<string> {
  factors = createHttpServer((asked, answer) => {
    asked.resume();
    asked.on('end', () => {
      answer.writeHead(200, { 'content-type': 'application/json' });
      answer.end(
        JSON.stringify(
          asked.url?.startsWith('/oidc/token') === true
            ? { access_token: 'invented', expires_in: 3600 }
            : [{ type: 'Totp', createdAt: '2020-01-01T00:00:00.000Z' }],
        ),
      );
    });
  });
  await new Promise<void>((resolve) => {
    factors.listen(0, '127.0.0.1', resolve);
  });
  return `http://127.0.0.1:${String((factors.address() as AddressInfo).port)}`;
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
      ...APPLYING,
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
      IDP_MANAGEMENT_ENDPOINT: factorsAt,
      DATABASE_APP_URL: database.urls.app,
      CHAT_ORIGIN: 'https://chat.example.org',
      CHAT_SERVICE_SECRET: randomBytes(32).toString('hex'),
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
  await withClient(database.urls.migrator, (client) => createKeys(client, loadMasterKey(MASTER)));
  outside = await startOutside(database.urls, { season: SEASON, office: OFFICE });
  await placePeople();
  provider = await startFakeLogto({
    apps: { [APP_ID]: APP_SECRET },
    users: PEOPLE.map((who) => ({
      id: who.account,
      username: who.account.replace(/-/g, '_'),
      name: `${who.given} Example`,
      primaryEmail: emailOf(who),
      // A right of the office asks for the second factor, which the three have: it opens nothing by itself.
      secondFactor: true,
      skipMfaOnSignIn: false,
      bindsSecondFactor: true,
    })),
  });
  files = await mkdtemp(join(tmpdir(), 'closed-teams-test-'));
  factorsAt = await startFactors();
  await startService();
  for (const who of PEOPLE) await signIn(who);
  await readAddresses();
  secrets = await readSecrets();
  expect(secrets.length).toBeGreaterThan(20);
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
  await outside.stop();
  factors.close();
  await provider.close();
  await database.drop();
  await rm(files, { recursive: true, force: true });
}, LONG_TIMEOUT);

/** The words of a question of the walk without the form it was sent: its address alone. */
const addressOf = (question: string): string =>
  new URL(question.replace(/^POST /, '').replace(/ with .*$/, ''), origin).pathname;

/** Gives the three one right for the season, lent by the seed's holder of it; each needs the second factor for it. */
async function lend(right: string): Promise<void> {
  await sql(
    `insert into role_assignment (person_id, role, scope_type, season_id, active, delegated_from, permission,
                                  granted_by, reason, ends_at)
     select p.id, a.role, 'season', $1, true, a.id, $2, a.person_id, 'To help for a week', now() + interval '20 days'
       from role_assignment a, unnest($3::uuid[]) p (id) where a.id = '5eed0003-0000-4000-8000-000000000004'`,
    [SEASON, right, PEOPLE.map((who) => who.ids[0])],
  );
}

const takeBack = (): Promise<unknown> =>
  sql(
    `update role_assignment set revoked_at = now()
      where revoked_at is null and permission is not null and person_id = any ($1::uuid[])`,
    [PEOPLE.map((who) => who.ids[0])],
  );

/** A form of a page as its button sends it: every field with the value it stands at. */
interface Offered {
  action: string;
  fields: [string, string][];
}
const textIn = (value: string): string =>
  value
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&#38;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
function attribute(tag: string, name: string): string | undefined {
  const value = new RegExp(`\\s${name}(?:="([^"]*)")?(?=[\\s/>])`).exec(tag);
  return value === null ? undefined : textIn(value[1] ?? '');
}

/** The forms that post, of a page: one for each button that sends something of its own. */
function offeredBy(page: string, body: string): Offered[] {
  const found: Offered[] = [];
  for (const [, open = '', inside = ''] of body.matchAll(/(<form\b[^>]*>)([\s\S]*?)<\/form>/g)) {
    if (attribute(open, 'method')?.toLowerCase() !== 'post') continue;
    const action = attribute(open, 'action') ?? page;
    const fields: [string, string][] = [];
    const buttons: [string, string][] = [];
    for (const [tag] of inside.matchAll(/<(?:input|button|textarea|select)\b[^>]*>/g)) {
      const name = attribute(tag, 'name');
      if (name === undefined || attribute(tag, 'disabled') !== undefined) continue;
      const type = attribute(tag, 'type');
      if (tag.startsWith('<button') || type === 'submit') {
        buttons.push([name, attribute(tag, 'value') ?? '']);
      } else if (
        !['checkbox', 'radio'].includes(type ?? '') ||
        attribute(tag, 'checked') !== undefined
      ) {
        fields.push([name, attribute(tag, 'value') ?? '']);
      }
    }
    const sent = buttons.length === 0 ? [fields] : buttons.map((button) => [...fields, button]);
    for (const each of sent) found.push({ action, fields: each });
  }
  return found;
}

/**
 * The functions whose question of a lock is what keeps a team from the three, and where the walk sees it when one of
 * them asks less. The others that ask stand behind one of these, or answer the office alone: what each asks is held by
 * packages/db/test/team-secret-walk.integration.test.ts, which reads every function of the catalogue.
 */
const SEEN_AT: readonly { name: string; when: Readonly<Record<string, string>>; at: string }[] = [
  { name: 'own_team_doors', when: AHEAD, at: TEAM },
  { name: 'own_team_open', when: AHEAD, at: TEAM },
  { name: 'own_teams', when: AHEAD, at: TEAM },
  { name: 'event_visible_to', when: AHEAD, at: '/' },
  { name: 'task_member', when: AHEAD, at: '/team/tasks' },
  { name: 'own_arrival_fetchers', when: AHEAD, at: MY_TRIP },
  { name: 'guardian_village', when: AHEAD, at: '/guardian/own-link' },
  { name: 'lifecycle_waits', when: AHEAD, at: '/account/data/own-copy' },
  { name: 'team_audience_waits', when: AHEAD, at: 'the notices and the emails' },
  { name: 'team_tells', when: AHEAD, at: 'the notices and the emails' },
  // The chat is told of nobody before the first team of the season is out.
  { name: 'chat_roster', when: CAME, at: 'the chat' },
];

/** The page of a parent who agreed: the village stands there from the office's hour on, pressed or not (section 3). */
const PARENT = '/guardian/own-link';
/** What is said from that hour on before anybody has pressed, and to whom. */
async function saidByDesign(): Promise<string[]> {
  const [leader] = await sql(
    `select given_name || ' ' || family_name as name from person where id = $1`,
    [FETCHER],
  );
  return [
    ...(await Promise.all(
      PLACES.map(async ({ who, team }) => `${who.given} at ${PARENT}: ${await nameOf(team)}`),
    )),
    // Whoever has no team has none to learn of: they read who fetches them, though it is a leader.
    `${WITHOUT.given} at ${MY_TRIP}: ${String(leader?.['name'])}`,
  ].sort();
}

describe('a closed team at every address', () => {
  test(
    'an hour ahead: somebody placed, somebody placed elsewhere and somebody in no team are answered alike',
    async () => {
      // As the office left it: what placing them sent, if anything, is still there (placePeople).
      // The addresses are really asked, by people who are signed in.
      expect(addresses.length).toBeGreaterThan(200);
      expect(posts.size).toBeGreaterThan(100);
      expect((await ask(PLACED, TEAM)).status).toBe(200);
      expect((await ask(PLACED, MY_TRIP)).status).toBe(200);
      expect((await ask(PLACED, '/apply/summer-camps-2027')).status).toBe(200);
      const round = await walk(PEOPLE);
      for (const path of ['/account/data/own-copy', '/feeds/own-feed.ics', PARENT]) {
        expect([path, round.get(path)?.get(PLACED)?.slice(0, 3)]).toEqual([path, '200']);
      }
      expect(toldApart(round, WITHOUT, PLACED)).toEqual([]);
      expect(toldApart(round, PLACED, ELSEWHERE)).toEqual([]);
      expect(saidOf(round)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test('a task of the closed team is no other than one that does not exist', async () => {
    const [row] = await sql('select id, version from task where team_id = $1 order by id limit 1', [
      NORTH,
    ]);
    const form = { action: 'state', state: 'done', version: String(row?.['version']) };
    const answers = [];
    for (const who of PEOPLE) {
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
    'the hour has come and nobody has pressed: whoever is placed is answered as whoever is placed elsewhere',
    async () => {
      await plan(CAME);
      await sinceAnHour();
      // Whoever has a team is told, by the job of the opening, that it is ready; whoever has none is told nothing.
      const reached = await reachAll(PEOPLE);
      expect(toldApart(reached, WITHOUT, PLACED)).toEqual(['the notices and the emails']);
      const kinds = await sql(
        'select person_id::text as who, kind from notification where person_id = any ($1::uuid[]) order by who',
        [PEOPLE.map((who) => who.ids[0])],
      );
      expect(kinds).toEqual(
        [PLACED, ELSEWHERE].map((who) => ({ who: who.ids[0], kind: 'team_ready' })),
      );
      // The count of the bell stands on every page: the addresses are asked without that notice.
      await sql(
        `delete from notification where kind = 'team_ready' and person_id = any ($1::uuid[])`,
        [PEOPLE.map((who) => who.ids[0])],
      );
      const asked = await askAll(PEOPLE);
      const round = new Map([...reached, ...asked]);
      expect(toldApart(round, PLACED, ELSEWHERE)).toEqual([PARENT]);
      expect(saidOf(round).sort()).toEqual(await saidByDesign());
      const none = toldApart(asked, WITHOUT, PLACED);
      expect(none).toContain(TEAM);
      // The press opens the team of whoever has one, now that its hour has come. The copy of one's own data was made
      // while the notice was there, and holds it.
      const may = [...DOOR_ADDRESSES, PRESS, PARENT, '/account/data/own-copy'];
      expect(none.map(addressOf).filter((path) => !may.includes(path))).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a leader who was told early changes nothing for whoever is of the team and for whoever is of none',
    async () => {
      const early = { leaders: `'before'`, leaders_at: `now() - interval '1 hour'` };
      const [person] = PLACED.child.ids;
      const became = 'update team_member set function = $2 where person_id = $1';
      await sql(became, [person, 'assistant_leader']);
      await plan({ ...AHEAD, ...early });
      await sql(
        `update team_member set opened_at = now(), opened_how = 'pressed' where person_id = $1`,
        [person],
      );
      const round = await walk(PEOPLE);
      expect(toldApart(round, WITHOUT, PLACED)).toEqual([]);
      expect(toldApart(round, PLACED, ELSEWHERE)).toEqual([]);
      expect(saidOf(round)).toEqual([]);
      await sql(became, [person, 'helper']);
    },
    LONG_TIMEOUT,
  );

  test(
    'one right of the office lent: the search and the fields that complete say no team of anybody',
    async () => {
      await plan(AHEAD);
      const north = await nameOf(NORTH);
      const riverside = await nameOf(RIVERSIDE);
      const words = [
        north,
        riverside,
        'North',
        PLACED.given,
        ELSEWHERE.given,
        WITHOUT.given,
        'Nadia',
      ];
      const places = await sql(
        `select id::text as said from team where id = any ($1::uuid[])
         union select id::text from team_member where team_id = any ($1::uuid[])`,
        [[NORTH, RIVERSIDE]],
      );
      const ofTeams = [north, riverside, ...places.map(({ said }) => String(said))];
      for (const right of ['applications.read', 'tasks.manage', 'events.manage']) {
        await takeBack();
        await lend(right);
        const round: Round = new Map();
        for (const each of words) {
          for (const path of [
            '/admin/search',
            '/admin/search?part=found',
            '/admin/complete/people',
            '/admin/complete/people?of=application',
            '/admin/complete/places',
          ]) {
            // What is found of the three is of whoever is looked for, not of whoever asks: no name is written alike.
            const said = await Promise.all(
              PEOPLE.map(async (who) => {
                const answer = await ask(who, path, { words: each });
                return [who, `${String(answer.status)} ${answer.body}`] as const;
              }),
            );
            round.set(`${right}: ${path} for ${each}`, new Map(said));
          }
        }
        const found = [...round].flatMap(([question, answers]) =>
          [...answers].flatMap(([who, text]) =>
            ofTeams
              .filter((said) => !question.includes(said) && text.includes(said))
              .map((said) => `${who.given} at ${question}: ${said}`),
          ),
        );
        expect(found).toEqual([]);
      }
      await takeBack();
    },
    LONG_TIMEOUT,
  );

  test.each(SEEN_AT)(
    '$name asking no lock is seen at $at',
    async ({ name, when, at }) => {
      const seen = async (): Promise<string[]> => {
        await plan(when);
        const page = at.startsWith('/') ? [at] : [];
        const reached = page.length > 0 && !at.includes('own-copy') ? [] : await reachAll(PEOPLE);
        const round = new Map([...reached, ...(await askEach(PEOPLE, page))]);
        const told = [...toldApart(round, WITHOUT, PLACED), ...toldApart(round, PLACED, ELSEWHERE)];
        return [...told, ...saidOf(round)].filter((each) => each.includes(at));
      };
      expect(await seen()).toEqual([]);
      expect(await askingLess(database.urls.admin, name, seen)).not.toEqual([]);
      // What was said under the loosened rule is no part of the round after it.
      await plan();
    },
    LONG_TIMEOUT,
  );

  test(
    'opened, the team is named; moved to another team afterwards, whoever is of that one is answered alike',
    async () => {
      await plan(CAME);
      const [person] = PLACED.ids;
      await sql(
        `update team_member set opened_at = now(), opened_how = 'pressed' where person_id = $1`,
        [person],
      );
      const name = await nameOf(NORTH);
      expect((await ask(PLACED, TEAM)).body).toContain(name);
      // The dates of whoever goes are in My trip, where the calendar leads them (docs/slices/P1-23.md, section 4).
      expect((await ask(PLACED, MY_TRIP)).body).toContain(MEETING[NORTH]);
      // The surveys to answer stand on Today (docs/slices/P1-22.md, section 4), where `/surveys` leads.
      expect((await ask(PLACED, '/')).body).toContain(SURVEY[NORTH]);
      const opened = await walk(PEOPLE);
      const reached = ['the notices and the emails', 'the chat'];
      const kept = ['/account/data/own-copy', '/feeds/own-feed.ics'];
      expect(toldApart(opened, WITHOUT, PLACED)).toEqual(
        expect.arrayContaining(['/', TEAM, MY_TRIP, ...reached, ...kept]),
      );
      expect(saidOf(opened)).toEqual(
        expect.arrayContaining(
          [TEAM, 'the chat'].map((path) => `${PLACED.given} at ${path}: ${name}`),
        ),
      );

      // The copy of one's own data holds the team by its id.
      expect(saidOf(opened)).toContain(`${PLACED.given} at /account/data/own-copy: ${NORTH}`);

      // The press at the end of the round opened the other team too: whoever is of it has not opened it again, and what
      // closes the team of whoever is moved is the move alone.
      await close(ELSEWHERE);
      await forget();
      await outside.place(person, RIVERSIDE);
      const moved = await walk(PEOPLE);
      expect(toldApart(moved, PLACED, ELSEWHERE)).toEqual([PARENT]);
      expect(saidOf(moved).sort()).toEqual(await saidByDesign());
    },
    LONG_TIMEOUT,
  );

  test(
    'every form the pages offer, sent as its button sends it, is answered to all three alike',
    async () => {
      await plan(AHEAD);
      // So that the page of one's data has a copy and its forms.
      await reachAll(PEOPLE);
      const offered = new Map<string, Map<Someone, Offered>>();
      for (const page of addresses) {
        for (const who of PEOPLE) {
          const { headers, body } = await ask(who, page);
          if (!String(headers['content-type']).startsWith('text/html')) continue;
          for (const form of offeredBy(page, body)) {
            // The addresses of the sign-in are the session's.
            if (form.action.startsWith('/auth/')) continue;
            // The token of a form of the application is sealed anew each time.
            const fields = form.fields.map(([name, value]) => [
              name,
              name === 'token' ? '' : value,
            ]);
            const key = alike(JSON.stringify({ ...form, fields }), who);
            offered.set(key, (offered.get(key) ?? new Map<Someone, Offered>()).set(who, form));
          }
        }
      }
      // Whoever is offered a form the others are not offered would learn it there already.
      expect([...offered].filter(([, by]) => by.size < PEOPLE.length).map(([key]) => key)).toEqual(
        [],
      );
      expect(offered.size).toBeGreaterThan(10);
      const round: Round = new Map();
      // What ends something goes last.
      const ends = (key: string): boolean => /withdraw|sessions/.test(key);
      const order = [...offered].sort(([one], [other]) => Number(ends(one)) - Number(ends(other)));
      for (const [key, by] of order) {
        await put(round, key, PEOPLE, async (who) => {
          const form = by.get(who);
          if (form === undefined) throw new Error('not offered');
          return written(await ask(who, form.action, form.fields), who);
        });
      }
      for (const path of ['/', TEAM, MY_TRIP, '/apply/summer-camps-2027', '/notifications']) {
        await put(round, `${path} afterwards`, PEOPLE, async (who) =>
          written(await ask(who, path), who),
        );
      }
      expect(toldApart(round, WITHOUT, PLACED)).toEqual([]);
      expect(toldApart(round, PLACED, ELSEWHERE)).toEqual([]);
      expect(saidOf(round)).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});
