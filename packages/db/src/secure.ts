/**
 * What a superuser takes from every role in a database before anything else uses it
 * (docs/slices/P0-02a.md). PostgreSQL lets every role create and write large objects, which last and take
 * room on the disk; no role of the platform has a use for them.
 */
import type { Client } from './client.ts';

const LARGE_OBJECT_FUNCTIONS = [
  'lo_creat(integer)',
  'lo_create(oid)',
  'lo_from_bytea(oid, bytea)',
  'lo_open(oid, integer)',
  'lowrite(integer, bytea)',
  'lo_put(oid, bigint, bytea)',
  'lo_truncate(integer, integer)',
  'lo_truncate64(integer, bigint)',
  'lo_unlink(oid)',
] as const;

/** Run as a superuser, connected to the database it secures. Running it again changes nothing. */
export async function secureDatabase(client: Client): Promise<void> {
  const functions = LARGE_OBJECT_FUNCTIONS.map((name) => `pg_catalog.${name}`).join(', ');
  await client.query(`revoke execute on function ${functions} from public`);
}
