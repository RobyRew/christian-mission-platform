/**
 * Acceptance test 19 of docs/slices/P1-12.md (decision 17; P0-10's review, ruling 11): the trigger
 * `c3_key_current` refuses, for every role, a row of a sealed table written under a retired key or under a
 * key of another kind, and a `sealed` changed under one; after the key command (`c3-keys`, whose function
 * is `createKeys`) makes a new key, `KeyRingHolder` seals under it after a reload, and within 10 minutes
 * without one. Ruling 21 of "After the review: part 1": a key retired between the load of the ring and a
 * write of `saveStep` given the holder is refused once, the ring loaded again and the write tried again under
 * a savepoint of the same transaction, for each of the four kinds.
 *
 * The trigger does not open what it is given, so the refused rows carry random bytes where a seal would be.
 */
import { randomBytes, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createKeys } from '../../db/src/c3/core.ts';
import type { C3Kind } from '../../db/src/c3/core.ts';
import { type Client, withClient } from '../../db/src/client.ts';
import { saveStep } from '../src/application.ts';
import { KeyRingHolder } from '../src/keys.ts';
import type { StepKey } from '../src/steps.ts';
import {
  CHECK_VIOLATION,
  INSUFFICIENT_PRIVILEGE,
  LONG_TIMEOUT,
  Q_SENSITIVE,
  SEALED_TABLES,
  type World,
  adminCount,
  adminRow,
  adminRows,
  asAdmin,
  asOwner,
  databaseRefusalOf,
  fullSteps,
  insertApplication,
  insertSealed,
  makeWorld,
  openSeason,
  rejectionOf,
  seedPerson,
  sendSettings,
  startDraft,
  fullAbout,
  withAppPool,
  yearsBefore,
} from './support.ts';

const TRIGGER = 'c3_key_current';

type SealedTable = (typeof SEALED_TABLES)[keyof typeof SEALED_TABLES];

/** A key of `kind` that is retired, under a master key no ring of the tests loads. */
async function retiredKey(world: World, kind: C3Kind): Promise<string> {
  const id = randomUUID();
  await asAdmin(world, (client) =>
    client.query(
      `insert into c3_key (id, kind, master_key_id, wrapped, retired_at)
       values ($1, $2, 'retired-elsewhere', $3, now())`,
      [id, kind, randomBytes(60)],
    ),
  );
  return id;
}

/** The kind's key that seals new rows, as the table holds it. */
async function activeKey(world: World, kind: C3Kind): Promise<string> {
  const row = await adminRow<{ id: string }>(
    world,
    'select id::text as id from c3_key where kind = $1 and retired_at is null',
    [kind],
  );
  return row.id;
}

/** The other columns a row of each table needs: a group's mark, the guardian's part, a question's key. */
function extraColumns(
  of: SealedTable,
  role: 'app' | 'migrator' | 'admin',
): Record<string, string | boolean> {
  switch (of.kind) {
    case 'medical':
    case 'pastor':
      return { complete: true };
    case 'guardian':
      // The owner's own policy lets it write evidence; the applicant's lets them write details.
      return { part: role === 'migrator' ? 'evidence' : 'details', complete: true };
    case 'sensitive_answer':
      return { question_key: Q_SENSITIVE };
  }
}

/** Inserts a row of `of` under `keyId` with the client given. */
function insertUnder(
  client: Client,
  of: SealedTable,
  application: string,
  keyId: string,
  extra: Record<string, string | boolean>,
): Promise<unknown> {
  const columns = ['id', 'application_id', 'key_id', 'sealed', ...Object.keys(extra)];
  const values: unknown[] = [
    randomUUID(),
    application,
    keyId,
    randomBytes(48),
    ...Object.values(extra),
  ];
  return client.query(
    `insert into ${client.escapeIdentifier(of.table)} (${columns.map((name) => client.escapeIdentifier(name)).join(', ')})
     values (${values.map((_, index) => `$${String(index + 1)}`).join(', ')})`,
    values,
  );
}

function rowsOf(world: World, of: SealedTable, application: string): Promise<number> {
  return adminCount(world, `select count(*) as n from ${of.table} where application_id = $1`, [
    application,
  ]);
}

const TABLES = Object.values(SEALED_TABLES);
const ROLES = [
  ["app_rw in the applicant's own context", 'app'],
  ['the owner', 'migrator'],
  ['a superuser', 'admin'],
] as const;

