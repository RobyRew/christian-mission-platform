import { randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';

import { createLogger } from '@platform/core/log';
import { createPool } from '@platform/db/client';
import { withContext } from '@platform/db/context';
import { EmailError } from '@platform/email/errors';
import { createSmtpMailer, type Mailer } from '@platform/email/mailer';
import type { QueuedMessage } from '@platform/email/message';
import { addressKey, enqueue, LANE_LOCK } from '@platform/email/outbox';
import { type Catcher, type CaughtMessage, startCatcher } from '@platform/email/testing';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { migratedDatabase } from '../../../../packages/db/test/support/database.ts';
import { run } from '../run.ts';
import type { MailConfig } from './config.ts';
import { type Lane, startLane } from './lane.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;
type Line = Record<string, unknown>;

const LONG_TIMEOUT = 60_000;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LEASE = 5 * MINUTE;

/** The lane's own pause between two steps; the rate of 60 a minute makes the gap between sends 1000. */
const LOOP_GAP_MS = 5000;

const FROM = { name: 'Example Mission', address: 'missions@example.org' };
const BASE = new Date('2030-01-01T12:00:00Z');

let database: Migrated;
let admin: pg.Pool;
let worker: pg.Pool;

/** The time of the lane's clock, set by each test. */
let clock: Date;
/** The lines of the test that runs, and of every test of this file. */
let lines: Line[];
const allLines: Line[] = [];
/** Every recipient, subject and body a test wrote, which no log line may hold (test 33). */
const secrets: string[] = [];
let serial = 0;

interface Rig {
  catcher: Catcher;
  lane: Lane;
  config: MailConfig;
  wake: () => void;
}
let rigs: Rig[];
let catchers: Catcher[];
let mailers: Mailer[];
let pools: pg.Pool[];

beforeAll(async () => {
  database = await migratedDatabase();
  admin = createPool(database.urls.admin, 4);
  worker = createPool(database.urls.worker, 6);
}, LONG_TIMEOUT);

afterAll(async () => {
  await worker.end();
  await admin.end();
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  clock = new Date(BASE);
  lines = [];
  rigs = [];
  catchers = [];
  mailers = [];
  pools = [];
  await admin.query('delete from email_outbox');
  await admin.query('delete from email_suppression');
});

afterEach(async () => {
  for (const rig of rigs) {
    const stopping = rig.lane.stop();
    rig.wake();
    await stopping;
  }
  for (const mailer of mailers) await mailer.close();
  for (const catcher of catchers) await catcher.close();
  for (const pool of pools) await pool.end();
});

function logger(): ReturnType<typeof createLogger> {
  return createLogger({
    service: 'worker',
    level: 'debug',
    write: (line) => {
      const parsed = JSON.parse(line) as Line;
      lines.push(parsed);
      allLines.push(parsed);
    },
  });
}

function only<T>(list: readonly T[]): T {
  const [first, ...rest] = list;
  if (first === undefined || rest.length > 0) {
    throw new Error(`expected one item, found ${String(list.length)}`);
  }
  return first;
}

/** A promise the test resolves when it chooses, as `open()`. */
function gate(): { opened: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

/**
 * A mailer that holds every send until the test opens its gate: `entered` resolves when the lane hands it
 * the first message, so the test knows the step is under way and holds the lane's lock.
 */
function heldAt(door: Promise<void>): {
  entered: Promise<void>;
  wrap: (real: Mailer) => Mailer;
} {
  const arrival = gate();
  return {
    entered: arrival.opened,
    wrap: (real) => ({
      send: async (message) => {
        arrival.open();
        await door;
        return real.send(message);
      },
      close: () => real.close(),
    }),
  };
}

/** Whether a session of the test's database holds the lane's lock (a bigint key: two halves, objsubid 1). */
async function laneLockHeld(): Promise<boolean> {
  const result = await admin.query<{ held: boolean }>(
    `select exists (
       select 1 from pg_locks
       where locktype = 'advisory' and granted and objsubid = 1
         and database = (select oid from pg_database where datname = current_database())
         and classid = ($1::bigint >> 32)::oid and objid = ($1::bigint & 4294967295)::oid
     ) as held`,
    [LANE_LOCK],
  );
  return result.rows[0]?.held === true;
}

/**
 * A sleep for the lane's loop: the pause between two steps parks until `wake()`, so that the test's own
 * `step()` calls are the only ones that run; any shorter wait, the gap between two sends, ends at once.
 */
function parkedSleep(): {
  sleep: (ms: number) => Promise<void>;
  wake: () => void;
  idle: Promise<void>;
} {
  const parked: (() => void)[] = [];
  let onIdle: () => void = () => undefined;
  const idle = new Promise<void>((resolve) => {
    onIdle = resolve;
  });
  return {
    idle,
    sleep: (ms) => {
      if (ms !== LOOP_GAP_MS) return Promise.resolve();
      onIdle();
      return new Promise<void>((resolve) => {
        parked.push(resolve);
      });
    },
    wake: () => {
      for (const resolve of parked.splice(0)) resolve();
    },
  };
}

interface RigOptions {
  cap?: number;
  reserve?: number;
  catcher?: Catcher;
  wrap?: (real: Mailer) => Mailer;
  /** `MAIL_ADDRESS_SECRET`, as the lane's settings hold it when it is set. */
  addressSecret?: Uint8Array;
}

async function startRig(options: RigOptions = {}): Promise<Rig> {
  const catcher = options.catcher ?? (await startCatcher());
  if (options.catcher === undefined) catchers.push(catcher);
  const config: MailConfig = {
    smtp: { host: '127.0.0.1', port: catcher.port, secure: false },
    from: FROM,
    dailyCap: options.cap,
    signinReserve: options.reserve ?? 20,
    ratePerMinute: 60,
    databaseUrl: database.urls.worker,
    ...(options.addressSecret === undefined ? {} : { addressSecret: options.addressSecret }),
  };
  const real = createSmtpMailer(config.smtp);
  const mailer = options.wrap === undefined ? real : options.wrap(real);
  mailers.push(mailer);
  const sleeper = parkedSleep();
  // A pool of the lane's own, of the size start.ts gives it: one connection for the lock, one for the rest.
  const pool = createPool(database.urls.worker, 2);
  pools.push(pool);
  const lane = startLane({
    pool,
    mailer,
    config,
    log: logger(),
    now: () => clock,
    sleep: sleeper.sleep,
  });
  // The loop's first step finds an empty outbox and parks in its pause; the test queues after it.
  await sleeper.idle;
  const rig = { catcher, lane, config, wake: sleeper.wake };
  rigs.push(rig);
  return rig;
}

interface Queued {
  id: string;
  recipient: string;
  subject: string;
}

function messageFor(
  overrides: Partial<QueuedMessage> = {},
): QueuedMessage & { recipient: string; subject: string } {
  serial += 1;
  const message = {
    priority: 'transactional' as const,
    kind: 'test',
    recipient: `guest${String(serial)}x${randomUUID().slice(0, 8)}@example.org`,
    locale: 'en' as const,
    subject: `Subject marker ${randomUUID()}`,
    text: `Body text marker ${randomUUID()}`,
    html: `<p>Body html marker ${randomUUID()}</p>`,
    ...overrides,
  };
  secrets.push(message.recipient, message.recipient.split('@')[0] ?? '', message.subject);
  secrets.push(message.text, message.html);
  return message;
}

/** Queues through `enqueue`, as a job of the system context `digest` does. */
async function queue(overrides: Partial<QueuedMessage> = {}): Promise<Queued> {
  const message = messageFor(overrides);
  const id = await withContext(worker, { system: 'digest' }, (client) => enqueue(client, message));
  return { id, recipient: message.recipient, subject: message.subject };
}

interface Seed {
  state?: 'queued' | 'sending' | 'sent';
  recipient?: string;
  attempts?: number;
  nextAttemptAt?: Date;
  lockedUntil?: Date;
  sentAt?: Date;
  priority?: number;
}

/** Writes a row as the superuser, in a state the lane's own steps would take time to reach. */
async function seed(seeded: Seed = {}): Promise<Queued> {
  const message = messageFor();
  const state = seeded.state ?? 'queued';
  const live = state === 'queued' || state === 'sending';
  const id = randomUUID();
  const recipient = seeded.recipient ?? message.recipient;
  await admin.query(
    `insert into email_outbox
       (id, priority, kind, state, recipient, locale, subject, body_text, body_html, attempts,
        next_attempt_at, locked_until, provider_id, sent_at, queued_by_system)
     values ($1, $2, 'test', $3, $4, 'en', $5, $6, $7, $8, $9, $10, $11, $12, 'digest')`,
    [
      id,
      seeded.priority ?? 0,
      state,
      recipient,
      live ? message.subject : null,
      live ? message.text : null,
      live ? message.html : null,
      seeded.attempts ?? 0,
      seeded.nextAttemptAt ?? new Date(clock.getTime() - HOUR),
      seeded.lockedUntil ?? null,
      seeded.sentAt === undefined ? null : `<${id}@example.org>`,
      seeded.sentAt ?? null,
    ],
  );
  return { id, recipient, subject: message.subject };
}

/** The secret the keys of C3 addresses are made under in this file (docs/slices/P1-12.md, decision 21). */
const ADDRESS_SECRET = new Uint8Array(randomBytes(32));

/** The kind of the catalogue whose recipient is a C3 address: a guardian's. */
const C3_KIND = 'guardian.consent_request';

/** Queues a message to a C3 address through `enqueue` with the secret, as `app` does at sending. */
async function queueC3(overrides: Partial<QueuedMessage> = {}): Promise<Queued> {
  const message = messageFor({ kind: C3_KIND, ...overrides });
  const id = await withContext(worker, { system: 'digest' }, (client) =>
    enqueue(client, message, { addressSecret: ADDRESS_SECRET }),
  );
  return { id, recipient: message.recipient, subject: message.subject };
}

/**
 * Writes, as the superuser, a C3 message sent at `sentAt` whose address the database already emptied:
 * only its key is left to count it by.
 */
async function seedSentC3(address: string, sentAt: Date): Promise<string> {
  const id = randomUUID();
  await admin.query(
    `insert into email_outbox
       (id, priority, kind, state, recipient, locale, attempts, provider_id, sent_at, queued_by_system,
        recipient_class, recipient_key)
     values ($1, 0, $2, 'sent', null, 'en', 1, $3, $4, 'digest', 'C3', $5)`,
    [id, C3_KIND, `<${id}@example.org>`, sentAt, addressKey(ADDRESS_SECRET, address)],
  );
  return id;
}

interface C3Row {
  state: string;
  recipient: string | null;
  recipient_class: string;
  recipient_key: Buffer | null;
  last_error: string | null;
  subject: string | null;
}

async function c3RowOf(id: string): Promise<C3Row> {
  const result = await admin.query<C3Row>(
    `select state, recipient, recipient_class, recipient_key, last_error, subject
       from email_outbox where id = $1`,
    [id],
  );
  return only(result.rows);
}

/** Whether `key` is the key of `address` under the file's secret. */
function isKeyOf(key: Buffer | null, address: string): boolean {
  return key !== null && Buffer.from(key).equals(addressKey(ADDRESS_SECRET, address));
}

interface Row {
  state: string;
  attempts: number;
  next_attempt_at: Date;
  locked_until: Date | null;
  provider_id: string | null;
  last_error: string | null;
  sent_at: Date | null;
  subject: string | null;
  body_text: string | null;
  body_html: string | null;
}

async function rowOf(id: string): Promise<Row> {
  const result = await admin.query<Row>(
    `select state, attempts, next_attempt_at, locked_until, provider_id, last_error, sent_at,
            subject, body_text, body_html
       from email_outbox where id = $1`,
    [id],
  );
  return only(result.rows);
}

/**
 * The header fields of a raw message as it arrived, unfolded, with the white space after the colon
 * dropped: the text the client wrote, before any reader of addresses has seen it. Keys in lower case.
 */
function rawFields(raw: Buffer): Map<string, string[]> {
  const text = raw.toString('latin1');
  const end = text.indexOf('\r\n\r\n');
  const block = end < 0 ? text : text.slice(0, end);
  const fields = new Map<string, string[]>();
  for (const line of block.split(/\r\n(?![ \t])/)) {
    const unfolded = line.replace(/\r\n(?=[ \t])/g, '');
    const colon = unfolded.indexOf(':');
    if (colon <= 0) continue;
    const key = unfolded.slice(0, colon).toLowerCase();
    fields.set(key, [...(fields.get(key) ?? []), unfolded.slice(colon + 1).replace(/^[ \t]+/, '')]);
  }
  return fields;
}

function header(message: CaughtMessage | undefined, key: string): string | undefined {
  return message?.headers.find((entry) => entry.key === key)?.value;
}

function bare(messageId: string | null | undefined): string {
  return (messageId ?? '').replace(/^<|>$/g, '');
}

function messagesOf(rig: Rig): string[] {
  return rig.catcher.messages().map((message) => message.subject ?? '');
}

function logged(msg: string): Line[] {
  return lines.filter((line) => line['msg'] === msg);
}

describe('the lane of the outbox', () => {
  test('sends a queued message once, signed by the organisation, and keeps no content on the row', async () => {
    const rig = await startRig();
    const queued = await queue();

    await rig.lane.step();

    const [caught] = await rig.catcher.waitFor(1);
    expect(rig.catcher.messages()).toHaveLength(1);
    expect(caught?.from).toMatchObject(FROM);
    expect(caught?.to.map((to) => to.address)).toEqual([queued.recipient]);
    expect(caught?.envelope.to).toEqual([queued.recipient]);
    expect(caught?.subject).toBe(queued.subject);
    expect(caught?.text).toContain('Body text marker');
    expect(caught?.html).toContain('Body html marker');
    expect(header(caught, 'auto-submitted')).toBe('auto-generated');
    expect(bare(caught?.messageId)).toBe(`${queued.id}@example.org`);

    const row = await rowOf(queued.id);
    expect(row.state).toBe('sent');
    expect(bare(row.provider_id)).toBe(`${queued.id}@example.org`);
    expect(row.sent_at).toEqual(clock);
    expect(row.subject).toBeNull();
    expect(row.body_text).toBeNull();
    expect(row.body_html).toBeNull();
    expect(logged('mail sent')).toHaveLength(1);
  });

  test('does not send a message again at a later step', async () => {
    const rig = await startRig();
    await queue();

    await rig.lane.step();
    clock = new Date(clock.getTime() + HOUR);
    await rig.lane.step();

    expect(rig.catcher.messages()).toHaveLength(1);
  });

  test('sends the transactional message before a bulk one queued earlier when there is room for one', async () => {
    const rig = await startRig({ cap: 2, reserve: 1 });
    const bulk = await queue({
      priority: 'bulk',
      kind: 'newsletter',
      listUnsubscribe: 'https://example.org/unsubscribe/token-a',
    });
    const transactional = await queue({ priority: 'transactional' });

    await rig.lane.step();

    expect(messagesOf(rig)).toEqual([transactional.subject]);
    expect((await rowOf(transactional.id)).state).toBe('sent');
    expect((await rowOf(bulk.id)).state).toBe('queued');
  });

  test('takes the transactional, then the digest, then the bulk message, whatever the order of queueing', async () => {
    const rig = await startRig({ cap: 4, reserve: 1 });
    const bulk = await queue({
      priority: 'bulk',
      kind: 'newsletter',
      listUnsubscribe: 'https://example.org/unsubscribe/token-b',
    });
    const digest = await queue({ priority: 'digest', kind: 'digest' });
    const transactional = await queue({ priority: 'transactional' });

    await rig.lane.step();

    expect(messagesOf(rig)).toEqual([transactional.subject, digest.subject, bulk.subject]);
  });

  test('does not send to a suppressed address and marks its row suppressed with no content', async () => {
    const rig = await startRig();
    const blocked = await queue();
    const control = await queue();
    await admin.query(
      `insert into email_suppression (address, reason, source) values ($1, 'hard_bounce', 'webhook')`,
      [blocked.recipient],
    );

    await rig.lane.step();

    expect(messagesOf(rig)).toEqual([control.subject]);
    const row = await rowOf(blocked.id);
    expect(row.state).toBe('suppressed');
    expect(row.subject).toBeNull();
    expect(row.body_text).toBeNull();
    expect(row.body_html).toBeNull();
    expect(row.sent_at).toBeNull();
    expect(logged('mail suppressed')).toHaveLength(1);
  });

  test('matches a suppressed address whatever its case', async () => {
    const rig = await startRig();
    const blocked = await queue();
    await admin.query(
      `insert into email_suppression (address, reason, source) values ($1, 'complaint', 'webhook')`,
      [blocked.recipient.toLowerCase()],
    );

    await rig.lane.step();

    expect(rig.catcher.messages()).toHaveLength(0);
    expect((await rowOf(blocked.id)).state).toBe('suppressed');
  });

  test('marks a message bounced when the recipient is refused with 550, suppresses the address, and suppresses its next message', async () => {
    const rig = await startRig();
    const first = await queue();
    rig.catcher.refuse(first.recipient, 550);

    await rig.lane.step();

    expect(rig.catcher.messages()).toHaveLength(0);
    const row = await rowOf(first.id);
    expect(row.state).toBe('bounced');
    expect(row.last_error?.startsWith('smtp 550')).toBe(true);
    expect(row.last_error).not.toContain('@');
    expect(row.last_error).not.toContain(first.recipient);
    expect(row.subject).toBeNull();
    expect(row.body_html).toBeNull();
    const suppressed = await admin.query<{ address: string; reason: string; source: string }>(
      'select address, reason, source from email_suppression',
    );
    expect(suppressed.rows).toEqual([
      { address: first.recipient.toLowerCase(), reason: 'hard_bounce', source: 'smtp' },
    ]);
    expect(logged('mail bounced')).toHaveLength(1);

    const second = await queue({ recipient: first.recipient });
    await rig.lane.step();

    expect(rig.catcher.messages()).toHaveLength(0);
    expect((await rowOf(second.id)).state).toBe('suppressed');
  });

  test('puts a message back to queued with one minute to wait after a 451, then to failed after the sixth attempt', async () => {
    const rig = await startRig();
    const queued = await queue();
    const minutes = [1, 5, 15, 60, 240];

    for (const [index, wait] of minutes.entries()) {
      rig.catcher.failNext(451);
      const stepAt = clock;
      await rig.lane.step();

      const row = await rowOf(queued.id);
      expect(row.state).toBe('queued');
      expect(row.attempts).toBe(index + 1);
      expect(row.locked_until).toBeNull();
      expect(row.last_error?.startsWith('smtp 451')).toBe(true);
      expect(row.next_attempt_at.getTime()).toBeGreaterThanOrEqual(
        stepAt.getTime() + wait * MINUTE,
      );
      expect(row.next_attempt_at.getTime()).toBeLessThanOrEqual(
        stepAt.getTime() + wait * MINUTE * 1.1 + SECOND,
      );
      expect(row.subject).not.toBeNull();
      clock = new Date(row.next_attempt_at.getTime() + SECOND);
    }

    rig.catcher.failNext(451);
    await rig.lane.step();

    const last = await rowOf(queued.id);
    expect(last.state).toBe('failed');
    expect(last.attempts).toBe(6);
    expect(last.subject).toBeNull();
    expect(last.body_text).toBeNull();
    expect(last.body_html).toBeNull();
    expect(last.sent_at).toBeNull();
    expect(rig.catcher.messages()).toHaveLength(0);
    expect(logged('mail retry')).toHaveLength(5);
    expect(logged('mail failed')).toHaveLength(1);
  });

  test('does not claim a message before its next attempt is due', async () => {
    const rig = await startRig();
    const queued = await queue();
    rig.catcher.failNext(451);
    await rig.lane.step();
    const waiting = await rowOf(queued.id);

    clock = new Date(waiting.next_attempt_at.getTime() - SECOND);
    await rig.lane.step();

    expect((await rowOf(queued.id)).attempts).toBe(1);
    expect(rig.catcher.messages()).toHaveLength(0);
  });

  test('retries at each step and fails after six attempts when the catcher is closed', async () => {
    const rig = await startRig();
    const queued = await queue();
    await rig.catcher.close();

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await rig.lane.step();
      const row = await rowOf(queued.id);
      expect(row.state).toBe('queued');
      expect(row.attempts).toBe(attempt);
      expect(row.last_error).toBe('connection');
      clock = new Date(row.next_attempt_at.getTime() + SECOND);
    }
    await rig.lane.step();

    const last = await rowOf(queued.id);
    expect(last.state).toBe('failed');
    expect(last.attempts).toBe(6);
    expect(last.subject).toBeNull();
    expect(last.body_html).toBeNull();
  });

  test('writes List-Unsubscribe and its one-click header on a bulk message and on no transactional one', async () => {
    const rig = await startRig();
    const address = 'https://example.org/unsubscribe/token-c';
    const bulk = await queue({ priority: 'bulk', kind: 'newsletter', listUnsubscribe: address });
    const transactional = await queue({ priority: 'transactional' });

    await rig.lane.step();

    const caught = await rig.catcher.waitFor(2);
    const ofBulk = caught.find((message) => message.subject === bulk.subject);
    const ofTransactional = caught.find((message) => message.subject === transactional.subject);
    expect(header(ofBulk, 'list-unsubscribe')).toContain(address);
    expect(header(ofBulk, 'list-unsubscribe-post')).toBe('List-Unsubscribe=One-Click');
    expect(header(ofTransactional, 'list-unsubscribe')).toBeUndefined();
    expect(header(ofTransactional, 'list-unsubscribe-post')).toBeUndefined();
  });

  test('marks the 21st message to an address limited when 20 went to it in the last 24 hours', async () => {
    const rig = await startRig();
    const limited = await queue();
    const control = await queue();
    for (let sent = 0; sent < 20; sent += 1) {
      await seed({
        state: 'sent',
        recipient: limited.recipient,
        sentAt: new Date(clock.getTime() - HOUR - sent * SECOND),
      });
    }

    await rig.lane.step();

    expect(messagesOf(rig)).toEqual([control.subject]);
    const row = await rowOf(limited.id);
    expect(row.state).toBe('limited');
    expect(row.subject).toBeNull();
    expect(row.body_text).toBeNull();
    expect(row.body_html).toBeNull();
    expect(row.sent_at).toBeNull();
    expect(logged('mail limited')).toHaveLength(1);
  });

  test('sends the 20th message to an address, and the 21st when the 20 before went out over 24 hours ago', async () => {
    const rig = await startRig();
    const twentieth = await queue();
    const later = await queue();
    for (let sent = 0; sent < 19; sent += 1) {
      await seed({
        state: 'sent',
        recipient: twentieth.recipient,
        sentAt: new Date(clock.getTime() - HOUR),
      });
    }
    for (let sent = 0; sent < 20; sent += 1) {
      await seed({
        state: 'sent',
        recipient: later.recipient,
        sentAt: new Date(clock.getTime() - DAY - HOUR),
      });
    }

    await rig.lane.step();

    expect(new Set(messagesOf(rig))).toEqual(new Set([twentieth.subject, later.subject]));
    expect((await rowOf(twentieth.id)).state).toBe('sent');
    expect((await rowOf(later.id)).state).toBe('sent');
  });

  test('claims at most the cap less the reserve less what went out today, logs once that the budget is reached, and sends the rest on the next UTC day', async () => {
    const rig = await startRig({ cap: 3, reserve: 1 });
    const queued = [await queue(), await queue(), await queue()];

    await rig.lane.step();
    await rig.lane.step();

    expect(rig.catcher.messages()).toHaveLength(2);
    const states = await Promise.all(
      queued.map(async (message) => (await rowOf(message.id)).state),
    );
    expect(states.filter((state) => state === 'sent')).toHaveLength(2);
    expect(states.filter((state) => state === 'queued')).toHaveLength(1);
    expect(logged('mail budget reached')).toHaveLength(1);
    expect(logged('mail budget reached')[0]).toMatchObject({ level: 'warn' });

    clock = new Date('2030-01-02T00:00:05Z');
    await rig.lane.step();

    expect(rig.catcher.messages()).toHaveLength(3);
    const after = await Promise.all(queued.map(async (message) => (await rowOf(message.id)).state));
    expect(after).toEqual(['sent', 'sent', 'sent']);
  });

  test('counts the messages sent before 00:00 UTC of the day as no part of the day', async () => {
    const rig = await startRig({ cap: 3, reserve: 1 });
    await seed({ state: 'sent', sentAt: new Date('2030-01-01T11:59:59Z') });
    await seed({ state: 'sent', sentAt: new Date('2029-12-31T23:59:59Z') });
    const queued = [await queue(), await queue(), await queue()];

    await rig.lane.step();

    // One sent today (the first seed), so room for one more.
    const states = await Promise.all(
      queued.map(async (message) => (await rowOf(message.id)).state),
    );
    expect(states.filter((state) => state === 'sent')).toHaveLength(1);
  });

  test('sends each of ten messages once when two lanes step at the same moment', async () => {
    const first = await startRig();
    const second = await startRig({ catcher: first.catcher });
    const queued = await Promise.all(Array.from({ length: 10 }, () => queue()));

    await Promise.all([first.lane.step(), second.lane.step()]);

    const caught = await first.catcher.waitFor(10);
    expect(caught).toHaveLength(10);
    expect(new Set(caught.map((message) => message.subject))).toEqual(
      new Set(queued.map((message) => message.subject)),
    );
    const states = await admin.query<{ state: string }>('select state from email_outbox');
    expect(states.rows.every((row) => row.state === 'sent')).toBe(true);
  });

  test('sends a row left in sending past its lease, leaves one whose lease runs on, and fails one that ran out with 6 attempts', async () => {
    const rig = await startRig();
    const expired = await seed({
      state: 'sending',
      attempts: 1,
      lockedUntil: new Date(clock.getTime() - MINUTE),
    });
    const running = await seed({
      state: 'sending',
      attempts: 1,
      lockedUntil: new Date(clock.getTime() + MINUTE),
    });
    const exhausted = await seed({
      state: 'sending',
      attempts: 6,
      lockedUntil: new Date(clock.getTime() - MINUTE),
    });

    await rig.lane.step();

    expect(messagesOf(rig)).toEqual([expired.subject]);
    const sent = await rowOf(expired.id);
    expect(sent.state).toBe('sent');
    expect(sent.attempts).toBe(2);
    expect((await rowOf(running.id)).state).toBe('sending');
    expect((await rowOf(running.id)).attempts).toBe(1);
    const failed = await rowOf(exhausted.id);
    expect(failed.state).toBe('failed');
    expect(failed.subject).toBeNull();
    expect(failed.body_text).toBeNull();
    expect(failed.body_html).toBeNull();
  });

  test('marks a row sending with a lease of 5 minutes while it is sent', async () => {
    let seen: Row | undefined;
    const rig = await startRig({
      wrap: (real) => ({
        send: async (message) => {
          seen = await rowOf(message.id);
          return real.send(message);
        },
        close: () => real.close(),
      }),
    });
    const queued = await queue();

    await rig.lane.step();

    expect(seen?.state).toBe('sending');
    expect(seen?.attempts).toBe(1);
    expect(seen?.locked_until?.getTime()).toBe(clock.getTime() + LEASE);
    expect((await rowOf(queued.id)).locked_until).toBeNull();
  });

  test('releases the rows it has not reached once half the lease has passed, with the attempts they had', async () => {
    let sends = 0;
    const rig = await startRig({
      wrap: (real) => ({
        send: async (message) => {
          const result = await real.send(message);
          sends += 1;
          if (sends === 1) clock = new Date(clock.getTime() + 200 * SECOND);
          return result;
        },
        close: () => real.close(),
      }),
    });
    const first = await seed({ attempts: 0, nextAttemptAt: new Date(clock.getTime() - 3 * HOUR) });
    const second = await seed({ attempts: 2, nextAttemptAt: new Date(clock.getTime() - 2 * HOUR) });
    const third = await seed({ attempts: 1, nextAttemptAt: new Date(clock.getTime() - HOUR) });

    const result = await rig.lane.step();

    expect(messagesOf(rig)).toEqual([first.subject]);
    expect((await rowOf(first.id)).state).toBe('sent');
    for (const [queued, attempts] of [
      [second, 2],
      [third, 1],
    ] as const) {
      const row = await rowOf(queued.id);
      expect(row.state).toBe('queued');
      expect(row.attempts).toBe(attempts);
      expect(row.locked_until).toBeNull();
      expect(row.subject).not.toBeNull();
    }
    expect(result).toMatchObject({ released: 2 });
  });

  test('resolves stop() only after the message in flight is sent, and leaves no row in sending', async () => {
    const door = gate();
    const held = heldAt(door.opened);
    const rig = await startRig({ wrap: held.wrap });
    const sending = await queue();
    const waiting = await queue();

    const stepping = rig.lane.step();
    await held.entered;
    // The lines of `mail sent` written when stop() resolved: the lane writes it after the row is `sent`.
    let sentLinesAtStop: number | undefined;
    const stopping = rig.lane.stop().then(() => {
      sentLinesAtStop = logged('mail sent').length;
    });
    // Opened once stop() is under way: the message in flight then has to finish before stop() resolves.
    door.open();
    await stopping;
    await stepping;

    expect(sentLinesAtStop).toBe(1);
    expect((await rowOf(sending.id)).state).toBe('sent');
    expect(rig.catcher.messages()).toHaveLength(1);
    const left = await admin.query<{ state: string }>(
      "select state from email_outbox where state = 'sending'",
    );
    expect(left.rows).toEqual([]);
    // The row that was claimed and not reached went back, with its attempts as before.
    const other = await rowOf(waiting.id);
    expect(other.state).toBe('queued');
    expect(other.attempts).toBe(0);
  });

  test('sends from the start of the worker, then logs stopped and returns 0 at a stop signal with no row in sending', async () => {
    const catcher = await startCatcher();
    catchers.push(catcher);
    const queued = await queue();
    const output: Line[] = [];
    const signals = new EventEmitter();
    // The lane writes `mail sent` after the row is `sent`.
    const sentLine = gate();
    const exit = run({
      env: {
        DATABASE_WORKER_URL: database.urls.worker,
        MAIL_SMTP_HOST: '127.0.0.1',
        MAIL_SMTP_PORT: String(catcher.port),
        MAIL_FROM: FROM.address,
        ORG_NAME: FROM.name,
      },
      write: (line) => {
        const parsed = JSON.parse(line) as Line;
        output.push(parsed);
        allLines.push(parsed);
        if (parsed['msg'] === 'mail sent') sentLine.open();
      },
      signals,
    });

    await sentLine.opened;
    expect((await rowOf(queued.id)).state).toBe('sent');
    signals.emit('SIGTERM');

    await expect(exit).resolves.toBe(0);
    expect(output.map((line) => line['msg'])).toContain('mail lane on');
    expect(output.map((line) => line['msg'])).not.toContain('mail lane off');
    expect(output.at(-1)).toMatchObject({ level: 'info', msg: 'stopped', signal: 'SIGTERM' });
    expect(catcher.messages()).toHaveLength(1);
    const left = await admin.query<{ state: string }>(
      "select state from email_outbox where state = 'sending'",
    );
    expect(left.rows).toEqual([]);
  });

  test('lets one step run at a time: a lane that finds the lock taken claims nothing and reports so, and two lanes send no more than the cap less the reserve', async () => {
    const door = gate();
    const held = heldAt(door.opened);
    const first = await startRig({ cap: 3, reserve: 1, wrap: held.wrap });
    const second = await startRig({ cap: 3, reserve: 1, catcher: first.catcher });
    const queued = [await queue(), await queue(), await queue(), await queue()];

    const stepping = first.lane.step();
    await held.entered;
    const heldDuringStep = await laneLockHeld();
    const other = await second.lane.step();
    door.open();
    const done = await stepping;
    // With the first step over, the second lane takes the lock and finds the budget spent.
    const after = await second.lane.step();

    expect(first.catcher.messages()).toHaveLength(2);
    const states = await Promise.all(
      queued.map(async (message) => (await rowOf(message.id)).state),
    );
    expect(states.filter((state) => state === 'sent')).toHaveLength(2);
    expect(states.filter((state) => state === 'queued')).toHaveLength(2);
    expect(other).toMatchObject({ busy: true, claimed: 0, sent: 0 });
    expect(done).toMatchObject({ busy: false, claimed: 2, sent: 2 });
    expect(after).toMatchObject({ busy: false, claimed: 0 });
    expect(heldDuringStep).toBe(true);
    expect(await laneLockHeld()).toBe(false);
  });

  test('two lanes at once, with 19 messages sent to one address and two more queued, send one and mark one limited', async () => {
    const door = gate();
    const held = heldAt(door.opened);
    const first = await startRig({ wrap: held.wrap });
    const second = await startRig({ catcher: first.catcher });
    const due = await queue();
    for (let sent = 0; sent < 19; sent += 1) {
      await seed({
        state: 'sent',
        recipient: due.recipient,
        sentAt: new Date(clock.getTime() - HOUR - sent * SECOND),
      });
    }
    // Due a minute after the first step's claim, so that only a step that begins later can take it.
    const later = await seed({
      recipient: due.recipient,
      nextAttemptAt: new Date(clock.getTime() + MINUTE),
    });

    const stepping = first.lane.step();
    await held.entered;
    clock = new Date(clock.getTime() + 2 * MINUTE);
    const other = await second.lane.step();
    door.open();
    await stepping;
    await second.lane.step();

    expect(messagesOf(first)).toEqual([due.subject]);
    expect((await rowOf(due.id)).state).toBe('sent');
    expect((await rowOf(later.id)).state).toBe('limited');
    expect(other).toMatchObject({ busy: true, claimed: 0 });
  });

  test('gives the lock back after a step that threw, and after stop()', async () => {
    let fail = true;
    const rig = await startRig({
      wrap: (real) => ({
        send: async (message) => {
          if (fail) throw new Error('the mailer of the test fails');
          return real.send(message);
        },
        close: () => real.close(),
      }),
    });
    await queue();

    await expect(rig.lane.step()).rejects.toThrow('the mailer of the test fails');
    expect(await laneLockHeld()).toBe(false);

    fail = false;
    const door = gate();
    const held = heldAt(door.opened);
    const other = await startRig({ wrap: held.wrap });
    await queue();
    const stepping = other.lane.step();
    await held.entered;
    expect(await laneLockHeld()).toBe(true);
    const stopping = other.lane.stop();
    door.open();
    await stopping;
    await stepping;
    expect(await laneLockHeld()).toBe(false);
  });

  test('does not send to a suppressed address in any spelling the form allows; the queue refuses the spellings it does not', async () => {
    const rig = await startRig();
    const tag = randomUUID().slice(0, 8);
    const address = `guest0x${tag}@example.org`;
    secrets.push(address, `guest0x${tag}`);
    await admin.query(
      `insert into email_suppression (address, reason, source) values ($1, 'hard_bounce', 'webhook')`,
      [address],
    );

    const taken = [
      address,
      address.toUpperCase(),
      `  Guest0x${tag}@Example.Org `,
      `GUEST0X${tag}@example.ORG`,
    ];
    const queued = [];
    for (const spelling of taken) queued.push(await queue({ recipient: spelling }));
    for (const spelling of [
      `${address}(1)`,
      `"guest0x${tag}"@example.org`,
      `Guest <${address}>`,
      `${address};`,
      `guest0x${tag}@[example.org]`,
      `guest0x${tag}\\x@example.org`,
      `guest0x${tag}:x@example.org`,
      `guest0x${tag}@exämple.org`,
    ]) {
      await expect(queue({ recipient: spelling })).rejects.toThrow(EmailError);
    }

    await rig.lane.step();

    expect(rig.catcher.messages()).toHaveLength(0);
    for (const message of queued) {
      const row = await admin.query<{ recipient: string; state: string }>(
        'select recipient, state from email_outbox where id = $1',
        [message.id],
      );
      expect(only(row.rows)).toEqual({ recipient: address, state: 'suppressed' });
    }
  });

  test('hands every address to the catcher as it is stored, in the envelope, in To and in Reply-To', async () => {
    const rig = await startRig();
    const tag = randomUUID().slice(0, 8);
    const local = `l${tag}`;
    const addresses = [
      `o'brien+${tag}@example.org`,
      `a{${tag}}|c~d@example.org`,
      `!#$%&'*+/=?^_\`{|}~-${tag}@example.org`,
      `x.${tag}-z@mail-1.example.org`,
      // 253 characters: the most the catcher (smtp-server) takes in a path.
      `${local}${'a'.repeat(253 - local.length - '@example.org'.length)}@example.org`,
    ];
    const replyTo = `office+${tag}@example.org`;
    secrets.push(replyTo, ...addresses);
    for (const recipient of addresses) await queue({ recipient, replyTo });

    await rig.lane.step();

    const caught = await rig.catcher.waitFor(addresses.length);
    expect(caught.map((message) => message.envelope.to)).toEqual(addresses.map((to) => [to]));
    for (const [index, message] of caught.entries()) {
      const fields = rawFields(message.raw);
      expect(fields.get('to')).toEqual([addresses[index]]);
      expect(fields.get('reply-to')).toEqual([replyTo]);
    }
    expect(logged('mail sent')).toHaveLength(addresses.length);
  });

  test('marks failed, with nothing sent, a stored address the mail library would write otherwise', async () => {
    const rig = await startRig();
    const tag = randomUUID().slice(0, 8);
    // Both pass is_mail_address; Nodemailer quotes the first and reads the domain of the second as 127.0.0.1.
    const rewritten = [
      await seed({ recipient: `two..dots${tag}@example.org` }),
      await seed({ recipient: `hex${tag}@0x7f.1` }),
    ];
    const control = await queue();

    await rig.lane.step();

    expect(messagesOf(rig)).toEqual([control.subject]);
    for (const message of rewritten) {
      const row = await rowOf(message.id);
      expect(row.state).toBe('failed');
      expect(row.last_error).toBe('address');
      expect(row.subject).toBeNull();
      expect(row.sent_at).toBeNull();
    }
    expect(logged('mail failed').map((line) => line['error'])).toEqual(['address', 'address']);
  });

  test('sends a message to a C3 address, then the row holds no address and keeps its key', async () => {
    const rig = await startRig();
    const sensitive = await queueC3();
    const queued = await c3RowOf(sensitive.id);
    expect(queued.recipient).toBe(sensitive.recipient);
    expect(queued.recipient_class).toBe('C3');
    expect(isKeyOf(queued.recipient_key, sensitive.recipient)).toBe(true);

    await rig.lane.step();

    const [caught] = await rig.catcher.waitFor(1);
    expect(caught?.envelope.to).toEqual([sensitive.recipient]);
    const row = await c3RowOf(sensitive.id);
    expect(row.state).toBe('sent');
    expect(row.recipient).toBeNull();
    expect(row.recipient_class).toBe('C3');
    expect(isKeyOf(row.recipient_key, sensitive.recipient)).toBe(true);
    expect(row.subject).toBeNull();
    expect(logged('mail sent')).toHaveLength(1);
  });

  test('marks a C3 message limited when 20 went to its key in the last 24 hours with their address gone', async () => {
    const rig = await startRig();
    const limited = await queueC3();
    // A C3 address with no message before it: sent in the same step.
    const control = await queueC3();
    for (let sent = 0; sent < 20; sent += 1) {
      await seedSentC3(limited.recipient, new Date(clock.getTime() - HOUR - sent * SECOND));
    }
    const left = await admin.query<{ n: string }>(
      'select count(*) as n from email_outbox where recipient = $1',
      [limited.recipient],
    );
    // Only the queued row still holds the address: the 20 are counted by their key alone.
    expect(Number(left.rows[0]?.n)).toBe(1);

    await rig.lane.step();

    expect(messagesOf(rig)).toEqual([control.subject]);
    const row = await c3RowOf(limited.id);
    expect(row.state).toBe('limited');
    expect(row.recipient).toBeNull();
    expect(isKeyOf(row.recipient_key, limited.recipient)).toBe(true);
    expect(row.subject).toBeNull();
    expect(logged('mail limited')).toHaveLength(1);
  });

  test('counts the C3 messages whose address is gone for a C2 message to that address with MAIL_ADDRESS_SECRET, and not without it', async () => {
    const tag = randomUUID().slice(0, 8);
    const address = `guest0x${tag}@example.org`;
    secrets.push(address, `guest0x${tag}`);
    for (let sent = 0; sent < 20; sent += 1) {
      await seedSentC3(address, new Date(clock.getTime() - HOUR - sent * SECOND));
    }

    const without = await startRig();
    const first = await queue({ recipient: address });
    await without.lane.step();
    expect(messagesOf(without)).toEqual([first.subject]);
    expect((await rowOf(first.id)).state).toBe('sent');

    const keyed = await startRig({ addressSecret: ADDRESS_SECRET });
    const second = await queue({ recipient: address });
    await keyed.lane.step();
    expect(messagesOf(keyed)).toEqual([]);
    expect((await rowOf(second.id)).state).toBe('limited');
  });

  test('marks a C3 message bounced at an SMTP hard bounce and writes no suppression row, where a C2 bounce writes one', async () => {
    const rig = await startRig();
    const sensitive = await queueC3();
    const plain = await queue();
    rig.catcher.refuse(sensitive.recipient, 550);
    rig.catcher.refuse(plain.recipient, 550);

    await rig.lane.step();

    expect(rig.catcher.messages()).toHaveLength(0);
    const row = await c3RowOf(sensitive.id);
    expect(row.state).toBe('bounced');
    expect(row.last_error?.startsWith('smtp 550')).toBe(true);
    expect(row.last_error).not.toContain('@');
    expect(row.recipient).toBeNull();
    expect(isKeyOf(row.recipient_key, sensitive.recipient)).toBe(true);
    expect((await rowOf(plain.id)).state).toBe('bounced');
    const suppressed = await admin.query<{ address: string }>(
      'select address from email_suppression',
    );
    expect(suppressed.rows).toEqual([{ address: plain.recipient.toLowerCase() }]);
    expect(logged('mail bounced')).toHaveLength(2);
  });

  test('skips a C3 message whose address is on the suppression list: the row is suppressed with no address and its key, and the list is unchanged', async () => {
    const rig = await startRig();
    const blocked = await queueC3();
    // A C3 address not on the list: sent in the same step.
    const control = await queueC3();
    await admin.query(
      `insert into email_suppression (address, reason, source) values ($1, 'complaint', 'webhook')`,
      [blocked.recipient.toLowerCase()],
    );

    await rig.lane.step();

    expect(messagesOf(rig)).toEqual([control.subject]);
    const row = await c3RowOf(blocked.id);
    expect(row.state).toBe('suppressed');
    expect(row.recipient).toBeNull();
    expect(isKeyOf(row.recipient_key, blocked.recipient)).toBe(true);
    expect(row.subject).toBeNull();
    const listed = await admin.query<{ address: string }>('select address from email_suppression');
    expect(listed.rows).toEqual([{ address: blocked.recipient.toLowerCase() }]);
    expect(logged('mail suppressed')).toHaveLength(1);
  });

  test('refuses a C3 row written without its key, where the same row with its key is taken', async () => {
    const message = messageFor({ kind: C3_KIND });
    const insert = (key: Buffer | null): Promise<pg.QueryResult> =>
      admin.query(
        `insert into email_outbox
           (id, priority, kind, recipient, locale, subject, body_text, body_html, queued_by_system,
            recipient_class, recipient_key)
         values ($1, 0, $2, $3, 'en', $4, $5, $6, 'digest', 'C3', $7)`,
        [
          randomUUID(),
          C3_KIND,
          message.recipient,
          message.subject,
          message.text,
          message.html,
          key,
        ],
      );

    const refusal = await insert(null).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(refusal).toMatchObject({ code: '23514', constraint: 'email_outbox_c3_key' });

    // The positive control: the same row with the key of its address.
    const taken = await insert(addressKey(ADDRESS_SECRET, message.recipient));
    expect(taken.rowCount).toBe(1);
    const rows = await admin.query<{ n: string }>(
      'select count(*) as n from email_outbox where recipient = $1',
      [message.recipient],
    );
    expect(Number(rows.rows[0]?.n)).toBe(1);
  });

  // Last of the file: it reads the lines of every test above.
  test('writes no recipient, subject or body into a log line', () => {
    expect(allLines.some((line) => line['msg'] === 'mail sent')).toBe(true);
    expect(allLines.some((line) => line['msg'] === 'mail bounced')).toBe(true);
    const text = allLines.map((line) => JSON.stringify(line)).join('\n');
    expect(secrets.length).toBeGreaterThan(0);
    for (const secret of secrets) {
      if (secret !== '') expect(text).not.toContain(secret);
    }
    expect(text).not.toMatch(/guest\d+x[0-9a-f]{8}/);
  });
});
