/**
 * What the testimonials draw (docs/slices/P2-09.md; docs/slices/P1-22.md, 3.8; docs/slices/P1-23.md, section 4), read
 * for each of their addresses: `/website/testimonials`, `/website/testimonials/<id>`, and the addresses under
 * `/admin/testimonials` their forms post to, where a refused one is drawn again. One reading for a drawing, in one
 * transaction under `testimonials.moderate`, whose reach the database keeps: the open testimonial, the list of its
 * state beside it (or what waits, for one opened from Today), and how many each state holds.
 */
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import { isStatus, type Status } from '@platform/showcase/input';
import {
  countTestimonials,
  getTestimonial,
  listTestimonials,
  moderationSeasons,
  nextWaiting,
  type SeasonChoice,
  standingOf,
  type Testimonial,
  testimonialId,
} from '@platform/showcase/testimonials';
import type { Locale } from '@platform/i18n';
import type pg from 'pg';

import { placeOf } from '../../panel/nav.ts';
import { asStaff } from '../../staff.ts';
import { besideToday, type TodayBeside } from '../inbox/beside.ts';
import type { Values } from '../staff/form.ts';
import { withQuery } from '../staff/paths.ts';
import { FROM, FROM_TODAY, isFromToday } from '../today/from.ts';
import { MODERATE } from './load.ts';
import { TESTIMONIAL_PLACE, testimonialPath, TESTIMONIALS_PATH } from './paths.ts';
import { type Refusal, refusalOf } from './refusal.ts';

export interface Told {
  /** The state of the list: the one the address names, or that of the open testimonial. */
  status: Status;
  counts: Record<Status, number>;
  /** Empty for one opened from Today, which stands beside what waits there. */
  rows: Testimonial[];
  open: Testimonial | undefined;
  /** The seasons a testimonial may name, read where a form asks for one. */
  seasons: SeasonChoice[];
  /** The one that was decided a moment ago, as it stands now: its way back posts that version. */
  decided: { id: string; status: Status; version: number } | undefined;
  today: TodayBeside | undefined;
}

/** What was read; `missing` for an id that names no testimonial of the reach, `refusal` when it could not be read. */
export type ToldRead =
  | { told: Told; missing: false; refusal?: undefined }
  | { told?: undefined; missing: boolean; refusal?: Refusal | undefined };

/** What a post of these pages left to draw: a refusal with what was typed, or the question before a deletion. */
export interface ToldPost {
  refusal?: Refusal | undefined;
  action?: string | undefined;
  values?: Values | undefined;
  asked?: 'testimonial.delete' | undefined;
}

/**
 * What keeps a testimonial that waits off the site, the first that has to be put right: a changed word, a changed name
 * or another portrait takes the consent with it, so the consent is asked for after them.
 */
export type Lack = 'names' | 'english' | 'season' | 'failed' | 'consent' | 'preparing';

export function lackOf(testimonial: Testimonial): Lack | undefined {
  if (testimonial.namesPlace) return 'names';
  if (testimonial.quote.en === undefined) return 'english';
  if (testimonial.season?.state === 'draft') return 'season';
  if (testimonial.photo?.state === 'failed') return 'failed';
  if (testimonial.consent === null) return 'consent';
  return testimonial.photo === null || testimonial.photo.state === 'ready'
    ? undefined
    : 'preparing';
}

/** What the links and the forms of a testimonial keep of its address: that it was opened from Today. */
export const keptOf = (url: URL): Readonly<Record<string, string>> =>
  isFromToday(url) ? { [FROM]: FROM_TODAY } : {};

export async function readTold(
  locals: App.Locals,
  actor: Actor,
  id: string | undefined,
  { url, locale, page }: { url: URL; locale: Locale; page: string },
): Promise<ToldRead> {
  const { pool } = locals.services();
  const asked = url.searchParams.get('status');
  const was = normalId(url.searchParams.get('was') ?? '');
  const beside = id !== undefined && isFromToday(url);
  try {
    const read = await asStaff(pool, actor, MODERATE, async (client) => {
      const open = id === undefined ? undefined : await getTestimonial(client, testimonialId(id));
      const status: Status = open?.status ?? (isStatus(asked) ? asked : 'pending');
      const standing = was === undefined ? null : await standingOf(client, was);
      return {
        open,
        status,
        counts: await countTestimonials(client),
        rows: beside ? [] : await listTestimonials(client, status),
        seasons: await moderationSeasons(client),
        decided: was === undefined || standing === null ? undefined : { id: was, ...standing },
      };
    });
    return {
      missing: false,
      told: {
        ...read,
        today: beside
          ? await besideToday(
              locals,
              actor,
              id,
              { url, locale },
              placeOf(TESTIMONIAL_PLACE, testimonialPath(id), { testimonial: id }),
            )
          : undefined,
      },
    };
  } catch (error) {
    const refusal = refusalOf(error, { requestId: locals.requestId, page });
    if (refusal.kind === 'refused' && refusal.code === 'not_found') return { missing: true };
    return { missing: false, refusal };
  }
}

/** The status a drawing answers with. */
export function statusOf(read: ToldRead, post: ToldPost = {}): number {
  if (read.missing) return 404;
  return (read.refusal ?? post.refusal)?.status ?? 200;
}

/**
 * Where a post leads once it is done. After "Publish" and "Decline" the next one that waits opens, and the list when
 * none does, each with the line that says what was done and takes it back; after a deletion the list; after anything
 * else the same testimonial.
 */
export async function afterPost(
  pool: pg.Pool,
  actor: Actor,
  url: URL,
  { id, done }: { id: string; done: string },
): Promise<string> {
  if (done === 'testimonial.delete') return withQuery(TESTIMONIALS_PATH, url, { done });
  if (done !== 'testimonial.publish' && done !== 'testimonial.decline') {
    return withQuery(testimonialPath(id), url, { ...keptOf(url), done });
  }
  const next = await asStaff(pool, actor, MODERATE, (client) => nextWaiting(client, id));
  return next === null
    ? withQuery(TESTIMONIALS_PATH, url, { done, was: id })
    : withQuery(testimonialPath(next), url, { ...keptOf(url), done, was: id });
}