describe('test 19: c3_key_current refuses a row under a key it does not seal under', () => {
  let world: World;
  let season: { id: string; startsOn: string; definition: string };

  beforeAll(async () => {
    world = await makeWorld();
    season = await openSeason(world);
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await world.database.drop();
  }, LONG_TIMEOUT);

  /** A draft of a person of its own, put in through the superuser. */
  async function draft(): Promise<{ id: string; person: string }> {
    const person = await seedPerson(world);
    const birthDate = await yearsBefore(world, season.startsOn, 30);
    const id = await insertApplication(world, {
      season: season.id,
      person,
      definition: season.definition,
      core: { givenName: 'Ana', familyName: 'Example', birthDate },
    });
    return { id, person };
  }

  function runAs<T>(
    role: (typeof ROLES)[number][1],
    person: string,
    work: (client: Client) => Promise<T>,
  ): Promise<T> {
    if (role === 'app') return asOwner(world, person, work);
    if (role === 'migrator') return withClient(world.database.urls.migrator, work);
    return asAdmin(world, work);
  }

  for (const [name, role] of ROLES) {
    test.each(TABLES)(
      `for ${name}: a row of $table under a retired key and one under another kind's key are refused`,
      async (of) => {
        const { id, person } = await draft();
        const retired = await retiredKey(world, of.kind);
        const otherKind: C3Kind = of.kind === 'medical' ? 'pastor' : 'medical';
        const foreign = await activeKey(world, otherKind);
        const extra = extraColumns(of, role);

        for (const keyId of [retired, foreign]) {
          const refusal = await databaseRefusalOf(
            runAs(role, person, (client) => insertUnder(client, of, id, keyId, extra)),
          );
          expect([
            keyId === retired ? 'retired' : 'foreign',
            refusal.code,
            refusal.constraint,
          ]).toEqual([keyId === retired ? 'retired' : 'foreign', CHECK_VIOLATION, TRIGGER]);
        }
        expect(await rowsOf(world, of, id)).toBe(0);

        // The positive control: under the kind's current key the trigger lets the same row by.
        const current = await activeKey(world, of.kind);
        if (role === 'migrator' && of.kind !== 'guardian') {
          // The owner holds no policy to write this table: row security, not the trigger, refuses it.
          const refusal = await databaseRefusalOf(
            runAs(role, person, (client) => insertUnder(client, of, id, current, extra)),
          );
          expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
          expect(await rowsOf(world, of, id)).toBe(0);
        } else {
          await runAs(role, person, (client) => insertUnder(client, of, id, current, extra));
          expect(await rowsOf(world, of, id)).toBe(1);
        }
      },
      LONG_TIMEOUT,
    );
  }

  test.each([
    ["app_rw in the applicant's own context", 'app'],
    ['a superuser', 'admin'],
  ] as const)(
    'for %s: a medical value changed under a retired key or the pastor key is refused, and under its own taken',
    async (_name, role) => {
      const { id, person } = await draft();
      const rowId = await insertSealed(
        world,
        SEALED_TABLES.medical,
        id,
        { needs: 'Example' },
        { complete: true },
      );
      const before = await adminRow(
        world,
        'select key_id::text as key_id, sealed from application_medical where id = $1',
        [rowId],
      );
      const change = (keyId: string): Promise<unknown> =>
        runAs(role, person, (client) =>
          client.query('update application_medical set key_id = $2, sealed = $3 where id = $1', [
            rowId,
            keyId,
            randomBytes(48),
          ]),
        );

      for (const keyId of [await retiredKey(world, 'medical'), await activeKey(world, 'pastor')]) {
        const refusal = await databaseRefusalOf(change(keyId));
        expect([refusal.code, refusal.constraint]).toEqual([CHECK_VIOLATION, TRIGGER]);
      }
      expect(
        await adminRow(
          world,
          'select key_id::text as key_id, sealed from application_medical where id = $1',
          [rowId],
        ),
      ).toEqual(before);

      // The positive control: a new seal under the medical key that is current.
      await change(await activeKey(world, 'medical'));
      const after = await adminRow<{ sealed: Buffer }>(
        world,
        'select sealed from application_medical where id = $1',
        [rowId],
      );
      expect(Buffer.from(after.sealed).equals(Buffer.from(before['sealed'] as Buffer))).toBe(false);
    },
    LONG_TIMEOUT,
  );
});

