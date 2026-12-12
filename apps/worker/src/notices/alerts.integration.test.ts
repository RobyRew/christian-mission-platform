/**
 * The alerts of new contact messages, run through the queue (docs/slices/P1-14.md, acceptance test 36,
 * decisions 19 to 22, the contract of parts 2a and 2b, 11, 14 and 15, and rulings 18 and 19).
 *
 * The messages are sent as a visitor sends them, through `submit_contact_message` as the public site's role,
 * to routes that name a person or a role; the staff, their assignments and their choices are rows written
 * through the superuser. Time is moved by moving the state an alert left behind: fifteen minutes later is an
 * alert sent fifteen minutes earlier. The loop is the worker's, on the worker's role.
 *
 * The words of an alert are `alertMessage`'s (packages/email/test/notices.test.ts): here a message is
 * compared with the one that function gives for the recipient and the count.
 */
import { setTimeout as sleep } from 'node:timers/promises';

import { createLogger } from '@platform/core/log';
import { createPool } from '@platform/db/client';
import { withContext } from '@platform/db/context';
import { CONTACT_ALERTS_JOB, enqueue, fireSchedule } from '@platform/db/queue';
import { alertMessage } from '@platform/email/notices/alerts';
import { type Recipient } from '@platform/email/notices/recipients';
import { type TemplateSettings } from '@platform/email/settings';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../../packages/db/test/support/database.ts';
import { SCHEDULES } from '../queue/kinds.ts';
import { startQueue } from '../queue/loop.ts';
import { alertsHandler } from './alerts.ts';

const LONG_TIMEOUT = 60_000;
const DAY = 86_400_000;

const SETTINGS: TemplateSettings = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org', 'https://www.example.org'],
  appOrigin: 'https://app.example.org',
};

// --- the fixtures -------------------------------------------------------------------------------------

const SEASON = '5eed0214-0002-4000-8000-000000000001';

function reader(
  number: number,
  givenName: string,
  address: string,
  locale: Recipient['locale'],
): Recipient {
  const person = `5eed0214-0001-4000-8000-${String(number).padStart(12, '0')}`;
  return { person, givenName, address, locale };
}

const DIRECTOR = reader(1, 'Dorin', 'director.reader@example.org', 'en');
const COORDINATOR = reader(2, 'Clara', 'coordinator.reader@example.org', 'ro');
const SECOND_COORDINATOR = reader(3, 'Sorin', 'second.reader@example.org', 'en');
/** Holds the inbox for the messages addressed to them alone. */
const TREASURER = reader(4, 'Tudor', 'treasurer.reader@example.org', 'es');
/** A Coordinator who switched the alerts off. */
const SWITCHED_OFF = reader(5, 'Oana', 'switched.off@example.org', 'en');
/** The Coordinator of one season: the inbox is the organisation's, so a message to the role is not theirs. */
const SEASON_COORDINATOR = reader(6, 'Lia', 'season.only@example.org', 'en');
const STAFF = [
  DIRECTOR,
  COORDINATOR,
  SECOND_COORDINATOR,
  TREASURER,
  SWITCHED_OFF,
  SEASON_COORDINATOR,
];

/** The routes of the fixtures by whom each addresses; `general` is built in and addresses the Coordinators. */
const ROUTES = {
  coordinators: 'general',
  directors: 'to_directors',
  treasurer: 'to_the_treasurer',
  director: 'to_the_director',
  off: 'to_the_one_switched_off',
} as const;
type Route = keyof typeof ROUTES;

const VISITOR = {
  name: 'Visitor Example',
  email: 'curious.visitor@example.org',
  body: 'Good morning, an invented question about the lantern workshop.',
};

let database: MigratedDatabase;
let admin: pg.Pool;
let web: pg.Pool;
let worker: pg.Pool;
let written: string[];

