/**
 * What the screen of the list of people (TableScreen.astro) is drawn from, read once for the page of the list and for
 * the routes its forms post to: the season of the address, the list with its groups, what the person may do, and for a
 * search that found nobody the people of the other seasons.
 *
 * A post is answered at an address of its own, so the screen is given the address of the list it stands for: its links
 * and forms are the list's, and a list of every season says so in them.
 */
import type { FoundPerson } from '@platform/apply/staff/find';
import { isNarrowed, type View } from '@platform/apply/staff/view';
import type { Actor } from '@platform/core/access/authorize';
import { searchWords } from '@platform/db/search';
import type { Locale } from '@platform/i18n';

import type { FrameSeason } from '../../panel/season.ts';
import { type ExportPage, mayUse, readExportPage, type TableRights, tableRights } from './load.ts';
import { everyoneOf, tableAddress } from './paths.ts';
import {
  foundBefore,
  heldBy,
  type PeoplePage,
  peopleView,
  readPeople,
  type Where,
} from './people.ts';

export interface Screen {
  page: PeoplePage | undefined;
  rights: TableRights;
  season: FrameSeason | undefined;
  seasons: readonly FrameSeason[];
  before: readonly FoundPerson[];
  /** A search found nobody under the filters, and what is drawn is its answer without them. */
  widened: boolean;
  /**
   * The person reads everybody of the season, so that a name the search does not find is nobody's in it. A Regional
   * Coordinator reads those of the region, and is told nothing of the others.
   */
  whole: boolean;
  /** The address the screen is drawn at. */
  url: URL;
  locale: Locale;
}

interface Asked {
  locals: App.Locals;
  actor: Actor;
  url: URL;
  locale: Locale;
  where: Where;
  /** The parameters of the view, when they were posted and stand in no address. */
  query?: URLSearchParams | undefined;
  /** The word of a search. A list of the word and the filters is drawn at the list's own address. */
  search?: string | undefined;
}

/** The address of the list at `view`, for a screen that a post draws. */
export function listUrl(url: URL, view: View): URL {
  return new URL(tableAddress(url, view), url);
}

/**
 * What the screen is drawn from. A search looks under the filters of the view first; when nobody there is called so it
 * looks among everyone of the list, and only then in the other seasons: under "To decide" somebody accepted was said
 * not to be in the season.
 */
export async function readScreen(a: Asked): Promise<Screen> {
  const { locals, actor, url, locale, where, search } = a;
  const { pool } = locals.services();
  const { view, season, seasons } = await peopleView(locals, actor, url, a.query);
  let page = await readPeople(pool, actor, { view, locale, search }, where);
  let widened = false;
  if (page.search?.total === 0 && isNarrowed({ ...view, season: undefined })) {
    const { sort, columns } = view;
    const everyone = { ...everyoneOf(view), sort, columns };
    const among = await readPeople(pool, actor, { view: everyone, locale, search }, where);
    if (among.search !== null && among.search.total > 0) {
      page = among;
      widened = true;
    }
  }
  const before =
    page.search !== null && page.search.total === 0
      ? (await foundBefore(pool, actor, searchWords(page.search.text))).filter(
          (found) => found.season !== season?.id,
        )
      : [];
  return {
    page,
    rights: tableRights(actor, season),
    season,
    seasons,
    before,
    widened,
    whole: season !== undefined && mayUse(actor, 'applications.read', { season: season.id }),
    url: a.query === undefined && search === undefined ? url : listUrl(url, view),
    locale,
  };
}

/** The screen of a list that was not read. */
export function noScreen(actor: Actor, url: URL, locale: Locale): Screen {
  return {
    page: undefined,
    rights: tableRights(actor),
    season: undefined,
    seasons: [],
    before: [],
    widened: false,
    whole: false,
    url,
    locale,
  };
}

/**
 * What the sheet of the export holds, for a view or for the ticked applications (`ids`), under `exports.people`. The
 * people of the view's group are read for the ticked ones too, as the file does (`ExportOf.held`): without them the
 * sheet of somebody ticked under "Ready" was refused.
 */
export async function readExport(
  a: Pick<Asked, 'locals' | 'actor' | 'locale' | 'where'>,
  view: View,
  ids?: readonly string[],
): Promise<ExportPage> {
  const { pool } = a.locals.services();
  const held = await heldBy(pool, a.actor, view, a.where);
  return readExportPage(pool, a.actor, { view, ids, held, locale: a.locale });
}
