/**
 * What of the platform reaches a person outside its pages, for the walk of rules-p1-24.integration.test.ts
 * (docs/slices/P1-24.md, 2.2: nothing somebody is shown differs because of a team that is closed to them). The jobs of
 * the worker run on the test's database as the worker runs them, each one that has a handler here, so that a job added
 * later is run too; then what they left for a person is read: the notices with the words of the telephone, the emails,
 * and what the chat service was told. The copy of one's own data is made by the office, as for a request.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inflateRawSync } from 'node:zlib';

import { plainContext } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import { withContext } from '@platform/db/context';
import { makeExport } from '@platform/db/lifecycle/export';
import { pushMessage } from '@platform/email/notify/delivery';
import { isNotifyKind } from '@platform/email/notify/kinds';
import { movePeople } from '@platform/season/teams/move';

import { handlersFor, schedulesFor } from '../../../worker/src/queue/kinds.ts';
import { startQueue } from '../../../worker/src/queue/loop.ts';

const SETTINGS = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org', 'https://www.example.org'],
  appOrigin: 'https://app.example.org',
};
/** The one job that asks an address on the internet: whether the services answer. */
const ASKS_THE_NETWORK = 'system-probe';

export interface Outside {
  /** Runs every job of the worker once, now, and gives those that did not end well. */
  work: () => Promise<string[]>;
  /** The notices of a person and the emails to an address, with every word of them. */
  told: (person: string, email: string) => Promise<string>;
  /** What the chat service was told of a person last: their line, and every conversation they are in. */
  chat: (person: string) => string;
  /** Makes the copy of a person's data, and gives its id. */
  copy: (person: string) => Promise<string>;
  /** Takes away the copies made of these people's data, as the retention job does once they are no longer kept. */
  uncopy: (people: readonly string[]) => Promise<void>;
  /** Places somebody as the page of the teams does. */
  place: (person: string, team: string) => Promise<void>;
  stop: () => Promise<void>;
}

interface Roster {
  people: { person: string }[];
  conversations: { members: { person: string }[] }[];
}

export async function startOutside(
  urls: { admin: string; app: string; worker: string },
  { season, office }: { season: string; office: string },
): Promise<Outside> {
  let roster: Roster | undefined;
  const chat: Server = createServer((asked, answer) => {
    const parts: Buffer[] = [];
    asked.on('data', (part: Buffer) => parts.push(part));
    asked.on('end', () => {
      const path = asked.url ?? '';
      if (path.endsWith(`/seasons/${season}`)) {
        roster = JSON.parse(Buffer.concat(parts).toString('utf8')) as Roster;
      }
      answer.writeHead(200, { 'content-type': 'application/json' });
      answer.end(
        JSON.stringify(
          path.endsWith('/unread')
            ? { totals: [] }
            : { effectiveAt: new Date(Date.now() + 60_000).toISOString() },
        ),
      );
    });
  });
  await new Promise<void>((resolve) => {
    chat.listen(0, '127.0.0.1', resolve);
  });
  const { port } = chat.address() as AddressInfo;
  const app = createPool(urls.app, 1);
  const admin = createPool(urls.admin, 1);
  const handlers = handlersFor({
    privateDir: undefined,
    notices: SETTINGS,
    chat: { origin: `http://127.0.0.1:${String(port)}`, secret: 'c'.repeat(40) },
  });
  const schedules = schedulesFor(handlers).filter(({ name }) => name !== ASKS_THE_NETWORK);

  async function rows<R>(text: string, values: unknown[] = []): Promise<R[]> {
    return withClient(urls.admin, async (client) => (await client.query(text, values)).rows as R[]);
  }

  /** As the office, under one permission of whoever holds it for the organisation. */
  async function asOffice<T>(
    permission: string,
    run: (client: Parameters<typeof movePeople>[0]) => Promise<T>,
  ): Promise<T> {
    const actor = await loadActor(app, office, { secondFactor: true });
    if (actor === undefined) throw new Error('The seed has no such person of the office');
    return withContext(app, { actor: plainContext(actor, permission) }, run);
  }

  return {
    async work() {
      // As if no job had run yet: each schedule is due, and the roster is sent though nothing in it changed.
      await rows('delete from job');
      await rows('delete from job_schedule');
      await rows('delete from chat_roster_sync');
      roster = undefined;
      const worker = createPool(urls.worker, 2);
      const queue = startQueue({
        pool: worker,
        handlers,
        schedules,
        pollSeconds: 1,
        log: createLogger({ service: 'worker', write: () => undefined }),
      });
      await queue.idle();
      await queue.stop();
      await worker.end();
      const left = await rows<{ kind: string }>(`select kind from job where state <> 'done'`);
      const ran = await rows<{ kind: string }>('select kind from job');
      return ran.length < schedules.length ? ['not every job ran'] : left.map(({ kind }) => kind);
    },
    async told(person, email) {
      const notices = await rows<{ kind: string; id: string }>(
        `select id::text as id, kind, season_id, subject_id, detail, read_at is null as unread
           from notification where person_id = $1 order by kind, detail::text, subject_id`,
        [person],
      );
      const emails = await rows(
        `select kind, subject, body_text, body_html, priority, locale from email_outbox
          where lower(recipient) = lower($1) order by kind, subject, body_text`,
        [email],
      );
      const words = notices.map(({ id, kind }) =>
        isNotifyKind(kind) ? pushMessage({ notification: id, kind, locale: 'en' }) : kind,
      );
      return JSON.stringify({ notices, words, emails }, null, 1);
    },
    chat(person) {
      const line = roster?.people.find((each) => each.person === person);
      const within = roster?.conversations.filter(({ members }) =>
        members.some((each) => each.person === person),
      );
      return JSON.stringify({ line, within }, null, 1);
    },
    async copy(person) {
      const nothing = { readFile: () => Promise.resolve(null), readme: () => 'Yours' };
      // A copy is given to its person when it answers their request, of which one at a time is open.
      await rows(
        `insert into data_request (person_id, kind) values ($1, 'export') on conflict do nothing`,
        [person],
      );
      const [asked] = await rows<{ id: string }>(
        `select id::text as id from data_request where person_id = $1 and kind = 'export' and state = 'open'`,
        [person],
      );
      const made = await asOffice('exports.people', (client) =>
        makeExport(client, office, { person, request: asked?.id }, nothing),
      );
      return made.id;
    },
    async uncopy(people) {
      await withContext(admin, { system: 'retention' }, (client) =>
        client.query('delete from data_export where person_id = any ($1::uuid[])', [people]),
      );
    },
    async place(person, team) {
      await asOffice('teams.manage', (client) =>
        movePeople(client, { season, team, items: [{ person }] }),
      );
    },
    async stop() {
      await app.end();
      await admin.end();
      chat.closeAllConnections();
      await new Promise<void>((resolve) => {
        chat.close(() => {
          resolve();
        });
      });
    },
  };
}

/** The files in a ZIP this platform wrote (packages/db/src/lifecycle/zip.ts), one after another, as text. */
export function unzipped(file: Buffer): string {
  const said: string[] = [];
  for (let at = 0; file.readUInt32LE(at) === 0x04034b50;) {
    const packed = file.readUInt16LE(at + 8) === 8;
    const size = file.readUInt32LE(at + 18);
    const name = at + 30;
    const extra = name + file.readUInt16LE(at + 26);
    const from = extra + file.readUInt16LE(at + 28);
    const content = file.subarray(from, from + size);
    said.push(
      file.toString('utf8', name, extra),
      (packed ? inflateRawSync(content) : content).toString('utf8'),
    );
    at = from + size;
  }
  return said.join('\n');
}
