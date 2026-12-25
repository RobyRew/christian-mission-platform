/**
 * Emails to many people by their name or their subject, for the search of the panel (docs/slices/P1-22.md, 3.2). In a
 * context made for `campaigns.send`; row security gives those within its reach, as the list of them is read
 * (campaigns.ts). It names nobody they go to and records nothing, as that list does not.
 */
import type { Queryable } from '@platform/db/context';
import { beginsWords, holdsWords } from '@platform/db/search';

import type { CampaignState } from './campaigns.ts';

/** An email to many as a line of the search. */
export interface FoundCampaign {
  id: string;
  name: string;
  state: CampaignState;
  sentAt: Date | null;
}

interface FoundRow {
  id: string;
  name: string;
  state: CampaignState;
  sent_at: Date | null;
}

const CAMPAIGN = `select c.id::text as id, c.name, c.state, c.sent_at from campaign c`;
/** The name staff gave it and its subject in every language. */
const TEXT = `concat_ws(' ', c.name, c.subject ->> 'en', c.subject ->> 'ro', c.subject ->> 'es')`;

function campaignOf(row: FoundRow): FoundCampaign {
  return { id: row.id, name: row.name, state: row.state, sentAt: row.sent_at };
}

/** The emails whose name or subject holds `words`, those whose name begins with them first, then the latest. */
export async function findCampaigns(
  client: Queryable,
  words: readonly string[],
  most: number,
): Promise<FoundCampaign[]> {
  if (words.length === 0) return [];
  const { rows } = (await client.query(
    `${CAMPAIGN}
      where c.kind = 'campaign' and ${holdsWords(TEXT, '$1')}
      order by ${beginsWords('c.name', '$1')} desc, c.created_at desc, c.id
      limit $2`,
    [[...words], most],
  )) as { rows: FoundRow[] };
  return rows.map(campaignOf);
}

/** The emails of these ids the context reaches; the others are left out. */
export async function campaignsById(
  client: Queryable,
  ids: readonly string[],
): Promise<FoundCampaign[]> {
  if (ids.length === 0) return [];
  const { rows } = (await client.query(
    `${CAMPAIGN} where c.kind = 'campaign' and c.id = any ($1::uuid[])`,
    [[...ids]],
  )) as { rows: FoundRow[] };
  return rows.map(campaignOf);
}
