/**
 * A participant's own portrait (docs/slices/P2-09.md; POR-08), under `testimonials.submit` for the season the
 * address names: `GET` answers one private copy of the portrait of their testimonial of that season, 404
 * when there is none; `POST` takes a new one (multipart/form-data, the file in `file`, the version read in
 * `expected` and the consent ticked in `consent`), which replaces the one before while the testimonial waits,
 * the consent given again with it. A failure that is no refusal is logged by its name and code.
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { getAsset } from '@platform/media/assets';
import { ShowcaseError } from '@platform/showcase/errors';
import { readVersion } from '@platform/showcase/input';
import { ownPhoto, ownVersion } from '@platform/showcase/own';
import { setOwnPhoto } from '@platform/showcase/pictures';

import { SUBMIT } from '../../../../components/showcase/load.ts';
import { ownTestimonialPath } from '../../../../components/showcase/paths.ts';
import { bare, privateImage, takePicture } from '../../../../components/showcase/pictures.ts';
import { failureFields } from '../../../../database.ts';
import { asStaff, staffContext } from '../../../../staff.ts';
import { appStores } from '../../../../stores.ts';

export const prerender = false;

const ROUTE = '/portal/testimonials/[season]/photo';

const log = createLogger({ service: 'app' });

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The portrait route was reached without an actor');
  const season = normalId(context.params['season'] ?? '');
  if (season === undefined) return bare(404);
  try {
    const asset = await asStaff(context.locals.services().pool, actor, SUBMIT, async (client) => {
      const photo = await ownPhoto(client, season);
      return photo === null ? null : getAsset(client, photo);
    });
    return await privateImage(asset);
  } catch (error) {
    log.error('own portrait failed', {
      route: ROUTE,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}) satisfies APIRoute;

export const POST = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The portrait route was reached without an actor');
  const season = normalId(context.params['season'] ?? '');
  if (season === undefined) return bare(404);
  const pool = context.locals.services().pool;
  return takePicture({
    context,
    actor,
    route: ROUTE,
    page: ownTestimonialPath(season),
    done: 'photo.set',
    check: async (form) => {
      if (form.get('consent') !== 'yes') throw new ShowcaseError('invalid', ['consent']);
      const expected = readVersion(form.get('expected'));
      const version = await asStaff(pool, actor, SUBMIT, (client) => ownVersion(client, season));
      if (version !== expected) throw new ShowcaseError('stale');
    },
    attach: async (client, asset, form) => {
      await setOwnPhoto({
        client,
        stores: appStores(),
        context: staffContext(actor, SUBMIT),
        season,
        expected: readVersion(form.get('expected')),
        asset,
      });
    },
  });
}) satisfies APIRoute;
