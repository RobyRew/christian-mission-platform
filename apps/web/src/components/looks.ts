/**
 * The classes of the frame's links, kept in one place so that the pages of the site, the donate link, the
 * sign-in and Settings look alike where they stand side by side.
 */

/**
 * A quiet link of the navigation bar: closer together and smaller in a bar that has just room for them all. The page one
 * is on stands in ink and underlined: a mark beside the colour (WCAG 1.4.1).
 */
export const BAR_LINK =
  'inline-flex min-h-target items-center rounded-full px-2 text-small font-semibold whitespace-nowrap text-ink-2 no-underline hover:text-ink aria-[current=page]:text-ink aria-[current=page]:underline aria-[current=page]:decoration-2 aria-[current=page]:underline-offset-6 @min-[76rem]:px-3 @min-[76rem]:text-[0.96875rem]';

/** A control of the bar with an outline: the sign-in, and the way back to the app. */
export const BAR_BUTTON =
  'inline-flex min-h-target flex-none items-center justify-center gap-2 rounded-full border border-control-line px-4 text-[0.9375rem] leading-tight font-semibold whitespace-nowrap text-ink no-underline hover:bg-fill';

/** A round control of the bar that is a drawing alone. */
export const BAR_ROUND =
  'inline-flex size-target flex-none cursor-pointer items-center justify-center rounded-full text-ink-2 hover:bg-fill hover:text-ink';

/** A row of the menu: the name of a page, very large, and under it the quiet line of what the page holds. */
export const MENU_ROW = 'group/row block py-3.5 text-ink no-underline';
export const MENU_NAME =
  'block text-[min(2.125rem,12vw)] leading-[1.15] font-extrabold tracking-[-0.034em] wrap-break-word group-aria-[current=page]/row:underline group-aria-[current=page]/row:decoration-2 group-aria-[current=page]/row:underline-offset-6';
export const MENU_LINE = 'mt-0.5 block text-[0.9375rem] leading-normal text-ink-3';

/** A row at the foot of the menu: a drawing, its words and a quiet line under them. */
export const MENU_FOOT_ROW =
  'flex min-h-16 w-full cursor-pointer items-center gap-3.5 border-t border-hair py-2 text-start text-ink no-underline';

/** A link of the footer. */
export const FOOTER_LINK =
  'inline-flex min-h-target min-w-target items-center gap-1.5 text-small font-semibold lg:justify-end text-ink-2 no-underline hover:text-ink';
