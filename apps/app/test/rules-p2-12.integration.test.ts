/**
 * The rules of notifications that live in the code of `app` (docs/hardening.md, P2-12): the answer of
 * /notifications/<id> for an id that is not the person's, the posts the settings accept, the count of what is not
 * read, the list that is read when it is seen (docs/slices/P1-23.md, section 10), and the devices of a person who signs
 * out on every device. The database is this file's own, with invented people written through the superuser.
 */
import { createPool, withClient } from '@platform/db/client';
import type { RouteContext } from '@robyrew/astro-logto';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { asOwn } from '../src/applicant.ts';
import { settingsAction } from '../src/components/notifications/actions.ts';
import { bellCount, loadList, loadSeen } from '../src/components/notifications/load.ts';
import { signOutEverywhere } from '../src/components/portal/actions.ts';
import { formRefusalOf } from '../src/components/staff/refusal.ts';
import { UnknownAction } from '../src/components/staff/form.ts';
import { GET as openNotification } from '../src/pages/notifications/[notification].ts';

const LONG_TIMEOUT = 90_000;
const FIRST = '5eed0014-0000-4000-8000-000000000601';
const SECOND = '5eed0014-0000-4000-8000-000000000602';

let database: MigratedDatabase;
let app: pg.Pool;

async function admin(text: string, values: unknown[] = []): Promise<pg.QueryResult> {
  return withClient(database.urls.admin, (client) => client.query(text, values));
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  app = createPool(database.urls.app, 4);
  await admin(
    `insert into person (id, given_name, family_name, source) values
       ($1, 'First', 'Example', 'staff'), ($2, 'Second', 'Example', 'staff')`,
    [FIRST, SECOND],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await admin('delete from notification');
  await admin('delete from notification_pref');
});

/** A notice of an answer, from an hour ago: one that can still be taken back is told to nobody (P1-24, 2.3, rule 10). */
async function addNotification(person: string): Promise<string> {
  const result = await admin(
    `insert into notification (person_id, kind, created_at)
     values ($1, 'application_status', now() - interval '1 hour') returning id::text as id`,
    [person],
  );
  return (result.rows as { id: string }[])[0]?.id ?? '';
}

describe('/notifications/<id>', () => {
  async function open(person: string | undefined, id: string): Promise<Response> {
    const locals = {
      access: { person },
      services: () => ({ pool: app }),
      requestId: 'example-request',
    };
    const url = new URL(`https://app.example.org/notifications/${id}`);
    return openNotification({ params: { notification: id }, locals, url } as unknown as Parameters<
      typeof openNotification
    >[0]);
  }

  test('leads the person on from their own notification, and is 404 for another person’s id', async () => {
    const mine = await addNotification(FIRST);
    const theirs = await addNotification(SECOND);

    const own = await open(FIRST, mine);
    expect(own.status).toBe(303);
    expect(own.headers.get('Location')).toBe('/applications?list=all');

    const other = await open(FIRST, theirs);
    expect(other.status).toBe(404);
    const unread = await admin(`select read_at from notification where id = $1`, [theirs]);
    expect(unread.rows).toEqual([{ read_at: null }]);
  });

  test('is 404 for an id of another form and for a request without a person', async () => {
    const mine = await addNotification(FIRST);
    expect((await open(FIRST, 'not-an-id')).status).toBe(404);
    expect((await open(undefined, mine)).status).toBe(404);
  });
});

describe('the settings post (settingsAction)', () => {
  const post = (fields: Record<string, string>): Promise<string> =>
    asOwn(app, FIRST, (client) => settingsAction(client, FIRST, new URLSearchParams(fields), 'en'));

  async function muted(): Promise<{ kind: string; enabled: boolean }[]> {
    const rows = await admin(
      `select kind, enabled from notification_pref where person_id = $1 order by kind`,
      [FIRST],
    );
    return rows.rows as { kind: string; enabled: boolean }[];
  }

  test('takes mute for a written kind with muted=true or muted=false', async () => {
    expect(await post({ action: 'mute', kind: 'announcement', muted: 'true' })).toBe('saved');
    expect(await muted()).toEqual([{ kind: 'announcement', enabled: false }]);
    expect(await post({ action: 'mute', kind: 'announcement', muted: 'false' })).toBe('saved');
    expect(await muted()).toEqual([{ kind: 'announcement', enabled: true }]);
  });

  test.each([
    ['a kind that nothing writes yet', { action: 'mute', kind: 'chat_message', muted: 'true' }],
    ['a kind that is none', { action: 'mute', kind: 'bogus', muted: 'true' }],
    ['no kind', { action: 'mute', muted: 'true' }],
    ['muted spelled another way', { action: 'mute', kind: 'announcement', muted: 'yes' }],
    ['muted left out', { action: 'mute', kind: 'announcement' }],
    ['an action the page does not know', { action: 'erase', kind: 'announcement', muted: 'true' }],
    ['no action', { kind: 'announcement', muted: 'true' }],
  ])('refuses %s with a 400 and writes nothing', async (_label, fields) => {
    const error = await post(fields).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UnknownAction);
    expect(formRefusalOf(error)).toEqual({ kind: 'form', status: 400 });
    expect(await muted()).toEqual([]);
  });
});

