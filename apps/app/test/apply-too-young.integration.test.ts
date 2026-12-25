/**
 * A post of the form by somebody younger than the season takes (docs/slices/P1-22.md, P-297): refused at the birth
 * date before an address is proven, a code is sent, a person is made or a file is stored, whatever else is wrong
 * with it, and with nothing of what was typed kept or written down. The post is handed to `performOne` as the page
 * hands it, without the built service. The ages are made up for the test.
 */
import { randomUUID } from 'node:crypto';

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { issueFormToken } from '../../../packages/apply/src/token.ts';
import {
  adminCount,
  adminRow,
  asApp,
  fillApplication,
  LONG_TIMEOUT,
  madeFor,
  makeWorld,
  newAddress,
  openSeason,
  publishPage,
  seedPerson,
  submitOwn,
  type World,
  yearsBefore,
} from '../../../packages/apply/test/support.ts';
import { SHORT } from '../../../packages/apply/test/support-one.ts';
import { translator } from '../../../packages/i18n/src/index.ts';
import type { ApplyContext } from '../src/components/apply/contract.ts';
import { answerOf } from '../src/components/apply/handle.ts';
import { loadRow } from '../src/components/apply/load.ts';
import type { OneAnswer } from '../src/components/apply/one.ts';
import { readPosted } from '../src/components/apply/posted.ts';
import { type OneOutcome, performOne, type PostContext } from '../src/components/apply/save.ts';
import { seasonBySlug } from '../src/components/apply/season.ts';

/** Made up, and far from any real one. */
const STATED = 40;
const LOWEST = 38;
const FORM_SECRET = Buffer.alloc(32, 7);

let world: World;
let pool: pg.Pool;

beforeAll(async () => {
  world = await makeWorld();
  await publishPage(world, 'privacy');
  await publishPage(world, 'rules');
  pool = new pg.Pool({ connectionString: world.database.urls.app, max: 3 });
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await world.database.drop();
}, LONG_TIMEOUT);

interface Aged {
  id: string;
  slug: string;
  startsOn: string;
  /** The birth date of the lowest age on the first day, and one a day short of it. */
  lowest: string;
  short: string;
}

async function setAges(season: string): Promise<void> {
  await asApp(world, madeFor(world.staff, 'seasons.manage', [season]), async (client) => {
    await client.query('update season set stated_age = $2, version = version + 1 where id = $1', [
      season,
      STATED,
    ]);
    await client.query('insert into season_lowest_age (season_id, age) values ($1, $2)', [
      season,
      LOWEST,
    ]);
  });
}

async function seasonOf(): Promise<Aged> {
  const { id, startsOn } = await openSeason(world);
  const lowest = await yearsBefore(world, startsOn, LOWEST);
  const row = await adminRow<{ slug: string; short: string }>(
    world,
    'select slug, ($2::date + 1)::text as short from season where id = $1',
    [id, lowest],
  );
  return { id, slug: row.slug, startsOn, lowest, short: row.short };
}

const born = (day: string): Record<string, string> => ({
  'birthDate.year': day.slice(0, 4),
  'birthDate.month': String(Number(day.slice(5, 7))),
  'birthDate.day': String(Number(day.slice(8, 10))),
});

/** What the post wrote to the log, its outcome, and what a script that posted it is answered. */
interface Answered {
  outcome: OneOutcome;
  lines: string;
  answer: OneAnswer;
}

/** Hands a post to `performOne`; a code asked for, a pass given or a file kept would reach what throws here. */
async function send(
  season: Aged,
  fields: Record<string, unknown>,
  person?: string,
): Promise<Answered> {
  const lines: unknown[] = [];
  const line = (...said: unknown[]): void => {
    lines.push(said);
  };
  const log = {
    debug: line,
    info: line,
    warn: line,
    error: line,
  } as unknown as ApplyContext['log'];
  const found = await seasonBySlug(pool, season.slug);
  if (found === null) throw new Error('There is no such season');
  const apply: ApplyContext = {
    request: {
      session: undefined,
      person,
      pass: person,
      email: undefined,
      locale: 'en',
      t: translator('en'),
    },
    services: {
      secrets: { form: FORM_SECRET, counter: world.secret },
    } as unknown as ApplyContext['services'],
    pool,
    season: found,
    url: new URL(`https://app.example.org/apply/${season.slug}`),
    requestId: 'example-request-id',
    log,
  };
  const own = person === undefined ? undefined : await loadRow(apply, person);
  const form = new FormData();
  const token = issueFormToken(FORM_SECRET, {
    application: own?.row.id,
    season: season.slug,
    step: 'about',
    at: Date.now() - 10_000,
    submission: randomUUID(),
  });
  const all = { action: 'send', token, expected: own?.row.version, ...fields };
  for (const [name, value] of Object.entries(all)) {
    if (value === undefined) continue;
    for (const each of Array.isArray(value) ? value : [value]) {
      form.append(name, each instanceof Blob ? each : String(each));
    }
  }
  const post: PostContext = {
    apply,
    proof: new Proxy(
      {},
      {
        get: () => {
          throw new Error('an address was to be proven');
        },
      },
    ) as PostContext['proof'],
    own,
    proved: () => {
      throw new Error('a browser was given a pass');
    },
    taken: { allowed: true } as PostContext['taken'],
  };
  const outcome = await performOne(post, readPosted(form));
  return { outcome, lines: JSON.stringify(lines), answer: answerOf(outcome, apply).answer };
}

