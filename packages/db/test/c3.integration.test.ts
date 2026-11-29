import { randomBytes, randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { C3_KINDS, C3Error, KeyRing, createKeys, loadMasterKey, seal } from '../src/c3/core.ts';
import { openSealed } from '../src/c3/sealing.ts';
import type { KindTable } from '../src/c3/core.ts';
import { guardian } from '../src/c3/guardian.ts';
import { c3Helper } from '../src/c3/helper.ts';
import { medical } from '../src/c3/medical.ts';
import { note } from '../src/c3/note.ts';
import { pastor } from '../src/c3/pastor.ts';
import { sensitiveAnswer } from '../src/c3/sensitive-answer.ts';
import { main } from '../src/cli.ts';
import { withContext } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';

let mainDb: MigratedDatabase;
let keysDb: MigratedDatabase;
let rotationDb: MigratedDatabase;
let cliDb: MigratedDatabase;

beforeAll(async () => {
  [mainDb, keysDb, rotationDb, cliDb] = await Promise.all([
    migratedDatabase(),
    migratedDatabase(),
    migratedDatabase(),
    migratedDatabase(),
  ]);
}, LONG_TIMEOUT);

afterAll(async () => {
  await Promise.all([mainDb, keysDb, rotationDb, cliDb].map((database) => database.drop()));
}, LONG_TIMEOUT);

// A master key of the test's own: 32 random bytes and a name.
function masterOf(
  id = 'test-1',
  bytes: Uint8Array = randomBytes(32),
): ReturnType<typeof loadMasterKey> {
  return loadMasterKey({
    C3_MASTER_KEY: Buffer.from(bytes).toString('base64'),
    C3_MASTER_KEY_ID: id,
  });
}

async function connected<T>(url: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

async function rows<T extends pg.QueryResultRow>(
  url: string,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return connected(url, async (client) => (await client.query<T>(text, values)).rows);
}

// The PostgreSQL error code a statement ends with; fails the test when the statement succeeds.
async function refusal(url: string, text: string): Promise<string> {
  return connected(url, async (client) => {
    try {
      await client.query(text);
    } catch (error) {
      return (error as { code?: string }).code ?? 'no-code';
    }
    throw new Error(`the statement was not refused: ${text}`);
  });
}

async function createdKeys(database: MigratedDatabase, master: ReturnType<typeof masterOf>) {
  return connected(database.urls.migrator, (client) => createKeys(client, master));
}

async function ringFor(database: MigratedDatabase, master: ReturnType<typeof masterOf>) {
  return connected(database.urls.app, (client) => KeyRing.load(client, master));
}

function catching(work: () => unknown): unknown {
  try {
    work();
  } catch (error) {
    return error;
  }
  throw new Error('nothing was thrown');
}

// The master key of the main database, shared by the groups that read it.
const MAIN_MASTER = masterOf('test-1');

const MEDICAL: KindTable = { kind: 'medical', table: 'sealing_test_table' };
const SECRET_TEXT = 'Invented allergy: peanuts, sesame and kiwi';

describe('sealing', () => {
  const master = MAIN_MASTER;
  let ring: KeyRing;

  beforeAll(async () => {
    await createdKeys(mainDb, master);
    ring = await ringFor(mainDb, master);
  }, LONG_TIMEOUT);

  test.each([
    { text: SECRET_TEXT, n: 3, list: [1, null, 'a'], nested: { yes: true, none: null } },
    'plain text',
    42,
    null,
    [],
    'accents: ș ț ă î â 日本語',
  ])('gives back the value that was sealed: %j', (value) => {
    const rowId = randomUUID();
    const sealed = seal(ring, MEDICAL, rowId, value);

    expect(openSealed(ring, MEDICAL, rowId, sealed.keyId, sealed.sealed)).toEqual(value);
  });

  test('lays a sealed value out as a version byte, 12 nonce bytes, the ciphertext and a 16-byte tag', () => {
    const value = { text: SECRET_TEXT };
    const { sealed } = seal(ring, MEDICAL, randomUUID(), value);

    expect(sealed.length).toBe(1 + 12 + Buffer.byteLength(JSON.stringify(value)) + 16);
  });

  test('gives other sealed bytes each time the same value is sealed for the same row', () => {
    const rowId = randomUUID();
    const first = seal(ring, MEDICAL, rowId, SECRET_TEXT);
    const second = seal(ring, MEDICAL, rowId, SECRET_TEXT);

    expect(first.keyId).toBe(second.keyId);
    expect(Buffer.from(first.sealed).equals(Buffer.from(second.sealed))).toBe(false);
  });

  test('holds no part of the plain text in the sealed bytes', () => {
    const plain = Buffer.from(SECRET_TEXT);
    for (let round = 0; round < 5; round += 1) {
      const sealed = Buffer.from(seal(ring, MEDICAL, randomUUID(), SECRET_TEXT).sealed);
      for (let start = 0; start + 6 <= plain.length; start += 1) {
        expect(sealed.includes(plain.subarray(start, start + 6))).toBe(false);
      }
    }
  });

  test('does not open under another row id', () => {
    const sealed = seal(ring, MEDICAL, randomUUID(), SECRET_TEXT);

    expect(() => openSealed(ring, MEDICAL, randomUUID(), sealed.keyId, sealed.sealed)).toThrow(
      C3Error,
    );
  });

  test('does not open as another kind, nor in another table', () => {
    const rowId = randomUUID();
    const sealed = seal(ring, MEDICAL, rowId, SECRET_TEXT);

    for (const kind of C3_KINDS.filter((name) => name !== MEDICAL.kind)) {
      expect(
        () => openSealed(ring, { kind, table: MEDICAL.table }, rowId, sealed.keyId, sealed.sealed),
        kind,
      ).toThrow(C3Error);
    }
    expect(() =>
      openSealed(
        ring,
        { kind: 'medical', table: 'another_table' },
        rowId,
        sealed.keyId,
        sealed.sealed,
      ),
    ).toThrow(C3Error);
  });

  test('does not open under another key id', () => {
    const rowId = randomUUID();
    const sealed = seal(ring, MEDICAL, rowId, SECRET_TEXT);

    expect(() => openSealed(ring, MEDICAL, rowId, randomUUID(), sealed.sealed)).toThrow(C3Error);
  });

  test('does not open when one byte of the sealed value is changed, wherever it is', () => {
    const rowId = randomUUID();
    const sealed = seal(ring, MEDICAL, rowId, SECRET_TEXT);
    const length = sealed.sealed.length;

    for (const position of [
      1,
      5,
      12,
      13,
      Math.floor(length / 2),
      length - 17,
      length - 16,
      length - 1,
    ]) {
      const changed = Buffer.from(sealed.sealed);
      changed[position] = (changed[position] ?? 0) ^ 0x01;
      expect(
        () => openSealed(ring, MEDICAL, rowId, sealed.keyId, changed),
        `byte ${String(position)}`,
      ).toThrow(C3Error);
    }
  });

  test('does not open when the bytes are cut short or grown', () => {
    const rowId = randomUUID();
    const sealed = Buffer.from(seal(ring, MEDICAL, rowId, SECRET_TEXT).sealed);
    const { keyId } = seal(ring, MEDICAL, rowId, SECRET_TEXT);

    for (const bytes of [
      Buffer.alloc(0),
      sealed.subarray(0, 10),
      sealed.subarray(0, -1),
      Buffer.concat([sealed, Buffer.from([0])]),
    ]) {
      expect(() => openSealed(ring, MEDICAL, rowId, keyId, bytes)).toThrow(C3Error);
    }
  });

  test('refuses a version byte it does not know, with the reason version', () => {
    const rowId = randomUUID();
    const sealed = seal(ring, MEDICAL, rowId, SECRET_TEXT);
    const changed = Buffer.from(sealed.sealed);
    changed[0] = (changed[0] ?? 0) ^ 0xff;

    const error = catching(() => openSealed(ring, MEDICAL, rowId, sealed.keyId, changed));
    expect(error).toBeInstanceOf(C3Error);
    expect((error as C3Error).reason).toBe('version');
  });

  test('refuses a value over 64 KiB once serialised, and takes one of exactly 64 KiB', () => {
    const rowId = randomUUID();
    // The two quotes of the JSON string count: 65,534 characters make 65,536 bytes.
    const limit = 'a'.repeat(64 * 1024 - 2);
    expect(Buffer.byteLength(JSON.stringify(limit))).toBe(64 * 1024);
    const sealed = seal(ring, MEDICAL, rowId, limit);
    expect(openSealed(ring, MEDICAL, rowId, sealed.keyId, sealed.sealed)).toBe(limit);

    const error = catching(() => seal(ring, MEDICAL, rowId, `${limit}a`));
    expect(error).toBeInstanceOf(C3Error);
    expect((error as C3Error).reason).toBe('too-large');
    // Counted in bytes once serialised: a multi-byte letter counts for its bytes.
    expect(() => seal(ring, MEDICAL, rowId, 'ș'.repeat(40_000))).toThrow(C3Error);
  });

  test('says in no error message the value, a key or a sealed byte', () => {
    const rowId = randomUUID();
    const value = { text: SECRET_TEXT };
    const sealed = seal(ring, MEDICAL, rowId, value);
    const flipped = Buffer.from(sealed.sealed);
    flipped[20] = (flipped[20] ?? 0) ^ 0x01;
    const wrongVersion = Buffer.from(sealed.sealed);
    wrongVersion[0] = (wrongVersion[0] ?? 0) ^ 0xff;

    const errors = [
      catching(() => openSealed(ring, MEDICAL, randomUUID(), sealed.keyId, sealed.sealed)),
      catching(() => openSealed(ring, MEDICAL, rowId, sealed.keyId, flipped)),
      catching(() => openSealed(ring, MEDICAL, rowId, sealed.keyId, wrongVersion)),
      catching(() => openSealed(ring, MEDICAL, rowId, randomUUID(), sealed.sealed)),
      catching(() => seal(ring, MEDICAL, rowId, SECRET_TEXT.repeat(5000))),
      catching(() => seal(ring, MEDICAL, 'not a row id', SECRET_TEXT)),
    ];
    const masterKey = master as unknown;
    for (const error of errors) {
      expect(error).toBeInstanceOf(C3Error);
      const text = `${(error as C3Error).message} ${String((error as C3Error).stack)}`;
      expect(text).not.toContain(SECRET_TEXT);
      expect(text).not.toContain(Buffer.from(sealed.sealed).toString('hex'));
      expect(text).not.toContain(Buffer.from(sealed.sealed).toString('base64'));
      expect(text).not.toContain(inspect(masterKey));
    }
  });

  test('shows no key byte when a data key is printed or written as JSON', () => {
    for (const kind of C3_KINDS) {
      const key = ring.active(kind);
      const printed = [JSON.stringify(key), inspect(key, { depth: 6, showHidden: true })];
      for (const text of printed) {
        expect(text, kind).not.toMatch(/[0-9a-f]{64}/i);
        expect(text, kind).not.toMatch(/[A-Za-z0-9+/]{43}=/);
        expect(text, kind).not.toMatch(
          /\[\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*\d+/,
        );
      }
    }
  });

  test("is done by the helper of each kind under that kind's active key", async () => {
    const helpers = [
      ['medical', medical],
      ['guardian', guardian],
      ['pastor', pastor],
      ['note', note],
      ['sensitive_answer', sensitiveAnswer],
    ] as const;
    expect(helpers.map(([kind]) => kind).sort()).toEqual([...C3_KINDS].sort());
    for (const [kind, helper] of helpers) {
      const active = await rows<{ id: string }>(
        mainDb.urls.admin,
        'select id from c3_key where kind = $1 and retired_at is null',
        [kind],
      );
      const sealed = helper.seal(ring, randomUUID(), { kind });

      expect(typeof helper.open, kind).toBe('function');
      expect(typeof helper.openMany, kind).toBe('function');
      expect(sealed.keyId, kind).toBe(active[0]?.id);
    }
  });
});

describe('the key step', () => {
  test('adds one active key for each kind, and none when run again', async () => {
    const master = masterOf('test-1');
    const first = await createdKeys(keysDb, master);

    expect(first.map((key) => key.kind).sort()).toEqual([...C3_KINDS].sort());
    const stored = await rows<{
      kind: string;
      master_key_id: string;
      wrapped: Buffer;
      retired_at: Date | null;
    }>(keysDb.urls.admin, 'select kind, master_key_id, wrapped, retired_at from c3_key');
    expect(stored.length).toBe(C3_KINDS.length);
    for (const row of stored) {
      expect(row.retired_at).toBeNull();
      expect(row.master_key_id).toBe('test-1');
      expect(row.wrapped.length).toBe(60);
    }
    expect(new Set(stored.map((row) => row.kind)).size).toBe(C3_KINDS.length);

    expect(await createdKeys(keysDb, master)).toEqual([]);
    expect((await rows(keysDb.urls.admin, 'select 1 from c3_key')).length).toBe(C3_KINDS.length);
  });

  test.each(['app', 'worker'] as const)(
    'lets %s_rw read c3_key and nothing else of it',
    async (who) => {
      const url = keysDb.urls[who];

      expect((await rows(url, 'select id, kind, master_key_id, wrapped from c3_key')).length).toBe(
        C3_KINDS.length,
      );
      const before = await rows(keysDb.urls.admin, 'select * from c3_key order by id');
      expect(
        await refusal(
          url,
          `insert into c3_key (id, kind, master_key_id, wrapped)
         values (gen_random_uuid(), 'note', 'test-1', decode(repeat('00', 60), 'hex'))`,
        ),
      ).toBe(INSUFFICIENT_PRIVILEGE);
      expect(await refusal(url, 'update c3_key set retired_at = now()')).toBe(
        INSUFFICIENT_PRIVILEGE,
      );
      expect(await refusal(url, "update c3_key set wrapped = wrapped where kind = 'note'")).toBe(
        INSUFFICIENT_PRIVILEGE,
      );
      expect(await refusal(url, 'delete from c3_key')).toBe(INSUFFICIENT_PRIVILEGE);
      expect(await refusal(url, 'truncate c3_key')).toBe(INSUFFICIENT_PRIVILEGE);
      expect(await rows(keysDb.urls.admin, 'select * from c3_key order by id')).toEqual(before);
    },
  );

  test('lets web_ro read nothing of c3_key', async () => {
    expect(await refusal(keysDb.urls.web, 'select * from c3_key')).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await refusal(keysDb.urls.web, 'select count(*) from c3_key')).toBe(
      INSUFFICIENT_PRIVILEGE,
    );
    expect(await refusal(keysDb.urls.web, 'delete from c3_key')).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await refusal(keysDb.urls.web, 'truncate c3_key')).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('refuses the migrator a delete, a truncate and an update of anything but retired_at', async () => {
    const before = await rows(keysDb.urls.admin, 'select * from c3_key order by id');
    const url = keysDb.urls.migrator;

    await refusal(url, 'delete from c3_key');
    await refusal(url, "delete from c3_key where kind = 'note'");
    await refusal(url, 'truncate c3_key');
    await refusal(url, "update c3_key set wrapped = decode(repeat('00', 60), 'hex')");
    await refusal(url, "update c3_key set kind = 'note' where kind = 'medical'");
    await refusal(url, "update c3_key set master_key_id = 'other'");
    expect(await rows(keysDb.urls.admin, 'select * from c3_key order by id')).toEqual(before);
  });

  test('lets the migrator set retired_at once on a key, and not take it back nor move it', async () => {
    const url = keysDb.urls.migrator;
    const [target] = await rows<{ id: string }>(
      keysDb.urls.admin,
      "select id from c3_key where kind = 'note'",
    );
    expect(target).toBeDefined();
    const id = target?.id ?? '';

    await connected(url, (client) =>
      client.query('update c3_key set retired_at = now() where id = $1', [id]),
    );
    const retired = await rows<{ retired_at: Date | null }>(
      keysDb.urls.admin,
      'select retired_at from c3_key where id = $1',
      [id],
    );
    expect(retired[0]?.retired_at).toBeInstanceOf(Date);

    await refusal(url, `update c3_key set retired_at = null where id = '${id}'`);
    await refusal(
      url,
      `update c3_key set retired_at = now() + interval '1 day' where id = '${id}'`,
    );
    const after = await rows<{ retired_at: Date | null }>(
      keysDb.urls.admin,
      'select retired_at from c3_key where id = $1',
      [id],
    );
    expect(after[0]?.retired_at).toEqual(retired[0]?.retired_at);
  });
});

describe('a key retired and a new one created', () => {
  test('seals new rows under the new key, opens the older ones, and does not open under another master id', async () => {
    const bytes = randomBytes(32);
    const master = masterOf('test-1', bytes);
    await createdKeys(rotationDb, master);
    const before = await ringFor(rotationDb, master);

    const older = C3_KINDS.map((kind) => {
      const table: KindTable = { kind, table: `table_${kind}` };
      const rowId = randomUUID();
      const value = { kind, text: `invented value for ${kind}` };
      return { table, rowId, value, ...seal(before, table, rowId, value) };
    });
    for (const row of older) {
      expect(row.keyId).toBe(before.active(row.table.kind).id);
      expect(openSealed(before, row.table, row.rowId, row.keyId, row.sealed)).toEqual(row.value);
    }

    // The migrator retires every active key; a run of the key step then adds a new one for each kind.
    await connected(rotationDb.urls.migrator, (client) =>
      client.query('update c3_key set retired_at = now() where retired_at is null'),
    );
    const added = await createdKeys(rotationDb, master);
    expect(added.map((key) => key.kind).sort()).toEqual([...C3_KINDS].sort());

    const after = await ringFor(rotationDb, master);
    for (const row of older) {
      const fresh = seal(after, row.table, row.rowId, row.value);
      expect(fresh.keyId, row.table.kind).not.toBe(row.keyId);
      expect(fresh.keyId, row.table.kind).toBe(after.active(row.table.kind).id);
      expect(openSealed(after, row.table, row.rowId, fresh.keyId, fresh.sealed)).toEqual(row.value);
      expect(openSealed(after, row.table, row.rowId, row.keyId, row.sealed)).toEqual(row.value);
    }

    const otherId = masterOf('test-2', bytes);
    for (const row of older) {
      let opened = false;
      try {
        const foreign = await ringFor(rotationDb, otherId);
        openSealed(foreign, row.table, row.rowId, row.keyId, row.sealed);
        opened = true;
      } catch (error) {
        expect(error, row.table.kind).toBeInstanceOf(C3Error);
      }
      expect(opened, row.table.kind).toBe(false);
    }
  });
});

describe('the helper of a kind on a table of its own', () => {
  const master = MAIN_MASTER;
  const table = 'c3_probe';
  const helper = c3Helper('medical', table);
  const person = randomUUID();
  const actor = { person, permissions: [], regions: [], seasons: [], teams: [] };
  let ring: KeyRing;

  beforeAll(async () => {
    await createdKeys(mainDb, master).catch(() => undefined);
    ring = await ringFor(mainDb, master);
    await connected(mainDb.urls.admin, async (client) => {
      await client.query(
        `create table ${table} (
           id uuid primary key,
           person uuid,
           key_id uuid not null references c3_key (id),
           sealed bytea not null
         )`,
      );
      await client.query(`alter table ${table} enable row level security`);
      await client.query(`alter table ${table} force row level security`);
      await client.query(
        `create policy ${table}_person on ${table} using (person = public.ctx_person())`,
      );
      await client.query(`grant select, insert, update on ${table} to app_rw`);
    });
  }, LONG_TIMEOUT);

  // Seals a value for a row and stores it, as the application would.
  async function stored(
    value: unknown,
    rowId = randomUUID(),
  ): Promise<{ id: string; keyId: string; sealed: Buffer }> {
    const sealed = helper.seal(ring, rowId, value as never);
    await connected(mainDb.urls.app, (client) =>
      withContext(client, { actor }, (inside) =>
        inside.query(`insert into ${table} (id, person, key_id, sealed) values ($1, $2, $3, $4)`, [
          rowId,
          person,
          sealed.keyId,
          Buffer.from(sealed.sealed),
        ]),
      ),
    );
    return { id: rowId, keyId: sealed.keyId, sealed: Buffer.from(sealed.sealed) };
  }

  async function events(): Promise<{ kind: string; subject: string; row_count: number }[]> {
    return rows(
      mainDb.urls.admin,
      'select kind, subject, row_count from data_access_event where subject = $1 order by id',
      [table],
    );
  }

  test('opens a row under a context and writes one read event for the table', async () => {
    const value = { text: SECRET_TEXT };
    const row = await stored(value);
    const before = (await events()).length;

    const opened = await connected(mainDb.urls.app, (client) =>
      withContext(client, { actor }, (inside) => helper.open(inside, ring, row)),
    );

    expect(opened).toEqual(value);
    const written = (await events()).slice(before);
    expect(written).toEqual([{ kind: 'read', subject: table, row_count: 1 }]);
  });

  test('opens three rows with one event of row_count 3', async () => {
    const values = [{ n: 1 }, { n: 2 }, { n: 3 }];
    const batch: Awaited<ReturnType<typeof stored>>[] = [];
    for (const value of values) batch.push(await stored(value));
    const before = (await events()).length;

    const opened = await connected(mainDb.urls.app, (client) =>
      withContext(client, { actor }, (inside) => helper.openMany(inside, ring, batch)),
    );

    expect(opened).toEqual(values);
    expect((await events()).slice(before)).toEqual([
      { kind: 'read', subject: table, row_count: 3 },
    ]);
  });

  test('writes an event of kind export when asked to open as an export', async () => {
    const row = await stored({ n: 9 });
    const before = (await events()).length;

    await connected(mainDb.urls.app, (client) =>
      withContext(client, { actor }, async (inside) => {
        await helper.open(inside, ring, row, 'export');
        await helper.openMany(inside, ring, [row, row], 'export');
      }),
    );

    expect((await events()).slice(before)).toEqual([
      { kind: 'export', subject: table, row_count: 1 },
      { kind: 'export', subject: table, row_count: 2 },
    ]);
  });

  test('writes the event in the transaction of the context: a rollback takes it away', async () => {
    const row = await stored({ n: 4 });
    const before = (await events()).length;

    await expect(
      connected(mainDb.urls.app, (client) =>
        withContext(client, { actor }, async (inside) => {
          await helper.open(inside, ring, row);
          throw new Error('stop');
        }),
      ),
    ).rejects.toThrow('stop');

    expect((await events()).length).toBe(before);
  });

  test('throws with no context, gives no value and writes no event', async () => {
    const row = await stored({ n: 5 });
    const before = (await events()).length;

    let value: unknown = 'not set';
    await expect(
      connected(mainDb.urls.app, async (client) => {
        value = await helper.open(client, ring, row);
      }),
    ).rejects.toThrow();

    expect(value).toBe('not set');
    expect((await events()).length).toBe(before);
  });

  test('does not open a value sealed for one row and copied into another row of the table', async () => {
    const original = await stored({ text: SECRET_TEXT });
    const target = randomUUID();
    await connected(mainDb.urls.app, (client) =>
      withContext(client, { actor }, (inside) =>
        inside.query(`insert into ${table} (id, person, key_id, sealed) values ($1, $2, $3, $4)`, [
          target,
          person,
          original.keyId,
          original.sealed,
        ]),
      ),
    );

    const copy = { id: target, keyId: original.keyId, sealed: original.sealed };
    await expect(
      connected(mainDb.urls.app, (client) =>
        withContext(client, { actor }, (inside) => helper.open(inside, ring, copy)),
      ),
    ).rejects.toThrow(C3Error);
  });
});

describe('the key command of the cli', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // Runs the command with the given settings; gives what it wrote and its exit code.
  async function run(
    settings: Record<string, string>,
  ): Promise<{ code: number; out: string; err: string }> {
    vi.stubEnv('DATABASE_MIGRATOR_URL', cliDb.urls.migrator);
    for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
    let out = '';
    let err = '';
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      out += String(chunk);
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
      err += String(chunk);
      return true;
    });
    const code = await main(['c3-keys']);
    vi.restoreAllMocks();
    return { code, out, err };
  }

  test('names a setting at fault, ends with 1 and adds no key', async () => {
    const short = randomBytes(31);
    const bad = await run({
      C3_MASTER_KEY: short.toString('base64'),
      C3_MASTER_KEY_ID: 'test-1',
    });
    expect(bad.code).toBe(1);
    expect(bad.out + bad.err).toContain('C3_MASTER_KEY');
    expect(bad.out + bad.err).not.toContain(short.toString('base64'));

    const key = randomBytes(32);
    const badId = await run({ C3_MASTER_KEY: key.toString('base64'), C3_MASTER_KEY_ID: 'Bad Id' });
    expect(badId.code).toBe(1);
    expect(badId.out + badId.err).toContain('C3_MASTER_KEY_ID');
    expect(badId.out + badId.err).not.toContain('Bad Id');
    expect(badId.out + badId.err).not.toContain(key.toString('base64'));

    expect(await rows(cliDb.urls.admin, 'select 1 from c3_key')).toEqual([]);
  });

  test('with a master key adds five keys and prints each kind with an id and no key material', async () => {
    const key = randomBytes(32);
    const first = await run({ C3_MASTER_KEY: key.toString('base64'), C3_MASTER_KEY_ID: 'test-1' });

    expect(first.code).toBe(0);
    const stored = await rows<{ id: string; kind: string; wrapped: Buffer }>(
      cliDb.urls.admin,
      'select id, kind, wrapped from c3_key',
    );
    expect(stored.length).toBe(5);
    for (const kind of C3_KINDS) {
      const row = stored.find((candidate) => candidate.kind === kind);
      expect(row, kind).toBeDefined();
      const line = first.out.split('\n').find((text) => text.startsWith(kind));
      expect(line, kind).toBeDefined();
      expect(line).toContain(row?.id ?? 'no row');
    }
    for (const secret of [key.toString('base64'), key.toString('hex'), key.toString('base64url')]) {
      expect(first.out + first.err).not.toContain(secret);
    }
    for (const row of stored) {
      expect(first.out + first.err).not.toContain(row.wrapped.toString('hex'));
      expect(first.out + first.err).not.toContain(row.wrapped.toString('base64'));
    }

    const again = await run({ C3_MASTER_KEY: key.toString('base64'), C3_MASTER_KEY_ID: 'test-1' });
    expect(again.code).toBe(0);
    expect((await rows(cliDb.urls.admin, 'select 1 from c3_key')).length).toBe(5);
  });
});

