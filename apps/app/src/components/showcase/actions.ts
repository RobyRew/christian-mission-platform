/**
 * The posts of the pages of testimonials and the gallery (docs/slices/P2-09.md), each a form with `action`.
 * A write of rows alone runs in one transaction under the route's permission (`asStaff`); one that moves a
 * picture between the stores runs on one connection outside a transaction, with the context of that
 * permission (`staffContext`), since `@platform/media` opens its own. Each gives the word of the line
 * `?done=` shows after it. A post that names no action of its page is `UnknownAction` (400).
 */
import type { Actor } from '@platform/core/access/authorize';
import { sendOwn } from '@platform/showcase/own';
import { saveGalleryItem } from '@platform/showcase/gallery';
import {
  readConsent,
  readGallery,
  readOwn,
  readTestimonial,
  readVersion,
} from '@platform/showcase/input';
import {
  deleteGalleryItem,
  deleteTestimonial,
  publishGalleryItem,
  publishTestimonial,
  setOwnPhoto,
  setTestimonialPhoto,
  unpublishGalleryItem,
  unpublishTestimonial,
  withdrawOwn,
} from '@platform/showcase/pictures';
import {
  addTestimonial,
  recordConsent,
  saveTestimonial,
  setDecision,
  testimonialId,
} from '@platform/showcase/testimonials';
import type pg from 'pg';

import { asStaff, staffContext } from '../../staff.ts';
import { appStores } from '../../stores.ts';
import { onConnection } from '../../upload.ts';
import { UnknownAction } from '../staff/form.ts';

import { CONTENT, MODERATE, SUBMIT } from './load.ts';

function reader(form: URLSearchParams): (field: string) => unknown {
  return (field) => form.get(field);
}

/** The post of the new testimonial's page: adds it, with a consent when one is given, and gives its id. */
export async function performNewTestimonial(
  pool: pg.Pool,
  actor: Actor,
  form: URLSearchParams,
): Promise<{ done: string; id: string }> {
  if (form.get('action') !== 'testimonial.add') throw new UnknownAction();
  const values = readTestimonial(reader(form));
  const given = form.get('givenBy') ?? '';
  const consent = given === '' ? null : readConsent(reader(form));
  const id = await asStaff(pool, actor, MODERATE, (client) =>
    addTestimonial(client, values, consent),
  );
  return { done: 'testimonial.add', id };
}

/**
 * A post of a testimonial's page: save, record a consent, publish, take back, decline, look again, delete,
 * or remove the portrait, each against the version read.
 */
export async function performTestimonialAction(
  pool: pg.Pool,
  actor: Actor,
  id: string,
  form: URLSearchParams,
): Promise<string> {
  const action = form.get('action');
  const expected = readVersion(form.get('expected'));
  const outside = { stores: appStores(), context: staffContext(actor, MODERATE), id, expected };
  switch (action) {
    case 'testimonial.save': {
      const values = readTestimonial(reader(form));
      await asStaff(pool, actor, MODERATE, (client) =>
        saveTestimonial(client, { id: testimonialId(id), expected, values }),
      );
      return action;
    }
    case 'testimonial.consent': {
      const consent = readConsent(reader(form));
      await asStaff(pool, actor, MODERATE, (client) =>
        recordConsent(client, { id: testimonialId(id), expected, consent }),
      );
      return action;
    }
    case 'testimonial.decline':
    case 'testimonial.reopen':
      await asStaff(pool, actor, MODERATE, (client) =>
        setDecision(client, {
          id: testimonialId(id),
          expected,
          to: action === 'testimonial.decline' ? 'declined' : 'pending',
        }),
      );
      return action;
    case 'testimonial.publish':
      await onConnection(pool, (client) => publishTestimonial({ ...outside, client }));
      return action;
    case 'testimonial.unpublish':
      await onConnection(pool, (client) => unpublishTestimonial({ ...outside, client }));
      return action;
    case 'testimonial.delete':
      await onConnection(pool, (client) => deleteTestimonial({ ...outside, client }));
      return action;
    case 'photo.remove':
      await onConnection(pool, (client) =>
        setTestimonialPhoto({ ...outside, client, asset: null }),
      );
      return action;
    default:
      throw new UnknownAction();
  }
}

/** A post of a picture's page: save its words, publish, withdraw or delete it. */
export async function performGalleryAction(
  pool: pg.Pool,
  actor: Actor,
  id: string,
  form: URLSearchParams,
): Promise<string> {
  const action = form.get('action');
  const expected = readVersion(form.get('expected'));
  const outside = { stores: appStores(), context: staffContext(actor, CONTENT), id, expected };
  switch (action) {
    case 'gallery.save': {
      const values = readGallery(reader(form));
      await asStaff(pool, actor, CONTENT, (client) =>
        saveGalleryItem(client, { id, expected, values }),
      );
      return action;
    }
    case 'gallery.publish':
      await onConnection(pool, (client) => publishGalleryItem({ ...outside, client }));
      return action;
    case 'gallery.unpublish':
      await onConnection(pool, (client) => unpublishGalleryItem({ ...outside, client }));
      return action;
    case 'gallery.delete':
      await onConnection(pool, (client) => deleteGalleryItem({ ...outside, client }));
      return action;
    default:
      throw new UnknownAction();
  }
}

/**
 * A post of a participant's page of a season: send or change their testimonial (`expected` empty for the
 * first send), withdraw it, or remove their portrait.
 */
export async function performOwn(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  form: URLSearchParams,
): Promise<string> {
  const action = form.get('action');
  const version = form.get('expected') ?? '';
  switch (action) {
    case 'own.send': {
      const values = readOwn(reader(form));
      const expected = version === '' ? null : readVersion(version);
      await asStaff(pool, actor, SUBMIT, (client) =>
        sendOwn(client, { person: actor.person, season, expected, values }),
      );
      return action;
    }
    case 'own.withdraw': {
      const expected = readVersion(version);
      await onConnection(pool, (client) =>
        withdrawOwn({
          client,
          stores: appStores(),
          context: staffContext(actor, SUBMIT),
          season,
          expected,
        }),
      );
      return action;
    }
    case 'photo.remove': {
      const expected = readVersion(version);
      await onConnection(pool, (client) =>
        setOwnPhoto({
          client,
          stores: appStores(),
          context: staffContext(actor, SUBMIT),
          season,
          expected,
          asset: null,
        }),
      );
      return action;
    }
    default:
      throw new UnknownAction();
  }
}
