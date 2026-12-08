/**
 * The two file stores of this process (docs/slices/P1-03.md), on the directories of `FILES_PRIVATE_DIR` and
 * `FILES_PUBLIC_DIR` (packages/media/src/settings.ts), which the deployment gives `app`
 * (infra/compose/server.yml). Each store is made at the first use of it, once per process: a page that
 * moves no picture, such as announcing a season without a hero, reads no setting. A setting missing or out
 * of form is thrown as the settings' error, which names the setting and not its value, and read again at
 * the next use.
 */
import type { Environment } from '@platform/core/settings';
import { readPrivateDir, readPublicDir } from '@platform/media/settings';
import { directoryStore, type MediaStores } from '@platform/media/store';

let privateStore: MediaStores['private'] | undefined;
let publicStore: MediaStores['public'] | undefined;

/** The stores of this process, each made from its setting at the first use of it. */
export function appStores(env: Environment = process.env): MediaStores {
  return {
    get private() {
      privateStore ??= directoryStore(readPrivateDir(env));
      return privateStore;
    },
    get public() {
      publicStore ??= directoryStore(readPublicDir(env));
      return publicStore;
    },
  };
}
