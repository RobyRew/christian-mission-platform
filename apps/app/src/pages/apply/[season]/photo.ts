/**
 * The picture of a season on the card of its form (docs/slices/P1-19.md, "How it looks"): `GET`, for anyone. It
 * answers the one variant the card draws (`photoOf`) of the picture of a season the public site shows; from here,
 * since a page of this service loads pictures from its own origin alone. Any other address, a season in draft
 * among them, is 404 without a body, and so is an archived season: archiving takes its picture off the site and
 * leaves the season naming it (docs/hardening.md, review H7, files).
 *
 * A failure is logged by its name and code under the route's pattern and answered 500 without a body.
 */
import { createLogger } from '@platform/core/log';
import { variantKey } from '@platform/media/assets';
import type { APIRoute } from 'astro';

import { photoOf } from '../../../components/apply/load.ts';
import { seasonBySlug } from '../../../components/apply/season.ts';
import { failureFields } from '../../../database.ts';
import { appStores } from '../../../stores.ts';

export const prerender = false;

const log = createLogger({ service: 'app' }).child({ route: '/apply/[season]/photo' });

/** How long a browser keeps the picture before it asks again, in seconds: a season may take another one. */
const KEPT_SECONDS = 3600;

function bare(status: 404 | 500): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async ({ locals, params }) => {
  try {
    const { pool } = locals.services();
    const season = await seasonBySlug(pool, params['season']);
    if (season === null || season.state === 'archived') return bare(404);
    const { rows } = await pool.query<{ asset: string | null }>(
      `select hero_asset_id::text as asset from season where id = $1`,
      [season.id],
    );
    const asset = rows[0]?.asset ?? null;
    const photo = asset === null ? undefined : await photoOf(pool, asset);
    if (photo === undefined) return bare(404);
    const file = await appStores().private.get(variantKey(photo.id, photo.width, 'webp'));
    if (file === null) return bare(404);
    return new Response(file.body, {
      status: 200,
      headers: {
        'Content-Type': 'image/webp',
        'Content-Length': String(file.size),
        'Cache-Control': `private, max-age=${String(KEPT_SECONDS)}`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    log.error('season photo failed', { requestId: locals.requestId, ...failureFields(error) });
    return bare(500);
  }
}) satisfies APIRoute;
