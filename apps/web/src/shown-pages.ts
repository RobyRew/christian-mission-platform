/**
 * The pages of the site that have something to show, for the bar, the menu, the footer, the links of the home
 * page and the sitemap: a visitor of a young site who opens a page from the menu does not read "This page is
 * being written". A page left out still answers at its address.
 *
 * - A content page has something with a published revision; Mission also with a featured season, and Get
 *   involved also with a donate action, since each draws that by itself.
 * - The calendar with a date of a public season or an event to come; the resources with one; the testimonials
 *   with three and the gallery with six, the least the home page shows of either (05 §5).
 * - Every other page (the home page, the forms) always.
 *
 * The answer is kept for a minute, as every page asks for it: past that the next request takes the old answer
 * while one reading makes the new one. A reading that fails counts its page as shown, for a link that leads to
 * a page in trouble is better than a menu without it, and the frame of the error page must not fail again.
 */
import type { PageKey } from '@platform/content/blocks';

import { pageContent } from './content.ts';
import { publicEvents } from './events.ts';
import { SEASON_DAYS } from './mission.ts';
import { publicResources } from './resources.ts';
import { PAGE_PATHS } from './routes.ts';
import { featuredSeason, publicSeasons } from './season.ts';
import { showcaseReader } from './showcase.ts';

/** The least testimonials and pictures a page of them is worth opening for. */
const TESTIMONIALS_MIN = 3;
const PICTURES_MIN = 6;

/** How long an answer is kept, in milliseconds. */
export const SHOWN_FOR = 60_000;

/** Whether each page asked about has something to show. */
export interface ShownReaders {
  published(key: PageKey): Promise<boolean>;
  season(): Promise<boolean>;
  dates(): Promise<boolean>;
  resources(): Promise<boolean>;
  testimonials(): Promise<boolean>;
  gallery(): Promise<boolean>;
}

const READERS: ShownReaders = {
  published: async (key) => (await pageContent(key)) !== null,
  season: async () => (await featuredSeason()) !== null,
  dates: async () => {
    const seasons = await publicSeasons();
    if (seasons.some((season) => SEASON_DAYS.some(({ field }) => season[field] !== null)))
      return true;
    return (await publicEvents({ from: new Date(), to: null })).length > 0;
  },
  resources: async () => (await publicResources()).length > 0,
  testimonials: async () => (await showcaseReader().testimonials(1)).total >= TESTIMONIALS_MIN,
  gallery: async () => (await showcaseReader().gallery('all', 1)).total >= PICTURES_MIN,
};

/** `read`'s answer; true when it fails: each reader has logged its failure by its name and code. */
async function orShown(read: () => Promise<boolean>): Promise<boolean> {
  try {
    return await read();
  } catch {
    return true;
  }
}

/** The addresses among `paths` whose page has something to show. */
export async function pagesWithContent(
  paths: readonly string[],
  { donates }: { donates: boolean },
  readers: ShownReaders = READERS,
): Promise<Set<string>> {
  const checks: Readonly<Record<string, () => Promise<boolean>>> = {
    '/about': () => readers.published('about'),
    '/mission': async () => (await readers.season()) || (await readers.published('mission')),
    '/rules': () => readers.published('rules'),
    '/get-involved': async () => donates || (await readers.published('get-involved')),
    '/calendar': () => readers.dates(),
    '/resources': () => readers.resources(),
    '/testimonials': () => readers.testimonials(),
    '/gallery': () => readers.gallery(),
    '/privacy': () => readers.published('privacy'),
    '/terms': () => readers.published('terms'),
  };
  const shown = await Promise.all(
    paths.map(async (path) => {
      const check = checks[path];
      return check === undefined || (await orShown(check)) ? [path] : [];
    }),
  );
  return new Set(shown.flat());
}

let kept: { at: number; paths: ReadonlySet<string> } | undefined;
let reading: Promise<ReadonlySet<string>> | undefined;

/** The pages of this site that have something to show, as last read (`SHOWN_FOR`). */
export async function shownPages(
  settings: Pick<App.Locals['settings'], 'donate'>,
): Promise<ReadonlySet<string>> {
  if (kept !== undefined && Date.now() - kept.at < SHOWN_FOR) return kept.paths;
  reading ??= pagesWithContent(PAGE_PATHS, { donates: settings.donate !== undefined })
    .then((paths) => {
      kept = { at: Date.now(), paths };
      return paths;
    })
    .finally(() => {
      reading = undefined;
    });
  return kept === undefined ? reading : kept.paths;
}
