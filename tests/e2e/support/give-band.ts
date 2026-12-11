/**
 * What the browser tests measure of a give band (P1-04's `DonateBand`, drawn on the home page and on Get
 * involved; the design pass of 2026-12-09): the size of its sentence beside the body size and the heading
 * size of the theme, the sentence's element, and the panel's ground beside the page's.
 */
import type { Locator } from '@playwright/test';

export interface GiveBandLook {
  /** The tag of the sentence's element. */
  tag: string;
  /** The sentence's font size, in pixels. */
  sentenceSize: number;
  /** The theme's body size (`--mp-text-body`), in pixels, as the page resolves it. */
  bodySize: number;
  /** The theme's heading size (`--mp-text-heading`), in pixels, as the page resolves it at this width. */
  headingSize: number;
  /** The background colour of the band's panel. */
  panelGround: string;
  /** The background colour of the page: the body's, or the root's when the body has none. */
  pageGround: string;
}

/** The look of the give band `band`: the section whose panel carries `data-donate-panel`. */
export function giveBandLook(band: Locator): Promise<GiveBandLook> {
  return band.evaluate((section) => {
    const panel = section.querySelector<HTMLElement>('[data-donate-panel]');
    const sentence = panel?.querySelector<HTMLElement>(':scope > p');
    if (!panel || !sentence) throw new Error('The band has no panel with a sentence');
    // A probe in the band's column resolves each size token as the page does at this width.
    const sizeOf = (token: string): number => {
      const probe = document.createElement('span');
      probe.style.fontSize = `var(${token})`;
      section.append(probe);
      const size = Number.parseFloat(getComputedStyle(probe).fontSize);
      probe.remove();
      return size;
    };
    return {
      tag: sentence.tagName.toLowerCase(),
      sentenceSize: Number.parseFloat(getComputedStyle(sentence).fontSize),
      bodySize: sizeOf('--mp-text-body'),
      headingSize: sizeOf('--mp-text-heading'),
      panelGround: getComputedStyle(panel).backgroundColor,
      pageGround:
        [document.body, document.documentElement]
          .map((element) => getComputedStyle(element).backgroundColor)
          .find((colour) => colour !== 'rgba(0, 0, 0, 0)' && colour !== 'transparent') ?? '',
    };
  });
}
