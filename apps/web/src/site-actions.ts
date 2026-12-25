/**
 * Where the apply action of the frame leads. It is the site's, not a page's, so every page shows it, the
 * error pages included (docs/plan/05-design.md §9, point 2).
 *
 * It follows the featured season (docs/slices/P1-06.md, decision 7): while that season takes applications, from its
 * first day of registration to its last, the action leads to `app`'s apply path for it, and in every other state, or
 * with no featured season, there is none. The donate action is not an address but a form posted to the site's own
 * `/donate`, which counts the click and passes the visitor on to the payment provider (`pages/donate.ts`,
 * docs/slices/P1-10.md, part 2); the frame takes the button's id from the settings (`WebSettings.donate`).
 */
import { applyPath, urlAt } from '@platform/core/identity';
import { type MainAction, takesApplications } from '@platform/home/compose';
import type { MessageKey } from '@platform/i18n';
import type { PublicSeason } from '@platform/season/public';

import type { WebSettings } from './settings.ts';

/** What the button of each action says: the main action of a page, and the season's button of the frame. */
export const ACTION_NAMES: Readonly<Record<MainAction['kind'], MessageKey>> = {
  apply: 'shell.apply',
  notify: 'home.action.notify',
  sign_in: 'home.action.signIn',
  donate: 'shell.donate',
  look: 'home.action.look',
};

export interface SiteActions {
  /** Where the apply action leads, while registration is open. */
  apply?: string | undefined;
}

/**
 * The frame's actions for the featured season `season`: an apply address, `APP_ORIGIN` joined with the
 * season's apply path, only while it takes applications (`takesApplications`): before the first day of registration
 * and after the last there is none, whatever state somebody has put the season in (docs/slices/P1-23.md, section 10).
 *
 * The frame draws every page, the error page among them, so a slug out of form (which the database's
 * check refuses before it could be read here) gives no apply action rather than an error.
 */
export function siteActions(
  season: Pick<
    PublicSeason,
    'slug' | 'state' | 'registrationOpensOn' | 'registrationClosesOn' | 'timeZone'
  > | null,
  settings: Pick<WebSettings, 'appOrigin'>,
  now: Date = new Date(),
): SiteActions {
  if (season === null || !takesApplications(season, now)) return {};
  try {
    return { apply: urlAt(settings.appOrigin, applyPath(season.slug)) };
  } catch (error) {
    if (error instanceof RangeError) return {};
    throw error;
  }
}
