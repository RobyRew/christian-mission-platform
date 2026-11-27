/**
 * Where the two actions of the frame lead: apply and donate. They are the site's, not a page's, so every
 * page shows them, the error pages included (docs/plan/05-design.md §9, point 2).
 *
 * Neither has anywhere to lead yet. The slice that brings one gives its address here: apply comes with the
 * season and its state (P1-06), donate with its destination (P1-10).
 */
export interface SiteActions {
  /** Where the apply action leads, while registration is open. */
  apply?: string | undefined;
  /** Where the donate action leads. */
  donate?: string | undefined;
}

export const SITE_ACTIONS: SiteActions = {};