describe('the count of the bell (bellCount)', () => {
  test('is the number of unread notifications of the person', async () => {
    await addNotification(FIRST);
    await addNotification(FIRST);
    await addNotification(SECOND);
    expect(await bellCount(app, FIRST)).toBe(2);
  });

  test('is nothing, and does not throw, when it cannot be read', async () => {
    const closed = createPool(database.urls.app, 1);
    await closed.end();
    expect(await bellCount(closed, FIRST)).toBeUndefined();
    expect(await bellCount(undefined, FIRST)).toBeUndefined();
    expect(await bellCount(app, undefined)).toBeUndefined();
  });
});

describe('the list that is read when it is seen (loadSeen)', () => {
  /** A notification of `person`, of an announcement so many minutes ago. */
  const told = async (person: string, minutes: number): Promise<string> => {
    const id = await addNotification(person);
    await admin(
      `update notification set created_at = now() - make_interval(mins => $2) where id = $1`,
      [id, minutes],
    );
    return id;
  };

  test('gives what was not read as not read, marks it, and touches nobody else’s', async () => {
    const newer = await told(FIRST, 5);
    const older = await told(FIRST, 90);
    await told(SECOND, 10);
    const seen = await asOwn(app, FIRST, loadSeen);
    expect(seen.rows.map(({ id }) => id)).toEqual([newer, older]);
    expect(seen.rows.map(({ readAt }) => readAt)).toEqual([null, null]);
    expect(await bellCount(app, FIRST)).toBe(0);
    expect(await bellCount(app, SECOND)).toBe(1);
    // Seen again the rows are read, and the instant of the first time stays.
    const [first] = (await asOwn(app, FIRST, loadSeen)).rows;
    const [again] = (await asOwn(app, FIRST, loadSeen)).rows;
    expect(first?.readAt).toBeInstanceOf(Date);
    expect(again?.readAt).toEqual(first?.readAt);
  });

  test('marks what is older than the page it shows, which no list reaches, and nothing without a list seen', async () => {
    for (let minutes = 1; minutes <= 52; minutes += 1) await told(FIRST, minutes);
    // The control: the list read ahead of the person, or beside another page, marks nothing.
    expect((await asOwn(app, FIRST, loadList)).rows).toHaveLength(50);
    expect(await bellCount(app, FIRST)).toBe(52);
    expect((await asOwn(app, FIRST, loadSeen)).rows).toHaveLength(50);
    expect(await bellCount(app, FIRST)).toBe(0);
  });
});

// docs/hardening.md, review H7: a device that is not in the person's hands went on telling their notices.
describe('the devices of a person who signs out on every device (signOutEverywhere)', () => {
  const leaving = new Response(null, { status: 303 });

  /** Presses the button as `person`; gives the accounts signed out and how many devices were left at that moment. */
  async function press(person: string | undefined): Promise<[string, number][]> {
    const ended: [string, number][] = [];
    const auth = {
      signOutEverywhere: async (_context: unknown, sub: string): Promise<Response> => {
        ended.push([sub, (await devices()).length]);
        return leaving;
      },
    };
    const answer = await signOutEverywhere(
      {} as RouteContext,
      { auth, pool: app },
      { sub: 'example-account', person },
    );
    expect(answer).toBe(leaving);
    return ended;
  }

  async function devices(): Promise<string[]> {
    const result = await admin(
      'select person_id::text as person from push_subscription order by person_id, endpoint',
    );
    return (result.rows as { person: string }[]).map((row) => row.person);
  }

  beforeEach(async () => {
    await admin('delete from push_subscription');
    for (const [person, name] of [
      [FIRST, 'phone'],
      [FIRST, 'laptop'],
      [SECOND, 'tablet'],
    ] as const) {
      await admin(
        `insert into push_subscription (person_id, endpoint, p256dh, auth, locale)
         values ($1, $2, $3, $4, 'en')`,
        [
          person,
          `https://fcm.googleapis.com/fcm/send/${name}`,
          `B${'A'.repeat(86)}`,
          'A'.repeat(22),
        ],
      );
    }
  });

  test('are all removed before the sessions end, and nobody else’s is', async () => {
    expect(await devices()).toEqual([FIRST, FIRST, SECOND]);
    expect(await press(FIRST)).toEqual([['example-account', 1]]);
    expect(await devices()).toEqual([SECOND]);
  });

  test('are nobody’s for an account without a person, which is signed out all the same', async () => {
    expect(await press(undefined)).toEqual([['example-account', 3]]);
    expect(await devices()).toEqual([FIRST, FIRST, SECOND]);
  });
});
