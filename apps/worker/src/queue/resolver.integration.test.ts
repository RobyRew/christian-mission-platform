import { randomUUID } from 'node:crypto';

import { ownContext } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import { createPool, type PoolClient } from '@platform/db/client';
import { withContext } from '@platform/db/context';
import { defineJob, enqueue, type JobKind, jobPayload } from '@platform/db/queue';
import { seed } from '@platform/db/seed';
import { SEED_PEOPLE, SEED_SEASONS } from '@platform/db/seed/data';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { migratedDatabase } from '../../../../packages/db/test/support/database.ts';
import type { JobHandler } from './kinds.ts';
import { startQueue } from './loop.ts';
import { resolveActor } from './resolver.ts';

// docs/slices/P0-02c.md, acceptance test 24: a job that acts for a person runs under that person's actor
// as the database gives it when the job runs.

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;
type Line = Record<string, unknown>;

const LONG_TIMEOUT = 60_000;

/** What a handler read of its context. */
interface Seen {
  person: string | null;
  manage: boolean;
  audit: boolean;
  inSeason: boolean;
}

// The seeded System Admin holds this one for the organisation; the seeded Coordinator for one season.
const MANAGE = 'seasons.manage';
const READ = 'applications.read';

const MANAGE_KIND = defineJob({
  kind: 'test-manage',
  runsAs: 'person',
  permission: MANAGE,
  payload: jobPayload({}),
  maxAttempts: 1,
});
const READ_KIND = defineJob({
  kind: 'test-read',
  runsAs: 'person',
  permission: READ,
  payload: jobPayload({}),
  maxAttempts: 1,
});
const OWN_KIND = defineJob({
  kind: 'test-own-data',
  runsAs: 'person',
  payload: jobPayload({}),
  maxAttempts: 1,
});

let database: Migrated;
let app: pg.Pool;
let admin: pg.Pool;
let worker: pg.Pool;
let season: string;
let lines: Line[];
let seen: Seen[];
let stop: (() => Promise<void>) | undefined;

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  season = SEED_SEASONS[0]?.id ?? '';
  app = createPool(database.urls.app, 2);
  admin = createPool(database.urls.admin, 2);
  worker = createPool(database.urls.worker, 4);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await admin.end();
  await worker.end();
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  lines = [];
  seen = [];
  stop = undefined;
  await admin.query('delete from job');
});

afterEach(async () => {
  await stop?.();
});

/** A handler that notes what the job's transaction says of its context. */
function noting<P>(kind: JobKind<P>): JobHandler<unknown> {
  return {
    kind,
    handle: async (_job, { client }: { client: PoolClient }) => {
      const result = await client.query<Seen>(
        `select public.ctx_person()::text as person,
                public.ctx_has($1) as manage,
                public.ctx_has('audit.read') as audit,
                $2::uuid = any (public.ctx_seasons()) as "inSeason"`,
        [kind.permission ?? MANAGE, season],
      );
      const [row] = result.rows;
      if (row !== undefined) seen.push(row);
    },
  };
}

/** Queues a job of `kind` as `person`, as a route of `app` would, and runs the queue until nothing is due. */
async function runAs<P>(
  kind: JobKind<P>,
  person: string,
): Promise<{ state: string; error: string | null }> {
  const queued = await withContext(app, { actor: ownContext({ person }) }, (client) =>
    enqueue(client, kind as JobKind<unknown>, {}),
  );
  const queue = startQueue({
    pool: worker,
    handlers: [noting(MANAGE_KIND), noting(READ_KIND), noting(OWN_KIND)],
    schedules: [],
    resolveActor,
    pollSeconds: 60,
    log: createLogger({
      service: 'worker',
      level: 'debug',
      write: (line) => lines.push(JSON.parse(line) as Line),
    }),
  });
  stop = () => queue.stop();
  await queue.idle();
  const result = await admin.query<{ state: string; error: string | null }>(
    'select state, last_error as error from job where id = $1::bigint',
    [queued.id],
  );
  const [row] = result.rows;
  if (row === undefined) throw new Error('The job is gone.');
  return row;
}

describe("a person's job, with the resolver that reads the actor from the database", () => {
  test(
    'runs as the seeded System Admin, with the permission of its kind and no other',
    async () => {
      const ana = seeded('Ana');
      const job = await runAs(MANAGE_KIND, ana);

      expect(job).toEqual({ state: 'done', error: null });
      // The context is made for the one permission the kind names: the Admin holds `audit.read` too, and the
      // job's transaction does not.
      expect(seen).toEqual([{ person: ana, manage: true, audit: false, inSeason: false }]);
    },
    LONG_TIMEOUT,
  );

  test(
    'counts a staff role without a session: the System Admin is staff, and the job runs',
    async () => {
      // With the second factor not set, a staff role gives nothing, and this job would end `PermissionGone`.
      const job = await runAs(MANAGE_KIND, seeded('Ana'));

      expect(job.state).toBe('done');
      expect(lines.filter((line) => line['msg'] === 'job dead')).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'opens the one season a Coordinator of that season holds the permission in',
    async () => {
      const sam = seeded('Sam');
      const job = await runAs(READ_KIND, sam);

      expect(job).toEqual({ state: 'done', error: null });
      expect(seen).toEqual([{ person: sam, manage: false, audit: false, inSeason: true }]);
    },
    LONG_TIMEOUT,
  );

  test(
    'ends dead with PermissionGone for a person who holds no role, and the handler does not run',
    async () => {
      const job = await runAs(MANAGE_KIND, seeded('Grace'));

      expect(job).toEqual({ state: 'dead', error: 'PermissionGone' });
      expect(seen).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'ends dead with PermissionGone when the role was revoked while the job waited',
    async () => {
      const people = await admin.query<{ id: string }>(
        `insert into person (given_name, family_name, source) values ('Rowan', 'Example', 'staff') returning id`,
      );
      const rowan = people.rows[0]?.id ?? '';
      await admin.query(
        `insert into role_assignment (person_id, role, scope_type, revoked_at) values ($1, 'director', 'org', now())`,
        [rowan],
      );

      const job = await runAs(MANAGE_KIND, rowan);

      expect(job).toEqual({ state: 'dead', error: 'PermissionGone' });
      expect(seen).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'ends dead with ActorGone for a person who is not there',
    async () => {
      const job = await runAs(MANAGE_KIND, randomUUID());

      expect(job).toEqual({ state: 'dead', error: 'ActorGone' });
      expect(seen).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    "runs a kind without a permission under the person's own context, which opens nothing else",
    async () => {
      const ana = seeded('Ana');
      const job = await runAs(OWN_KIND, ana);

      expect(job).toEqual({ state: 'done', error: null });
      expect(seen).toEqual([{ person: ana, manage: false, audit: false, inSeason: false }]);
    },
    LONG_TIMEOUT,
  );
});
