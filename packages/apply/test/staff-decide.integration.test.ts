/**
 * Acceptance tests 3, 15 and 19 of docs/slices/P1-13.md (decisions 9, 11 and 13): the moves of an
 * application as staff make them. `STAFF_MOVES` against what `application_guard` allows for every pair of
 * statuses; `changeStatus` with its event, its audit entry and its email in one transaction, the email read
 * from a mail catcher; what it refuses; and two changes of one application at once.
 *
 * What the database holds alone (the moves, the archived season, an event with or without its message) is
 * asked of it by bare statements too.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import type { Catcher, CaughtMessage } from '../../email/src/testing/catcher.ts';
import type { Mailer } from '../../email/src/mailer.ts';
import { changeStatus, STAFF_MOVES } from '../src/staff/decide.ts';
import { StaffError } from '../src/staff/errors.ts';
import {
  NOBODY,
  type Row,
  type RowsSeason,
  insertRow,
  seedRowsSeason,
  whileRefused,
} from './staff-rows.ts';
import { type Status, asStaff, seedStaff, staffErrorOf, stateOf } from './staff-support.ts';
import {
  APP_ORIGIN,
  CHECK_VIOLATION,
  LONG_TIMEOUT,
  type World,
  adminCount,
  adminRow,
  adminRows,
  asAdmin,
  databaseRefusalOf,
  deliverQueued,
  everythingIn,
  makeWorld,
  rejectionOf,
  seedPerson,
  sendSettings,
  startMail,
} from './support.ts';

/** A status staff see: any but a draft. */
type Sent = Exclude<Status, 'draft'>;

const SENT: readonly Sent[] = [
  'submitted',
  'in_review',
  'accepted',
  'waitlisted',
  'declined',
  'withdrawn',
];
const ALL: readonly Status[] = ['draft', ...SENT];

/** The table of decision 11, as the plan writes it. */
const DECISION_11: Readonly<Record<Sent, readonly Sent[]>> = {
  submitted: ['in_review', 'accepted', 'waitlisted', 'declined', 'withdrawn'],
  in_review: ['accepted', 'waitlisted', 'declined', 'withdrawn'],
  waitlisted: ['accepted', 'declined', 'withdrawn', 'in_review'],
  accepted: ['withdrawn', 'in_review'],
  declined: ['in_review'],
  withdrawn: ['in_review'],
};

const MOVES = SENT.flatMap((from) => DECISION_11[from].map((to) => [from, to] as const));
const NO_MOVES = SENT.flatMap((from) =>
  SENT.filter((to) => !DECISION_11[from].includes(to)).map((to) => [from, to] as const),
);

const LOCALES = ['ro', 'es', 'en'] as const;

let world: World;
let mail: { catcher: Catcher; mailer: Mailer; close(): Promise<void> };
let season: RowsSeason;
let otherSeason: RowsSeason;
let archived: RowsSeason;
/** A Coordinator of `season` and of `archived`. */
let coordinator: string;
let director: string;

/** An override of a status' words: a heading and a first paragraph that name their level and language. */
async function override(of: RowsSeason | null, status: Sent): Promise<void> {
  const level = of === null ? 'Organisation' : 'Season';
  const words = (part: string) =>
    Object.fromEntries(
      LOCALES.map((locale) => [locale, `${level} ${part} ${status} ${locale} {givenName}`]),
    );
  await adminRows(
    world,
    `insert into email_template (key, season_id, heading, paragraphs, updated_by)
     values ($1, $2, $3::jsonb, $4::jsonb, $5)`,
    [
      `application.${status}`,
      of?.id ?? null,
      JSON.stringify(words('heading')),
      JSON.stringify([words('paragraph')]),
      world.staff,
    ],
  );
}

