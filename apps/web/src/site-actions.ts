/**
 * Where the apply action of the frame leads. It is the site's, not a page's, so every page shows it, the
 * error pages included (docs/plan/05-design.md §9, point 2).
 *
 * It has nowhere to lead yet: it comes with the season and its state (P1-06). The donate action is not an
 * address but a form posted to the payment provider; the frame takes it from the settings
 * (`WebSettings.donate`, docs/slices/P1-10.md).
 */
export interface SiteActions {
  /** Where the apply action leads, while registration is open. */
  apply?: string | undefined;
}

export const SITE_ACTIONS: SiteActions = {};
