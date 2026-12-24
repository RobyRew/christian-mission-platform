/**
 * The reading of a receipt's photograph, from the capture to what the form is filled with
 * (docs/slices/P3-02.md, "The reading service"): the seeded database, the queue's own loop with the worker's
 * role, a private store of the test's own and a stand-in of the service on this machine. The photograph is a
 * drawn picture with a phone's metadata.
 */
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { type Actor, ownContext, plainContext } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import { createPool, withClient } from '@platform/db/client';
import { withContext } from '@platform/db/context';
import { seed } from '@platform/db/seed';
import { directoryStore } from '@platform/media/store';
import { acceptUpload } from '@platform/media/upload';
import {
  type Capture,
  captureFill,
  confirmCapture,
  readCapture,
  readingWaits,
  recordCapture,
} from '@platform/season/finance/receipts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { migratedDatabase } from '../../../../packages/db/test/support/database.ts';
import { CAMERA_MODEL, orientedJpeg } from '../../../../packages/media/test/support/images.ts';
import {
  envelope,
  READ,
  readerStandIn,
  type StandIn,
} from '../../../../packages/season/test/support/reader-server.ts';
import { startQueue } from '../queue/loop.ts';
import { resolveActor } from '../queue/resolver.ts';
import { receiptReadingHandler } from './reading.ts';

const LONG_TIMEOUT = 90_000;
const CODE = 'EXAMPLE-CODE';

let database: Awaited<ReturnType<typeof migratedDatabase>>;
let app: ReturnType<typeof createPool>;
let privateDir: string;
let standIn: StandIn;
let season: string;
let team: string;
let leader: Actor;
let other: Actor;

async function admin<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query(text, values);
    return rows as T[];
  });
}

async function actorOf(person: string): Promise<Actor> {
  const client = await app.connect();
  try {
    const actor = await resolveActor(person, client);
    if (actor === undefined) throw new Error('The seed’s leader has no actor');
    return actor;
  } finally {
    client.release();
  }
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  privateDir = await mkdtemp(join(tmpdir(), 'worker-reading-'));
  app = createPool(database.urls.app, 3);
  const teams = await admin<{ id: string; season: string; leader: string }>(
    `select t.id::text as id, t.season_id::text as season, m.person_id::text as leader
       from team t join team_member m on m.team_id = t.id and m.function = 'leader'
      where t.name in ('Example Village North', 'Example Riverside') order by t.name desc`,
  );
  const [north, riverside] = teams;
  if (north === undefined || riverside === undefined) throw new Error('The seed has two teams led');
  ({ id: team, season } = north);
  // The seed's leaders wait for a second factor, which a real one gives at the first sign-in of the role.
  await withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    await client.query('alter table role_assignment disable trigger user');
    await client.query(
      "update role_assignment set active = true where person_id = any ($1) and role = 'team_leader'",
      [[north.leader, riverside.leader]],
    );
    await client.query('alter table role_assignment enable trigger user');
    await client.query('commit');
  });
  leader = await actorOf(north.leader);
  other = await actorOf(riverside.leader);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await rm(privateDir, { recursive: true, force: true });
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  standIn = await readerStandIn();
});
afterEach(() => standIn.close());

const enter = { actor: () => ({ actor: plainContext(leader, 'expenses.enter') }) };

/** A capture of the leader with a photograph, as the endpoint keeps one. */
async function captured(options: { code?: string; read?: boolean } = {}): Promise<string> {
  const picture = await orientedJpeg();
  const client = await app.connect();
  let asset: string;
  try {
    ({ id: asset } = await acceptUpload({
      client,
      store: directoryStore(privateDir),
      body: new Blob([new Uint8Array(picture)]).stream(),
      kinds: ['image', 'pdf'],
      name: null,
      uploadedBy: leader.person,
    }));
  } finally {
    client.release();
  }
  return withContext(app, enter.actor(), (inner) =>
    recordCapture(inner, {
      season: null,
      team,
      asset,
      code: options.code ?? null,
      read: options.read ?? true,
    }),
  );
}

const capture = (id: string): Promise<Capture> =>
  withContext(app, enter.actor(), (client) => readCapture(client, id));

