/**
 * What the content tool reports (docs/slices/P1-15.md, decisions 5 and 9, "src/finding.ts"): one finding
 * per thing found, written as one line. A finding names where it is (the section, the item's key, the
 * field, the locale) and what it is (a level and a code), and never a value of the bundle: the lines are
 * read by the people who run the platform (docs/plan/04-security-privacy.md §7.3), and a bundle holds the
 * organisation's material.
 */

/**
 * - `error`: the bundle, an item or a file cannot be used as it is.
 * - `missing`: a Romanian or Spanish text is absent (decision 4).
 * - `same`: a Romanian or Spanish text equals the English one; a warning, never a failure.
 * - `refused`: a store refused a write (`load`).
 * - `created`, `updated`, `unchanged`: what `load` did with an item.
 * - `absent`: an item the ledger holds and the bundle no longer does (`load`).
 */
export type Level =
  'error' | 'missing' | 'same' | 'refused' | 'created' | 'updated' | 'unchanged' | 'absent';

export type Section =
  'bundle' | 'regions' | 'seasons' | 'pages' | 'resources' | 'contactRoutes' | 'redirects';

export interface Finding {
  level: Level;
  section: Section;
  key?: string;
  /** A path of field names, indices and block keys, never a text. */
  field?: string;
  locale?: 'ro' | 'es';
  /** A store's error code, a schema issue's code. */
  code?: string;
}

/** The levels that make a run end with exit code 1. */
const FAILING: ReadonlySet<Level> = new Set<Level>(['error', 'missing', 'refused']);

/** Whether any finding makes the run fail: an error, a missing text or a store's refusal. */
export function failed(findings: readonly Finding[]): boolean {
  return findings.some((finding) => FAILING.has(finding.level));
}

/**
 * A part of a line as it is written: a part that holds anything but letters, digits, `.`, `_`, `-`, `:`
 * and the `?` that stands for a step out of form is written `?`, so a line keeps its shape whatever a
 * caller put in a finding.
 */
function part(value: string): string {
  return /^[A-Za-z0-9._:?-]{1,300}$/.test(value) ? value : '?';
}

/**
 * The finding as one line: the level and the section, then `key=`, `field=`, `locale=` and `code=` for
 * each that is given, separated by single spaces.
 */
export function formatFinding(finding: Finding): string {
  const parts: string[] = [finding.level, finding.section];
  if (finding.key !== undefined) parts.push(`key=${part(finding.key)}`);
  if (finding.field !== undefined) parts.push(`field=${part(finding.field)}`);
  if (finding.locale !== undefined) parts.push(`locale=${finding.locale}`);
  if (finding.code !== undefined) parts.push(`code=${part(finding.code)}`);
  return parts.join(' ');
}
