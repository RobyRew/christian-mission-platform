/**
 * The door as text (docs/slices/P1-23.md, section 2), for the one page the framework does not draw: the session's
 * callback answers it itself (src/session.ts). The same elements with the same classes as Door.astro, and one style
 * element in place of the sheets: the instance theme's tokens and door.css, their comments taken out.
 */
import { type Locale, translator } from '@platform/i18n';
import type { Appearance } from '@platform/ui/appearance';
import { themeColours } from '@platform/ui/theme-colour';
import tokens from '@platform/ui/tokens.css?raw';

import { escapeHtml } from '../../layouts/frame.ts';

import sheet from './door.css?raw';
import { DOOR_SEA } from './sea.ts';

export const DOOR_STYLE = `${tokens}\n${sheet}`.replace(/\/\*[\s\S]*?\*\//g, '').trim();

export interface DoorDocument {
  locale: Locale;
  /** The page's title, as text. */
  title: string;
  /** What the card holds, as markup the caller has escaped. */
  card: string;
  /** Light or dark, as this device chose; without a choice the device decides. */
  appearance: Appearance | undefined;
}

export function doorDocument({ locale, title, card, appearance }: DoorDocument): string {
  const colours = themeColours(appearance, '--mp-sea-orange-sky-a')
    .map(
      ({ colour, media }) =>
        `<meta name="theme-color" content="${colour}"${media === undefined ? '' : ` media="${media}"`}>`,
    )
    .join('');
  return [
    '<!doctype html>',
    `<html lang="${locale}"${appearance === undefined ? '' : ` data-theme="${appearance}"`}>`,
    '<head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta name="robots" content="noindex">',
    colours,
    `<title>${escapeHtml(title)}</title><style>${DOOR_STYLE}</style></head>`,
    '<body class="door" data-season="orange">',
    `<a class="door-skip" href="#main">${escapeHtml(translator(locale)('app.frame.skip'))}</a>`,
    `<main id="main" tabindex="-1" class="door-main"><div class="door-card">${card}</div></main>`,
    DOOR_SEA,
    '</body></html>',
  ].join('');
}
