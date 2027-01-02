/**
 * Where the empty state of a season's questions links (the editor, a version and its preview, drawn when
 * there is no page to show): the settings of a season the person may change (docs/slices/P1-23.md, section 5).
 * Whether they may open a page is asked of its route's guard (`sees` of src/panel/nav.ts), as the
 * trail and the link back ask it (docs/slices/P1-18.md, decision 4; hardening fix P1-18.1).
 *
 * The empty state used to link the list of seasons for everyone, so a Coordinator of one season, who passes
 * these pages' guard, was led to a page that refuses them (hardening review H6, P1-18-pages.1). That list is no page any
 * more, and the settings open for a season of their own.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { MessageKey } from '@platform/i18n';

import { sees } from '../../panel/nav.ts';
import { SETTINGS_PATH } from '../season-editor/paths.ts';

/** A link of the empty state: the path, drawn by the page with its language, and its words. */
export interface EmptyBack {
  path: string;
  words: MessageKey;
}

/** The link of the empty state for `actor`, or nothing for someone who may change the settings of no season. */
export function listBack(actor: Actor): EmptyBack | undefined {
  return sees(actor, SETTINGS_PATH, {})
    ? { path: SETTINGS_PATH, words: 'app.place.season' }
    : undefined;
}
