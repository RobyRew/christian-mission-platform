/**
 * The private view of the file of a question (docs/slices/P1-12.md, ruling 48): `GET`, for the person whose
 * application names it and nobody else. The file comes from the private store as it was uploaded, with
 * `privateFileHeaders` (an attachment under the name it was uploaded with, never kept by a cache, under a
 * policy that runs nothing). Any other asset, another person's among them, and a file missing from the store,
 * is 404 without a body, with nothing said of which.
 *
 * The row is read, and its reading recorded, in one transaction in the person's own context; the file is read
 * after it ends, so that no connection is held while the bytes are sent. A session without a verified address
 * is sent to the season's page, as a post is (ruling 40).
 *
 * A failure is logged by its name and code under the route's pattern and answers 503 with a sentence.
 */
import type { APIRoute } from 'astro';
import { createLogger } from '@platform/core/log';
import { LANGUAGE_COOKIE, resolveLocale } from '@platform/i18n';
import { isAssetId, originalKey } from '@platform/media/assets';
import { privateFileHeaders } from '@platform/media/serve';

import { asOwn } from '../../../../applicant.ts';
import { filePage } from '../../../../components/apply-file/answer.ts';
import { seasonPath, stepPath } from '../../../../components/apply-file/notice.ts';
import { ownFile } from '../../../../components/apply-file/store.ts';
import { seasonBySlug } from '../../../../components/apply/season.ts';
import { failureFields } from '../../../../database.ts';
import { seeOther } from '../../../../staff.ts';
import { appStores } from '../../../../stores.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/apply/[season]/file/[asset]';

const log = createLogger({ service: 'app' });

function notFound(): Response {
  return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async (context) => {
  const { session, person } = context.locals.access;
  if (session === undefined)
    throw new Error('The file of a question was reached without a session');
  const given = context.params['asset'] ?? '';
  if (!isAssetId(given)) return notFound();

  try {
    const { pool } = context.locals.services();
    const season = await seasonBySlug(pool, context.params['season']);
    if (season === null) return notFound();
    if (session.verifiedEmail === undefined) return seeOther(seasonPath(season.slug, context.url));
    if (person === undefined) return notFound();
    const asset = await asOwn(pool, person, (client) =>
      ownFile(client, { person, season: season.id, asset: given.toLowerCase() }),
    );
    if (asset === null) return notFound();

    const file = await appStores().private.get(originalKey(asset.id));
    if (file === null) return notFound();
    return new Response(file.body, {
      status: 200,
      headers: { ...privateFileHeaders(asset), 'Content-Length': String(file.size) },
    });
  } catch (error) {
    log.error('apply file view failed', {
      route: ROUTE,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    // The person's own language is a read of the database, which may be what failed.
    const locale = resolveLocale({
      parameter: context.url.searchParams.get('lang'),
      cookie: context.cookies.get(LANGUAGE_COOKIE)?.value,
      acceptLanguage: context.request.headers.get('accept-language'),
    });
    return filePage(
      context.locals.settings,
      locale,
      503,
      stepPath(encodeURIComponent(context.params['season'] ?? ''), context.url),
    );
  }
}) satisfies APIRoute;
