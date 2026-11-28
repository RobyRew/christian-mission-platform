/**
 * Sealing and opening sensitive data (docs/slices/P0-10.md, part C; docs/plan/03-data-and-permissions.md
 * §1). Each kind of C3 data is sealed with AES-256-GCM under a data key of its own. A data key is kept in
 * the table `c3_key`, wrapped under a master key that comes from the environment and is never stored; an
 * unwrapped key lives in the memory of the process that unwrapped it and nowhere else.
 *
 * What is bound into a seal beside the value: the kind, the table, the id of the row and the id of the
 * key. A sealed value copied to another row, another table or another kind, or read under another key,
 * does not open.
 *
 * No error of this module holds a value, a key or a sealed byte.
 */
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';

import { isId } from '@platform/core/access/scopes';
import { type Environment, SettingsError } from '@platform/core/settings';

import type { Queryable } from '../context.ts';

/** The kinds of sensitive data, each with a table, a policy and a key of its own. */
export const C3_KINDS = ['medical', 'guardian', 'pastor', 'note', 'sensitive_answer'] as const;

export type C3Kind = (typeof C3_KINDS)[number];

/** A kind and the table its rows are kept in. Only a kind's own helper module names its table. */
export interface KindTable {
  kind: C3Kind;
  table: string;
}

/**
 * - `key`: no key for the kind or the id, a key of another kind, or a key that does not unwrap.
 * - `value`: a value that cannot be sealed, or sealed bytes that do not open.
 * - `too-large`: a value over 64 KiB once written as JSON.
 * - `row-id`: the id of the row is not an id.
 * - `version`: sealed bytes of a form this code does not know.
 */
export type C3ErrorReason = 'key' | 'value' | 'too-large' | 'row-id' | 'version';

const MESSAGES: Readonly<Record<C3ErrorReason, string>> = {
  key: 'There is no key that opens this',
  value: 'The value cannot be sealed, or the sealed bytes do not open',
  'too-large': 'The value is larger than a sealed value may be',
  'row-id': 'The id of the row is not an id',
  version: 'The sealed bytes are of a form this code does not know',
};

export class C3Error extends Error {
  readonly reason: C3ErrorReason;

  constructor(reason: C3ErrorReason) {
    super(MESSAGES[reason]);
    this.name = 'C3Error';
    this.reason = reason;
  }
}

/** What can be sealed: a value JSON writes. */
export type JsonValue =
  null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
/** The form of sealed bytes: this byte, the nonce, the ciphertext, the tag. */
const VERSION = 1;
/** The most bytes of a value once written as JSON. */
const MOST_VALUE_BYTES = 65_536;
const MASTER_ID = /^[a-z0-9-]{1,32}$/;

// Key bytes are kept outside the objects that stand for them, so that an object printed, logged or
// written as JSON shows none.
const MASTER_BYTES = new WeakMap<MasterKey, Buffer>();
const DATA_BYTES = new WeakMap<DataKey, Buffer>();

/** The master key: it wraps the data keys and seals nothing else. */
export class MasterKey {
  /** The name the key goes by, stored beside each key it wraps. */
  readonly id: string;

  constructor(id: string, key: Uint8Array) {
    if (!MASTER_ID.test(id) || key.length !== KEY_BYTES) throw new C3Error('key');
    this.id = id;
    MASTER_BYTES.set(this, Buffer.from(key));
  }
}

/** A data key of one kind, unwrapped. */
export class DataKey {
  readonly id: string;
  readonly kind: C3Kind;

  constructor(id: string, kind: C3Kind, key: Uint8Array) {
    if (key.length !== KEY_BYTES) throw new C3Error('key');
    this.id = id;
    this.kind = kind;
    DATA_BYTES.set(this, Buffer.from(key));
  }
}

function bytesOf(key: MasterKey | DataKey): Buffer {
  const bytes = key instanceof MasterKey ? MASTER_BYTES.get(key) : DATA_BYTES.get(key);
  if (bytes === undefined) throw new C3Error('key');
  return bytes;
}

/**
 * The master key of the environment: `C3_MASTER_KEY`, 32 bytes written as base64, and `C3_MASTER_KEY_ID`,
 * its name. Throws a `SettingsError` that names each setting at fault and never a value.
 */
export function loadMasterKey(env: Environment): MasterKey {
  const faults: string[] = [];
  const id = env['C3_MASTER_KEY_ID'] ?? '';
  if (!MASTER_ID.test(id)) faults.push('C3_MASTER_KEY_ID');
  const written = env['C3_MASTER_KEY'] ?? '';
  const key = Buffer.from(written, 'base64');
  // Read strictly: the decoder passes over what is no base64, so the text is compared with its own bytes
  // written again.
  if (key.length !== KEY_BYTES || key.toString('base64') !== written) faults.push('C3_MASTER_KEY');
  if (faults.length > 0) throw new SettingsError(faults.sort());
  return new MasterKey(id, key);
}

/** What a wrapped key is bound to: its own row. A wrapped key copied to another row does not unwrap. */
function wrapBinding(id: string, kind: string, masterId: string): Buffer {
  return Buffer.from(`c3-key\n${id}\n${kind}\n${masterId}`, 'utf8');
}

function encrypt(key: Buffer, binding: Buffer, plain: Buffer): Buffer {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(binding);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([nonce, body, cipher.getAuthTag()]);
}

