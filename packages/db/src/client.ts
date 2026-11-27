/**
 * One connection to PostgreSQL for the length of a piece of work.
 */
import pg from 'pg';

export type Client = pg.Client;

/** Runs `work` on a connection to `connectionString` and closes the connection whatever happens. */
export async function withClient<T>(
  connectionString: string,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}
