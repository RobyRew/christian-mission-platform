import { createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import { describe, expect, test } from 'vitest';

import * as core from '../src/c3/core.ts';
import { createKeys, KeyRing, loadMasterKey, seal } from '../src/c3/core.ts';
import { guardian } from '../src/c3/guardian.ts';
import { medical } from '../src/c3/medical.ts';
import { pastor } from '../src/c3/pastor.ts';
import { openSealed } from '../src/c3/sealing.ts';
import type { Queryable } from '../src/context.ts';

// Test 18 needs a key ring, and a ring is loaded from the rows of c3_key: it lives in c3.integration.test.ts.

function envWith(key: Uint8Array, id = 'test-1'): Record<string, string | undefined> {
  return { C3_MASTER_KEY: Buffer.from(key).toString('base64'), C3_MASTER_KEY_ID: id };
}

// What a refusal names: the message, and the list of settings when the error carries one.
function namedBy(error: unknown): string {
  const settings = (error as { settings?: unknown }).settings;
  const listed = Array.isArray(settings) ? settings.join(' ') : '';
  return `${error instanceof Error ? error.message : String(error)} ${listed}`;
}

function refusalOf(env: Record<string, string | undefined>): unknown {
  try {
    loadMasterKey(env);
  } catch (error) {
    return error;
  }
  throw new Error('the master key was not refused');
}

describe('loadMasterKey', () => {
  test('reads a key of 32 bytes of base64 and an id in form', () => {
    expect(() => loadMasterKey(envWith(randomBytes(32)))).not.toThrow();
    expect(() => loadMasterKey(envWith(randomBytes(32), 'a-1-b2'))).not.toThrow();
    expect(() => loadMasterKey(envWith(randomBytes(32), 'x'.repeat(32)))).not.toThrow();
  });

  test.each([1, 16, 31, 33, 64])(
    'refuses a key of %i bytes, naming the setting and not the value',
    (size) => {
      const key = randomBytes(size);
      const error = refusalOf(envWith(key));
      expect(namedBy(error)).toContain('C3_MASTER_KEY');
      expect(namedBy(error)).not.toContain(key.toString('base64'));
      expect(namedBy(error)).not.toContain(key.toString('hex'));
    },
  );

  test('refuses a key that is not base64 and a key that is not set, naming the setting', () => {
    expect(
      namedBy(refusalOf({ C3_MASTER_KEY: '%%% not base64 %%%', C3_MASTER_KEY_ID: 'test-1' })),
    ).toContain('C3_MASTER_KEY');
    expect(namedBy(refusalOf({ C3_MASTER_KEY_ID: 'test-1' }))).toContain('C3_MASTER_KEY');
  });

  test.each(['Test-1', 'test_1', 'te st', 'x'.repeat(33), '', 'tést'])(
    'refuses the id %j, naming the setting and not the value',
    (id) => {
      const error = refusalOf(envWith(randomBytes(32), id));
      expect(namedBy(error)).toContain('C3_MASTER_KEY_ID');
      if (id !== '') expect(namedBy(error)).not.toContain(id);
    },
  );

  test('refuses an id that is not set', () => {
    const key = randomBytes(32);
    const error = refusalOf({ C3_MASTER_KEY: key.toString('base64') });
    expect(namedBy(error)).toContain('C3_MASTER_KEY_ID');
  });

  test('gives an object that shows no key byte when printed or written as JSON', () => {
    const key = randomBytes(32);
    const master = loadMasterKey(envWith(key));
    const shown = [JSON.stringify(master), inspect(master, { depth: 6, showHidden: true })];
    for (const text of shown) {
      expect(text).not.toContain(key.toString('base64'));
      expect(text).not.toContain(key.toString('hex'));
      expect(text).not.toContain(JSON.stringify([...key]));
    }
  });
});

// Added after the review of the slice (docs/slices/P0-10.md, "After the review").

// Small buffers of a process share one block of memory, and the whole block can be read through any of
// them (`.buffer`). What must stay inside the sealing module is kept out of that block.
describe('key bytes, plain values and the memory small buffers share', () => {
  const OF = { kind: 'medical', table: 'probe_table' } as const;

  interface KeyRow {
    id: string;
    kind: string;
    master: string;
    wrapped: Buffer;
  }

  // A stand-in for the table of keys: it keeps what is inserted and gives it back to a ring.
  function keyTable(): { client: Queryable; rows: KeyRow[] } {
    const rows: KeyRow[] = [];
    const client: Queryable = {
      query(text, values = []) {
        if (text.includes('insert into c3_key')) {
          const [id, kind, master, wrapped] = values as [string, string, string, Uint8Array];
          const own = Buffer.alloc(wrapped.length);
          own.set(wrapped);
          rows.push({ id, kind, master, wrapped: own });
          return Promise.resolve({ rows: [{ id }] });
        }
        return Promise.resolve({
          rows: rows
            .filter((row) => row.master === values[0])
            .map((row) => ({ id: row.id, kind: row.kind, wrapped: row.wrapped, active: true })),
        });
      },
    };
    return { client, rows };
  }

  // Bytes in memory of their own, so that the thing looked for is not itself in the shared block.
  function own(text: string): Buffer {
    const bytes = Buffer.alloc(Buffer.byteLength(text));
    bytes.write(text);
    return bytes;
  }

  // The data key of a row, unwrapped by the test from what the table holds, into memory of its own.
  function unwrap(master: Buffer, masterId: string, row: KeyRow): Buffer {
    const nonce = row.wrapped.subarray(0, 12);
    const body = row.wrapped.subarray(12, row.wrapped.length - 16);
    const tag = row.wrapped.subarray(row.wrapped.length - 16);
    const decipher = createDecipheriv('aes-256-gcm', master, nonce, { authTagLength: 16 });
    decipher.setAAD(own(`c3-key\n${row.id}\n${row.kind}\n${masterId}`));
    decipher.setAuthTag(tag);
    const key = decipher.update(body);
    decipher.final();
    return key;
  }

  test('a sealed value has memory of its own', async () => {
    const master = loadMasterKey(envWith(randomBytes(32), 'own-memory'));
    const table = keyTable();
    await createKeys(table.client, master);
    const ring = await KeyRing.load(table.client, master);

    const { sealed } = seal(ring, OF, randomUUID(), { note: 'a short value' });

    expect(sealed.byteOffset).toBe(0);
    expect(sealed.buffer.byteLength).toBe(sealed.byteLength);
  });

  test('leaves no key and no plain value in the shared memory', async () => {
    const masterBytes = randomBytes(32);
    // The bytes the test itself holds are not in the shared block.
    expect(masterBytes.buffer.byteLength).toBe(32);
    const marker = `marker-${randomUUID()}-${randomUUID()}`;
    const markerBytes = own(marker);

    const blocks = new Set<ArrayBufferLike>();
    const note = (): void => {
      blocks.add(Buffer.allocUnsafe(1).buffer);
    };

    note();
    const master = loadMasterKey({
      C3_MASTER_KEY: masterBytes.toString('base64'),
      C3_MASTER_KEY_ID: 'shared-memory',
    });
    note();
    const table = keyTable();
    await createKeys(table.client, master);
    note();
    const ring = await KeyRing.load(table.client, master);
    note();
    const row = randomUUID();
    const sealed = seal(ring, OF, row, { note: marker });
    note();
    expect(openSealed(ring, OF, row, sealed.keyId, sealed.sealed)).toEqual({ note: marker });
    note();

    const dataKeys = table.rows.map((keyRow) => unwrap(masterBytes, 'shared-memory', keyRow));
    expect(dataKeys).toHaveLength(5);
    for (const key of dataKeys) expect(key.buffer.byteLength).toBe(32);

    for (const block of blocks) {
      const memory = Buffer.from(block);
      expect(memory.includes(masterBytes), 'the master key').toBe(false);
      for (const key of dataKeys) expect(memory.includes(key), 'a data key').toBe(false);
      expect(memory.includes(markerBytes), 'a plain value').toBe(false);
    }
  });

  test('the test would see a key left there: bytes copied the usual way are found', () => {
    const secret = randomBytes(32);
    const copy = Buffer.from(secret);
    expect(Buffer.from(copy.buffer).includes(secret)).toBe(true);
  });
});

// Opening without a record is not within reach of an import of the package.
describe('what the package gives of the sealing module', () => {
  test('has no function that opens', () => {
    expect(Object.keys(core)).not.toContain('openSealed');
    expect(Object.keys(core).sort()).toEqual(
      [
        'C3Error',
        'C3_KINDS',
        'DataKey',
        'KeyRing',
        'MasterKey',
        'createKeys',
        'loadMasterKey',
        'seal',
      ].sort(),
    );
  });
});

// Added with the history of the control panel (docs/slices/P1-22.md, repair 11).
describe('the applications behind the rows of a kind', () => {
  test('are read by id from the table of the kind alone, without a sealed value and without a record', async () => {
    const asked: { text: string; values: unknown }[] = [];
    const client = {
      query: (text: string, values: unknown) => {
        asked.push({ text, values });
        return Promise.resolve({ rows: [{ id: 'row-1', application: 'application-1' }] });
      },
    } as unknown as Queryable;
    for (const helper of [medical, guardian, pastor]) {
      asked.length = 0;
      const found = await helper.applicationsOf(client, ['row-1', 'row-2']);
      expect([...found]).toEqual([['row-1', 'application-1']]);
      expect(asked).toHaveLength(1);
      expect(asked[0]?.text).toMatch(new RegExp(`from ${helper.table} where id = any`));
      expect(asked[0]?.text).not.toMatch(/sealed|key_id/);
      expect(asked[0]?.values).toEqual([['row-1', 'row-2']]);
    }
  });

  test('give the ids of the rows of one application on the same terms', async () => {
    const asked: { text: string; values: unknown }[] = [];
    const client = {
      query: (text: string, values: unknown) => {
        asked.push({ text, values });
        return Promise.resolve({ rows: [{ id: 'row-1' }, { id: 'row-2' }] });
      },
    } as unknown as Queryable;
    for (const helper of [medical, guardian, pastor]) {
      asked.length = 0;
      expect(await helper.rowsOf(client, 'application-1')).toEqual(['row-1', 'row-2']);
      expect(asked).toHaveLength(1);
      expect(asked[0]?.text).toMatch(new RegExp(`from ${helper.table} where application_id =`));
      expect(asked[0]?.text).not.toMatch(/sealed|key_id/);
      expect(asked[0]?.values).toEqual(['application-1']);
    }
  });
});
