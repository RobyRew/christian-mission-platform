/**
 * The rules of notifications and web push that live in the database and in the stores of `notify`
 * (docs/hardening.md, P2-12), against the seeded database of this file: what writes a notification and what
 * it skips, who may read and change one, the replacement of a device by endpoint, and the claim and the
 * record of a push run. Each refusal is set beside the same call made by someone allowed. People are invented
 * and written through the superuser.
 */
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { withClient } from '@platform/db/client';
import { type Context, withContext } from '@platform/db/context';
import { seed } from '@platform/db/seed';
import { SEED_SEASONS } from '@platform/db/seed/data';

import { tellOpenings } from '../src/notices/openings.ts';
import { claimPushes, MOST_FAILURES, PUSH_HOURS, recordPushes } from '../src/notify/delivery.ts';
import { addDevice } from '../src/notify/devices.ts';
import { NotifyError } from '../src/notify/errors.ts';
import { openNotification } from '../src/notify/store.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';

const LONG_TIMEOUT = 90_000;
const INSUFFICIENT_PRIVILEGE = '42501';

const FIRST = '5eed0014-0000-4000-8000-000000000501';
const SECOND = '5eed0014-0000-4000-8000-000000000502';
const THIRD = '5eed0014-0000-4000-8000-000000000503';

const P256DH = `B${'A'.repeat(86)}`;
const AUTH = 'A'.repeat(22);
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/example-one';

let database: MigratedDatabase | undefined;
let appPool: pg.Pool | undefined;
let workerPool: pg.Pool | undefined;
let adminPool: pg.Pool | undefined;
let season = '';

function db(): MigratedDatabase {
  if (database === undefined) throw new Error('The migrated database is missing.');
  return database;
}

function pool(value: pg.Pool | undefined): pg.Pool {
  if (value === undefined) throw new Error('A pool of the test is missing.');
  return value;
}

async function admin(text: string, values: unknown[] = []): Promise<pg.QueryResult> {
  return withClient(db().urls.admin, (client) => client.query(text, values));
}

function ownContext(person: string, purpose?: string): Context {
  return {
    actor: {
      person,
      permissions: [],
      regions: [],
      seasons: purpose === undefined ? [] : [season],
      teams: [],
      ...(purpose === undefined ? {} : { purpose }),
    },
  };
}

const MAIL = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org'],
  appOrigin: 'https://app.example.org',
};

const PUSH_RUN: Context = { system: 'push-delivery' };

async function asApp<T>(context: Context, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  return withContext<T, pg.PoolClient>(pool(appPool), context, work);
}

function codeOf(error: unknown): string | undefined {
  return (error as { code?: string } | undefined)?.code;
}

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise resolved without an error');
}

async function peopleNotified(kind?: string): Promise<string[]> {
  const result = await admin(
    `select person_id::text as person from notification
      where ($1::text is null or kind = $1) order by person_id`,
    [kind ?? null],
  );
  return (result.rows as { person: string }[]).map((row) => row.person);
}

async function addNotification(
  person: string,
  options: { age?: string; pushed?: boolean; kind?: string } = {},
): Promise<string> {
  const result = await admin(
    `insert into notification (person_id, kind, created_at, pushed_at)
     values ($1, $2, now() - $3::interval, case when $4 then now() else null end)
     returning id::text as id`,
    [person, options.kind ?? 'task_due', options.age ?? '0 seconds', options.pushed ?? false],
  );
  return (result.rows as { id: string }[])[0]?.id ?? '';
}

async function addDeviceRow(person: string, name: string, failures = 0): Promise<string> {
  const result = await admin(
    `insert into push_subscription (person_id, endpoint, p256dh, auth, locale, failures)
     values ($1, $2, $3, $4, 'en', $5) returning id::text as id`,
    [person, `https://fcm.googleapis.com/fcm/send/${name}`, P256DH, AUTH, failures],
  );
  return (result.rows as { id: string }[])[0]?.id ?? '';
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  season = SEED_SEASONS[0]?.id ?? '';
  if (season === '') throw new Error('The seed has no season.');
  appPool = new pg.Pool({ connectionString: db().urls.app, max: 4 });
  workerPool = new pg.Pool({ connectionString: db().urls.worker, max: 4 });
  adminPool = new pg.Pool({ connectionString: db().urls.admin, max: 2 });
  await admin(
    `insert into person (id, given_name, family_name, source) values
       ($1, 'First', 'Example', 'staff'),
       ($2, 'Second', 'Example', 'staff'),
       ($3, 'Third', 'Example', 'staff')`,
    [FIRST, SECOND, THIRD],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await appPool?.end();
  await workerPool?.end();
  await adminPool?.end();
  await database?.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await admin('delete from notification');
  await admin('delete from push_subscription');
  await admin('delete from notification_pref');
});

