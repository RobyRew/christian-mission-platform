/**
 * Contributions by the person's name, for the search of the panel (docs/slices/P1-22.md, 3.2): what a Treasurer finds
 * of a person. The name and the state of the contribution, and nothing else of them: no age, no status, no number to
 * call and no address, which `contribution_list` (0067) does not give either.
 *
 * In a context made for `applications.read_contribution`; the function gives the accepted applications of the seasons
 * named that the context reaches.
 */
import { beginsWords, holdsWords, NEAR_ENOUGH, nearness } from '@platform/db/search';
import { recordAccess } from '@platform/db/records';

import type { Client } from '../application.ts';
import type { ContributionState } from './contributions.ts';

/** A contribution as a line of the search. */
export interface FoundContribution {
  application: string;
  season: string;
  givenName: string;
  familyName: string;
  state: ContributionState;
}

interface FoundRow {
  application: string;
  season: string;
  given_name: string | null;
  family_name: string | null;
  state: ContributionState;
}

const NAME = `concat_ws(' ', c.given_name, c.family_name)`;

/** The contributions of `seasons` whose person's name holds `words`, or is nearest to them. */
export async function findContributions(
  client: Client,
  words: readonly string[],
  within: { seasons: readonly string[]; most: number; near?: boolean },
): Promise<FoundContribution[]> {
  if (words.length === 0 || within.seasons.length === 0) return [];
  const near = within.near === true;
  const { rows } = await client.query(
    `select c.application::text as application, asked.season::text as season,
            c.given_name, c.family_name, c.state
       from unnest($2::uuid[]) as asked (season)
       cross join lateral contribution_list(asked.season) c
      where ${near ? `${nearness(NAME, '$1')} >= ${String(NEAR_ENOUGH)}` : holdsWords(NAME, '$1')}
      order by ${near ? `${nearness(NAME, '$1')} desc` : `${beginsWords(NAME, '$1')} desc`},
               fold_text(c.family_name), fold_text(c.given_name), c.application
      limit $3`,
    [[...words], [...within.seasons], within.most],
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'contribution',
    filter: { season_id: [...within.seasons], search: true },
    rowCount: rows.length,
  });
  return (rows as FoundRow[]).map((row) => ({
    application: row.application,
    season: row.season,
    givenName: row.given_name ?? '',
    familyName: row.family_name ?? '',
    state: row.state,
  }));
}
