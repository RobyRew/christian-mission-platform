/**
 * What an applicant is told of their application (docs/slices/P1-24.md, 2.3, rule 10; src/told.ts), over a migrated
 * database and through the services the pages read: for as long as an answer can be taken back the person reads what they
 * read before it, that somebody of the office opened the application is said nowhere and to nobody, and an application the
 * office closed is not one its applicant withdrew. Every name is invented.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { listNotifications, markAllRead, unreadCount } from '../../email/src/notify/store.ts';
import {
  listOwnApplications,
  readOwnApplication,
  withdrawApplication,
} from '../src/application.ts';
import { readDashboard } from '../src/portal/dashboard.ts';
import { changeStatus, UNDO_SECONDS, undoStatus } from '../src/staff/decide.ts';
import { insertRow, type Row, type RowsSeason, seedRowsSeason } from './staff-rows.ts';
import { asStaff, seedStaff, type Status } from './staff-support.ts';
import {
  adminRows,
  asAdmin,
  asOwner,
  LONG_TIMEOUT,
  makeWorld,
  sendSettings,
  type World,
} from './support.ts';

let world: World;
let season: RowsSeason;
let coordinator: string;

beforeAll(async () => {
  world = await makeWorld();
  season = await seedRowsSeason(world, { name: 'Example Summer' });
  coordinator = await seedStaff(world, [{ role: 'coordinator', season: season.id }]);
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

async function decide(row: Row, to: Exclude<Status, 'draft'>, email = true): Promise<void> {
  const version = await versionOf(row);
  await asStaff(world, coordinator, 'applications.decide', (client) =>
    changeStatus(client, {
      application: row.id,
      to,
      expected: version,
      email,
      settings: sendSettings(),
    }),
  );
}

async function versionOf(row: Row): Promise<number> {
  const [found] = await adminRows<{ version: number }>(
    world,
    'select version from application where id = $1',
    [row.id],
  );
  return found?.version ?? 0;
}

/** Everything the person's pages are told of the application, in their own context. */
async function told(row: Row) {
  return asOwner(world, row.person, async (client) => {
    const own = await readOwnApplication(client, null, {
      person: row.person,
      application: row.id,
    });
    const [listed] = await listOwnApplications(client, row.person);
    const dashboard = await readDashboard(client, row.person, new Date('2029-06-01T12:00:00Z'));
    return {
      status: own.status,
      closedByUs: own.closedByUs,
      version: own.toldVersion,
      asks: own.guardian.canAsk,
      listed: listed?.status,
      home: dashboard.seasons.map((each) => [each.next, each.guardian]),
      notices: (await listNotifications(client)).map((each) => each.detail),
      unread: await unreadCount(client),
    };
  });
}

/** Moves what was decided about an application so many seconds back, as if it had been decided then. */
async function ago(row: Row, seconds: number): Promise<void> {
  await asAdmin(world, async (client) => {
    await client.query('begin');
    await client.query('alter table application_event disable trigger user');
    await client.query(
      `update application_event set created_at = created_at - make_interval(secs => $2)
        where application_id = $1`,
      [row.id, seconds],
    );
    await client.query(
      'alter table application_event enable always trigger application_event_guard',
    );
    await client.query(
      'alter table application_event enable always trigger application_event_guard_truncate',
    );
    await client.query(
      `update notification set created_at = created_at - make_interval(secs => $2) where person_id = $1`,
      [row.person, seconds],
    );
    await client.query('commit');
  });
}

const sent = (): Promise<Row> => insertRow(world, { season, status: 'submitted' });