/** The plain bytes, or nothing when the key, the binding or a byte is not the one that was sealed. */
function decrypt(key: Buffer, binding: Buffer, sealed: Buffer): Buffer | undefined {
  if (sealed.length < NONCE_BYTES + TAG_BYTES) return undefined;
  const nonce = sealed.subarray(0, NONCE_BYTES);
  const body = sealed.subarray(NONCE_BYTES, sealed.length - TAG_BYTES);
  const tag = sealed.subarray(sealed.length - TAG_BYTES);
  try {
    const decipher = createDecipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(binding);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    return undefined;
  }
}

function isKind(value: string): value is C3Kind {
  return (C3_KINDS as readonly string[]).includes(value);
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The data keys a process holds unwrapped: those wrapped under its master key. */
export class KeyRing {
  readonly #byId = new Map<string, DataKey>();
  readonly #active = new Map<C3Kind, DataKey>();

  private constructor() {
    // Made by `load`.
  }

  /**
   * Reads the keys of `c3_key` that `master` wraps and unwraps each. A key under another master key is
   * not loaded: a row sealed under it fails to open with `key`. A key of this master that does not unwrap
   * is an error: the master key is not the one that wrapped it.
   */
  static async load(client: Queryable, master: MasterKey): Promise<KeyRing> {
    const ring = new KeyRing();
    const rows = rowsOf<{ id: string; kind: string; wrapped: Buffer; active: boolean }>(
      await client.query(
        `select id::text as id, kind, wrapped, retired_at is null as active
         from c3_key
         where master_key_id = $1
         order by created_at, id`,
        [master.id],
      ),
    );
    for (const row of rows) {
      if (!isKind(row.kind)) continue;
      const plain = decrypt(
        bytesOf(master),
        wrapBinding(row.id, row.kind, master.id),
        Buffer.from(row.wrapped),
      );
      if (plain === undefined) throw new C3Error('key');
      const key = new DataKey(row.id, row.kind, plain);
      ring.#byId.set(key.id, key);
      if (row.active) ring.#active.set(key.kind, key);
    }
    return ring;
  }

  /** The key new rows of a kind are sealed under. */
  active(kind: C3Kind): DataKey {
    const key = this.#active.get(kind);
    if (key === undefined) throw new C3Error('key');
    return key;
  }

  /** The key of an id, active or retired. */
  byId(id: string): DataKey {
    const key = this.#byId.get(id);
    if (key === undefined) throw new C3Error('key');
    return key;
  }
}

/** What a seal is bound to beside its value. */
function sealBinding(of: KindTable, rowId: string, keyId: string): Buffer {
  return Buffer.from(`c3\n${of.kind}\n${of.table}\n${rowId}\n${keyId}`, 'utf8');
}

/**
 * Seals a value for one row of a kind's table, under the kind's active key. The row's id is made before
 * the row is written, since it is bound into the seal.
 */
export function seal(
  ring: KeyRing,
  of: KindTable,
  rowId: string,
  value: JsonValue,
): { keyId: string; sealed: Uint8Array } {
  if (!isId(rowId)) throw new C3Error('row-id');
  // What JSON cannot write (a function, a value that refers to itself) gives nothing, or throws.
  let written: unknown;
  try {
    written = JSON.stringify(value);
  } catch {
    written = undefined;
  }
  if (typeof written !== 'string') throw new C3Error('value');
  const text = written;
  const plain = Buffer.from(text, 'utf8');
  if (plain.length > MOST_VALUE_BYTES) throw new C3Error('too-large');
  const key = ring.active(of.kind);
  const body = encrypt(bytesOf(key), sealBinding(of, rowId, key.id), plain);
  return { keyId: key.id, sealed: Buffer.concat([Buffer.from([VERSION]), body]) };
}

/**
 * Opens what `seal` sealed for this row of this kind's table under this key. Not exported outside
 * `c3/`: a kind's helper opens, and records that it did.
 */
export function openSealed(
  ring: KeyRing,
  of: KindTable,
  rowId: string,
  keyId: string,
  sealed: Uint8Array,
): JsonValue {
  if (!isId(rowId)) throw new C3Error('row-id');
  if (sealed.length < 1) throw new C3Error('value');
  if (sealed[0] !== VERSION) throw new C3Error('version');
  const key = ring.byId(keyId);
  if (key.kind !== of.kind) throw new C3Error('key');
  const plain = decrypt(
    bytesOf(key),
    sealBinding(of, rowId, key.id),
    Buffer.from(sealed.subarray(1)),
  );
  if (plain === undefined) throw new C3Error('value');
  try {
    return JSON.parse(plain.toString('utf8')) as JsonValue;
  } catch {
    throw new C3Error('value');
  }
}

/**
 * Adds an active key for each kind that has none, wrapped under `master`, and says which it added. Run
 * with the owner's address by the key command, never by a service: a service's role only reads `c3_key`.
 * Run again, it adds none.
 */
export async function createKeys(
  client: Queryable,
  master: MasterKey,
): Promise<{ kind: C3Kind; id: string }[]> {
  const created: { kind: C3Kind; id: string }[] = [];
  for (const kind of C3_KINDS) {
    const id = randomUUID();
    const wrapped = encrypt(
      bytesOf(master),
      wrapBinding(id, kind, master.id),
      randomBytes(KEY_BYTES),
    );
    const added = rowsOf<{ id: string }>(
      await client.query(
        `insert into c3_key (id, kind, master_key_id, wrapped)
         values ($1, $2, $3, $4)
         on conflict (kind) where retired_at is null do nothing
         returning id::text as id`,
        [id, kind, master.id, wrapped],
      ),
    );
    if (added.length > 0) created.push({ kind, id });
  }
  return created;
}
