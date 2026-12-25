/**
 * Light, dark or the device's choice (docs/slices/P1-23.md, section 6). A choice belongs to the device and not to the
 * person: it is a cookie of its own, with one of two words, and no cookie means the device's. A link with
 * `?appearance=light|dark|device` makes the choice; the server sets the cookie when it answers that link, as it does
 * for the language (packages/i18n/src/cookie.ts), so the page comes in the right colours and no script reads or
 * writes it.
 *
 * The root element of a page carries the choice as `data-theme`, and no attribute where nothing was chosen
 * (packages/ui/src/tokens.css).
 */

/** What can be chosen for good; the device's choice is neither. */
export const APPEARANCES = ['light', 'dark'] as const;

export type Appearance = (typeof APPEARANCES)[number];

export const APPEARANCE_COOKIE = 'appearance';

/** The name of the address parameter that makes the choice. */
export const APPEARANCE_PARAMETER = 'appearance';

/** The value of the parameter that gives the choice back to the device. */
export const APPEARANCE_OF_DEVICE = 'device';

const ONE_YEAR = 60 * 60 * 24 * 365;

/** The appearance a cookie or a parameter names; nothing for any other text. */
export function appearanceOf(value: string | undefined): Appearance | undefined {
  return APPEARANCES.find((one) => one === value);
}

/**
 * The `Set-Cookie` header that keeps the choice for a year, for the whole site, out of reach of scripts and of other
 * sites; without a value, the one that takes the cookie away. `secure` is whether the site is served over HTTPS.
 */
export function appearanceCookie(value: Appearance | undefined, secure: boolean): string {
  const attributes = [
    `${APPEARANCE_COOKIE}=${value ?? ''}`,
    `Max-Age=${String(value === undefined ? 0 : ONE_YEAR)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (secure) attributes.push('Secure');
  return attributes.join('; ');
}

/** What an address asks for. */
export interface AskedAppearance {
  /** The choice it makes; nothing when it gives the choice back to the device. */
  value: Appearance | undefined;
}

/** What `?appearance=` asks for; nothing when it is absent or names none of the three. */
export function askedAppearance(parameter: string | null): AskedAppearance | undefined {
  if (parameter === APPEARANCE_OF_DEVICE) return { value: undefined };
  const value = appearanceOf(parameter ?? undefined);
  return value === undefined ? undefined : { value };
}
