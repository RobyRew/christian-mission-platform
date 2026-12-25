/**
 * Where "Donate" leads (docs/plan/05-design.md §7): the head of the page Donate, which says what a gift pays for
 * before the visitor leaves for the payment provider. The frame of the site, the home page's hero and the calls
 * of a page all link here; the head of that page alone holds the form that posts (docs/slices/P1-22.md, 3.14).
 */
import { DONATE_FROM } from '@platform/core/donate';

/** The id of the head of the page, which holds the button. */
export const GIVE_ID = 'give';

/** The page Donate. Its address is the one it had as Get involved. */
export const GIVE_PATH = '/get-involved';

/**
 * The address of the button. `from`, the host of the other site the visitor came from, travels in the
 * address because the section is a second page: its own `Referer` is this site's, and the count of the donate
 * action would lose the host.
 */
export function giveHref(from?: string): string {
  const query =
    from === undefined || from === '' ? '' : `?${DONATE_FROM}=${encodeURIComponent(from)}`;
  return `${GIVE_PATH}${query}#${GIVE_ID}`;
}
