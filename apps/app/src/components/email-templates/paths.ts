/**
 * The addresses of the automatic emails (docs/slices/P1-23.md, sections 4 and 5): the organisation's words under
 * `/settings/emails`, those of the season in hand under `/season/emails`. The posts stay where they were
 * (docs/slices/P1-14.md, decision 26): `/admin/email-templates/[key]` and
 * `/admin/seasons/[season]/email-templates/[key]`, whose guards read their target from the address alone; a read of
 * them leads on to the short one.
 */
import { TEMPLATES, type TemplateKey } from '@platform/email/templates/catalogue';

import { withQuery } from '../staff/paths.ts';

import { MOMENT_KEYS, MOMENTS } from './moments.ts';

/** The level a page edits: the organisation's overrides, or one season's. */
export type Level = { kind: 'organisation' } | { kind: 'season'; season: string };

export const ORGANISATION_LEVEL: Level = { kind: 'organisation' };

/** A level, and what its short addresses say of the season: nothing while it is the one that stands anyway. */
export interface Stand {
  level: Level;
  said: Readonly<Record<string, string>>;
}

/** The list of the organisation's words. */
export const EMAILS_PATH = '/settings/emails';
/** The list of the words of the season in hand. */
export const SEASON_EMAILS_PATH = '/season/emails';

/** Where the organisation's words are posted, and the address their list had. */
export const EMAIL_TEMPLATES_PATH = '/admin/email-templates';

/** Where a season's words are posted, and the address their list had. */
export function seasonTemplatesPath(season: string): string {
  return `/admin/seasons/${encodeURIComponent(season)}/email-templates`;
}

/** Where the page of one email stands in the frame, whichever address drew it (src/panel/nav.ts). */
export const EMAIL_PLACE: Readonly<Record<Level['kind'], string>> = {
  organisation: '/settings/emails/[key]',
  season: '/season/emails/[key]',
};

/** The organisation's level: the season the frame carries is written into every link by `withQuery` itself. */
export const ORGANISATION_STAND: Stand = { level: ORGANISATION_LEVEL, said: {} };

function listPath({ level }: Stand): string {
  return level.kind === 'organisation' ? EMAILS_PATH : SEASON_EMAILS_PATH;
}

/** The list of a level. */
export function listAddress(stand: Stand, url: URL): string {
  return withQuery(listPath(stand), url, stand.said);
}

/** The page of one email with the page's language and `parameters`. */
export function keyAddress(
  stand: Stand,
  key: TemplateKey,
  url: URL,
  parameters: Readonly<Record<string, string>> = {},
): string {
  return withQuery(`${listPath(stand)}/${encodeURIComponent(key)}`, url, {
    ...stand.said,
    ...parameters,
  });
}

/** Where the forms of the page of one email post. */
export function postAddress({ level }: Stand, key: TemplateKey, url: URL): string {
  const list =
    level.kind === 'organisation' ? EMAIL_TEMPLATES_PATH : seasonTemplatesPath(level.season);
  return withQuery(`${list}/${encodeURIComponent(key)}`, url);
}

/** Whether the words of `key` may be changed at `level`: those a season may override, at a season's (decision 7). */
export function isEditable(level: Level, key: TemplateKey): boolean {
  const entry = TEMPLATES[key];
  return entry.editable && (level.kind === 'organisation' || entry.seasonBound);
}

/**
 * The key an address names, when its email stands in the list of the level (./moments.ts): at the organisation's every
 * one of them, at a season's those it may have words of its own for. Anything else names no page: the route answers 404.
 */
export function listedKey(level: Level, value: string | undefined): TemplateKey | undefined {
  return listedKeys(level).find((key) => key === value);
}

/** The keys a level lists, in the order they are listed. */
export function listedKeys(level: Level): TemplateKey[] {
  const keys = MOMENTS.flatMap((moment) => MOMENT_KEYS[moment]);
  return level.kind === 'organisation' ? keys : keys.filter((key) => isEditable(level, key));
}