// What the changes taken out of the code one at a time showed no test for (docs/slices/P0-10.md,
// decisions 13 and 14). Each group has a database of its own.
describe('a key and what it is bound to', () => {
  const ROW = '5ea1ed00-0000-4000-8000-000000000001';
  const OF: KindTable = { kind: 'medical', table: 'binding_test_table' };
  let database: MigratedDatabase;
  const master = masterOf('test-1');

  beforeAll(async () => {
    database = await migratedDatabase();
    await createdKeys(database, master);
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await database.drop();
  }, LONG_TIMEOUT);

  test('a ring of another master key loads none of these keys: nothing seals and nothing opens, with key', async () => {
    const ring = await ringFor(database, master);
    const sealed = seal(ring, OF, ROW, { note: 'invented' });

    const other = await ringFor(database, masterOf('test-2'));
    for (const kind of C3_KINDS) {
      expect((catching(() => other.active(kind)) as C3Error).reason, kind).toBe('key');
    }
    const opening = catching(() => openSealed(other, OF, ROW, sealed.keyId, sealed.sealed));
    expect(opening).toBeInstanceOf(C3Error);
    expect((opening as C3Error).reason).toBe('key');
  });

  test('a kind whose key is retired and not replaced has no key to seal under, and its rows still open', async () => {
    const before = await ringFor(database, master);
    const sealed = seal(before, { kind: 'pastor', table: 'binding_test_table' }, ROW, 'invented');
    await connected(database.urls.migrator, (client) =>
      client.query(
        `update c3_key set retired_at = now() where kind = 'pastor' and retired_at is null`,
      ),
    );

    const after = await ringFor(database, master);
    expect((catching(() => after.active('pastor')) as C3Error).reason).toBe('key');
    expect(
      openSealed(
        after,
        { kind: 'pastor', table: 'binding_test_table' },
        ROW,
        sealed.keyId,
        sealed.sealed,
      ),
    ).toBe('invented');
  });

  test('a wrapped key copied into another row does not unwrap there', async () => {
    // The key of the notes is retired, and its wrapped bytes are written again under a new id.
    await connected(database.urls.migrator, async (client) => {
      await client.query(
        `update c3_key set retired_at = now() where kind = 'note' and retired_at is null`,
      );
      await client.query(
        `insert into c3_key (id, kind, master_key_id, wrapped)
         select gen_random_uuid(), kind, master_key_id, wrapped from c3_key where kind = 'note'`,
      );
    });

    const loading = await ringFor(database, master).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(loading).toBeInstanceOf(C3Error);
    expect((loading as C3Error).reason).toBe('key');
  });
});

