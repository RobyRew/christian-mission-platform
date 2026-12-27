/**
 * The questions of a team's money that an address opens (`?do=`; ./TeamMoneyAsks.astro), and the one a refused post is
 * drawn again in.
 */
import { normalId } from '@platform/core/access/scopes';

import type { Values } from '../staff/form.ts';

export type TeamAsk = { do: 'hand' | 'return' | 'close' } | { do: 'void'; cash: string };

/** The question `url` opens; nothing for an address that asks none. */
export function teamAskOf(url: URL): TeamAsk | undefined {
  const asked = url.searchParams.get('do');
  if (asked === 'hand' || asked === 'return' || asked === 'close') return { do: asked };
  const cash = normalId(url.searchParams.get('cash') ?? '');
  return asked === 'void' && cash !== undefined ? { do: 'void', cash } : undefined;
}

/** The question a refused post came from. */
export function postedAskOf(posted: Values | undefined): TeamAsk | undefined {
  switch (posted?.['action']) {
    case 'advance.record':
      return { do: 'hand' };
    case 'reconcile.return':
      return { do: 'return' };
    case 'reconcile.close':
      return { do: 'close' };
    default:
      return undefined;
  }
}