beforeAll(async () => {
  world = await makeWorld();
  mail = await startMail();
  season = await seedRowsSeason(world, { name: 'Example Summer' });
  otherSeason = await seedRowsSeason(world, { name: 'Example Autumn' });
  archived = await seedRowsSeason(world, { name: 'Example Past', state: 'archived' });
  coordinator = await seedStaff(world, [
    { role: 'coordinator', season: season.id },
    { role: 'coordinator', season: archived.id },
  ]);
  director = await seedStaff(world, [{ role: 'director' }]);
  for (const status of ['in_review', 'accepted', 'waitlisted', 'declined', 'withdrawn'] as const) {
    await override(null, status);
    await override(season, status);
  }
}, LONG_TIMEOUT);

afterAll(async () => {
  await mail.close();
  await world.database.drop();
}, LONG_TIMEOUT);

interface Change {
  to: Sent;
  expected?: number;
  email?: boolean;
  link?: (slug: string) => string;
}

/** `changeStatus` by a staff member, in the context made for `applications.decide`. */
function change(row: { id: string; version: number }, by: string, of: Change): Promise<void> {
  return asStaff(world, by, 'applications.decide', (client) =>
    changeStatus(client, {
      application: row.id,
      to: of.to,
      expected: of.expected ?? row.version,
      email: of.email ?? true,
      settings: sendSettings(),
      ...(of.link === undefined ? {} : { link: of.link }),
    }),
  );
}

interface Written extends Record<string, unknown> {
  status: string;
  version: number;
  withdrawn: boolean;
  events: number;
  audits: number;
  messages: number;
  missionary: number;
}

/** Everything a change of status could have written, read by the superuser. */
function written(row: Row): Promise<Written> {
  return adminRow<Written>(
    world,
    `select a.status, a.version, a.withdrawn_at is not null as withdrawn,
            (select count(*)::int from application_event e where e.application_id = a.id) as events,
            (select count(*)::int from audit_event x where x.entity_id = a.id::text) as audits,
            (select count(*)::int from email_outbox o where o.recipient = $2) as messages,
            (select count(*)::int from role_assignment s
              where s.person_id = a.person_id and s.role = 'missionary') as missionary
       from application a where a.id = $1`,
    [row.id, row.email],
  );
}

interface EventRow extends Record<string, unknown> {
  kind: string;
  from_status: string | null;
  to_status: string | null;
  actor_person: string | null;
  outbox_id: string | null;
  mail_held: boolean;
}

function eventsOf(application: string): Promise<EventRow[]> {
  return adminRows<EventRow>(
    world,
    `select kind, from_status, to_status, actor_person::text as actor_person, outbox_id::text as outbox_id,
            mail_held
       from application_event where application_id = $1 order by created_at, id`,
    [application],
  );
}

/** The messages the catcher holds for an address. */
function caughtFor(email: string): CaughtMessage[] {
  return mail.catcher.messages().filter((message) => message.envelope.to.includes(email));
}

// ---------------------------------------------------------------------------------------------------------
// 3
// ---------------------------------------------------------------------------------------------------------

class Undo extends Error {}

/** Whether the database takes a bare change of a status in a context made for deciding; undone in any case. */
async function databaseTakes(row: Row, to: Status): Promise<boolean> {
  const outcome = await asStaff(world, coordinator, 'applications.decide', async (client) => {
    const { rowCount } = await client.query(
      `update application
          set status = $2, version = version + 1, updated_at = now(),
              withdrawn_at = case when $2 = 'withdrawn' then now() end
        where id = $1`,
      [row.id, to],
    );
    throw new Undo(rowCount === 1 ? 'taken' : 'no row');
  }).then(
    () => 'kept',
    (error: unknown) => {
      if (error instanceof Undo) return error.message;
      // Anything else than the guard's refusal, or a check of the table, is a fault of the test.
      expect((error as { code?: unknown }).code).toBe(CHECK_VIOLATION);
      return 'refused';
    },
  );
  return outcome === 'taken';
}

