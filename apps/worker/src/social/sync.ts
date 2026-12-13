/**
 * The `social-sync` job (docs/slices/P2-09.md; PUB-08, A-27): every hour, under the system context of that
 * name, the organisation's new posts are asked of the provider's reader and kept, each picture as a local
 * copy with an unpublished gallery item (`syncSocialPosts`). The kind opens its own transactions, since the
 * media store's upload opens its own; the next slot is its retry.
 *
 * Until the organisation's token exists (I-07) the reader is `noSocialPosts`: a run asks nobody and keeps
 * nothing.
 */
import { defineSchedule, type Schedule, SOCIAL_SYNC_JOB } from '@platform/db/queue';
import { directoryStore } from '@platform/media/store';
import { noSocialPosts, type SocialReader, syncSocialPosts } from '@platform/showcase/social';

import type { JobHandler } from '../queue/kinds.ts';

export const SOCIAL_SYNC_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'social-sync',
  kind: SOCIAL_SYNC_JOB,
  everySeconds: 3600,
});

/**
 * Keeps what the reader gives, the pictures in the private store at `privateDir`. Logs one line with what it
 * did when the reader gave anything; a run that read nothing logs nothing.
 */
export function socialSyncHandler(
  privateDir: string,
  reader: SocialReader = noSocialPosts,
): JobHandler<Record<string, never>> {
  const store = directoryStore(privateDir);
  return {
    kind: SOCIAL_SYNC_JOB,
    async handle(_job, { client, log }) {
      const run = await syncSocialPosts({ client, store, reader });
      if (run.read > 0) {
        log.info('social posts synced', {
          read: run.read,
          added: run.added,
          updated: run.updated,
          pictures: run.pictures,
          skipped: run.skipped,
        });
      }
    },
  };
}