beforeAll(async () => {
  database = await migratedDatabase();
  admin = createPool(database.urls.admin, 2);
  web = createPool(database.urls.web, 2);
  worker = createPool(database.urls.worker, 2);

  for (const one of STAFF) {
    await admin.query(
      `insert into person (id, given_name, family_name, locale, source)
       values ($1, $2, 'Example', $3, 'staff')`,
      [one.person, one.givenName, one.locale],
    );
    await admin.query(
      'insert into person_contact (person_id, email, verified_at) values ($1, $2, now())',
      [one.person, one.address],
    );
  }
  await admin.query(
    `insert into season (id, slug, name, time_zone)
     values ($1, 'lantern-camps', '{"en": "Lantern Camps"}', 'Europe/Bucharest')`,
    [SEASON],
  );
  await admin.query(
    `insert into role_assignment (person_id, role, scope_type, season_id, starts_at)
     select person, role, scope, season, now() - interval '30 days'
       from unnest($1::uuid[], $2::text[], $3::text[], $4::uuid[]) as t (person, role, scope, season)`,
    [
      STAFF.map((one) => one.person),
      ['director', 'coordinator', 'coordinator', 'treasurer', 'coordinator', 'coordinator'],
      ['org', 'org', 'org', 'org', 'org', 'season'],
      [null, null, null, null, null, SEASON],
    ],
  );
  await admin.query(
    `insert into notification_pref (person_id, kind, enabled) values ($1, 'contact_alert', false)`,
    [SWITCHED_OFF.person],
  );
  await admin.query(
    `insert into contact_route (key, label, addressed_role, addressed_person, position) values
       ($1, '{"en": "The Directors"}', 'director', null, 1),
       ($2, '{"en": "The Treasurer"}', null, $3, 2),
       ($4, '{"en": "The Director"}', null, $5, 3),
       ($6, '{"en": "Somebody else"}', null, $7, 4)`,
    [
      ROUTES.directors,
      ROUTES.treasurer,
      TREASURER.person,
      ROUTES.director,
      DIRECTOR.person,
      ROUTES.off,
      SWITCHED_OFF.person,
    ],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await worker.end();
  await web.end();
  await admin.end();
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  // The bound is of a day in UTC, which must not change under a test.
  const next = DAY - (Date.now() % DAY);
  if (next < 40_000) await sleep(next + 1_000);
  written = [];
  // The guard of the messages lets the retention job alone remove one: it is put aside for the reset.
  await admin.query(`
    begin;
    alter table contact_message disable trigger contact_message_guard;
    delete from contact_message;
    alter table contact_message enable always trigger contact_message_guard;
    delete from email_outbox;
    delete from notification_state;
    delete from job;
    commit;
  `);
}, LONG_TIMEOUT);

afterEach(() => {
  const secrets = [...STAFF.map((one) => one.address), ...Object.values(VISITOR)];
  for (const line of written) for (const secret of secrets) expect(line).not.toContain(secret);
});

/** Sends one message through the route, as the public site stores it. */
async function send(route: Route): Promise<void> {
  const answer = await web.query<{ stored: string }>(
    `select submit_contact_message(gen_random_uuid(), 'message', $1, 'en', $2, $3, $4, null) as stored`,
    [ROUTES[route], VISITOR.name, VISITOR.email, VISITOR.body],
  );
  expect(answer.rows[0]?.stored).toBe('stored');
}

/** Writes a message to the Directors that came so many hours ago, which the function cannot say. */
async function sentHoursAgo(hours: number): Promise<void> {
  await admin.query(
    `insert into contact_message
       (submission_id, kind, route, addressed_role, locale, name, email, body, created_at)
     values (gen_random_uuid(), 'message', $1, 'director', 'en', $2, $3, $4,
             now() - make_interval(hours => $5))`,
    [ROUTES.directors, VISITOR.name, VISITOR.email, VISITOR.body, hours],
  );
}

// --- running the job ----------------------------------------------------------------------------------

/** Queues one job of the alerts. */
async function queueJob(): Promise<string> {
  const { id } = await withContext(worker, { system: 'contact-alert' }, (client) =>
    enqueue(client, CONTACT_ALERTS_JOB, {}),
  );
  return id;
}

/** Runs the worker's loop on a pool of its own until it has no job that is due. */
async function work(): Promise<void> {
  const pool = createPool(database.urls.worker, 2);
  const queue = startQueue({
    pool,
    handlers: [alertsHandler(SETTINGS)],
    schedules: [],
    pollSeconds: 1,
    log: createLogger({
      service: 'worker',
      level: 'debug',
      write: (line) => written.push(line),
    }),
  });
  try {
    await queue.idle();
  } finally {
    await queue.stop();
    await pool.end();
  }
}

async function expectDone(id: string): Promise<void> {
  const job = await admin.query('select state, last_error from job where id = $1', [id]);
  expect(job.rows).toEqual([{ state: 'done', last_error: null }]);
}

/** Queues one job of the alerts, runs the worker's loop until it is idle and expects the job done. */
async function runAlerts(): Promise<void> {
  const id = await queueJob();
  await work();
  await expectDone(id);
}

interface Message {
  recipient: string;
  kind: string;
  priority: number;
  locale: string;
  subject: string;
  body_text: string;
  body_html: string;
  queued_by_system: string | null;
}

/** The alerts queued since the last call, by recipient; they are taken out of the outbox. */
async function taken(): Promise<Message[]> {
  const found = await admin.query<Message>(
    `with gone as (delete from email_outbox returning *)
     select recipient, kind, priority, locale, subject, body_text, body_html, queued_by_system
       from gone order by recipient`,
  );
  return found.rows;
}

/** Expects the alerts queued since the last look to be one for each recipient, with the count given. */
async function expectAlerts(
  ...alerts: readonly (readonly [recipient: Recipient, count: number])[]
): Promise<Message[]> {
  const sent = await taken();
  const expected = alerts
    .map(([recipient, count]) => {
      const { kind, locale, subject, text, html } = alertMessage(recipient, count, SETTINGS);
      return {
        recipient: recipient.address,
        kind,
        // Transactional: sent before any digest or campaign that waits (the table's 0).
        priority: 0,
        locale,
        subject,
        body_text: text,
        body_html: html,
        queued_by_system: 'contact-alert',
      };
    })
    .sort((a, b) => (a.recipient < b.recipient ? -1 : 1));
  expect(sent.map((message) => message.recipient)).toEqual(
    expected.map((message) => message.recipient),
  );
  expect(sent).toEqual(expected);
  return sent;
}

interface State {
  until: Date;
  today: boolean;
  sent: number;
}

async function stateOf(recipient: Recipient): Promise<State | undefined> {
  const found = await admin.query<State>(
    `select alerted_until as until, day = (now() at time zone 'UTC')::date as today,
            sent_on_day::int as sent
       from notification_state where person_id = $1 and kind = 'contact_alert'`,
    [recipient.person],
  );
  return found.rows[0];
}

/** Lets `minutes` pass since the last alerts, by moving them back. */
async function passMinutes(minutes: number): Promise<void> {
  await admin.query(
    'update notification_state set last_sent_at = last_sent_at - make_interval(mins => $1)',
    [minutes],
  );
}

/** Sets how many alerts a person has had on the UTC day that lies `daysAgo` back. */
async function hadAlerts(recipient: Recipient, sent: number, daysAgo = 0): Promise<void> {
  await admin.query(
    `insert into notification_state (person_id, kind, alerted_until, last_sent_at, day, sent_on_day)
     values ($1, 'contact_alert', now() - interval '1 hour', now() - interval '1 hour',
             (now() at time zone 'UTC')::date - $3::int, $2)
     on conflict (person_id, kind) do update set
       last_sent_at = excluded.last_sent_at, day = excluded.day, sent_on_day = excluded.sent_on_day`,
    [recipient.person, sent, daysAgo],
  );
}

/** Leaves the state of an alert sent so many hours ago, which counted every message up to then. */
async function wasAlerted(recipient: Recipient, hoursAgo: number): Promise<void> {
  await admin.query(
    `insert into notification_state (person_id, kind, alerted_until, last_sent_at, day, sent_on_day)
     select $1, 'contact_alert', at, at, (at at time zone 'UTC')::date, 1
       from (select now() - make_interval(hours => $2) as at) as sent`,
    [recipient.person, hoursAgo],
  );
}

// --- the tests ----------------------------------------------------------------------------------------

describe('36: one run of the alerts', () => {
  test(
    'gives each recipient one alert with the count of the messages addressed to them, as a person or by role',
    async () => {
      await send('treasurer');
      await send('treasurer');
      await send('coordinators');
      await send('directors');
      await send('director');
      await runAlerts();

      const sent = await expectAlerts(
        [COORDINATOR, 1],
        [DIRECTOR, 2],
        [SECOND_COORDINATOR, 1],
        [TREASURER, 2],
      );
      for (const message of sent) {
        const whole = `${message.subject}\n${message.body_text}\n${message.body_html}`;
        for (const words of Object.values(VISITOR)) expect(whole).not.toContain(words);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'gives none to a person with the alerts off, nor to the Coordinator of one season for the role',
    async () => {
      await send('off');
      await send('coordinators');
      await runAlerts();

      await expectAlerts([COORDINATOR, 1], [SECOND_COORDINATOR, 1]);
      expect(await stateOf(SWITCHED_OFF)).toBeUndefined();
      expect(await stateOf(SEASON_COORDINATOR)).toBeUndefined();
    },
    LONG_TIMEOUT,
  );

  test(
    'keeps the newest message counted and how many alerts went that day',
    async () => {
      await send('treasurer');
      await send('treasurer');
      await runAlerts();

      const newest = await admin.query<{ at: Date }>(
        'select max(created_at) as at from contact_message',
      );
      expect(await stateOf(TREASURER)).toEqual({
        until: newest.rows[0]?.at,
        today: true,
        sent: 1,
      });
      expect(await stateOf(DIRECTOR)).toBeUndefined();
    },
    LONG_TIMEOUT,
  );

  test(
    'with no message queues nothing and keeps no state',
    async () => {
      await runAlerts();

      await expectAlerts();
      expect(await stateOf(DIRECTOR)).toBeUndefined();
    },
    LONG_TIMEOUT,
  );

  test(
    'a first alert counts the messages of the last 24 hours',
    async () => {
      await sentHoursAgo(25);
      await sentHoursAgo(23);
      await runAlerts();

      await expectAlerts([DIRECTOR, 1]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a message marked as spam before the run is not counted (contract 11)',
    async () => {
      await send('treasurer');
      await admin.query(
        'update contact_message set spam_at = now(), spam_by = $1, version = version + 1',
        [DIRECTOR.person],
      );
      await send('treasurer');
      await send('director');
      await runAlerts();
      await expectAlerts([DIRECTOR, 1], [TREASURER, 1]);

      await passMinutes(15);
      await send('director');
      await admin.query(
        `update contact_message set spam_at = now(), spam_by = $1, version = version + 1
          where spam_at is null`,
        [TREASURER.person],
      );
      await runAlerts();
      await expectAlerts();
    },
    LONG_TIMEOUT,
  );
});

describe('36: the next alert of a person', () => {
  test(
    'waits until the last is 15 minutes old, and then counts what came after it',
    async () => {
      await send('treasurer');
      await runAlerts();
      await expectAlerts([TREASURER, 1]);

      await send('treasurer');
      await send('treasurer');
      await runAlerts();
      await expectAlerts();

      await passMinutes(14);
      await runAlerts();
      await expectAlerts();

      await passMinutes(1);
      await runAlerts();
      await expectAlerts([TREASURER, 2]);
      expect(await stateOf(TREASURER)).toMatchObject({ today: true, sent: 2 });
    },
    LONG_TIMEOUT,
  );

  test(
    'counts the messages of the last 24 hours alone, however long ago the last one was (ruling 19)',
    async () => {
      await wasAlerted(DIRECTOR, 72);
      const before = await stateOf(DIRECTOR);
      await sentHoursAgo(25);
      await runAlerts();
      await expectAlerts();
      expect(await stateOf(DIRECTOR)).toEqual(before);

      await sentHoursAgo(23);
      await runAlerts();
      await expectAlerts([DIRECTOR, 1]);
    },
    LONG_TIMEOUT,
  );

  test(
    'does not come for a message the last one counted',
    async () => {
      await send('treasurer');
      await send('coordinators');
      await runAlerts();
      await expectAlerts([COORDINATOR, 1], [SECOND_COORDINATOR, 1], [TREASURER, 1]);

      await passMinutes(60);
      await runAlerts();
      await expectAlerts();
    },
    LONG_TIMEOUT,
  );

  test(
    "does not wait for another person's: each has their own fifteen minutes",
    async () => {
      await send('treasurer');
      await runAlerts();
      await expectAlerts([TREASURER, 1]);

      await send('treasurer');
      await send('director');
      await runAlerts();
      await expectAlerts([DIRECTOR, 1]);
    },
    LONG_TIMEOUT,
  );

  test(
    'is the tenth of a UTC day at the most, and the first of the next day after that',
    async () => {
      await hadAlerts(TREASURER, 9);
      await send('treasurer');
      await runAlerts();
      await expectAlerts([TREASURER, 1]);
      expect(await stateOf(TREASURER)).toMatchObject({ today: true, sent: 10 });

      await passMinutes(60);
      await send('treasurer');
      await runAlerts();
      await expectAlerts();
      expect(await stateOf(TREASURER)).toMatchObject({ today: true, sent: 10 });

      // The same ten alerts, of yesterday: the message that waited is told of today.
      await hadAlerts(TREASURER, 10, 1);
      await runAlerts();
      await expectAlerts([TREASURER, 1]);
      expect(await stateOf(TREASURER)).toMatchObject({ today: true, sent: 1 });
    },
    LONG_TIMEOUT,
  );
});

describe('two runs at the same moment (ruling 18)', () => {
  test(
    'queue one alert for each recipient between them, and both end done',
    async () => {
      await send('coordinators');
      await send('treasurer');
      await send('treasurer');
      const ids = [await queueJob(), await queueJob()];
      // Each message takes a moment to queue, so that the two runs overlap.
      await admin.query(`
        create function fixture_delay() returns trigger language plpgsql as $fixture$
        begin
          perform pg_sleep(0.3);
          return new;
        end
        $fixture$;
        create trigger fixture_delay before insert on email_outbox
          for each row execute function fixture_delay();
      `);
      try {
        await Promise.all([work(), work()]);
      } finally {
        await admin.query(
          'drop trigger fixture_delay on email_outbox; drop function fixture_delay();',
        );
      }

      for (const id of ids) await expectDone(id);
      await expectAlerts([COORDINATOR, 1], [SECOND_COORDINATOR, 1], [TREASURER, 2]);
      for (const recipient of [COORDINATOR, SECOND_COORDINATOR, TREASURER]) {
        expect(await stateOf(recipient)).toMatchObject({ today: true, sent: 1 });
      }
    },
    LONG_TIMEOUT,
  );
});

describe('a recipient whose message is refused (contract 15)', () => {
  test(
    'does not hold the others up, is logged by name and code, and is told at a later run',
    async () => {
      await admin.query(`
        create function fixture_refusal() returns trigger language plpgsql as $fixture$
        begin
          raise exception 'The outbox refuses %', new.recipient using errcode = '23514';
        end
        $fixture$;
        create trigger fixture_refusal before insert on email_outbox
          for each row when (new.recipient = '${COORDINATOR.address}')
          execute function fixture_refusal();
      `);
      try {
        await send('director');
        await send('coordinators');
        await send('treasurer');
        await runAlerts();
      } finally {
        await admin.query(
          'drop trigger fixture_refusal on email_outbox; drop function fixture_refusal();',
        );
      }

      // By id the refused one lies between the others: one before and two after are told.
      await expectAlerts([DIRECTOR, 1], [SECOND_COORDINATOR, 1], [TREASURER, 1]);
      expect(await stateOf(COORDINATOR)).toBeUndefined();
      const refusals = written.filter((line) => line.includes('23514'));
      expect(refusals).toHaveLength(1);
      expect(JSON.parse(refusals[0] ?? '{}')).toMatchObject({
        level: expect.stringMatching(/^(?:warn|error)$/) as string,
        service: 'worker',
      });
      expect(written.join('\n')).not.toContain('The outbox refuses');

      await runAlerts();
      await expectAlerts([COORDINATOR, 1]);
    },
    LONG_TIMEOUT,
  );
});

describe('the schedule (decision 21)', () => {
  test(
    'queues one job of the kind contact-alerts for each minute',
    async () => {
      const found = SCHEDULES.filter((candidate) => candidate.name === 'contact-alerts');
      expect(found).toHaveLength(1);
      const [schedule] = found;
      if (schedule === undefined) return;
      expect(schedule.kind).toBe(CONTACT_ALERTS_JOB);
      expect(schedule.everySeconds).toBe(60);

      const fire = (moment: string): Promise<boolean> =>
        fireSchedule(worker, schedule, new Date(moment));
      expect(await fire('2027-03-02T09:00:00Z')).toBe(true);
      expect(await fire('2027-03-02T09:00:59Z')).toBe(false);
      expect(await fire('2027-03-02T09:01:00Z')).toBe(true);

      const jobs = await admin.query('select kind, actor_system from job');
      expect(jobs.rows).toEqual([
        { kind: 'contact-alerts', actor_system: 'contact-alert' },
        { kind: 'contact-alerts', actor_system: 'contact-alert' },
      ]);
    },
    LONG_TIMEOUT,
  );
});