describe('a muted kind writes no notification (notification_add)', () => {
  test('is skipped for the person who muted the kind, written for them in another kind and for others', async () => {
    await admin(
      `insert into notification_pref (person_id, kind, enabled) values ($1, 'task_due', false)`,
      [FIRST],
    );
    for (const person of [FIRST, SECOND]) {
      await admin(`select notification_add($1, 'task_due', null, null, null)`, [person]);
    }
    await admin(`select notification_add($1, 'task_assigned', null, null, null)`, [FIRST]);

    const rows = await admin(
      `select person_id::text as person, kind from notification order by person_id, kind`,
    );
    expect(rows.rows).toEqual([
      { person: FIRST, kind: 'task_assigned' },
      { person: SECOND, kind: 'task_due' },
    ]);
  });

  test('a kind that was muted and switched on again is written', async () => {
    await admin(
      `insert into notification_pref (person_id, kind, enabled) values ($1, 'task_due', true)`,
      [FIRST],
    );
    await admin(`select notification_add($1, 'task_due', null, null, null)`, [FIRST]);
    expect(await peopleNotified('task_due')).toEqual([FIRST]);
  });
});

describe('an announcement notifies the season but its author, from a context made for announcements.write', () => {
  const insertAnnouncement = (client: pg.PoolClient): Promise<unknown> =>
    client.query(
      `insert into announcement (season_id, title, body, emailed)
       values ($1, '{"en": "Example title"}', '{"en": "Example words"}', false)`,
      [season],
    );

  async function recipientsOf(author: string): Promise<string[]> {
    const rows = await asApp(ownContext(author, 'announcements.write'), async (client) => {
      const result = await client.query(
        `select person::text as person from announcement_recipients($1)`,
        [season],
      );
      return result.rows as { person: string }[];
    });
    return rows.map((row) => row.person).sort();
  }

  async function author(): Promise<string> {
    const result = await admin(
      `select person_id::text as person from application
        where season_id = $1 and status = 'accepted' order by person_id limit 1`,
      [season],
    );
    return (result.rows as { person: string }[])[0]?.person ?? '';
  }

  test('writes one for each person of the season but the author, who is one of them', async () => {
    const writer = await author();
    const everyone = await recipientsOf(writer);
    expect(everyone).toContain(writer);
    expect(everyone.length).toBeGreaterThan(1);

    await asApp(ownContext(writer, 'announcements.write'), insertAnnouncement);

    expect(await peopleNotified('announcement')).toEqual(everyone.filter((p) => p !== writer));
  });

  test('writes none when the context is not made for announcements.write', async () => {
    const writer = await author();
    await admin(
      `insert into announcement (season_id, title, body, emailed)
       values ($1, '{"en": "Example title"}', '{"en": "Example words"}', false)`,
      [season],
    );
    expect(await peopleNotified('announcement')).toEqual([]);

    // Holding the permission for the whole organisation lets the write through, and is no context made for it.
    const held: Context = {
      actor: {
        person: writer,
        permissions: ['announcements.write'],
        regions: [],
        seasons: [],
        teams: [],
      },
    };
    await asApp(held, insertAnnouncement);
    expect(await peopleNotified('announcement')).toEqual([]);

    await asApp(ownContext(writer, 'announcements.write'), insertAnnouncement);
    expect((await peopleNotified('announcement')).length).toBeGreaterThan(0);
  });
});

