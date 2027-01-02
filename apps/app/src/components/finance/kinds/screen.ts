/**
 * What the page of the kinds of expense is drawn from (docs/slices/P1-23.md, section 5; docs/slices/P3-01.md, FIN-04), at
 * `/money/kinds` and at the address that takes its posts, `/admin/money/categories`: the catalogue of the organisation and
 * which of them the season in the frame does not use.
 */
import type { Actor } from '@platform/core/access/authorize';

import { placeOf } from '../../../panel/nav.ts';
import { panelFrame } from '../../../panel/season.ts';
import { failure } from '../../staff/refusal.ts';
import { type CategoriesPage, loadCategoriesPage } from '../load.ts';
import { CATEGORIES_PATH } from '../paths.ts';

/** The parameter that names the kind that was just changed. */
export const KIND_PARAMETER = 'kind';
/** The form of a new kind, among those a refused post may have come from. */
export const NEW_KIND = 'new';

export interface KindsRead {
  /** What the links of the page say of the season: nothing when it is the one that stands anyway. */
  season: Readonly<Record<string, string>>;
  /** None when it could not be read, which is logged. */
  page: CategoriesPage | undefined;
}

export async function readKinds(locals: App.Locals, actor: Actor, url: URL): Promise<KindsRead> {
  const place = placeOf(CATEGORIES_PATH, CATEGORIES_PATH, {});
  const { season, carried } = await panelFrame(locals, actor, place, url);
  const said = carried && season !== undefined ? { season: season.id } : {};
  try {
    const page = await loadCategoriesPage(locals.services().pool, actor, season?.id ?? null);
    return { season: said, page };
  } catch (error) {
    failure(error, 'kinds of expense not read', {
      requestId: locals.requestId,
      page: 'money.categories',
    });
    return { season: said, page: undefined };
  }
}
