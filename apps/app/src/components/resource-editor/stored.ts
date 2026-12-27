/**
 * A PDF stored for something that then names it (docs/slices/P1-08.md, decision 20; P1-01 ruling 38): the file is kept
 * first, in a transaction of its own, and deleted again when what was to name it could not be written, so that no upload
 * stays that nothing names. A deletion that fails is logged with the file's id.
 */
import type { Actor } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import { deleteAsset } from '@platform/media/assets';
import type pg from 'pg';

import { failureFields } from '../../database.ts';
import { appStores } from '../../stores.ts';
import { acceptPdf, onConnection } from '../../upload.ts';

const log = createLogger({ service: 'app' });

export interface StoredPdf {
  pool: pg.Pool;
  actor: Actor;
  file: File;
  /** The route's pattern and the request, the only names a log line carries. */
  route: string;
  requestId: string;
}

/** Stores the PDF and runs `work` with its id. `UploadError` for a file that is no PDF, or too large. */
export async function withStoredPdf<T>(
  { pool, actor, file, route, requestId }: StoredPdf,
  work: (asset: string) => Promise<T>,
): Promise<T> {
  const stores = appStores();
  const stored = await onConnection(pool, (client) =>
    acceptPdf({ client, stores, file, name: file.name, uploadedBy: actor.person }),
  );
  try {
    return await work(stored.id);
  } catch (error) {
    await onConnection(pool, (client) => deleteAsset({ client, stores, id: stored.id })).catch(
      (deletion: unknown) => {
        log.warn('upload not deleted', {
          route,
          requestId,
          asset: stored.id,
          ...failureFields(deletion),
        });
      },
    );
    throw error;
  }
}
