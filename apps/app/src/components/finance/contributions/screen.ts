/**
 * What the pages of the contributions hand to their screen (Screen.astro): the season in the frame and its
 * contributions. The view and the address of the posts, which draws it again when it refuses, read it alike.
 */
import type { Actor } from '@platform/core/access/authorize';

import { placeOf } from '../../../panel/nav.ts';
import { type FrameSeason, panelFrame } from '../../../panel/season.ts';
import { failure } from '../../staff/refusal.ts';
import { type ContributionsRead, readContributions } from './load.ts';
import { CONTRIBUTIONS_PATH } from './paths.ts';

export interface ScreenRead {
  /** None before there is a season. */
  season: FrameSeason | undefined;
  /** The address has to name the season. */
  carried: boolean;
  /** None without a season, and when it could not be read. */
  read: ContributionsRead | undefined;
  failed: boolean;
}

/** The season the frame draws at the place of the contributions, whichever of their addresses is asked. */
export async function seasonOf(
  locals: App.Locals,
  actor: Actor,
  url: URL,
): Promise<Pick<ScreenRead, 'season' | 'carried'>> {
  const place = placeOf(CONTRIBUTIONS_PATH, CONTRIBUTIONS_PATH, {});
  const { season, carried } = await panelFrame(locals, actor, place, url);
  return { season, carried };
}

export async function readScreen(locals: App.Locals, actor: Actor, url: URL): Promise<ScreenRead> {
  const { season, carried } = await seasonOf(locals, actor, url);
  if (season === undefined) return { season, carried, read: undefined, failed: false };
  try {
    const read = await readContributions(locals.services().pool, actor, season.id);
    return { season, carried, read, failed: false };
  } catch (error) {
    failure(error, 'contributions not read', {
      requestId: locals.requestId,
      page: 'contributions',
    });
    return { season, carried, read: undefined, failed: true };
  }
}
