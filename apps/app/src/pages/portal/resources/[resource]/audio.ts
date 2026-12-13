/**
 * A song's recording, for the portal (docs/slices/P2-05.md, choice 5): `GET`, under `portal.read` in any
 * place. It answers the audio of a song a context of the reader opens, from the private store, whole or by
 * the range the browser asks for (Safari plays audio only so). A resource the reader may not open, a song
 * without a recording ready, or a file missing from the store is 404 without a body. `?v=` names the asset
 * for the service worker and is not read.
 *
 * The song is read under the reader's contexts, each a transaction that ends before the bytes are sent. A
 * failure is logged by its name and code under the route's pattern and answered 500 without a body.
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { cleanName } from '@platform/media/upload';

import { loadResource } from '../../../../components/portal-resources/load.ts';
import { bare, fileAnswer } from '../../../../components/portal-resources/serve.ts';
import { failureFields } from '../../../../database.ts';
import { appStores } from '../../../../stores.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/portal/resources/[resource]/audio';

const log = createLogger({ service: 'app' });

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined)
    throw new Error('The audio route of the portal was reached without an actor');
  const id = normalId(context.params['resource'] ?? '');
  if (id === undefined) return bare(404);
  try {
    const found = await loadResource(context.locals.services().pool, actor, id);
    const audio = found?.song?.audio ?? null;
    if (found === null || audio?.state !== 'ready') return bare(404);
    const extension = audio.contentType === 'audio/mp4' ? 'm4a' : 'mp3';
    const name = cleanName(found.resource.title.en) ?? 'song';
    return await fileAnswer({
      store: appStores().private,
      asset: { id: audio.asset, contentType: audio.contentType },
      name: `${name}.${extension}`,
      request: context.request,
      audio: true,
    });
  } catch (error) {
    log.error('portal resource audio failed', {
      route: ROUTE,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}) satisfies APIRoute;
