/**
 * The backups on `/settings/server` and the suspension of a person without an account on
 * `/everyone/[person]` (0080_loose_ends.sql; docs/slices/P1-20.md, docs/slices/P2-01.md), over HTTP against
 * the built service, on a database of the file's own; and the post of a suspension, `performSuspension`, called
 * on that database, since its route asks for a recent step-up. The build must be current: run
 * `npm run build -w @platform/app` before this file. Every person and address is invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { asAdmin } from '../../../packages/apply/test/support.ts';
import { loadActor } from '../../../packages/db/src/actor.ts';
import { translator } from '../../../packages/i18n/src/index.ts';
import { performSuspension } from '../src/components/people/actions.ts';
import { mainOf, textOf } from './support/application-page.ts';
import {
  type AppWorld,
  headerOf,
  LONG_TIMEOUT,
  member,
  type Member,
  startWorld,
} from './support/application-world.ts';

const t = translator('en');

let world: AppWorld;
let admin: Member;

async function rows<R extends object>(text: string, values: unknown[] = []): Promise<R[]> {
  return asAdmin(world, async (client) => (await client.query(text, values)).rows as R[]);
}

beforeAll(async () => {
  world = await startWorld();
  admin = await member(world, { givenName: 'Ari' });
  world.factors.set(admin.sub, 'totp');
  await rows(
    `insert into role_assignment (person_id, role, scope_type, granted_by, reason, active)
     values ($1, 'system_admin', 'org', $2, 'A role of the test', true)`,
    [admin.person, world.staff],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.close();
}, LONG_TIMEOUT);

describe('the backups on the page of the server', () => {
  /** The text of the page, with that of the parts that are closed. */
  async function page(): Promise<string> {
    const answer = await admin.get('/settings/server');
    expect(answer.status).toBe(200);
    return textOf(mainOf(answer.body));
  }

  /** A copy that ended at the moment `at` names in SQL. */
  const record = (ok: boolean, at: string, copy: string | null = null): Promise<object[]> =>
    rows(
      `insert into system_probe (kind, target, ok, value, copy, observed_at)
       values ('backup', 'platform', $1, $2, $3, ${at})`,
      [ok, ok ? 312_000_000 : null, copy],
    );

  beforeEach(() => rows(`delete from system_probe where kind = 'backup'`));

  test('the address the figures had leads on to it', async () => {
    const answer = await admin.get('/admin/system');
    expect(answer.status).toBe(303);
    expect(headerOf(answer, 'location')).toBe('/settings/server');
  });

  test('says that they are not measured until one is recorded', async () => {
    const text = await page();
    expect(text).toContain(t('system.backup.emptyText'));
    expect(text).not.toContain(t('server.well'));
  });

  test('draws the last good copy by its day, hour and size, with its name', async () => {
    await record(true, 'now()', '20270301T031000Z');
    const text = await page();
    expect(text).toContain(t('server.backup.good'));
    expect(text).toMatch(/(Today|Yesterday), \d{2}:\d{2}/);
    expect(text).toContain('312 MB');
    expect(text).toContain('20270301T031000Z');
    expect(text).not.toContain(t('server.fault.backup.late'));
  });

  test('says that there is no new one when the last good copy is older than 36 hours', async () => {
    await record(true, `now() - interval '37 hours'`);
    expect(await page()).toContain(t('server.fault.backup.late'));
  });

  test('says that the latest copy failed, and still draws the last good one', async () => {
    await record(true, `now() - interval '24 hours'`);
    await record(false, 'now()');
    const text = await page();
    expect(text).toContain('312 MB');
    // The copy of last night is named so; at another hour of the day it is the last one.
    const titles = [t('server.fault.backup.night'), t('server.fault.backup.failed')];
    expect(titles.filter((title) => text.includes(title))).toHaveLength(1);
    expect(text).not.toContain(t('server.fault.backup.late'));
  });

  test('says so when no copy ever succeeded', async () => {
    await record(false, 'now()');
    expect(await page()).toContain(t('server.fault.backup.none'));
  });
});

describe('the suspension of a person without an account', () => {
  async function imported(): Promise<string> {
    const [row] = await rows<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Nora', 'Example', 'imported')
       returning id::text as id`,
    );
    if (row === undefined) throw new Error('The insert of a person gave no row');
    return row.id;
  }

  /** The page of the person, or the sheet of it that `query` names. */
  async function page(person: string, query = '?access=suspend'): Promise<string> {
    const answer = await admin.get(`/everyone/${person}${query}`);
    expect(answer.status).toBe(200);
    return textOf(mainOf(answer.body));
  }

  test('the address the page had leads on to the one it has, for whoever passes its guard', async () => {
    const bare = await imported();
    const answer = await admin.get(`/admin/people/${bare}?done=reinstate`);
    expect(answer.status).toBe(303);
    expect(headerOf(answer, 'location')).toBe(`/everyone/${bare}?done=reinstate`);
  });

  test('the sheet says what it stops for them, and in other words for a person with an account', async () => {
    const bare = await imported();
    const withAccount = await member(world, { givenName: 'Paula' });
    await rows(`update person set source = 'staff' where id = $1`, [withAccount.person]);
    const [without, with_] = [await page(bare), await page(withAccount.person)];
    expect(without).toContain(t('people.suspend.textNoAccount'));
    expect(without).not.toContain(t('people.suspend.text'));
    expect(with_).toContain(t('people.suspend.text'));
    expect(with_).not.toContain(t('people.suspend.textNoAccount'));
    expect(await page(admin.person).catch(() => '')).not.toContain(t('people.suspend.text'));
  });

  test('is posted and lifted, drops no session, and is refused to the actor themself', async () => {
    const bare = await imported();
    const actor = await loadActor(world.pool, admin.person, { secondFactor: true });
    if (actor === undefined) throw new Error('The System Admin could not be loaded');
    const revoke = vi.fn(() => Promise.resolve());
    const post = (person: string, suspend: 'yes' | 'no'): Promise<object> =>
      performSuspension(world.pool, actor, {
        person,
        form: new URLSearchParams({ suspend, confirm: 'yes' }),
        revoke,
      });
    expect(await post(bare, 'yes')).toEqual({ done: 'suspendPerson' });
    expect(await post(bare, 'yes')).toEqual({ refused: 'state' });
    const suspended = await page(bare);
    expect(suspended).toContain(t('people.reinstate.textNoAccount'));
    expect(await page(bare, '')).toContain('No account can take this record over');
    const listed = await admin.get('/everyone?state=suspended');
    expect(textOf(mainOf(listed.body))).toContain('Nora Example');

    expect(await post(bare, 'no')).toEqual({ done: 'reinstate' });
    expect(await page(bare)).toContain(t('people.suspend.textNoAccount'));
    expect(await post(admin.person, 'yes')).toEqual({ refused: 'own' });
    expect(revoke).not.toHaveBeenCalled();
  });
});
