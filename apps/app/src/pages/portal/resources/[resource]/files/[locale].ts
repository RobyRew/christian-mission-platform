/**
 * The PDF of a resource in one language, for the portal (docs/slices/P2-05.md): `GET`, under `portal.read` in
 * any place. It answers the PDF of the item of that language of a resource a context of the reader opens,
 * from the private store, offered under the title and the language (`downloadName`), with
 * `privateFileHeaders`. A resource the reader may not open, a language without a PDF, or a file missing from
 * the store is 404 without a body, with nothing said of which. `?v=` names the asset for the service worker
 * and is not read.
 *
 * The resource is read under the reader's contexts, each a transaction that ends before the bytes are sent.
 * A failure is logged by its name and code under the route's pattern and answered 500 without a body.
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { isResourceLocale } from '@platform/resources/input';
import { downloadName } from '@platform/resources/listing';

import { loadResource } from '../../../../../components/portal-resources/load.ts';
import { bare, fileAnswer } from '../../../../../components/portal-resources/serve.ts';
import { failureFields } from '../../../../../database.ts';
import { appStores } from '../../../../../stores.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/portal/resources/[resource]/files/[locale]';

const log = createLogger({ service: 'app' });

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined)
    throw new Error('The file route of the portal was reached without an actor');
  const id = normalId(context.params['resource'] ?? '');
  const locale = context.params['locale'];
  if (id === undefined || !isResourceLocale(locale)) return bare(404);
  try {
    const found = await loadResource(context.locals.services().pool, actor, id);
    const item = found?.resource.items.find((held) => held.locale === locale);
    if (found === null || item?.type !== 'pdf') return bare(404);
    return await fileAnswer({
      store: appStores().private,
      asset: { id: item.asset, contentType: 'application/pdf' },
      name: downloadName(found.resource.title, locale),
      request: context.request,
      audio: false,
    });
  } catch (error) {
    log.error('portal resource file failed', {
      route: ROUTE,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}) satisfies APIRoute;
