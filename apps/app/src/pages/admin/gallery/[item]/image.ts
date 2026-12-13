/**
 * The private copy of a picture of the gallery (docs/slices/P2-09.md): `GET`, under `content.manage` for the
 * organisation, one WebP copy of the item's picture from the private store, for the panel's list and the
 * item's page; 404 for an id out of form, no such item, or no copy yet. A failure that is no refusal is
 * logged by its name and code under the route's pattern and answered 500 without a body.
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { getAsset } from '@platform/media/assets';
import { galleryAsset } from '@platform/showcase/gallery';

import { CONTENT } from '../../../../components/showcase/load.ts';
import { bare, privateImage } from '../../../../components/showcase/pictures.ts';
import { failureFields } from '../../../../database.ts';
import { asStaff } from '../../../../staff.ts';

export const prerender = false;

const ROUTE = '/admin/gallery/[item]/image';

const log = createLogger({ service: 'app' });

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The gallery image route was reached without an actor');
  const id = normalId(context.params['item'] ?? '');
  if (id === undefined) return bare(404);
  try {
    const asset = await asStaff(context.locals.services().pool, actor, CONTENT, async (client) => {
      const found = await galleryAsset(client, id);
      return found === null ? null : getAsset(client, found);
    });
    return await privateImage(asset);
  } catch (error) {
    log.error('gallery image failed', {
      route: ROUTE,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}) satisfies APIRoute;
