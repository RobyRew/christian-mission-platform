/**
 * The addresses of the contributions of a season (docs/slices/P1-23.md, section 4), and what an address of their view
 * says: the state its chip narrows to, the region, and after a post what was marked. A page keeps `?lang=` through
 * `withQuery` of components/staff/paths.ts.
 */
import { EXPORT_IDS } from '@platform/apply/staff/export';
import {
  CONTRIBUTION_STATES,
  contributionFilterOf,
  type ContributionState,
} from '@platform/apply/trip/contributions';
import { normalId } from '@platform/core/access/scopes';

import { withQuery } from '../../staff/paths.ts';

/** The contributions of a season's accepted people, a view of Money. */
export const CONTRIBUTIONS_PATH = '/money/contributions';

/** Where they are marked paid, taken back, changed and reminded; opened, it leads on to the view. */
export const CONTRIBUTIONS_POST = '/admin/contributions';

/** The parameters of the view beside its season: the ids just marked paid, those that were not, and the open sheet. */
export const PAID = 'paid';
export const CHANGED = 'changed';
export const OPEN = 'open';

/** What `?done=` says after a mark was taken back, and after the sheet was saved. */
export const UNPAID = 'unpaid';
export const SAVED = 'contribution.set';

/** The season of the view; `carried` when the address has to name it. */
export interface InSeason {
  id: string;
  carried: boolean;
}

/** What the view is narrowed to. */
export interface Shown {
  /** The chip. Whoever still has to pay comes first, so an address that names none is theirs. */
  state: ContributionState;
  /** A region's id, or `none` for the people of no region. */
  region: string | undefined;
}

export function shownOf(parameters: URLSearchParams): Shown {
  const { state = 'pending', region } = contributionFilterOf(parameters);
  return { state, region };
}

/** An address of the view, or of a post from it: the season, the chip and the region, with `more`. */
export function contributionsAddress(
  url: URL,
  season: InSeason | undefined,
  shown: Partial<Shown> = {},
  more: Readonly<Record<string, string>> = {},
  path: string = CONTRIBUTIONS_PATH,
): string {
  const { state = 'pending', region } = shown;
  return withQuery(path, url, {
    ...(season?.carried === true ? { season: season.id } : {}),
    ...(state === CONTRIBUTION_STATES[0] ? {} : { state }),
    ...(region === undefined ? {} : { region }),
    ...more,
  });
}

/** The part of the page a row is. */
export const rowAnchor = (application: string): string => `co-${application}`;

/** The applications an address names in `name`, each once and as many as one post marks. */
export function namedIn(url: URL, name: typeof PAID | typeof CHANGED): string[] {
  const given = (url.searchParams.get(name) ?? '').split(',', EXPORT_IDS);
  return [...new Set(given.map((id) => normalId(id)).filter((id) => id !== undefined))];
}
