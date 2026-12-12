/**
 * What the donate action posts (docs/slices/P1-10.md): the fields of the organisation's hosted donate button
 * at PayPal, as the organisation's present site carries them, without the provider's image button and
 * without the one-pixel image beside it.
 *
 * The form posts to the site's own address, `/donate`, which counts the click and answers with a redirect
 * that keeps the method and the body (part 2, 1): the browser then posts the same two fields to the
 * provider. The host the visitor came from goes in the form's address and not among the fields, so that the
 * provider does not receive it.
 *
 * It is here, and not in the public site, because the frame of the site and the blocks of a page both
 * draw the action: one description of the form serves both.
 */
import { PAYPAL_ORIGIN } from './http/headers.ts';

/** The site's own address the donate form posts to. */
export const DONATE_PATH = '/donate';

/** The parameter of that address that holds the host the visitor came from. */
export const DONATE_FROM = 'from';

export interface DonateField {
  name: string;
  value: string;
}

export interface DonateForm {
  /** The address the form posts to, on the site itself. */
  action: string;
  /** The hidden fields, in the order the form carries them. */
  fields: readonly DonateField[];
}

/**
 * The address and the fields of the form for the hosted button `buttonId`. `from` is the host of the other
 * site the visitor came from; without one, or with an empty one, the address names none.
 */
export function donateForm(buttonId: string, from?: string): DonateForm {
  return {
    action:
      from === undefined || from === ''
        ? DONATE_PATH
        : `${DONATE_PATH}?${DONATE_FROM}=${encodeURIComponent(from)}`,
    fields: [
      { name: 'cmd', value: '_s-xclick' },
      { name: 'hosted_button_id', value: buttonId },
    ],
  };
}

/**
 * The provider's address the site passes the visitor to, where its hosted buttons post: on the one host the
 * content policy lets a form post to, which a browser also asks of the redirect a post follows.
 */
export function donatePass(): string {
  return `${PAYPAL_ORIGIN}/cgi-bin/webscr`;
}