describe('a key that is retired in the same statement that changes it', () => {
  let database: MigratedDatabase;

  beforeAll(async () => {
    database = await migratedDatabase();
    await createdKeys(database, masterOf('test-1'));
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await database.drop();
  }, LONG_TIMEOUT);

  // Retiring is the one change a key takes. A statement that retires a key and changes it is no retiring.
  test.each([
    ['its wrapping', `wrapped = decode(repeat('00', 60), 'hex')`],
    ['its kind', `kind = 'guardian'`],
    ['its master key', `master_key_id = 'other-1'`],
    ['its id', `id = gen_random_uuid()`],
    ['the moment it was made', `created_at = now() - interval '1 day'`],
  ])('is refused for %s, and the key stays as it was', async (_what, change) => {
    const before = await rows<{ id: string; wrapped: Buffer; retired: boolean }>(
      database.urls.migrator,
      `select id::text as id, wrapped, retired_at is not null as retired from c3_key where kind = 'medical'`,
    );
    await refusal(
      database.urls.migrator,
      `update c3_key set retired_at = now(), ${change} where kind = 'medical' and retired_at is null`,
    );
    const after = await rows<{ id: string; wrapped: Buffer; retired: boolean }>(
      database.urls.migrator,
      `select id::text as id, wrapped, retired_at is not null as retired from c3_key where kind = 'medical'`,
    );
    expect(after).toEqual(before);
    expect(after.every((row) => !row.retired)).toBe(true);
  });
});