describe('3. STAFF_MOVES and application_guard', () => {
  test('STAFF_MOVES is the table of decision 11', () => {
    expect(Object.keys(STAFF_MOVES).sort()).toEqual([...SENT].sort());
    for (const from of SENT) {
      expect([...STAFF_MOVES[from]].sort(), from).toEqual([...DECISION_11[from]].sort());
    }
  });

  test(
    'the database allows those moves and no other, for all 49 pairs of statuses',
    async () => {
      const allowed: string[] = [];
      const tried: string[] = [];
      for (const from of ALL) {
        const row = await insertRow(world, { season, status: from });
        for (const to of ALL) {
          tried.push(`${from} ${to}`);
          if (from === to) {
            // A write that leaves the status as it is moves nothing, so the guard has nothing to say: the
            // function is asked, which treats it as no move.
            if (from === 'draft') continue;
            const error = await staffErrorOf(change(row, coordinator, { to: from }));
            expect(error.reason, from).toBe('move');
          } else if (await databaseTakes(row, to)) {
            allowed.push(`${from} ${to}`);
          }
        }
        expect(await stateOf(world, row.id)).toEqual({ status: from, version: row.version });
      }
      expect(tried).toHaveLength(49);
      const said = SENT.flatMap((from) => STAFF_MOVES[from].map((to) => `${from} ${to}`));
      expect(allowed.sort()).toEqual(said.sort());
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// 15
// ---------------------------------------------------------------------------------------------------------

/** That the reading begins is no news of the applicant's (docs/slices/P1-24.md, 2.3, rule 10). */
const UNTOLD = ([from, to]: readonly [Status, Status]): boolean =>
  from === 'submitted' && to === 'in_review';

describe('15. changeStatus: each move with its event, its audit entry and its email', () => {
  test.each(MOVES.filter((move) => !UNTOLD(move)))(
    'from %s to %s',
    async (from, to) => {
      const locale = LOCALES[MOVES.findIndex(([a, b]) => a === from && b === to) % 3] ?? 'en';
      const row = await insertRow(world, { season, status: from, givenName: 'Ștefan', locale });
      const before = await written(row);
      expect(before).toMatchObject({ status: from, events: 0, audits: 0, messages: 0 });

      await change(row, coordinator, {
        to,
        link: (slug) => `${APP_ORIGIN}/apply/${slug}`,
      });

      const after = await written(row);
      expect(after).toMatchObject({
        status: to,
        version: row.version + 1,
        withdrawn: to === 'withdrawn',
        events: 1,
        audits: 1,
        messages: 1,
      });
      const [event] = await eventsOf(row.id);
      const message = await adminRow<{ id: string; kind: string; locale: string; by: string }>(
        world,
        `select id::text as id, kind, locale, queued_by_person::text as by
           from email_outbox where recipient = $1`,
        [row.email],
      );
      expect(message).toMatchObject({ kind: `application.${to}`, locale, by: coordinator });
      expect(event).toEqual({
        kind: 'status',
        from_status: from,
        to_status: to,
        actor_person: coordinator,
        outbox_id: message.id,
        mail_held: false,
      });
      const audit = await adminRow(
        world,
        `select action, entity, fields, actor_person::text as actor from audit_event where entity_id = $1`,
        [row.id],
      );
      expect(audit).toEqual({
        action: 'application.status',
        entity: 'application',
        fields: ['status'],
        actor: coordinator,
      });

      // The email as it reaches the applicant: the season's words, in their language, with the name as sent.
      await deliverQueued(world, mail.mailer);
      const caught = caughtFor(row.email);
      expect(caught).toHaveLength(1);
      const [email] = caught;
      for (const body of [email?.text, email?.html]) {
        expect(body).toContain(`Season heading ${to} ${locale} Ștefan`);
        expect(body).toContain(`Season paragraph ${to} ${locale} Ștefan`);
        expect(body).not.toContain('Organisation heading');
        expect(body).toContain(`${APP_ORIGIN}/apply/${season.slug}`);
      }
      expect(email?.subject).toContain(season.name);
      expect(email?.subject).not.toContain('Ștefan');
    },
    LONG_TIMEOUT,
  );

  test(
    'that the reading begins sends nothing, whatever the sender chose, and the event says so',
    async () => {
      const row = await insertRow(world, { season });
      await change(row, coordinator, { to: 'in_review', email: true });
      expect(await written(row)).toMatchObject({
        status: 'in_review',
        events: 1,
        audits: 1,
        messages: 0,
      });
      expect(await eventsOf(row.id)).toMatchObject([{ outbox_id: null, mail_held: true }]);
    },
    LONG_TIMEOUT,
  );

  test(
    "another season's email takes the organisation's words, and without `link` the button is the application's page",
    async () => {
      const row = await insertRow(world, { season: otherSeason, locale: 'es' });
      await change(row, director, { to: 'accepted' });
      await deliverQueued(world, mail.mailer);
      const [email] = caughtFor(row.email);
      expect(email?.text).toContain('Organisation heading accepted es');
      expect(email?.text).not.toContain('Season heading');
      // Never the season's own address, which is an empty form on a browser that does not know them.
      expect(email?.html).toContain(`href="${APP_ORIGIN}/applications?season=${otherSeason.slug}"`);
      expect(email?.html).not.toContain(`${APP_ORIGIN}/apply/`);
    },
    LONG_TIMEOUT,
  );

  test(
    'reopening clears the time of the withdrawal, and the next decision goes on from review',
    async () => {
      const row = await insertRow(world, { season, status: 'withdrawn' });
      expect((await written(row)).withdrawn).toBe(true);
      await change(row, coordinator, { to: 'in_review', email: false });
      expect(await written(row)).toMatchObject({ status: 'in_review', withdrawn: false });
      await change(row, coordinator, { to: 'accepted', expected: row.version + 1, email: false });
      expect(await written(row)).toMatchObject({
        status: 'accepted',
        version: row.version + 2,
        events: 2,
      });
    },
    LONG_TIMEOUT,
  );

  test.each(MOVES)(
    'from %s to %s with the email held back: no message, and the event says so',
    async (from, to) => {
      const row = await insertRow(world, { season, status: from });
      await change(row, coordinator, { to, email: false });
      expect(await written(row)).toMatchObject({
        status: to,
        version: row.version + 1,
        events: 1,
        audits: 1,
        messages: 0,
      });
      expect(await eventsOf(row.id)).toEqual([
        {
          kind: 'status',
          from_status: from,
          to_status: to,
          actor_person: coordinator,
          outbox_id: null,
          mail_held: true,
        },
      ]);
    },
    LONG_TIMEOUT,
  );
});

describe('15. changeStatus: what it refuses, with nothing written', () => {
  /** Refused for `reason`, the application and everything around it as before, and no value in the error. */
  async function refused(row: Row, by: string, of: Change, reason: string): Promise<void> {
    const before = await written(row);
    const error = await staffErrorOf(change(row, by, of));
    expect(error.reason).toBe(reason);
    expect(await written(row)).toEqual(before);
    const said = everythingIn(error);
    for (const value of [row.email, 'Quorvalin', 'Satul Exemplu']) {
      expect(said).not.toContain(value);
    }
  }

  test(
    'a version that moved on, or that never was, is stale',
    async () => {
      const row = await insertRow(world, { season, givenName: 'Quorvalin' });
      await refused(row, coordinator, { to: 'accepted', expected: row.version + 1 }, 'stale');
      await change(row, coordinator, { to: 'in_review', email: false });
      await refused(row, coordinator, { to: 'accepted' }, 'stale');
      await change(row, coordinator, {
        to: 'accepted',
        expected: row.version + 1,
        email: false,
      });
    },
    LONG_TIMEOUT,
  );

  test.each(NO_MOVES)(
    'from %s to %s is no move',
    async (from, to) => {
      const row = await insertRow(world, { season, status: from, givenName: 'Quorvalin' });
      await refused(row, coordinator, { to }, 'move');
      await refused(row, coordinator, { to, email: false }, 'move');
    },
    LONG_TIMEOUT,
  );

  test(
    'nothing moves in an archived season, by the function or by a bare statement',
    async () => {
      for (const [from, to] of MOVES) {
        const row = await insertRow(world, { season: archived, status: from });
        await refused(row, coordinator, { to, email: false }, 'archived');
        expect(await databaseTakes(row, to), `${from} ${to}`).toBe(false);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'a person without a verified address is refused as `address`, and changed with the email held back',
    async () => {
      const unverified = await insertRow(world, { season, verified: false });
      await refused(unverified, coordinator, { to: 'accepted' }, 'address');
      await change(unverified, coordinator, { to: 'accepted', email: false });
      expect(await written(unverified)).toMatchObject({ status: 'accepted', messages: 0 });

      const without = await seedPerson(world, { givenName: 'Quorvalin' });
      const row = await insertRow(world, { season, person: without });
      await refused(row, coordinator, { to: 'declined' }, 'address');
      await change(row, coordinator, { to: 'declined', email: false });
      expect(await written(row)).toMatchObject({ status: 'declined', messages: 0 });
    },
    LONG_TIMEOUT,
  );

  test(
    "an unknown application, a draft and another season's are the same `not_found`",
    async () => {
      const unknown = { id: NOBODY, version: 1 };
      const draft = await insertRow(world, { season, status: 'draft', givenName: 'Quorvalin' });
      const elsewhere = await insertRow(world, { season: otherSeason, givenName: 'Quorvalin' });
      const error = await staffErrorOf(change(unknown, coordinator, { to: 'in_review' }));
      expect(error.reason).toBe('not_found');
      await refused(draft, coordinator, { to: 'in_review' }, 'not_found');
      await refused(elsewhere, coordinator, { to: 'in_review' }, 'not_found');
      const other = await staffErrorOf(change(elsewhere, coordinator, { to: 'in_review' }));
      expect(other.message).toBe(error.message);
    },
    LONG_TIMEOUT,
  );

  test(
    'a refusal of the outbox leaves the status, the event, the audit entry and the role unwritten',
    async () => {
      const row = await insertRow(world, { season, status: 'in_review' });
      const before = await written(row);
      const error = await whileRefused(
        world,
        'email_outbox',
        `new.kind = 'application.accepted'`,
        () => rejectionOf(change(row, coordinator, { to: 'accepted' })),
      );
      expect(error).toBeDefined();
      expect(await written(row)).toEqual(before);
      expect(before.missionary).toBe(0);

      // The same change with the outbox taking rows again: what was refused was the message.
      await change(row, coordinator, { to: 'accepted' });
      expect(await written(row)).toMatchObject({ status: 'accepted', messages: 1, missionary: 1 });
    },
    LONG_TIMEOUT,
  );

  test(
    'an email that cannot be made leaves the status',
    async () => {
      const row = await insertRow(world, { season });
      const before = await written(row);
      await rejectionOf(
        change(row, coordinator, {
          to: 'waitlisted',
          link: (slug) => `https://elsewhere.example.net/apply/${slug}`,
        }),
      );
      expect(await written(row)).toEqual(before);
    },
    LONG_TIMEOUT,
  );

  test(
    'a refusal of the audit trail leaves the status and queues nothing',
    async () => {
      const row = await insertRow(world, { season });
      const before = await written(row);
      await whileRefused(world, 'audit_event', `new.action = 'application.status'`, () =>
        rejectionOf(change(row, coordinator, { to: 'waitlisted' })),
      );
      expect(await written(row)).toEqual(before);
    },
    LONG_TIMEOUT,
  );
});

describe('15. what the history holds of an email, by bare statements', () => {
  async function eventRefused(kind: string, outbox: string | null, held: boolean): Promise<void> {
    const row = await insertRow(world, { season, status: 'in_review' });
    const refusal = await databaseRefusalOf(
      asStaff(world, coordinator, 'applications.decide', (client) =>
        client.query(
          `insert into application_event (application_id, kind, from_status, to_status, outbox_id, mail_held)
           values ($1, $2, 'submitted', 'in_review', $3, $4)`,
          [row.id, kind, outbox, held],
        ),
      ),
    );
    expect(refusal).toMatchObject({ code: CHECK_VIOLATION, constraint: 'application_event_mail' });
    expect(await eventsOf(row.id)).toEqual([]);
  }

  test(
    'a change of status names its message or says it was held back, never both nor neither',
    async () => {
      await eventRefused('status', null, false);
      await eventRefused('status', randomUUID(), true);
    },
    LONG_TIMEOUT,
  );

  test(
    'no other event has either',
    async () => {
      await eventRefused('document_added', null, true);
      await eventRefused('document_removed', randomUUID(), false);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// 19
// ---------------------------------------------------------------------------------------------------------

describe('19. two changes of one application at once', () => {
  /** The statements of this database that wait for a lock another transaction holds. */
  const waiting = (): Promise<number> =>
    adminCount(
      world,
      `select count(*) as n from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`,
    );

  /**
   * The Coordinator's change made and held open, the Director's begun beside it until it waits for the row;
   * then the first ends as `end` says. Gives what became of the second.
   */
  async function beside(
    row: Row,
    first: Sent,
    second: Sent,
    end: 'commit' | 'rollback',
  ): Promise<unknown> {
    const made = Promise.withResolvers<undefined>();
    const go = Promise.withResolvers<undefined>();
    const one = asStaff(world, coordinator, 'applications.decide', async (client) => {
      await changeStatus(client, {
        application: row.id,
        to: first,
        expected: row.version,
        email: true,
        settings: sendSettings(),
      });
      made.resolve(undefined);
      await go.promise;
      if (end === 'rollback') throw new Undo('given up');
    }).then(
      () => 'done',
      (error: unknown) => {
        if (error instanceof Undo) return 'undone';
        throw error;
      },
    );
    await Promise.race([made.promise, one]);
    const two = change(row, director, { to: second }).then(
      () => 'done',
      (error: unknown) => error,
    );
    try {
      await vi.waitFor(
        async () => {
          expect(await waiting()).toBe(1);
        },
        { timeout: 10_000, interval: 25 },
      );
    } finally {
      go.resolve(undefined);
    }
    expect(await one).toBe(end === 'commit' ? 'done' : 'undone');
    return two;
  }

  test(
    'one is done and the other is stale, with one event, one audit entry and one email',
    async () => {
      const row = await insertRow(world, { season });
      const second = await beside(row, 'declined', 'accepted', 'commit');
      expect(second).toBeInstanceOf(StaffError);
      expect(second).toMatchObject({ reason: 'stale' });
      expect(await written(row)).toMatchObject({
        status: 'declined',
        version: row.version + 1,
        events: 1,
        audits: 1,
        messages: 1,
        missionary: 0,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'the second press of the same button is stale too, and sends no second email',
    async () => {
      const row = await insertRow(world, { season });
      const second = await beside(row, 'accepted', 'accepted', 'commit');
      expect(second).toBeInstanceOf(StaffError);
      expect(second).toMatchObject({ reason: 'stale' });
      expect(await written(row)).toMatchObject({ events: 1, messages: 1, missionary: 1 });
    },
    LONG_TIMEOUT,
  );

  test(
    'when the first is given up, the second is done',
    async () => {
      const row = await insertRow(world, { season });
      expect(await beside(row, 'declined', 'accepted', 'rollback')).toBe('done');
      expect(await written(row)).toMatchObject({ status: 'accepted', events: 1, messages: 1 });
    },
    LONG_TIMEOUT,
  );

  test(
    'twenty changes begun together leave one',
    async () => {
      const row = await insertRow(world, { season });
      const outcomes = await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          change(row, index % 2 === 0 ? coordinator : director, {
            to: index % 3 === 0 ? 'waitlisted' : 'declined',
          }).then(
            () => 'done',
            (error: unknown) => (error as { reason?: unknown }).reason,
          ),
        ),
      );
      expect(outcomes.filter((outcome) => outcome === 'done')).toHaveLength(1);
      expect(outcomes.filter((outcome) => outcome === 'stale')).toHaveLength(19);
      expect(await written(row)).toMatchObject({ events: 1, audits: 1, messages: 1 });
    },
    LONG_TIMEOUT,
  );
});

test('every message of these changes went to a verified address of a person', async () => {
  const stray = await asAdmin(world, (client) =>
    client.query(
      `select 1 from email_outbox o
        where not exists (select from person_contact c where c.email = o.recipient and c.verified_at is not null)`,
    ),
  );
  expect(stray.rowCount).toBe(0);
});
