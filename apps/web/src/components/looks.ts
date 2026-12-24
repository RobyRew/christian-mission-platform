/**
 * The classes of the frame's links, kept in one place so that the pages of the site, the donate link, the
 * sign-in and the language control look alike where they stand side by side.
 */

/** A quiet link of the navigation bar, and of the line at the foot of the menu sheet. */
export const BAR_LINK =
  'inline-flex min-h-target items-center rounded-full px-3 text-small font-semibold whitespace-nowrap text-ink-2 no-underline hover:text-ink';

/** A large row of the menu sheet: one of the pages most visitors look for. */
export const MENU_ROW =
  'flex min-h-13 items-center justify-between gap-4 border-b border-hair text-heading text-ink no-underline';

/** A small link of the menu sheet, two to a line. */
export const MENU_LINK =
  'inline-flex min-h-target items-center text-body font-semibold text-ink-2 no-underline hover:text-ink aria-[current=page]:text-ink aria-[current=page]:underline aria-[current=page]:underline-offset-4';

/** A link of the footer. */
export const FOOTER_LINK =
  'inline-flex min-h-target items-center text-small font-semibold text-ink-2 no-underline hover:text-ink';
