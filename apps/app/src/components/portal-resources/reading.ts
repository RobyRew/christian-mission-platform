/**
 * What the readers' two pages of Materials are drawn with (docs/slices/P1-23.md, section 4), read in one place, so that
 * the address of the place and whatever else draws the same page read the same. Read under the reader's contexts
 * (./load.ts). A failure is logged by its name and code and answered 500 with the sentence of a failed read.
 */
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import type { Locale } from '@platform/i18n';
import type { PortalResource } from '@platform/resources/portal';
import type { Song } from '@platform/resources/song';
import type { AstroGlobal } from 'astro';

import { applicantRequest } from '../../applicant.ts';
import { opensPanel } from '../../portal/nav.ts';
import { failure } from '../staff/refusal.ts';
import { loadResource, loadResources, type ResourcesPage } from './load.ts';

type Asked = Pick<AstroGlobal, 'locals' | 'url' | 'cookies' | 'request' | 'response' | 'params'>;

interface Reading {
  actor: Actor;
  locale: Locale;
  /** The status the page is answered with. */
  status: number;
}

export interface ListReading extends Reading {
  /** Left out when it could not be read. */
  page: ResourcesPage | undefined;
}

export interface OneReading extends Reading {
  /** `null` when the reader opens none of that address; left out when it could not be read. */
  found: { resource: PortalResource; song: Song | null } | null | undefined;
}

async function reader(astro: Asked): Promise<{ actor: Actor; locale: Locale }> {
  const { locale } = await applicantRequest(astro);
  const { actor } = astro.locals.access;
  if (actor === undefined) throw new Error('The materials were reached without an actor');
  return { actor, locale };
}

/**
 * Where a reader's page stands in the menu: at the person's own page for whoever has no part in the office, for whom the
 * place is that page, and at its own address for everybody else.
 */
export function readersPlace(actor: Actor, own: string): string | undefined {
  return opensPanel(actor) ? undefined : own;
}

/** The materials of the season the address names, or of the reader's first that is not archived. */
export async function readList(astro: Asked): Promise<ListReading> {
  const who = await reader(astro);
  try {
    const page = await loadResources(
      astro.locals.services().pool,
      who.actor,
      astro.url.searchParams.get('season'),
    );
    return { ...who, page, status: 200 };
  } catch (error) {
    failure(error, 'portal resources failed', {
      requestId: astro.locals.requestId,
      page: 'portal.resources',
    });
    return { ...who, page: undefined, status: 500 };
  }
}

/** The one material the address names. */
export async function readOne(astro: Asked): Promise<OneReading> {
  const who = await reader(astro);
  const id = normalId(astro.params['resource'] ?? '');
  if (id === undefined) return { ...who, found: null, status: 404 };
  try {
    const found = await loadResource(astro.locals.services().pool, who.actor, id);
    return { ...who, found, status: found === null ? 404 : 200 };
  } catch (error) {
    failure(error, 'portal resource failed', {
      requestId: astro.locals.requestId,
      page: 'portal.resource',
    });
    return { ...who, found: undefined, status: 500 };
  }
}
