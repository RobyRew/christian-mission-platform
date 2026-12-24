/**
 * Whether a photographed receipt is read by a service outside this server (docs/slices/P3-02.md, "The reading
 * service"), as `RECEIPT_READER` says; the worker, which holds the service's key, is the one that asks it.
 */
import type { Environment } from '@platform/core/settings';
import { readerName } from '@platform/season/finance/reader';

/** False for a setting out of form too: nobody is asked, and the person types the fields (07 §2 rule 3). */
export function readerOn(env: Environment = process.env): boolean {
  try {
    return readerName(env) !== 'none';
  } catch {
    return false;
  }
}
