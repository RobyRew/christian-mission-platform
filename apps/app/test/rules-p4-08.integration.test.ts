/**
 * What a merge gives and what the settings take (docs/hardening.md, "P4-08 — the owed notices"): `mergePerson`
 * asks `merge_alumni` after the record is marked merged and before its participations move, `performMerge`
 * names the Alumni role only when the merge gave one, and `settingsAction` takes `mute` for the task kinds.
 * People and seasons are invented or the seed's; the database is this file's own.
 */
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import { mergePerson } from '@platform/apply/people/merge';
import type { Actor } from '@platform/core/access/authorize';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { asOwn } from '../src/applicant.ts';
import { performMerge } from '../src/components/people/actions.ts';
import { settingsAction } from '../src/components/notifications/actions.ts';
import { UnknownAction } from '../src/components/staff/form.ts';
import { asStaff } from '../src/staff.ts';

const LONG_TIMEOUT = 90_000;
const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SUMMER_CAMPS_2025 = '5eed0002-0000-4000-8000-000000000002';
const LISTENER = '5eed0408-0000-4000-8000-000000000001';

let database: MigratedDatabase;
let app: pg.Pool;
let ana: Actor;
let counter = 0;

async function admin(text: string, values: unknown[] = []): Promise<pg.QueryResult> {
  return withClient(database.urls.admin, (client) => client.query(text, values));
}

async function addPerson(source: 'self' | 'imported', account: boolean): Promise<string> {
  counter += 1;
  const { rows } = await admin(
    `insert into person (given_name, family_name, source, account_sub)
     values ($1, 'Example', $2, $3) returning id::text as id`,
    [`Merge${counter}`, source, account ? `example-merge-${counter}` : null],
  );
  return (rows as { id: string }[])[0]?.id ?? '';
}

/** An imported record and a person with an account, the record in `season`. */
async function pair(season: string): Promise<{ record: string; target: string }> {
  const target = await addPerson('imported', true);
  const record = await addPerson('imported', false);
  await admin(`insert into participation (person_id, season_id) values ($1, $2)`, [record, season]);
  return { record, target };
}

async function alumniSeasons(person: string): Promise<string[]> {
  const { rows } = await admin(
    `select season_id::text as season from role_assignment where person_id = $1 and role = 'alumni'`,
    [person],
  );
  return (rows as { season: string }[]).map((row) => row.season);
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 4);
  const anaId = SEED_PEOPLE.find((person) => person.accountSub === 'user-ana')?.id;
  if (anaId === undefined) throw new Error('The seed holds no Ana');
  const loaded = await loadActor(app, anaId, { secondFactor: true });
  if (loaded === undefined) throw new Error('An actor of the seed is missing');
  ana = loaded;
  await admin(
    `insert into person (id, given_name, family_name, source) values ($1, 'Listener', 'Example', 'staff')`,
    [LISTENER],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('mergePerson gives the alumni of the record before its participations move', () => {
  test(
    'a record of an archived season gives the role of it and moves its participation; a record of an open season gives none',
    async () => {
      const archived = await pair(SUMMER_CAMPS_2025);
      const given = await asStaff(app, ana, 'applications.decide', (client) =>
        mergePerson(client, { person: archived.record, into: archived.target }),
      );
      expect(given).toEqual({ moved: 1, dropped: 0, alumni: 1 });
      expect(await alumniSeasons(archived.target)).toEqual([SUMMER_CAMPS_2025]);

      const open = await pair(SUMMER_CAMPS);
      const none = await asStaff(app, ana, 'applications.decide', (client) =>
        mergePerson(client, { person: open.record, into: open.target }),
      );
      expect(none).toEqual({ moved: 1, dropped: 0, alumni: 0 });
      expect(await alumniSeasons(open.target)).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

describe('performMerge answers mergeAlumni only when the merge gave the Alumni role', () => {
  function post(person: string, into: string) {
    return performMerge(app, ana, {
      person,
      form: new URLSearchParams({ source: person, target: into, confirm: 'yes' }),
    });
  }

  test(
    'mergeAlumni for a record of an archived season, merge for one without',
    async () => {
      const archived = await pair(SUMMER_CAMPS_2025);
      expect(await post(archived.record, archived.target)).toEqual({
        outcome: { done: 'mergeAlumni' },
        back: archived.target,
      });
      const open = await pair(SUMMER_CAMPS);
      expect(await post(open.record, open.target)).toEqual({
        outcome: { done: 'merge' },
        back: open.target,
      });
    },
    LONG_TIMEOUT,
  );
});

describe('settingsAction takes mute for task_assigned and task_due', () => {
  const post = (fields: Record<string, string>): Promise<string> =>
    asOwn(app, LISTENER, (client) =>
      settingsAction(client, LISTENER, new URLSearchParams(fields), 'en'),
    );

  async function muted(): Promise<{ kind: string; enabled: boolean }[]> {
    const { rows } = await admin(
      `select kind, enabled from notification_pref where person_id = $1 order by kind`,
      [LISTENER],
    );
    return rows as { kind: string; enabled: boolean }[];
  }

  test(
    'saves a mute of each task kind and its lifting; a kind nothing writes is refused beside them',
    async () => {
      for (const kind of ['task_assigned', 'task_due']) {
        expect(await post({ action: 'mute', kind, muted: 'true' })).toBe('saved');
      }
      expect(await muted()).toEqual([
        { kind: 'task_assigned', enabled: false },
        { kind: 'task_due', enabled: false },
      ]);
      expect(await post({ action: 'mute', kind: 'task_due', muted: 'false' })).toBe('saved');
      expect(await muted()).toEqual([
        { kind: 'task_assigned', enabled: false },
        { kind: 'task_due', enabled: true },
      ]);
      const refused = await post({ action: 'mute', kind: 'chat_message', muted: 'true' }).catch(
        (caught: unknown) => caught,
      );
      expect(refused).toBeInstanceOf(UnknownAction);
    },
    LONG_TIMEOUT,
  );
});
