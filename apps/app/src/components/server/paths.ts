/** The page of the server (docs/slices/P1-23.md, section 4) and what its address and its posts name. */
import { withQuery } from '../staff/paths.ts';

import type { Part } from './verdict.ts';

export const SERVER_PATH = '/settings/server';

/** The action that has the failed work of a kind tried again; posted with `kind` to the address of the figures. */
export const RETRY = 'retry';

/** The parameter that names the part of the page an address opens. */
export const PART = 'part';

/** The page with one of its parts open, and what was done said over it. */
export function partAddress(
  url: URL,
  part: Part,
  said: Readonly<Record<string, string>> = {},
): string {
  return `${withQuery(SERVER_PATH, url, { ...said, [PART]: part })}#${part}`;
}
