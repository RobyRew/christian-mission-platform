/**
 * The class of a page's section (docs/slices/P1-06.md, "packages/content"): the column of the site with
 * the gutter at each side, or the safe area where that is wider, at the section distance from the one
 * before; long words wrap rather than widen the column. A link to a section stops below the site's sticky bar
 * by the scroll padding of the site's style sheet (apps/web/src/styles/site.css), not by a margin here. `Blocks.astro` gives it to every block, and the
 * home page (`@platform/home`) to the sections it draws, so the two pages set their bands alike.
 *
 * A stylesheet that draws these sections names this file among its sources, since the classes are written
 * here and nowhere in the components.
 */
export const SECTION_CLASS =
  'mx-auto w-full max-w-[calc(var(--site-max)+2*var(--gutter))] ps-[max(var(--gutter),env(safe-area-inset-left))] pe-[max(var(--gutter),env(safe-area-inset-right))] pt-section wrap-break-word';

/**
 * The heading at 4 of 12 and what it names at 8 of 12 from 64 rem, for a section of one narrow column (the
 * questions, a list of dates or resources): alone under its heading it filled the left third of a laptop's
 * screen and left the rest blank. On a phone the heading stands above, as everywhere. A section without a
 * heading does not take it.
 */
export const SPLIT_CLASS =
  'flex flex-col gap-8 lg:grid lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:items-start lg:gap-10';
