/**
 * What the office's page of one material reads (docs/slices/P1-08.md, part 2, ruling 20; docs/slices/P2-05.md), inside one
 * transaction under `content.manage`: the material, the seasons it may belong to, and a song's words, recording and video.
 */
import { siteDateLocale } from '@platform/content/dates';
import type { Actor } from '@platform/core/access/authorize';
import type { Queryable } from '@platform/db/context';
import type { Locale } from '@platform/i18n';
import type { ResourceLocale } from '@platform/resources/input';
import { getSong, type Song } from '@platform/resources/song';
import { getResource, type Resource, taggableSeasons } from '@platform/resources/store';
import type { AstroGlobal } from 'astro';

import { asStaff } from '../../staff.ts';
import type { SecretWords } from '../panel/secret-words.ts';
import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';
import { PERMISSION } from './change.ts';
import type { TaggableSeason } from './office.ts';
import { type Refusal, refusalOf } from './refusal.ts';

export interface MaterialRecord {
  resource: Resource;
  seasons: TaggableSeason[];
  /** Left out for a material of another kind, which has none. */
  song: Song | undefined;
}

const NO_SONG: Song = { audio: null, video: null, lyrics: [] };

/** The material `id`, or `null` when there is none. */
export async function loadRecord(client: Queryable, id: string): Promise<MaterialRecord | null> {
  const resource = await getResource(client, id);
  if (resource === null) return null;
  return {
    resource,
    seasons: await taggableSeasons(client),
    song: resource.kind === 'song' ? ((await getSong(client, resource.id)) ?? NO_SONG) : undefined,
  };
}

/** What a page of the material draws: the record, `null` for none, or left out when it could not be read. */
export interface RecordRead {
  record?: MaterialRecord | null;
  refusal?: Refusal;
}

/** The record for a page. `id` is left out for an address out of form; a failure is logged and drawn as a refusal. */
export async function readRecord(
  astro: Pick<AstroGlobal, 'locals'>,
  actor: Actor,
  id: string | undefined,
): Promise<RecordRead> {
  if (id === undefined) return { record: null };
  try {
    return {
      record: await asStaff(astro.locals.services().pool, actor, PERMISSION, (client) =>
        loadRecord(client, id),
      ),
    };
  } catch (error) {
    return {
      refusal: refusalOf(error, { requestId: astro.locals.requestId, page: 'resource.page' }),
    };
  }
}

/** The question a post asks before it acts. */
export type RecordQuestion =
  | { confirm: 'delete' | 'audio.remove' }
  | { confirm: 'item.remove'; locale: ResourceLocale }
  | { confirm: 'save'; secrets: SecretWords };

/** What a post left behind, when the page is drawn as its answer. */
export interface RecordPost {
  refusal?: Refusal | undefined;
  /** The fields of a post refused for one of them. */
  refused?: URLSearchParams | undefined;
  /** The texts as they were typed, while a question about them is asked, or answered with "Change it". */
  typed?: URLSearchParams | undefined;
  asked?: RecordQuestion | undefined;
}

/** The status of the page: the refusal's, or 404 for no material. */
export function statusOf(read: RecordRead, post: RecordPost = {}): number {
  if (read.record === null) return 404;
  return (read.refusal ?? post.refusal)?.status ?? 200;
}

/** The day a material was published, on the organisation's clock: "3 May 2027". */
export function dayOf(locale: Locale, at: Date): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'long',
    timeZone: DEFAULT_TIME_ZONE,
  }).format(at);
}
