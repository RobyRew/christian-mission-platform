/**
 * The request of the page of the server (docs/slices/P1-23.md, sections 4 and 5): read at `/settings/server`, posted at
 * the addresses its two halves had, `/admin/system` and `/admin/chat`. Whichever address drew it, the page is the same,
 * so what a refused post or a search of the chat draws has the whole of it.
 */
import type { AstroGlobal } from 'astro';

import type { StaffRequest } from '../../staff.ts';
import { chatServiceFor } from '../chat/load.ts';
import { type Refusal, refusalOf } from '../reports/refusal.ts';

import { loadServer, type ServerPage } from './load.ts';
import { PART } from './paths.ts';
import { isPart, type Part } from './verdict.ts';

type Astro = Pick<AstroGlobal, 'locals' | 'url' | 'response'>;

export interface ServerResult {
  /** Absent when the figures could not be read: drawn by one sentence. */
  data: ServerPage | undefined;
  refusal: Refusal | undefined;
  /** The part drawn open: the address's, or the one a post was of. */
  open: Part | undefined;
  /** Whether this deployment speaks to a chat service. */
  chats: boolean;
}

/** Reads the page; `refused` is the refusal of a post, whose status the answer keeps, and `search` the chat's. */
export async function serverPage(
  astro: Astro,
  { actor }: StaffRequest,
  {
    page,
    refused,
    search = null,
    open,
  }: {
    page: string;
    refused?: Refusal | undefined;
    search?: string | null;
    open?: Part | undefined;
  },
): Promise<ServerResult> {
  const chats = chatServiceFor(astro.locals.settings.chatOrigin) !== undefined;
  const asked = astro.url.searchParams.get(PART);
  const shown = open ?? (isPart(asked) ? asked : undefined);
  if (refused !== undefined) astro.response.status = refused.status;
  if (refused?.kind === 'failed') return { data: undefined, refusal: refused, open: shown, chats };
  try {
    const data = await loadServer(astro.locals.services().pool, actor, new Date(), {
      search,
      chats,
    });
    return { data, refusal: refused, open: shown, chats };
  } catch (error) {
    const refusal = refusalOf(error, { requestId: astro.locals.requestId, page });
    astro.response.status = refusal.status;
    return { data: undefined, refusal, open: shown, chats };
  }
}