describe('an application status change notifies its person (application_status_notify)', () => {
  const DECIDE = 'applications.decide';

  async function applicationOf(status: string): Promise<{ id: string; person: string }> {
    const result = await admin(
      `select id::text as id, person_id::text as person from application
        where season_id = $1 and status = $2 and not minor order by id limit 1`,
      [season, status],
    );
    const row = (result.rows as { id: string; person: string }[])[0];
    if (row === undefined) throw new Error(`The seed has no ${status} application`);
    return row;
  }

  /** A change by `by`, who decides applications in the season (the guard of the table lets only that through). */
  async function change(id: string, status: string, by: string, withdrawn = false): Promise<void> {
    await withContext(pool(adminPool), ownContext(by, DECIDE), async (client) => {
      await client.query(
        `update application
            set status = $2, version = version + 1,
                withdrawn_at = case when $3 then now() else withdrawn_at end
          where id = $1`,
        [id, status, withdrawn],
      );
    });
  }

  async function written(): Promise<{ person: string; kind: string; detail: string | null }[]> {
    const rows = await admin(
      `select person_id::text as person, kind, detail from notification order by created_at`,
    );
    return rows.rows as { person: string; kind: string; detail: string | null }[];
  }

  test('each of in_review, waitlisted, declined and accepted writes one for the person, the status as its detail', async () => {
    const application = await applicationOf('accepted');
    for (const status of ['in_review', 'waitlisted', 'declined', 'in_review', 'accepted']) {
      await admin('delete from notification');
      await change(application.id, status, FIRST);
      expect(await written()).toEqual([
        { person: application.person, kind: 'application_status', detail: status },
      ]);
    }
  });

  test('a change to withdrawn writes none', async () => {
    const application = await applicationOf('accepted');
    await change(application.id, 'withdrawn', FIRST, true);
    expect(await written()).toEqual([]);
  });

  test('a status that does not change writes none', async () => {
    const application = await applicationOf('waitlisted');
    await change(application.id, 'waitlisted', FIRST);
    expect(await written()).toEqual([]);
    await change(application.id, 'declined', FIRST);
    expect(await written()).toHaveLength(1);
  });

  test('a change the person makes themselves writes none, the same change by another does', async () => {
    const application = await applicationOf('declined');
    // The guard of the table already refuses a decision on one's own application; it is set aside so that
    // the function of the notification is the only thing that stands between the change and the list.
    await admin('alter table application disable trigger application_guard');
    try {
      await withContext(pool(adminPool), ownContext(application.person), async (client) => {
        await client.query(
          `update application set status = 'in_review', version = version + 1 where id = $1`,
          [application.id],
        );
      });
      expect(await written()).toEqual([]);

      await withContext(pool(adminPool), ownContext(FIRST), async (client) => {
        await client.query(
          `update application set status = 'accepted', version = version + 1 where id = $1`,
          [application.id],
        );
      });
      expect(await written()).toEqual([
        { person: application.person, kind: 'application_status', detail: 'accepted' },
      ]);
    } finally {
      await admin('alter table application enable trigger application_guard');
    }
  });
});

describe('a team that is ready is told once (team_openings_tell of 0089_team_opening.sql)', () => {
  test('one notice and one email, neither with the team, its village or the function', async () => {
    const result = await admin(
      `select m.id::text as id, m.person_id::text as person, t.name as team
         from team_member m join team t on t.id = m.team_id
        where m.season_id = $1 and m.notified_at is null order by m.id limit 1`,
      [season],
    );
    const member = (result.rows as { id: string; person: string; team: string }[])[0];
    if (member === undefined) throw new Error('The seed has no team member not yet told');
    const run = () =>
      withContext(pool(workerPool), { system: 'team-opening' }, (client) =>
        tellOpenings(client, MAIL),
      );

    expect(await run()).toEqual({ told: 1, emailed: 1, refused: 0, waited: 0 });
    expect(
      (
        await admin(
          `select person_id::text as person, kind, subject_id, detail from notification order by created_at`,
        )
      ).rows,
    ).toEqual([{ person: member.person, kind: 'team_ready', subject_id: null, detail: null }]);
    const { rows } = await admin(
      `select kind, concat_ws(' ', subject, body_text, body_html) as text from email_outbox
        where kind like 'team.%'`,
    );
    for (const { kind, text } of rows as { kind: string; text: string }[]) {
      expect(kind).toBe('team.ready');
      expect(text).not.toContain(member.team);
    }

    expect((await run()).told).toBe(0);
    expect((await admin('select count(*)::integer as n from notification')).rows).toEqual([
      { n: 1 },
    ]);
  });

  test('a name no email takes keeps back that one email, and not the others', async () => {
    const members = (
      await admin(
        `update team_member m set opened_at = null, opened_how = null, notified_at = null
          where m.id in (
            select o.id from team_member o join person_contact c on c.person_id = o.person_id
             where o.season_id = $1 and c.verified_at is not null order by o.id limit 2
          )
          returning m.person_id::text as person`,
        [season],
      )
    ).rows as { person: string }[];
    expect(members).toHaveLength(2);
    const [odd] = members;
    const name = (await admin('select given_name as name from person where id = $1', [odd?.person]))
      .rows as { name: string }[];
    await admin('update person set given_name = $2 where id = $1', [odd?.person, 'Il\u0007inca']);
    try {
      expect(
        await withContext(pool(workerPool), { system: 'team-opening' }, (client) =>
          tellOpenings(client, MAIL),
        ),
      ).toEqual({ told: 2, emailed: 1, refused: 1, waited: 0 });
    } finally {
      await admin('update person set given_name = $2 where id = $1', [odd?.person, name[0]?.name]);
    }
  });
});