describe('an answer that can still be taken back', () => {
  test.each(['accepted', 'waitlisted', 'declined', 'withdrawn'] as const)(
    '%s, with no email: the person reads what they read before, and the answer once it stands',
    async (to) => {
      const row = await sent();
      const before = await told(row);
      expect(before).toMatchObject({ status: 'submitted', listed: 'submitted', notices: [] });

      await decide(row, to, false);
      expect(await told(row)).toEqual(before);

      await ago(row, UNDO_SECONDS + 1);
      // A withdrawal has no notice: the page and the email say it.
      const notices = to === 'withdrawn' ? [] : [to];
      expect(await told(row)).toMatchObject({
        status: to,
        listed: to,
        notices,
        unread: notices.length,
        version: before.version + 1,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'a minor whose parent has not answered is still offered to ask them',
    async () => {
      const row = await insertRow(world, { season, status: 'submitted', birthDate: '2012-06-01' });
      const before = await told(row);
      expect(before).toMatchObject({ asks: true, home: [['sent', 'unasked']] });
      await decide(row, 'declined', false);
      expect(await told(row)).toEqual(before);
      await ago(row, UNDO_SECONDS + 1);
      expect(await told(row)).toMatchObject({ asks: false, home: [['declined', null]] });
    },
    LONG_TIMEOUT,
  );

  test(
    'taken back, it was never there',
    async () => {
      const row = await sent();
      const before = await told(row);
      await decide(row, 'accepted');
      const expected = await versionOf(row);
      const undone = await asStaff(world, coordinator, 'applications.decide', (client) =>
        undoStatus(client, { application: row.id, expected }),
      );
      expect(undone).toBe('undone');
      expect(await told(row)).toEqual(before);
      await ago(row, UNDO_SECONDS + 1);
      expect(await told(row)).toEqual(before);
    },
    LONG_TIMEOUT,
  );

  test(
    'a notice that waits is not marked read by "all read"',
    async () => {
      const row = await sent();
      await decide(row, 'waitlisted');
      expect(await asOwner(world, row.person, (client) => markAllRead(client))).toBe(0);
      await ago(row, UNDO_SECONDS + 1);
      expect(await told(row)).toMatchObject({ unread: 1 });
      expect(await asOwner(world, row.person, (client) => markAllRead(client))).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'what the person does themselves counts at once',
    async () => {
      const row = await sent();
      const version = await versionOf(row);
      await asOwner(world, row.person, (client) =>
        withdrawApplication(client, {
          person: row.person,
          application: row.id,
          version,
          settings: sendSettings(),
        }),
      );
      expect(await told(row)).toMatchObject({ status: 'withdrawn', closedByUs: false });
    },
    LONG_TIMEOUT,
  );

  test(
    'also while an answer they do not know of can be taken back',
    async () => {
      const row = await sent();
      // The form in their hands is the one from before the answer.
      const { version } = await told(row);
      await decide(row, 'waitlisted');
      await asOwner(world, row.person, (client) =>
        withdrawApplication(client, {
          person: row.person,
          application: row.id,
          version,
          settings: sendSettings(),
        }),
      );
      expect(await told(row)).toMatchObject({
        status: 'withdrawn',
        listed: 'withdrawn',
        closedByUs: false,
      });
    },
    LONG_TIMEOUT,
  );
});

test(
  'a form drawn before an answer was told is stale once it is, and one drawn before the reading began is not',
  async () => {
    const withdraw = (row: Row, version: number): Promise<void> =>
      asOwner(world, row.person, (client) =>
        withdrawApplication(client, {
          person: row.person,
          application: row.id,
          version,
          settings: sendSettings(),
        }),
      );
    const answered = await sent();
    const { version: drawn } = await told(answered);
    await decide(answered, 'accepted');
    await ago(answered, UNDO_SECONDS + 1);
    await expect(withdraw(answered, drawn)).rejects.toMatchObject({ code: 'stale' });
    expect(await told(answered)).toMatchObject({ status: 'accepted' });

    const opened = await sent();
    const { version } = await told(opened);
    await decide(opened, 'in_review');
    await ago(opened, UNDO_SECONDS + 1);
    await withdraw(opened, version);
    expect(await told(opened)).toMatchObject({ status: 'withdrawn' });
  },
  LONG_TIMEOUT,
);

describe('that somebody of the office opened it', () => {
  test(
    'sends no email, stands in no list of notices and changes nothing on their pages, then or later',
    async () => {
      const row = await sent();
      const before = await told(row);
      await decide(row, 'in_review', true);
      const mails = await adminRows(world, 'select id from email_outbox where recipient = $1', [
        row.email,
      ]);
      expect(mails).toEqual([]);
      expect(await told(row)).toEqual(before);
      await ago(row, UNDO_SECONDS + 1);
      expect(await told(row)).toEqual(before);
      // It holds for the form alone, which asks the application itself.
      const own = await asOwner(world, row.person, (client) =>
        readOwnApplication(client, null, { person: row.person, application: row.id }),
      );
      expect(own.editable).toBe(false);
    },
    LONG_TIMEOUT,
  );

  test(
    'is told when an answered application is opened again',
    async () => {
      const row = await insertRow(world, { season, status: 'declined' });
      await decide(row, 'in_review', true);
      const mails = await adminRows(world, 'select id from email_outbox where recipient = $1', [
        row.email,
      ]);
      expect(mails).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );
});

test(
  'an application the office withdrew is closed by us, and one its applicant withdrew is not',
  async () => {
    const row = await sent();
    await decide(row, 'withdrawn', false);
    await ago(row, UNDO_SECONDS + 1);
    expect(await told(row)).toMatchObject({ status: 'withdrawn', closedByUs: true });
  },
  LONG_TIMEOUT,
);
