/**
 * The script elements of a page that are its own. The frame of the panel carries one, the search's
 * (src/components/search/Search.astro; docs/slices/P1-22.md, 3.2), on every page.
 */
export function ownScripts(body: string): string[] {
  return [...body.matchAll(/<script\b[^>]*>/gi)]
    .map(([tag]) => tag)
    .filter((tag) => !tag.includes('/components/search/Search.astro?'));
}