const REFUSED_ERRORS = [{ field: 'birthDate', code: 'too_young' as const }];
const REFUSED: OneOutcome = { state: 'faults', errors: REFUSED_ERRORS };

/** How much there is of everything a post could leave behind. */
async function kept(): Promise<number[]> {
  const counts: number[] = [];
  for (const table of [
    'person',
    'person_contact',
    'application',
    'application_pastor',
    'media_asset',
    'email_outbox',
    'audit_event',
  ]) {
    counts.push(await adminCount(world, `select count(*) as n from ${table}`));
  }
  return counts;
}

describe('somebody a day short of the lowest age', () => {
  test('is refused at the birth date alone, before an address is proven, and nothing is kept', async () => {
    const season = await seasonOf();
    await setAges(season.id);
    const before = await kept();
    const email = newAddress('young');
    const post = { ...SHORT, email, ...born(season.short) };
    const { outcome, lines } = await send(season, post);
    expect(outcome).toEqual(REFUSED);
    // Whatever else is wrong with the post is not said, a file it brings is not looked at.
    const wrong = { ...post, email: 'ana@', church: '', phone: '12' };
    expect((await send(season, wrong)).outcome).toEqual(REFUSED);
    const file = new File(['example'], 'example.txt');
    expect((await send(season, { ...post, 'q.letter.file': file })).outcome).toEqual(REFUSED);
    expect(await kept()).toEqual(before);
    // Without the ids, which are drawn by chance and may begin with the digits of an age.
    const logged = lines.replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '');
    for (const typed of [email, season.short, 'Example Church', String(LOWEST), String(STATED)]) {
      expect(logged, typed).not.toContain(`"${typed}`);
    }
  });

  test('the answer to a script says the age the season says now, whatever the page was drawn with', async () => {
    const season = await seasonOf();
    await setAges(season.id);
    const post = { ...SHORT, email: newAddress('stale'), ...born(season.short) };
    const said = async (): Promise<string | undefined> => {
      const { answer } = await send(season, post);
      if (answer.state !== 'faults') throw new Error('The post was not refused');
      expect(answer.errors).toEqual(REFUSED_ERRORS);
      expect(JSON.stringify(answer)).not.toContain(String(LOWEST));
      return answer.young;
    };
    expect(await said()).toBe(`This mission is for people of ${String(STATED)} years and over.`);
    // The stated age moves while the page of before is still open.
    await asApp(world, madeFor(world.staff, 'seasons.manage', [season.id]), (client) =>
      client.query('update season set stated_age = 45, version = version + 1 where id = $1', [
        season.id,
      ]),
    );
    expect(await said()).toBe('This mission is for people of 45 years and over.');
    // Another fault has no such sentence.
    const { answer } = await send(season, { ...post, ...born(season.lowest), church: '' });
    expect(answer).toMatchObject({ state: 'faults' });
    expect(answer).not.toHaveProperty('young');
  });

  test('a post of the lowest age goes on to the next check', async () => {
    const season = await seasonOf();
    await setAges(season.id);
    const { outcome } = await send(season, {
      ...SHORT,
      email: newAddress('taken'),
      ...born(season.lowest),
      // The texts the form was drawn with are missing: the check after the answers.
      texts: undefined,
    });
    expect(outcome).not.toEqual(REFUSED);
    expect(outcome.state).not.toBe('sent');
  });

  test('whoever has sent one is asked again only for another birth date', async () => {
    const season = await seasonOf();
    const person = await seedPerson(world, {
      email: newAddress('sent'),
      verified: true,
      locale: 'en',
      accountSub: `sub-${randomUUID()}`,
    });
    const draft = await fillApplication(world, person, season.id, { birthDate: season.short });
    await submitOwn(world, person, draft, randomUUID());
    await setAges(season.id);
    const same = await send(season, { ...SHORT, church: '', ...born(season.short) }, person);
    expect(same.outcome).toMatchObject({ state: 'faults' });
    expect(same.outcome).not.toEqual(REFUSED);
    const { younger } = await adminRow<{ younger: string }>(
      world,
      'select ($1::date + 30)::text as younger',
      [season.short],
    );
    const another = await send(season, { ...SHORT, church: '', ...born(younger) }, person);
    expect(another.outcome).toEqual(REFUSED);
  });
});
