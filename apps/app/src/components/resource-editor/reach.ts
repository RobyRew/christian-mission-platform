/**
 * Where a person of the office has the materials (docs/slices/P1-23.md, section 4).
 *
 * The place is `/materials`, behind `portal.read` held anywhere; what the office draws there is behind `content.manage`
 * for the organisation, asked with the guard of the address it had. A role made in the role editor may hold
 * `content.manage` alone: that person has the same screens at the addresses of before, which lead everybody else on. The
 * posts keep those addresses for all.
 */
import { type Actor, plainContext } from '@platform/core/access/authorize';
import type { Resource } from '@platform/resources/store';

import { sees } from '../../panel/nav.ts';
import { materialPath, MATERIALS_PATH } from '../portal-resources/paths.ts';
import { withQuery } from '../staff/paths.ts';
import { resourcePath, RESOURCES_PATH } from './paths.ts';

/** The value of `season` for the materials without one, in an address of before. */
const UNTAGGED = 'none';

/** The address of the list, and of one of its materials. */
export interface MaterialsHome {
  list: string;
  of: (id: string) => string;
}

const PLACE: MaterialsHome = { list: MATERIALS_PATH, of: materialPath };
const BEFORE: MaterialsHome = { list: RESOURCES_PATH, of: resourcePath };

/** Whether the actor changes the materials, and so is drawn the office's screens. */
export function changesMaterials(actor: Actor): boolean {
  return sees(actor, RESOURCES_PATH, {});
}

/** Where the actor has the materials; every link of the office's screens is written from here. */
export function materialsHome(actor: Actor): MaterialsHome {
  return sees(actor, MATERIALS_PATH, {}) ? PLACE : BEFORE;
}

/** The parameter with which the office reads a material as its readers do. */
export const READ = 'read';

/**
 * Whether the actor may read the material as its readers do: a published one, at the place, and one for leaders with the
 * permission of a leader (`resource_readable`), which an Editor does not hold.
 */
export function readsMaterial(
  actor: Actor,
  { access, publishedAt }: Pick<Resource, 'access' | 'publishedAt'>,
): boolean {
  if (publishedAt === null || materialsHome(actor) !== PLACE) return false;
  const { permissions, seasons } = plainContext(
    actor,
    access === 'leaders' ? 'teams.read' : 'portal.read',
  );
  return permissions.length > 0 || seasons.length > 0;
}

/** Whether the page is reached at the address of before by somebody who has the place. */
export function leadsOn(actor: Actor, url: URL): boolean {
  return !url.pathname.startsWith(MATERIALS_PATH) && materialsHome(actor) === PLACE;
}

/**
 * The list as the address of before asked for it: one season's materials are the place itself; the materials without a
 * season, of one kind or not published are looked for in every year.
 */
export function listFrom(url: URL, more: Readonly<Record<string, string>> = {}): string {
  const asked = url.searchParams;
  const season = asked.get('season') ?? '';
  const kind = asked.get('kind') ?? '';
  const published = asked.get('published') ?? '';
  const wide = season === UNTAGGED || kind !== '' || published !== '';
  // "Without a season" is no season for the frame, which would carry it on in every link.
  const from = new URL(url);
  if (season === UNTAGGED) from.searchParams.delete('season');
  return withQuery(MATERIALS_PATH, from, {
    ...(season === '' || season === UNTAGGED ? {} : { season }),
    ...(wide ? { all: '1' } : {}),
    ...(kind === '' ? {} : { kind }),
    ...(published === '' ? {} : { published }),
    ...more,
  });
}
