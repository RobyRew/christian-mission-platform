/**
 * What the donate action posts (docs/slices/P1-10.md): the form of the organisation's hosted donate button
 * at PayPal, as the organisation's present site carries it, without the provider's image button and without
 * the one-pixel image beside it. The visitor leaves the site with it, and nothing about them is added.
 *
 * It is here, and not in the public site, because the frame of the site and the blocks of a page both
 * draw the action: one description of the form serves both.
 */
import { PAYPAL_ORIGIN } from './http/headers.ts';

/** Where the provider's hosted buttons post to: on the one host the content policy lets a form post to. */
export const DONATE_ADDRESS = `${PAYPAL_ORIGIN}/cgi-bin/webscr`;

export interface DonateField {
  name: string;
  value: string;
}

export interface DonateForm {
  /** The address the form posts to. */
  action: string;
  /** The hidden fields, in the order the form carries them. */
  fields: readonly DonateField[];
}

/** The address and the fields of the form for the hosted button `buttonId`. */
export function donateForm(buttonId: string): DonateForm {
  return {
    action: DONATE_ADDRESS,
    fields: [
      { name: 'cmd', value: '_s-xclick' },
      { name: 'hosted_button_id', value: buttonId },
    ],
  };
}
