/**
 * What the pages of testimonials and the gallery read (docs/slices/P2-09.md), each in one transaction under
 * the context of the permission its route was guarded by: `testimonials.moderate` for the panel's
 * testimonials, `content.manage` for the gallery, `testimonials.submit` for a participant's own pages. The
 * rules are `@platform/showcase/*`; this module joins them to what a page draws and decides no access.
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { ORGANISATION } from '@platform/core/access/scopes';
import {
  type GalleryItem,
  type GalleryView,
  gallerySeasons,
  getGalleryItem,
  listGallery,
} from '@platform/showcase/gallery';
import { type OwnPage, type OwnSeason, ownSeasons, readOwn } from '@platform/showcase/own';
import type { Status } from '@platform/showcase/input';
import {
  countTestimonials,
  getTestimonial,
  listTestimonials,
  moderationSeasons,
  type SeasonChoice,
  type Testimonial,
  testimonialId,
} from '@platform/showcase/testimonials';
import { galleryId } from '@platform/showcase/gallery';
import type { AstroGlobal } from 'astro';
import type pg from 'pg';

import { type ApplicantRequest, applicantRequest } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';

export const MODERATE = 'testimonials.moderate';
export const SUBMIT = 'testimonials.submit';
export const CONTENT = 'content.manage';

/** Whether the actor may record a guardian's consent: `applications.record_consent` held plainly. */
export function recordsGuardian(actor: Actor): boolean {
  return isPlain(authorize(actor, 'applications.record_consent', ORGANISATION));
}

/** The list of the panel: the testimonials of one state and how many each state holds. */
export interface TestimonialList {
  status: Status;
  counts: Record<Status, number>;
  rows: Testimonial[];
}

export function loadTestimonials(
  pool: pg.Pool,
  actor: Actor,
  status: Status,
): Promise<TestimonialList> {
  return asStaff(pool, actor, MODERATE, async (client) => ({
    status,
    counts: await countTestimonials(client),
    rows: await listTestimonials(client, status),
  }));
}

/** One testimonial and the seasons it may name. */
export interface TestimonialPage {
  testimonial: Testimonial;
  seasons: SeasonChoice[];
}

export function loadTestimonial(pool: pg.Pool, actor: Actor, id: string): Promise<TestimonialPage> {
  const testimonial = testimonialId(id);
  return asStaff(pool, actor, MODERATE, async (client) => ({
    testimonial: await getTestimonial(client, testimonial),
    seasons: await moderationSeasons(client),
  }));
}

export function loadModerationSeasons(pool: pg.Pool, actor: Actor): Promise<SeasonChoice[]> {
  return asStaff(pool, actor, MODERATE, moderationSeasons);
}

/** The gallery of the panel: the pictures of a view. */
export function loadGallery(
  pool: pg.Pool,
  actor: Actor,
  view: GalleryView,
): Promise<GalleryItem[]> {
  return asStaff(pool, actor, CONTENT, (client) => listGallery(client, view));
}

/** One picture and the seasons it may name. */
export interface GalleryPage {
  item: GalleryItem;
  seasons: SeasonChoice[];
}

export function loadGalleryItem(pool: pg.Pool, actor: Actor, id: string): Promise<GalleryPage> {
  const item = galleryId(id);
  return asStaff(pool, actor, CONTENT, async (client) => ({
    item: await getGalleryItem(client, item),
    seasons: await gallerySeasons(client),
  }));
}

/** What a participant's page of testimonials knows of its request: the applicant's request and the actor. */
export interface OwnRequest extends ApplicantRequest {
  actor: Actor;
}

/**
 * The request of a portal page guarded by `testimonials.submit`, which the guard passed with an actor; a page
 * reached without one is a fault of the manifest, and is thrown as one.
 */
export async function ownRequest(
  astro: Pick<AstroGlobal, 'locals' | 'url' | 'cookies' | 'request' | 'response'>,
): Promise<OwnRequest> {
  const request = await applicantRequest(astro);
  const { actor } = astro.locals.access;
  if (actor === undefined) throw new Error('A page of testimonials was reached without an actor');
  return { ...request, actor };
}

/** The seasons a participant may write of, each with the state of what they sent. */
export function loadOwnSeasons(pool: pg.Pool, actor: Actor): Promise<OwnSeason[]> {
  return asStaff(pool, actor, SUBMIT, ownSeasons);
}

/** A participant's page of one season. */
export function loadOwn(pool: pg.Pool, actor: Actor, season: string): Promise<OwnPage> {
  return asStaff(pool, actor, SUBMIT, (client) => readOwn(client, season));
}
