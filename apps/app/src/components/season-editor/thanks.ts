/** The thank-you of a season as its section reads it (docs/slices/P4-01.md; ./ThanksScreen.astro). */
import type { Actor } from '@platform/core/access/authorize';
import type { ThanksTab } from '@platform/season/thanks/thanks';
import type { AstroGlobal } from 'astro';

import type { PanelFrame } from '../../panel/season.ts';
import { loadThanksTab } from '../thanks/load.ts';
import { type Refusal, refusalOf } from '../thanks/refusal.ts';

import { readHead, type SectionHead } from './office.ts';

export interface ThanksRead extends SectionHead {
  page: ThanksTab | undefined;
  refusal: Refusal | undefined;
  status: number;
}

const PAGE = 'thanks';

/** Reads the section, after a post that was `refused` or none. A season that is not there is 404. */
export async function readThanks(
  page: Pick<AstroGlobal, 'locals'>,
  actor: Actor,
  { season, frame }: { season: string; frame: PanelFrame },
  refused?: Refusal,
): Promise<ThanksRead> {
  const read: ThanksRead = {
    ...(await readHead(page, actor, { season, frame, page: PAGE })),
    page: undefined,
    refusal: refused,
    status: refused?.status ?? 200,
  };
  if (refused?.kind === 'failed') return read;
  const { locals } = page;
  try {
    return { ...read, page: await loadThanksTab(locals.services().pool, actor, season) };
  } catch (error) {
    const refusal = refusalOf(error, { requestId: locals.requestId, page: PAGE });
    return refusal.kind === 'refused' && refusal.code === 'not_found'
      ? { ...read, status: 404 }
      : { ...read, refusal, status: refusal.status };
  }
}
