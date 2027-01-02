/**
 * What the lists of the settings and of Money post and where their old addresses lead (docs/slices/P1-23.md, sections 4
 * and 5): a list is drawn at its short address and posts at the address its page had, which draws a refused post over
 * the same list.
 */
import type { Values } from '../staff/form.ts';
import { languageOf, withQuery } from '../staff/paths.ts';

/** What a post asks for: the button pressed in the field `do` (Act.astro), or the `action` of its form. */
export function askedFor(form: URLSearchParams): string | null {
  return form.get('do') ?? form.get('action');
}

/**
 * What a row's form says of the version it was read at. Drawn again over a fault of its fields (`typed`) it keeps the
 * one it was posted with: what somebody else saved in the meantime is then found when it is sent again, and not written
 * over. Every other refusal is about the record itself, and the row is drawn as that stands now.
 */
export function versionIn(version: number | string, typed: Values | undefined): string {
  return typed?.['expected'] ?? String(version);
}

/**
 * A refusal names something no field of the form asks for, such as a key somebody else's record took in the meantime:
 * there is no field to say it beside, and it is said over the list.
 */
export function beyondFields(faults: Iterable<string>, fields: readonly string[]): boolean {
  return [...faults].some((field) => !fields.includes(field));
}

/**
 * Where the address a list had leads a reader who opens it: to the new one with everything the old one said, so that a
 * link that was kept opens as it did.
 */
export function leadOn(path: string, url: URL): string {
  const said = [...url.searchParams].filter(
    ([name]) => name !== 'lang' || languageOf(url) === undefined,
  );
  return withQuery(path, url, Object.fromEntries(said));
}