describe('what app_rw may do to a notification (grants and notification_self_read)', () => {
  test('cannot insert one', async () => {
    const error = await caught(
      asApp(ownContext(FIRST), (client) =>
        client.query(`insert into notification (person_id, kind) values ($1, 'task_due')`, [FIRST]),
      ),
    );
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await peopleNotified()).toEqual([]);
  });

  test('can mark its own read, not take the mark back, not change another column', async () => {
    const id = await addNotification(FIRST);

    const marked = await asApp(ownContext(FIRST), (client) =>
      client.query(`update notification set read_at = now() where id = $1`, [id]),
    );
    expect(marked.rowCount).toBe(1);

    const undone = await caught(
      asApp(ownContext(FIRST), (client) =>
        client.query(`update notification set read_at = null where id = $1`, [id]),
      ),
    );
    expect(codeOf(undone)).toBe(INSUFFICIENT_PRIVILEGE);

    for (const column of ["kind = 'task_assigned'", 'pushed_at = now()', 'created_at = now()']) {
      const changed = await caught(
        asApp(ownContext(FIRST), (client) =>
          client.query(`update notification set ${column} where id = $1`, [id]),
        ),
      );
      expect(codeOf(changed)).toBe(INSUFFICIENT_PRIVILEGE);
    }

    const stored = await admin(
      `select person_id::text as person, read_at is not null as read from notification where id = $1`,
      [id],
    );
    expect(stored.rows).toEqual([{ person: FIRST, read: true }]);
  });

  test('cannot mark another person’s read, nor its own in a context with a purpose', async () => {
    const id = await addNotification(FIRST);
    const other = await asApp(ownContext(SECOND), (client) =>
      client.query(`update notification set read_at = now() where id = $1`, [id]),
    );
    expect(other.rowCount).toBe(0);
    const purposed = await asApp(ownContext(FIRST, 'announcements.write'), (client) =>
      client.query(`update notification set read_at = now() where id = $1`, [id]),
    );
    expect(purposed.rowCount).toBe(0);
    const own = await asApp(ownContext(FIRST), (client) =>
      client.query(`update notification set read_at = now() where id = $1`, [id]),
    );
    expect(own.rowCount).toBe(1);
  });
});

describe('openNotification', () => {
  test('marks the person’s own read; another’s id and a malformed one are not_found', async () => {
    const mine = await addNotification(FIRST);
    const theirs = await addNotification(SECOND);

    const opened = await asApp(ownContext(FIRST), (client) => openNotification(client, mine));
    expect(opened.id).toBe(mine);
    expect(opened.readAt).toBeInstanceOf(Date);

    for (const id of [theirs, 'not-an-id', '5eed0014-0000-4000-8000-0000000009ff']) {
      const error = await caught(
        asApp(ownContext(FIRST), (client) => openNotification(client, id)),
      );
      expect(error).toBeInstanceOf(NotifyError);
      expect(error).toMatchObject({ code: 'not_found' });
    }
    const left = await admin(`select read_at from notification where id = $1`, [theirs]);
    expect(left.rows).toEqual([{ read_at: null }]);
  });
});

