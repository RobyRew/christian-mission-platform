/**
 * The panel's copy of a photograph (docs/slices/P1-21.md, "The staff's part"): `GET`, under `seasons.manage` for the
 * season of the address, one WebP copy of a photograph that is chosen for the season's pictures or may be. The read
 * is recorded in the same transaction (`seasonPhotoAsset`), since it shows people; 404, with no record, for anything
 * else. A failure that is no refusal is logged by its name and code under the route's pattern and answered 500
 * without a body.
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { getAsset } from '@platform/media/assets';
import { seasonPhotoAsset } from '@platform/season/pictures/photos';

import { bare, privateImage } from '../../../../../../components/showcase/pictures.ts';
import { failureFields } from '../../../../../../database.ts';
import { asStaff } from '../../../../../../staff.ts';

export const prerender = false;

const ROUTE = '/admin/seasons/[season]/pictures/photo/[asset]';

const log = createLogger({ service: 'app' });

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The photograph route was reached without an actor');
  const season = normalId(context.params['season'] ?? '');
  const asset = normalId(context.params['asset'] ?? '');
  if (season === undefined || asset === undefined) return bare(404);
  try {
    const { pool } = context.locals.services();
    const found = await asStaff(pool, actor, 'seasons.manage', async (client) => {
      const id = await seasonPhotoAsset(client, season, asset);
      return id === null ? null : getAsset(client, id);
    });
    return await privateImage(found);
  } catch (error) {
    log.error('season photograph failed', {
      route: ROUTE,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}) satisfies APIRoute;
