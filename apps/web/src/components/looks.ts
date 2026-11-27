/**
 * The classes of the frame's links, kept in one place because the donate action (Donate.astro) is a button
 * that stands where such a link would and takes the same classes, so the two cannot be told apart.
 */

/** A quiet link of the navigation bar. */
export const BAR_LINK =
  'inline-flex min-h-target items-center rounded-full px-3 text-small font-semibold whitespace-nowrap text-ink-2 no-underline hover:text-ink';

/** A row of the menu sheet. */
export const MENU_ROW =
  'flex min-h-14 items-center border-b border-hair text-heading text-ink no-underline';

/** A link of the footer. */
export const FOOTER_LINK =
  'inline-flex min-h-target items-center text-small font-semibold text-ink-2 no-underline hover:text-ink';
