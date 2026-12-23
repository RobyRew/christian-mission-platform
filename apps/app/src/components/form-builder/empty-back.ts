/**
 * Where the empty state of a season's questions links (the editor, a version and its preview, drawn when
 * there is no page to show): the list of seasons for someone who may open it, else the season's own page.
 * Whether the person may open a page is asked of its route's guard (`sees` of src/panel/nav.ts), as the
 * trail and the link back ask it (docs/slices/P1-18.md, decision 4; hardening fix P1-18.1).
 *
 * The empty state used to link the list of seasons for everyone, so a Coordinator of one season, who passes
 * these pages' guard, was led to a page that refuses them (hardening review H6, P1-18-pages.1).
 */
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import type { MessageKey } from '@platform/i18n';

import { sees } from '../../panel/nav.ts';
import { SEASONS_PATH, seasonPath } from '../season-editor/paths.ts';

/** A link of the empty state: the path, drawn by the page with its language, and its words. */
export interface EmptyBack {
  path: string;
  words: MessageKey;
}

/** The pattern of a season's own page in src/routes.ts. */
const SEASON_PATTERN = '/admin/seasons/[season]';

/**
 * The link of the empty state for `actor` on a page of the season the address names (`season`, as the
 * address writes it): nothing when the person may open neither page, or the address names no season.
 */
export function emptyBack(actor: Actor, season: string | undefined): EmptyBack | undefined {
  const list = listBack(actor);
  if (list !== undefined) return list;
  const id = season === undefined ? undefined : normalId(season);
  if (id !== undefined && sees(actor, SEASON_PATTERN, { season: id })) {
    return { path: seasonPath(id), words: 'questions.page.back' };
  }
  return undefined;
}

/**
 * The link to the list of seasons for `actor`, or nothing for someone the list refuses: what the empty
 * state of a page draws when its season itself is missing, so that the season's own page is no step back
 * (the season's pages and the lists of templates, which drew the link for everyone before the review H6).
 */
export function listBack(actor: Actor): EmptyBack | undefined {
  return sees(actor, SEASONS_PATH, {})
    ? { path: SEASONS_PATH, words: 'season.page.back' }
    : undefined;
}
