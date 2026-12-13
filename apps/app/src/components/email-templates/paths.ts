/**
 * The addresses of the template editor (docs/slices/P1-14.md, decision 26 and the lead's ruling 21 before
 * part 2c): the organisation's level under `/admin/email-templates`, a season's under
 * `/admin/seasons/[season]/email-templates`. Both levels are drawn by the same components; which one a
 * request reached is a `Level`, read from the address alone, as the guard reads its target.
 */
import { TEMPLATES, type TemplateKey } from '@platform/email/templates/catalogue';

import { withQuery } from '../staff/paths.ts';

/** The level a page edits: the organisation's overrides, or one season's. */
export type Level = { kind: 'organisation' } | { kind: 'season'; season: string };

export const ORGANISATION_LEVEL: Level = { kind: 'organisation' };

/** The list of the organisation's level. */
export const EMAIL_TEMPLATES_PATH = '/admin/email-templates';

/** The list of a season's level. */
export function seasonTemplatesPath(season: string): string {
  return `/admin/seasons/${encodeURIComponent(season)}/email-templates`;
}

/** The list of a level. */
export function listPath(level: Level): string {
  return level.kind === 'organisation' ? EMAIL_TEMPLATES_PATH : seasonTemplatesPath(level.season);
}

/** The editor of one key at a level. */
export function keyPath(level: Level, key: TemplateKey): string {
  return `${listPath(level)}/${encodeURIComponent(key)}`;
}

/** The editor of a key with the page's language and `parameters`. */
export function keyAddress(
  level: Level,
  key: TemplateKey,
  url: URL,
  parameters: Readonly<Record<string, string>> = {},
): string {
  return withQuery(keyPath(level, key), url, parameters);
}

/**
 * The key an address names, when it is a key of the catalogue whose words staff may edit (decision 7) and,
 * at a season's level, one a season may override. Anything else names no page: the route answers 404.
 */
export function editableKey(level: Level, value: string | undefined): TemplateKey | undefined {
  if (value === undefined || !Object.hasOwn(TEMPLATES, value)) return undefined;
  const entry = TEMPLATES[value as TemplateKey];
  if (!entry.editable) return undefined;
  if (level.kind === 'season' && !entry.seasonBound) return undefined;
  return entry.key;
}

/** The keys a level lists, in the catalogue's order. */
export function editableKeys(level: Level): TemplateKey[] {
  return Object.values(TEMPLATES)
    .filter((entry) => entry.editable && (level.kind === 'organisation' || entry.seasonBound))
    .map((entry) => entry.key);
}
