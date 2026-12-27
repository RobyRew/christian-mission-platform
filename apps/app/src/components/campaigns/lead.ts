/**
 * Where the pages of messages to many lead (docs/slices/P1-23.md, section 4): an address of before, in one step after its
 * own guard, with the season and the language it was opened in; and a post that was done, with the word of its line.
 */
import type { Actor } from '@platform/core/access/authorize';
import { getCampaign } from '@platform/email/campaigns/campaigns';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { withQuery } from '../staff/paths.ts';
import type { Asked, Done } from './actions.ts';
import { draftPath, NEW_MESSAGE_PATH, SENT_PATH, sentPath } from './paths.ts';

/** The page after a post: what it did, or the question it asks. */
export function leadTo(result: Done | Asked, url: URL): string {
  const { done, path, query = {}, fragment } = result;
  const address = withQuery(path, url, { ...query, ...(done === undefined ? {} : { done }) });
  return fragment === undefined ? address : `${address}#${fragment}`;
}

/** The campaigns: what was sent, or a new message where the address asked for the form. */
export const listFrom = (url: URL): string =>
  withQuery(url.searchParams.get('add') === 'campaign' ? NEW_MESSAGE_PATH : SENT_PATH, url);

/** One campaign: a draft is written on, every other one is read; `undefined` for one the actor does not reach. */
export async function messageFrom(
  pool: pg.Pool,
  actor: Actor,
  id: string,
  url: URL,
): Promise<string | undefined> {
  const campaign = await asStaff(pool, actor, 'campaigns.send', (client) =>
    getCampaign(client, id),
  );
  if (campaign === null) return undefined;
  return withQuery(campaign.state === 'draft' ? draftPath(id) : sentPath(id), url);
}
