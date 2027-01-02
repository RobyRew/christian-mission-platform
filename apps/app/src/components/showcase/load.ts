/**
 * The permissions of the testimonials and of the pictures (docs/slices/P2-09.md), and what a participant's own pages
 * read, in one transaction under `testimonials.submit`. The rules are `@platform/showcase/*`; this module joins them
 * to what a page draws and decides no access. What the office reads is in ./told.ts and ./library.ts.
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { ORGANISATION } from '@platform/core/access/scopes';
import { type OwnPage, type OwnSeason, ownSeasons, readOwn } from '@platform/showcase/own';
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
