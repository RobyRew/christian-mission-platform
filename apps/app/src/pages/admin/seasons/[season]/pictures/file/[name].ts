/**
 * A drawn picture of a season in the panel, whose policy loads images of its own origin alone (docs/slices/P1-21.md,
 * "The staff's part"): `GET`, under `seasons.manage` for the season of the address, the JPEG of the public store when
 * a visitor may see it as this season's at this moment; 404 for any other name. It is public already, so the read is
 * not recorded; the panel's copy is not kept by a browser, so that a photograph withdrawn is not shown again.
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { pictureFileHeaders } from '@platform/media/serve';
import { isSeasonPicture } from '@platform/season/pictures/photos';

import { bare } from '../../../../../../components/showcase/pictures.ts';
import { failureFields } from '../../../../../../database.ts';
import { asStaff } from '../../../../../../staff.ts';
import { appStores } from '../../../../../../stores.ts';

export const prerender = false;

const ROUTE = '/admin/seasons/[season]/pictures/file/[name]';

const log = createLogger({ service: 'app' });

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The picture route was reached without an actor');
  const season = normalId(context.params['season'] ?? '');
  const name = context.params['name'] ?? '';
  if (season === undefined) return bare(404);
  try {
    const { pool } = context.locals.services();
    const shown = await asStaff(pool, actor, 'seasons.manage', (client) =>
      isSeasonPicture(client, season, name),
    );
    const file = shown ? await appStores().public.get(name) : null;
    if (file === null) return bare(404);
    return new Response(file.body, {
      status: 200,
      headers: {
        ...pictureFileHeaders(),
        'Cache-Control': 'private, no-store',
        'Content-Length': String(file.size),
      },
    });
  } catch (error) {
    log.error('season picture failed', {
      route: ROUTE,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}) satisfies APIRoute;
