/**
 * Where the old addresses of the expenses lead (docs/slices/P1-23.md, section 4): each in one step and after its own
 * guard, with everything it says besides, so that a filtered list, a new expense for a team or a correcting entry that
 * was kept as a link opens as it did.
 */
import { languageOf, withQuery } from '../../staff/paths.ts';

/** `path` with what `url` says, and `more` in the place of what it says otherwise. */
export function leadOn(
  path: string,
  url: URL,
  more: Readonly<Record<string, string>> = {},
): string {
  const said = Object.fromEntries(
    [...url.searchParams].filter(([name]) => name !== 'lang' || languageOf(url) === undefined),
  );
  return withQuery(path, url, { ...said, ...more });
}