describe('test 19: the holder of the ring after the key command makes a new key', () => {
  let world: World;
  let season: { id: string; startsOn: string; definition: string };

  beforeAll(async () => {
    world = await makeWorld();
    season = await openSeason(world);
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await world.database.drop();
  }, LONG_TIMEOUT);

  /** Retires the kind's current key and runs the key command's function, as the owner; gives the new id. */
  async function rotate(kind: C3Kind): Promise<{ old: string; created: string }> {
    const old = await activeKey(world, kind);
    return withClient(world.database.urls.migrator, async (client) => {
      await client.query('update c3_key set retired_at = now() where id = $1', [old]);
      const made = await createKeys(client, world.master);
      expect(made.map((key) => key.kind)).toEqual([kind]);
      const [key] = made;
      if (key === undefined) throw new Error('no key made');
      return { old, created: key.id };
    });
  }

  function healthInput(): unknown {
    const health = fullSteps({ birthDate: '2000-01-01' }).find(([step]) => step === 'health');
    if (health === undefined) throw new Error('no health step');
    return health[1];
  }

  async function medicalKeys(application: string): Promise<string[]> {
    const rows = await adminRows<{ key_id: string }>(
      world,
      'select key_id::text as key_id from application_medical where application_id = $1',
      [application],
    );
    return rows.map((row) => row.key_id);
  }

  test(
    'a ring held from before is refused by the trigger; after a reload the holder seals under the new key',
    async () => {
      await withAppPool(world, async (pool) => {
        const holder = new KeyRingHolder(pool, world.master);
        const first = await holder.ring();
        const { old, created } = await rotate('medical');
        expect(first.active('medical').id).toBe(old);

        const person = await seedPerson(world);
        const birthDate = await yearsBefore(world, season.startsOn, 30);
        const draft = await startDraft(world, person, season.id, fullAbout({ birthDate }));
        // saveStep takes the pool and opens the person's own context itself (ruling 22's counter has a
        // transaction of its own).
        const save = (ring: typeof first): Promise<unknown> =>
          saveStep(pool, ring, {
            person,
            application: draft.id,
            version: draft.version,
            step: 'health',
            input: healthInput(),
            secret: world.secret,
            settings: sendSettings(),
          });

        // Within 10 minutes the holder gives the ring it holds, whose medical key is now retired.
        const held = await holder.ring();
        expect(held.active('medical').id).toBe(old);
        await rejectionOf(save(held));
        expect(await medicalKeys(draft.id)).toEqual([]);

        const reloaded = await holder.reload();
        expect(reloaded.active('medical').id).toBe(created);
        expect((await holder.ring()).active('medical').id).toBe(created);
        await save(reloaded);
        expect(await medicalKeys(draft.id)).toEqual([created]);
      });
    },
    LONG_TIMEOUT,
  );

  const GUARDIAN_STEP = {
    guardian: {
      name: 'Guardian Example',
      relationship: 'mother',
      email: 'guardian.example@example.org',
      locale: 'ro',
    },
  };

  function stepInput(step: StepKey): unknown {
    const found = fullSteps({ birthDate: '2000-01-01' }).find(([key]) => key === step);
    if (found === undefined) throw new Error(`no ${step} step`);
    return found[1];
  }

  /** Each kind with the step that writes it, and whether the applicant must be a minor for it. */
  const KINDS: readonly { kind: C3Kind; table: string; step: StepKey; minor: boolean }[] = [
    { kind: 'medical', table: 'application_medical', step: 'health', minor: false },
    { kind: 'pastor', table: 'application_pastor', step: 'church', minor: false },
    { kind: 'guardian', table: 'application_guardian', step: 'guardian', minor: true },
    {
      kind: 'sensitive_answer',
      table: 'application_sensitive_answer',
      step: 'season',
      minor: false,
    },
  ];

  test.each(KINDS)(
    'ruling 21: $kind retired between the load of the ring and the write: saveStep reloads once and the write lands under the new key',
    async ({ kind, table, step, minor }) => {
      await withAppPool(world, async (pool) => {
        const holder = new KeyRingHolder(pool, world.master);
        const loaded = await holder.ring();
        const person = await seedPerson(world);
        const birthDate = await yearsBefore(world, season.startsOn, minor ? 15 : 30);
        const draft = await startDraft(world, person, season.id, fullAbout({ birthDate }));

        // Retired after the ring was loaded: within 10 minutes the holder still gives the ring it holds.
        const { old, created } = await rotate(kind);
        expect(loaded.active(kind).id).toBe(old);
        expect((await holder.ring()).active(kind).id).toBe(old);

        const saved = await saveStep(pool, holder, {
          person,
          application: draft.id,
          version: draft.version,
          step,
          input: step === 'guardian' ? GUARDIAN_STEP : stepInput(step),
          secret: world.secret,
          settings: sendSettings(),
        });

        // The retry ran in the same transaction under a savepoint: the save committed whole.
        expect(saved.application.version).toBe(draft.version + 1);
        const keys = await adminRows<{ key_id: string }>(
          world,
          `select key_id::text as key_id from ${table} where application_id = $1`,
          [draft.id],
        );
        expect(keys.length).toBeGreaterThan(0);
        expect(new Set(keys.map((row) => row.key_id))).toEqual(new Set([created]));
        expect((await holder.ring()).active(kind).id).toBe(created);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'a key the key command made is used within 10 minutes without a reload',
    async () => {
      await withAppPool(world, async (pool) => {
        let now = 1_000_000;
        const holder = new KeyRingHolder(pool, world.master, { now: () => now });
        const { old, created } = await rotate('pastor');
        // Loaded after the rotation: holds the new key. Rotate once more to see the age at work.
        expect((await holder.ring()).active('pastor').id).toBe(created);
        const second = await rotate('pastor');
        expect(second.old).toBe(created);
        expect(old).not.toBe(created);

        now += 9 * 60 * 1000;
        expect((await holder.ring()).active('pastor').id).toBe(created);

        now += 2 * 60 * 1000;
        expect((await holder.ring()).active('pastor').id).toBe(second.created);
      });
    },
    LONG_TIMEOUT,
  );
});
