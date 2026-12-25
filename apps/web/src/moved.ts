/**
 * The pages of the site that became a part of another one (docs/slices/P1-22.md, "Every old address of the site"; docs/
 * slices/P1-23.md, step E), and the one step each of their addresses leads on with. The addresses were printed, sent
 * and shared, so every one of them keeps its file under `pages/`, which answers with `leadOn`.
 *
 * - The address it leads to is written here. Of the request it keeps the parameters named here and no other, their
 *   values written again by `URLSearchParams`, so no address from outside can become part of where a visitor is sent.
 * - `/mission`, `/testimonials` and the two addresses of the form lead to the anchor of their part.
 * - `/calendar` and `/resources` lead on without an anchor. Their rows have anchors that links name (`#event-<id>`,
 *   `#resource-<id>`), a browser never sends the anchor of an address, and it carries it over to the next one only
 *   when that one has none. What they lead to therefore says in its query which part was asked for, `view` or `kind`,
 *   and the page opens at it (pages/rules.astro).
 */
import { redirectTargetPath } from '@platform/core/redirects';
import { LANGUAGE_PARAMETER } from '@platform/i18n';
import { APPEARANCE_PARAMETER } from '@platform/ui/appearance';

import { SEARCH_MAX } from './components/resources/search.ts';

/** What every address keeps: the language and light or dark, which the page it leads to answers. */
const ALWAYS = [LANGUAGE_PARAMETER, APPEARANCE_PARAMETER] as const;

interface Move {
  /** The page that holds it now. */
  path: string;
  /** The parameters of the old page the new one reads. */
  keeps?: readonly string[];
  /** What the new address says where the old one did not. */
  says?: Readonly<Record<string, string>>;
  /** The part of the page. */
  part?: string;
}

const MOVES: Readonly<Record<string, Move>> = {
  '/mission': { path: '/', part: 'mission' },
  '/testimonials': { path: '/', part: 'voices' },
  '/calendar': { path: '/rules', keeps: ['view', 'month'], says: { view: 'list' } },
  // Every material and not the first few: the one a link names is among them.
  '/resources': { path: '/rules', keeps: ['season', 'kind', 'q'], says: { kind: 'all' } },
  '/contact': { path: '/about', keeps: ['to', 'subject'], part: 'write' },
  '/contact/location': { path: '/about', says: { subject: 'place' }, part: 'write' },
};

/** The addresses that lead on. The two of the form still take its post, and answer it themselves. */
export const MOVED_PATHS: readonly string[] = Object.keys(MOVES);

/** Where `path` leads for a request that asks for `asked`, as a path of the site; nothing for a page that stands. */
export function movedTo(
  path: string,
  asked: URLSearchParams = new URLSearchParams(),
): string | undefined {
  const move = Object.hasOwn(MOVES, path) ? MOVES[path] : undefined;
  if (move === undefined) return undefined;
  const query = new URLSearchParams();
  for (const name of [...ALWAYS, ...(move.keeps ?? [])]) {
    // No longer than the search takes; every other value is a short word of the site.
    const value = (asked.get(name) ?? '').trim().slice(0, SEARCH_MAX);
    if (value !== '') query.set(name, value);
  }
  for (const [name, value] of Object.entries(move.says ?? {})) {
    // A month asked for by its name alone is the month's view already.
    if (!query.has(name) && !(name === 'view' && query.has('month'))) query.set(name, value);
  }
  const text = query.toString();
  return `${move.path}${text === '' ? '' : `?${text}`}${move.part === undefined ? '' : `#${move.part}`}`;
}

/**
 * Where a target of the stored map leads (docs/slices/P1-15.md, decision 12): itself, or where the page it names has
 * gone, so that an address of the old site is answered with one step and not two.
 */
export function targetNow(target: string): string {
  const path = redirectTargetPath(target);
  return movedTo(path, new URLSearchParams(target.slice(path.length))) ?? target;
}

/** How long a browser or a cache keeps a redirect: a day bounds how long a wrong one lives there. */
const KEPT_FOR = 'public, max-age=86400';

/** A permanent redirect to `target`, a path of the site, on the site's public origin. It has no body and no language. */
export function redirectTo(origin: string, target: string): Response {
  return new Response(null, {
    status: 301,
    headers: { Location: `${origin}${target}`, 'Cache-Control': KEPT_FOR },
  });
}

/** The answer of the file of a page that has gone elsewhere. */
export function leadOn(context: {
  url: URL;
  locals: { path: string; settings: { origin: string } };
}): Response {
  const target = movedTo(context.locals.path, context.url.searchParams);
  if (target === undefined) throw new Error(`${context.locals.path} leads nowhere`);
  return redirectTo(context.locals.settings.origin, target);
}
