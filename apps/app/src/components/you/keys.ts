/**
 * Whether the keys of one letter are on (WCAG 2.1.4; docs/slices/P1-23.md, section 5.1): "/" opens the search, and in a
 * list X ticks and M moves. Somebody who dictates to the device, or whose hand rests on the keys, sets them off by
 * accident, so whoever has them can turn them off.
 *
 * The choice belongs to the device, as light and dark do: a cookie of its own that holds the one word `off`, and no
 * cookie means on. The frame writes it on the root element (`data-keys`, layouts/One.astro), where the scripts that
 * answer the keys read it (components/panel/keys.ts, components/search/client.ts).
 */
import type { AstroCookies } from 'astro';

export const KEYS_COOKIE = 'keys';
const OFF = 'off';
const ONE_YEAR = 60 * 60 * 24 * 365;

/** What the root element says: `off`, or nothing while they are on. */
export function keysOff(cookies: Pick<AstroCookies, 'get'>): 'off' | undefined {
  return cookies.get(KEYS_COOKIE)?.value === OFF ? OFF : undefined;
}

/** Keeps the choice of a device. */
export function setKeys(
  cookies: Pick<AstroCookies, 'set' | 'delete'>,
  on: boolean,
  secure: boolean,
): void {
  const attributes = { path: '/', httpOnly: true, sameSite: 'lax', secure } as const;
  if (on) cookies.delete(KEYS_COOKIE, attributes);
  else cookies.set(KEYS_COOKIE, OFF, { ...attributes, maxAge: ONE_YEAR });
}
