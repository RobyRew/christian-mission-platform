/**
 * The ring of data keys of `app` (docs/slices/P1-12.md, decision 17 and part 2): one `KeyRingHolder` per
 * process, over `app`'s pool (`appPool`), made at the first call. The holder loads the ring at its own first
 * use and again when the ring is 10 minutes old, so making it opens no connection.
 *
 * The master key comes from the settings (`C3_MASTER_KEY` and `C3_MASTER_KEY_ID`, read through
 * `readKeySettings` in src/settings.ts). A deployment that sets neither has no holder: the call answers
 * `undefined`, and a page that reads or writes a sensitive value answers 503 for it. The guardian's page
 * also answers 503 when the ring does not load or holds no active key of the guardian's kind: it loads the
 * ring through the holder before it takes a connection of its own (P1-12, ruling 31).
 */
import { KeyRingHolder } from '@platform/apply/keys';

import { appPool } from './database.ts';
import type { AppSettings } from './settings.ts';

let holder: KeyRingHolder | undefined;

/**
 * The holder of this process, made at the first call with a master key from `settings`, and handed out to
 * every later call as it is: the settings are read once per process. `undefined` when the settings hold no
 * master key.
 */
export function appKeyRing(
  settings: Pick<AppSettings, 'database' | 'masterKey'>,
): KeyRingHolder | undefined {
  if (settings.masterKey === undefined) return undefined;
  holder ??= new KeyRingHolder(appPool(settings), settings.masterKey);
  return holder;
}
