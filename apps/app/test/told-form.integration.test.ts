/**
 * The form of what was sent after acts of the office its applicant was told nothing of (docs/slices/P1-24.md, 2.3,
 * rule 10): it carries the version it carried before them, a change made with it is saved, and the version of the row,
 * which those acts raised, is refused as stale. The page and the post are asked as the page asks them, without the built
 * service. Every name is invented.
 */
import { randomUUID } from 'node:crypto';

import pg from 'pg';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { KeyRingHolder } from '../../../packages/apply/src/keys.ts';
import { changeStatus, undoStatus } from '../../../packages/apply/src/staff/decide.ts';
import { issueFormToken } from '../../../packages/apply/src/token.ts';
import { asStaff, seedStaff } from '../../../packages/apply/test/staff-support.ts';
import {
  adminRow,
  fillApplication,
  LONG_TIMEOUT,
  makeWorld,
  newAddress,
  openSeason,
  publishPage,
  seedPerson,
  sendSettings,
  submitOwn,
  versionOf,
  type World,
} from '../../../packages/apply/test/support.ts';
import { SHORT } from '../../../packages/apply/test/support-one.ts';
import { translator } from '../../../packages/i18n/src/index.ts';
import type { ApplyContext } from '../src/components/apply/contract.ts';
import { loadOnePage, loadOwn, loadRow } from '../src/components/apply/load.ts';
import { readPosted } from '../src/components/apply/posted.ts';
import { type OneOutcome, performOne, type PostContext } from '../src/components/apply/save.ts';
import { seasonBySlug } from '../src/components/apply/season.ts';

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

const said = (): undefined => undefined;
const quiet = { debug: said, info: said, warn: said, error: said };

async function contextOf(slug: string, person: string): Promise<ApplyContext> {
  const season = await seasonBySlug(pool, slug);
  if (season === null) throw new Error('There is no such season');
  return {
    request: {
      session: undefined,
      person,
      pass: person,
      email: 'nadia@example.org',
      locale: 'en',
      t: translator('en'),
    },
    services: {
      secrets: { form: FORM_SECRET, counter: world.secret },
      ring: new KeyRingHolder(pool, world.master),
      mail: sendSettings(),
    } as unknown as ApplyContext['services'],
    pool,
    season,
    url: new URL(`https://app.example.org/apply/${slug}`),
    requestId: 'example-request-id',
    log: quiet as unknown as ApplyContext['log'],
  };
}

/** The hidden fields of the form of what was sent, as the page draws them. */
async function drawn(apply: ApplyContext, person: string) {
  const own = await loadOwn(apply, person, { edits: true });
  const page = await loadOnePage(apply, {
    token: 'example-token',
    settings: { webOrigin: 'https://example.org', botCheck: undefined },
    own,
  });
  return { expected: page.editing?.version, texts: page.consents.texts };
}

/** Posts a change of the city with the version `expected`. */
async function post(
  apply: ApplyContext,
  person: string,
  hidden: { expected: number | undefined; texts: string },
  city: string,
): Promise<OneOutcome> {
  const own = await loadRow(apply, person);
  const form = new FormData();
  const token = issueFormToken(FORM_SECRET, {
    application: own?.row.id,
    season: apply.season.slug,
    step: 'about',
    at: Date.now() - 10_000,
    submission: randomUUID(),
  });
  const fields = { action: 'send', token, ...hidden, ...SHORT, city };
  for (const [name, value] of Object.entries(fields)) {
    for (const each of Array.isArray(value) ? value : [value]) form.append(name, String(each));
  }
  const context: PostContext = {
    apply,
    proof: {} as PostContext['proof'],
    own,
    proved: () => {
      throw new Error('a browser was given a pass');
    },
    taken: { allowed: true } as PostContext['taken'],
  };
  return performOne(context, readPosted(form));
}

test(
  'an acceptance that was taken back leaves the form as it was, and a change made with it is saved',
  async () => {
    const { id: season } = await openSeason(world);
    const { slug } = await adminRow<{ slug: string }>(
      world,
      'select slug from season where id = $1',
      [season],
    );
    const person = await seedPerson(world, {
      email: newAddress('sent'),
      verified: true,
      locale: 'en',
    });
    const draft = await fillApplication(world, person, season, { birthDate: '1996-03-05' });
    await submitOwn(world, person, draft, randomUUID());
    const apply = await contextOf(slug, person);
    const before = await drawn(apply, person);
    const real = await versionOf(world, draft.id);
    expect(before.expected).toBe(real);

    const coordinator = await seedStaff(world, [{ role: 'coordinator', season }]);
    await asStaff(world, coordinator, 'applications.decide', (client) =>
      changeStatus(client, {
        application: draft.id,
        to: 'accepted',
        expected: real,
        email: false,
        settings: sendSettings(),
      }),
    );
    const undone = await asStaff(world, coordinator, 'applications.decide', (client) =>
      undoStatus(client, { application: draft.id, expected: real + 1 }),
    );
    expect(undone).toBe('undone');
    const raised = await versionOf(world, draft.id);
    expect(raised).toBeGreaterThan(real);
    expect(await drawn(apply, person)).toEqual(before);

    expect(await post(apply, person, { ...before, expected: raised }, 'Alt Sat')).toMatchObject({
      state: 'refused',
      reason: 'stale',
    });
    expect(await post(apply, person, before, 'Satul Nou')).toMatchObject({ state: 'sent' });
    const { city } = await adminRow<{ city: string }>(
      world,
      `select core ->> 'city' as city from application where id = $1`,
      [draft.id],
    );
    expect(city).toBe('Satul Nou');
    expect((await drawn(apply, person)).expected).toBe(real + 1);
  },
  LONG_TIMEOUT,
);
