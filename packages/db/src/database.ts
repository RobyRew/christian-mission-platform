/**
 * How a database of the platform is created (docs/slices/P0-03b.md, P-69).
 */
import { type Client } from './client.ts';

/**
 * UTF-8 and the built-in locale C.UTF-8, named in the statement: a database then sorts and compares text the
 * same on a development machine, in CI and on a server, whatever locale its cluster was created with. A
 * list that is to be sorted as a language sorts it names that collation where it is sorted. `template0` is
 * the one template a database of another locale than its cluster's can be made from.
 */
const CREATED_WITH = `encoding 'UTF8' locale_provider builtin builtin_locale 'C.UTF-8' locale 'C' template template0`;

/** Creates a database owned by `owner`. Only a superuser, or a role that may create databases, can. */
export async function createDatabase(client: Client, name: string, owner: string): Promise<void> {
  await client.query(
    `create database ${client.escapeIdentifier(name)} owner ${client.escapeIdentifier(owner)} ${CREATED_WITH}`,
  );
}
