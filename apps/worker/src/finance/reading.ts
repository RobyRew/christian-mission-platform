/**
 * The `receipt-reading` job (docs/slices/P3-02.md, "The reading service"): a captured receipt's photograph is
 * read by the service of `RECEIPT_READER`, as the person who captured it, and what it proposes is written on
 * the capture, for the person to correct and send.
 *
 * `begin` counts the reading against the day's most and queues `read`, which copies the picture, asks the
 * service and writes its answer: the only write of its transaction, at its end, so that the person who enters
 * the expense while the service is asked waits for nothing, and their values stand. A service that fails,
 * answers late or out of form leaves the capture `failed`: nothing is proposed and it is not asked again.
 *
 * It runs in a lane of its own (run.ts), since a queue runs one job at a time and a reading may take forty
 * seconds. Its lines hold the capture's id, how many fields were proposed and how long it took; never the
 * picture, nor a word of the answer.
 */
import { RECEIPT_READING_JOB } from '@platform/db/queue';
import { getAsset, type MediaAsset } from '@platform/media/assets';
import { jpegCopy } from '@platform/media/process';
import { type BlobStore, directoryStore } from '@platform/media/store';
import type { ReaderAnswer } from '@platform/season/finance/reader';
import {
  askReader,
  READER_IMAGE_SIDE,
  READER_TIMEOUT_MS,
  ReaderError,
  type ReaderService,
  READINGS_A_DAY,
} from '@platform/season/finance/reader-service';
import { beginReading, endReading, readingPhoto } from '@platform/season/finance/receipts';

import type { JobHandler } from '../queue/kinds.ts';

/** What the service answers for a photograph, or why there is no answer. */
async function read(
  service: ReaderService,
  store: BlobStore,
  asset: MediaAsset,
  timeoutMs: number,
): Promise<ReaderAnswer | string> {
  try {
    const copy = await jpegCopy(store, asset, READER_IMAGE_SIDE);
    return copy === null ? 'picture' : await askReader(service, copy, { timeoutMs });
  } catch (error) {
    return error instanceof ReaderError ? error.reason : 'error';
  }
}

export function receiptReadingHandler(
  service: ReaderService,
  privateDir: string,
  options: { most?: { all: number; person: number }; timeoutMs?: number } = {},
): JobHandler<{ capture: string; step: 'begin' | 'read' }> {
  const store = directoryStore(privateDir);
  const { most = READINGS_A_DAY, timeoutMs = READER_TIMEOUT_MS } = options;
  return {
    kind: RECEIPT_READING_JOB,
    async handle({ payload: { capture, step } }, { client, log }) {
      if (step === 'begin') {
        const begun = await beginReading(client, capture, most);
        if (!begun) log.info('receipt not read', { capture, reason: 'not begun' });
        return;
      }
      const photo = await readingPhoto(client, capture);
      const asset = photo === undefined ? null : await getAsset(client, photo);
      if (asset === null) {
        log.info('receipt not read', { capture, reason: 'entered' });
        return;
      }
      const from = performance.now();
      const answer = await read(service, store, asset, timeoutMs);
      const seconds = Math.round((performance.now() - from) / 1000);
      if (typeof answer === 'string') {
        await endReading(client, capture, null);
        log.warn('receipt not read', { capture, reason: answer, seconds });
        return;
      }
      const written = await endReading(client, capture, answer);
      const fields = Object.keys(answer.proposal).length;
      log.info('receipt read', { capture, fields, seconds, written });
    },
  };
}
