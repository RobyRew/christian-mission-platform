/**
 * The messages that wait for an answer, against the seeded database (src/panel/queue/messages.ts; docs/slices/P1-22.md,
 * 3.7; docs/slices/P1-23.md, section 10): Today, the number on Messages and the heading "To answer" of the inbox count
 * the same messages, under the inbox's own permission. A message waits until somebody answers it or closes it, whether
 * it was opened or given to somebody before. The staff are the seed's, and the words are invented.
 */
import { reply, setStatus } from '@platform/contact/inbox';
import type { Actor } from '@platform/core/access/authorize';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { asInbox, loadInbox } from '../src/components/inbox/load.ts';
import { sees } from '../src/panel/nav.ts';
import { countToAnswer, toAnswerRows } from '../src/panel/queue/messages.ts';
import { countQueue, readQueue } from '../src/panel/queue/queue.ts';

const LONG_TIMEOUT = 180_000;
const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NAMES = ['Dan', 'Teo', 'Sam'] as const;

let database: MigratedDatabase;
let app: pg.Pool;
let web: pg.Pool;
const staff = new Map<string, Actor>();

function actorNamed(name: string): Actor {
  const actor = staff.get(name);
  if (actor === undefined) throw new Error(`${name} was not loaded`);
  return actor;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 4);
  web = createPool(database.urls.web, 1);
  for (const name of NAMES) {
    const id = SEED_PEOPLE.find((person) => person.givenName === name)?.id;
    const actor = id === undefined ? undefined : await loadActor(app, id, { secondFactor: true });
    if (actor === undefined) throw new Error(`${name} of the seed is missing`);
    staff.set(name, actor);
  }
}, LONG_TIMEOUT);

afterAll(async () => {
  await web.end();
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

/** Stores a message as the public site does, and gives its id. */
async function write(submission: string): Promise<string> {
  await web.query(
    `select submit_contact_message($1::uuid, 'message', 'general', 'en', 'Vera Example',
       'vera.example@example.org', 'An example of what a visitor writes.', null)`,
    [submission],
  );
  const { rows } = await withClient(database.urls.admin, (client) =>
    client.query<{ id: string }>(
      'select id::text as id from contact_message where submission_id = $1',
      [submission],
    ),
  );
  const [row] = rows;
  if (row === undefined) throw new Error('The message was not stored');
  return row.id;
}

const waitingOf = (name: string) => asInbox(app, actorNamed(name), countToAnswer);
const rowsOf = (name: string, most: number, open?: string) =>
  asInbox(app, actorNamed(name), (client) => toAnswerRows(client, most, open));

describe('the messages that wait', () => {
  test.each(NAMES)(
    'for %s are one number on Today, on Messages and over the list',
    async (name) => {
      const actor = actorNamed(name);
      const { queue } = await readQueue(app, actor, SEASON, 'example-request');
      const waits = await countQueue(app, actor);
      if (!sees(actor, '/admin/inbox', {})) {
        expect(queue.messages).toBeUndefined();
        expect(waits.messages).toBe(0);
        return;
      }
      const list = await asInbox(app, actor, (client) =>
        loadInbox(client, { chip: 'all', page: 1 }),
      );
      const waiting = list.rows.filter((row) => row.toAnswer).length;
      expect(list.counts.toAnswer).toBe(waiting);
      expect(await waitingOf(name)).toBe(waiting);
      expect(waits.messages).toBe(waiting);
      const read = queue.messages;
      if (read === 'failed') throw new Error('The messages were not read');
      // A kind of which there is none is left out of Today.
      expect(read?.count ?? 0).toBe(waiting);
    },
    LONG_TIMEOUT,
  );

  test(
    'wait until they are answered or closed, whether they were opened or not',
    async () => {
      const before = await waitingOf('Dan');
      const id = await write('5eed010e-0000-4000-8000-0000000000a1');
      const other = await write('5eed010e-0000-4000-8000-0000000000a2');
      expect(await waitingOf('Dan')).toBe(before + 2);
      await asInbox(app, actorNamed('Dan'), (client) =>
        setStatus(client, { id, status: 'open', expected: 1 }),
      );
      expect(await waitingOf('Dan'), 'opened').toBe(before + 2);
      await asInbox(app, actorNamed('Dan'), (client) =>
        reply(
          client,
          { id, body: 'An example answer.', expected: 2 },
          {
            orgName: 'Example Mission',
            allowedOrigins: ['https://app.example.org'],
            appOrigin: 'https://app.example.org',
            replyTo: 'replies@example.org',
          },
        ),
      );
      expect(await waitingOf('Dan'), 'answered').toBe(before + 1);
      await asInbox(app, actorNamed('Dan'), (client) =>
        setStatus(client, { id: other, status: 'closed', expected: 1 }),
      );
      expect(await waitingOf('Dan'), 'closed').toBe(before);
    },
    LONG_TIMEOUT,
  );

  test(
    'are listed from the one that waits longest, and the open one stands among them wherever it is',
    async () => {
      for (const last of ['b1', 'b2', 'b3', 'b4']) {
        await write(`5eed010e-0000-4000-8000-0000000000${last}`);
      }
      const all = await rowsOf('Dan', 50);
      const sent = all.map(({ sentOn }) => sentOn.getTime());
      expect(sent).toEqual([...sent].sort((a, b) => a - b));
      expect(all.length).toBeGreaterThan(4);
      expect((await rowsOf('Dan', 3)).map(({ id }) => id)).toEqual(
        all.slice(0, 3).map(({ id }) => id),
      );
      const open = all.at(-1)?.id ?? '';
      expect((await rowsOf('Dan', 3, open.toUpperCase())).map(({ id }) => id)).toEqual([
        ...all.slice(0, 3).map(({ id }) => id),
        open,
      ]);
    },
    LONG_TIMEOUT,
  );
});
