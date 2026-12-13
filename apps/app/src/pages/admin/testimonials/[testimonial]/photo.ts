/**
 * A testimonial's portrait (docs/slices/P2-09.md), under `testimonials.moderate` held anywhere: `GET` answers
 * one private copy of it from the private store (`privateImage`) for the testimonial's page, 404 when the
 * reach holds no such testimonial or it has no portrait with a copy; `POST` takes a new one
 * (multipart/form-data, the file in `file` and the version read in `expected`), which replaces the one before
 * and clears the consent until it is recorded again. The testimonial is read at `expected` before anything
 * is stored. A failure that is no refusal is logged by its name and code under the route's pattern.
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { getAsset } from '@platform/media/assets';
import { readVersion } from '@platform/showcase/input';
import { setTestimonialPhoto } from '@platform/showcase/pictures';
import { lockTestimonial, testimonialPhoto } from '@platform/showcase/testimonials';

import { MODERATE } from '../../../../components/showcase/load.ts';
import { testimonialPath } from '../../../../components/showcase/paths.ts';
import { bare, privateImage, takePicture } from '../../../../components/showcase/pictures.ts';
import { failureFields } from '../../../../database.ts';
import { asStaff, staffContext } from '../../../../staff.ts';
import { appStores } from '../../../../stores.ts';

export const prerender = false;

const ROUTE = '/admin/testimonials/[testimonial]/photo';

const log = createLogger({ service: 'app' });

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The portrait route was reached without an actor');
  const id = normalId(context.params['testimonial'] ?? '');
  if (id === undefined) return bare(404);
  try {
    const asset = await asStaff(context.locals.services().pool, actor, MODERATE, async (client) => {
      const photo = await testimonialPhoto(client, id);
      return photo === null ? null : getAsset(client, photo);
    });
    return await privateImage(asset);
  } catch (error) {
    log.error('portrait failed', {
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
  const id = normalId(context.params['testimonial'] ?? '');
  if (id === undefined) return bare(404);
  const pool = context.locals.services().pool;
  return takePicture({
    context,
    actor,
    route: ROUTE,
    page: testimonialPath(id),
    done: 'photo.set',
    check: async (form) => {
      const expected = readVersion(form.get('expected'));
      await asStaff(pool, actor, MODERATE, async (client) => {
        await lockTestimonial(client, id, expected);
      });
    },
    attach: async (client, asset, form) => {
      await setTestimonialPhoto({
        client,
        stores: appStores(),
        context: staffContext(actor, MODERATE),
        id,
        expected: readVersion(form.get('expected')),
        asset,
      });
    },
  });
}) satisfies APIRoute;
