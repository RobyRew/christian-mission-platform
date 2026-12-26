/**
 * A season of the seed whose teams are a secret for as long as `work` runs (docs/slices/P1-24.md, section 2): everybody
 * finds out tomorrow, and then what stood there comes back. The rest of a file goes on with teams that are out.
 */
import { withClient } from '../../../../packages/db/src/client.ts';

/** The season of the seed whose teams are out. */
export const OPENED = '5eed0002-0000-4000-8000-000000000001';

interface Opening {
  participants: string;
  way: string | null;
  opens_at: Date | null;
  countdown: boolean;
}

export async function whileSecret<T>(
  adminUrl: string,
  work: () => Promise<T>,
  season = OPENED,
): Promise<T> {
  const set = (to: Opening): Promise<number | null> =>
    withClient(
      adminUrl,
      async (client) =>
        (
          await client.query(
            `update team_opening set participants = $2, way = $3, opens_at = $4, countdown = $5 where season_id = $1`,
            [season, to.participants, to.way, to.opens_at, to.countdown],
          )
        ).rowCount,
    );
  const before = await withClient(adminUrl, async (client) => {
    const { rows } = await client.query<Opening>(
      'select participants, way, opens_at, countdown from team_opening where season_id = $1',
      [season],
    );
    return rows[0];
  });
  if (before === undefined) throw new Error('The season has no opening');
  await set({
    participants: 'secret',
    way: 'hour',
    opens_at: new Date(Date.now() + 86_400_000),
    countdown: true,
  });
  try {
    return await work();
  } finally {
    await set(before);
  }
}