describe('push_subscribe', () => {
  const subscribe = (client: pg.PoolClient, endpoint = ENDPOINT): Promise<unknown> =>
    addDevice(client, { endpoint, p256dh: P256DH, auth: AUTH }, 'en');

  test('replaces the row of the same endpoint held by anyone', async () => {
    await asApp(ownContext(FIRST), (client) => subscribe(client));
    await asApp(ownContext(SECOND), (client) => subscribe(client));
    await asApp(ownContext(SECOND), (client) => subscribe(client, `${ENDPOINT}-other`));

    const rows = await admin(
      `select person_id::text as person, endpoint from push_subscription order by endpoint`,
    );
    expect(rows.rows).toEqual([
      { person: SECOND, endpoint: ENDPOINT },
      { person: SECOND, endpoint: `${ENDPOINT}-other` },
    ]);
  });

  test('refuses a context with a purpose and one without a person, takes a plain own context', async () => {
    const purposed = await caught(
      asApp(ownContext(FIRST, 'announcements.write'), (client) => subscribe(client)),
    );
    expect(codeOf(purposed)).toBe(INSUFFICIENT_PRIVILEGE);

    const personless = await caught(asApp(PUSH_RUN, (client) => subscribe(client)));
    expect(codeOf(personless)).toBe(INSUFFICIENT_PRIVILEGE);
    expect((await admin('select count(*)::integer as n from push_subscription')).rows).toEqual([
      { n: 0 },
    ]);

    await asApp(ownContext(FIRST), (client) => subscribe(client));
    expect((await admin('select count(*)::integer as n from push_subscription')).rows).toEqual([
      { n: 1 },
    ]);
  });
});

describe('claimPushes', () => {
  async function claim(): Promise<Awaited<ReturnType<typeof claimPushes>>> {
    return withContext<Awaited<ReturnType<typeof claimPushes>>, pg.PoolClient>(
      pool(workerPool),
      PUSH_RUN,
      (client) => claimPushes(client, new Date()),
    );
  }

  test('marks every due notification pushed, skips one older than a day, and a second claim gives nothing', async () => {
    const device = await addDeviceRow(FIRST, 'claim-one');
    const fresh = await addNotification(FIRST);
    const stale = await addNotification(FIRST, { age: `${PUSH_HOURS + 1} hours` });
    const noDevice = await addNotification(SECOND);
    const done = await addNotification(FIRST, { pushed: true });

    const first = await claim();
    expect(first.map((push) => [push.notification, push.device])).toEqual([[fresh, device]]);

    const marked = await admin(
      `select id::text as id, pushed_at is not null as pushed from notification order by id`,
    );
    const pushed = Object.fromEntries(
      (marked.rows as { id: string; pushed: boolean }[]).map((row) => [row.id, row.pushed]),
    );
    expect(pushed).toEqual({ [fresh]: true, [stale]: true, [noDevice]: true, [done]: true });

    expect(await claim()).toEqual([]);
  });
});

describe('recordPushes', () => {
  async function record(
    outcomes: Map<string, 'sent' | 'gone' | 'failed' | 'refused'>,
  ): Promise<void> {
    await withContext(pool(workerPool), PUSH_RUN, async (client) => {
      await recordPushes(client, outcomes, new Date());
    });
  }

  async function devicesLeft(): Promise<Record<string, number | null>> {
    const rows = await admin(`select id::text as id, failures from push_subscription`);
    return Object.fromEntries(
      (rows.rows as { id: string; failures: number }[]).map((r) => [r.id, r.failures]),
    );
  }

  test('a 2xx resets the failures, a gone device is removed, a failure is counted until the fifth', async () => {
    const sent = await addDeviceRow(FIRST, 'rec-sent', 3);
    const gone = await addDeviceRow(FIRST, 'rec-gone');
    const failing = await addDeviceRow(SECOND, 'rec-failing', 1);
    const last = await addDeviceRow(SECOND, 'rec-last', MOST_FAILURES - 1);

    await record(
      new Map([
        [sent, 'sent'],
        [gone, 'gone'],
        [failing, 'failed'],
        [last, 'failed'],
      ]),
    );

    expect(await devicesLeft()).toEqual({ [sent]: 0, [failing]: 2 });
    const stamped = await admin(
      `select sent_at is not null as stamped from push_subscription where id = $1`,
      [sent],
    );
    expect(stamped.rows).toEqual([{ stamped: true }]);
  });
});