/** Runs everything that is due in the lane of the readings, and gives the lines it logged. */
async function runLane(
  options: { most?: { all: number; person: number }; timeoutMs?: number } = {},
): Promise<string> {
  const lines: string[] = [];
  const pool = createPool(database.urls.worker, 2);
  const queue = startQueue({
    pool,
    handlers: [receiptReadingHandler(standIn.service, privateDir, options)],
    schedules: [],
    resolveActor,
    pollSeconds: 60,
    log: createLogger({ service: 'worker', write: (line) => lines.push(line) }),
  });
  await queue.idle();
  await queue.stop();
  await pool.end();
  return lines.join('\n');
}

describe('a photograph is read after its capture, beside the open form', () => {
  test('the form comes back waiting; the reading fills it, and marks what it was not sure of', async () => {
    const id = await captured();
    expect(await capture(id)).toMatchObject({ waiting: true, unread: false, proposal: {} });
    expect(standIn.asked).toHaveLength(0);

    const log = await runLane();
    expect(standIn.asked).toHaveLength(1);
    const read = await capture(id);
    expect(read).toMatchObject({ waiting: false, unread: false, reader: 'cloudflare' });
    expect(captureFill(read).fields).toEqual([
      { field: 'merchant', value: READ.merchant, source: 'reader', unsure: false },
      { field: 'amount', value: '387.27', source: 'reader', unsure: false },
      { field: 'currency', value: 'MDL', source: 'reader', unsure: true },
      { field: 'spentOn', value: '2026-07-02', source: 'reader', unsure: false },
    ]);
    // The lines of the log say nothing of what was read.
    expect(log).toContain('receipt read');
    expect(log).not.toContain(READ.merchant);
    expect(log).not.toContain('387');

    // Asked once: a second run finds nothing to do.
    await runLane();
    expect(standIn.asked).toHaveLength(1);
  });

  test('the picture that leaves carries neither the place nor the phone it was taken with', async () => {
    const original = await orientedJpeg();
    expect(original.toString('latin1')).toContain(CAMERA_MODEL);
    await captured();
    await runLane();
    const [asked] = standIn.asked;
    const content = asked?.body.messages[1]?.content as { image_url?: { url: string } }[];
    const url = content[1]?.image_url?.url ?? '';
    const sent = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
    expect(sent.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(sent.toString('latin1')).not.toContain(CAMERA_MODEL);
    expect(sent.toString('latin1')).not.toContain('Exif');
    // Nothing of the person, the team or the capture goes with it.
    expect(JSON.stringify(asked?.body)).not.toContain(leader.person);
    expect(JSON.stringify(asked?.body)).not.toContain(team);
  });

  test('a service that fails or does not answer in time proposes nothing, and is not asked again', async () => {
    standIn.answer((response) => {
      response.statusCode = 429;
      response.end('{"success":false}');
    });
    const refused = await captured();
    expect(await runLane()).toContain('"reason":"status"');
    expect(await capture(refused)).toMatchObject({ waiting: false, unread: true, proposal: {} });

    standIn.answer(() => undefined);
    const late = await captured();
    expect(await runLane({ timeoutMs: 100 })).toContain('"reason":"network"');
    expect(await capture(late)).toMatchObject({ waiting: false, unread: true });
    await runLane();
    expect(standIn.asked).toHaveLength(2);
  });

  test('a picture with nothing legible in it says that nothing was read', async () => {
    const blank = Object.fromEntries(
      Object.keys(READ).map((key) => [key, key.endsWith('Confidence') ? 0 : '']),
    );
    standIn.answer((response) => response.end(envelope(blank)));
    const id = await captured();
    await runLane();
    expect(await capture(id)).toMatchObject({ waiting: false, unread: true, reader: 'cloudflare' });
  });
});

describe('what is not sent', () => {
  test('nothing when no reading is asked', async () => {
    const id = await captured({ read: false });
    await runLane();
    expect(standIn.asked).toHaveLength(0);
    expect(await capture(id)).toMatchObject({ waiting: false, unread: false });
  });

  test('nothing past the most of a day, for everyone and for one person', async () => {
    await admin(`delete from receipt_extraction where expense_id is null`);
    await captured();
    const second = await captured();
    await runLane({ most: { all: 30, person: 1 } });
    expect(standIn.asked).toHaveLength(1);
    expect(await capture(second)).toMatchObject({ waiting: false, unread: true });
    await captured();
    await runLane({ most: { all: 1, person: 30 } });
    expect(standIn.asked).toHaveLength(1);
    await captured();
    await runLane({ most: { all: 2, person: 2 } });
    expect(standIn.asked).toHaveLength(2);
  });

  test('nothing for a capture nobody waits for any more', async () => {
    const id = await captured();
    await admin(
      `update job set run_at = now() where kind = 'receipt-reading' and payload ->> 'capture' = $1`,
      [id],
    );
    await withClient(database.urls.admin, async (client) => {
      await client.query('begin');
      await client.query('alter table receipt_extraction disable trigger user');
      await client.query(
        `update receipt_extraction set created_at = now() - interval '11 minutes' where id = $1`,
        [id],
      );
      await client.query('alter table receipt_extraction enable trigger user');
      await client.query('commit');
    });
    await runLane();
    expect(standIn.asked).toHaveLength(0);
    expect(await capture(id)).toMatchObject({ waiting: false, unread: true });
  });

  test('an expense entered while the service is asked keeps the person’s values, and does not wait', async () => {
    const id = await captured();
    let entered: Promise<void> | undefined;
    standIn.answer((response) => {
      // The person sends the form while the service still thinks.
      entered = (async () => {
        await withContext(app, enter.actor(), async (client) => {
          await client.query("select set_config('lock_timeout', '2000', true)");
          const { rows } = await client.query<{ id: string }>(
            `insert into expense (season_id, team_id) values ($1, $2) returning id::text as id`,
            [season, team],
          );
          await confirmCapture(client, { capture: id, expense: rows[0]?.id ?? '' });
        });
        response.end(envelope(READ));
      })();
      entered.catch(() => response.destroy());
    });
    const log = await runLane();
    await entered;
    expect(log).toContain('"written":false');
    const [row] = await admin<{ reader: string; proposed: unknown; joined: boolean }>(
      `select reader, proposed, expense_id is not null as joined from receipt_extraction where id = $1`,
      [id],
    );
    expect(row).toEqual({ reader: 'none', proposed: {}, joined: true });
  });
});

describe('who may', () => {
  test('whether a reading is awaited is told to who captured it alone, for the team it is of', async () => {
    const id = await captured();
    const waits = (actor: Actor, of?: string): Promise<boolean> =>
      withContext(app, { actor: plainContext(actor, 'expenses.enter') }, (client) =>
        readingWaits(client, id, of),
      );
    expect(await waits(leader)).toBe(true);
    expect(await waits(leader, team)).toBe(true);
    await expect(waits(leader, randomUUID())).rejects.toMatchObject({ code: 'not_found' });
    await expect(waits(other)).rejects.toMatchObject({ code: 'not_found' });
  });

  test('the worker begins, fetches and ends a reading for its person alone, and changes nothing else', async () => {
    const id = await captured();
    const pool = createPool(database.urls.worker, 1);
    const as = <T>(actor: Actor, text: string, values: unknown[]): Promise<T | undefined> =>
      withContext(pool, { actor: ownContext(actor) }, async (client) => {
        const { rows } = await client.query<{ value: T }>(text, values);
        return rows[0]?.value;
      });
    try {
      const begin = 'select receipt_reading_begin($1::uuid, 100, 100) as value';
      const photo = 'select receipt_reading_photo($1::uuid) as value';
      const end = `select receipt_reading_end($1::uuid, 'cloudflare', '{}', '{}') as value`;
      expect(await as(other, begin, [id])).toBe(false);
      expect(await as(leader, photo, [id])).toBeNull();
      expect(await as(leader, end, [id])).toBe(false);
      expect(await as(leader, begin, [id])).toBe(true);
      expect(await as(leader, begin, [id])).toBe(false);
      expect(await as(other, photo, [id])).toBeNull();
      expect(await as(other, end, [id])).toBe(false);
      await expect(
        as(leader, `update receipt_extraction set reading = 'read' where id = $1`, [id]),
      ).rejects.toMatchObject({ code: '42501' });
      expect(await as(leader, end, [id])).toBe(true);
      expect(await as(leader, end, [id])).toBe(false);
    } finally {
      await pool.end();
    }
  });

  test('the application asks no reading of itself, and what was read is not changed afterwards', async () => {
    const id = await captured({ code: CODE });
    await expect(
      withContext(app, enter.actor(), (client) =>
        client.query('select receipt_reading_begin($1::uuid, 1, 1)', [id]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await runLane({ most: { all: 100, person: 100 } });
    await expect(
      admin(`update receipt_extraction set proposed = '{}' where id = $1`, [id]),
    ).rejects.toMatchObject({ constraint: 'receipt_join' });
  });
});
