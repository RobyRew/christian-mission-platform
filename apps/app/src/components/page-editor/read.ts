/**
 * The reading every page that draws the editor begins with (docs/slices/P1-04.md, ruling 32): the place Website for the
 * page that is open, or what is answered in its place, with the status of either.
 */
import { isPageKey } from '@platform/content/store';
import type { PageKey } from '@platform/content/blocks';
import type { AstroGlobal } from 'astro';

import { staffRequest } from '../../staff.ts';

import { loadWebsite, type Website } from './load.ts';
import type { Answer } from './post.ts';
import { type Refusal, refusalOf } from './refusal.ts';
import { viewOf } from './view.ts';

/** The page an address names, when it names one. */
export function keyOf(astro: AstroGlobal): PageKey | undefined {
  const raw = astro.params['key'];
  return isPageKey(raw) ? raw : undefined;
}

export async function readWebsite(
  astro: AstroGlobal,
  key: PageKey | undefined,
  options: { answer?: Answer; list?: boolean } = {},
): Promise<{ site: Website } | { site: undefined; refusal: Refusal }> {
  const { answer, list = false } = options;
  const gone = { site: undefined, refusal: { kind: 'not_found', status: 404 } } as const;
  if (key === undefined) {
    astro.response.status = gone.refusal.status;
    return gone;
  }
  const { actor } = staffRequest(astro);
  const { locals, url } = astro;
  const view = viewOf(url);
  const publishes = (answer?.asked?.action ?? view.shows) === 'publish';
  try {
    const site = await loadWebsite(locals.services().pool, actor, {
      key,
      view: list ? { ...view, part: undefined, shows: undefined } : view,
      asset: url.searchParams.get('asset'),
      asksToPublish: publishes && !list,
    });
    // A question is no refusal: it is drawn as the page is.
    astro.response.status = answer?.refusal?.status ?? 200;
    return { site };
  } catch (error) {
    const refusal = refusalOf(error, { requestId: locals.requestId, page: 'content.website' });
    astro.response.status = refusal.status;
    return { site: undefined, refusal };
  }
}
