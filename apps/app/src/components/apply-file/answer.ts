/**
 * The page the view of a file answers with when the service does not answer (503): one sentence and the way
 * back, in the person's language.
 *
 * An endpoint draws no page of the framework, so this one is written as text: `app`'s frame
 * (../../layouts/frame.ts) with the instance theme's tokens, one style element allowed by its hash, no
 * script. Nothing of the post is in it.
 */
import { createHash } from 'node:crypto';

import { type Locale, translator } from '@platform/i18n';
import type { Appearance } from '@platform/ui/appearance';
import tokens from '@platform/ui/tokens.css?raw';

import frameSheet from '../../layouts/frame.css?raw';
import { escapeHtml, frameDocument, frameOf } from '../../layouts/frame.ts';
import refusalSheet from '../../refusal.css?raw';
import type { AppSettings } from '../../settings.ts';

const STYLE = `${tokens}\n${frameSheet}\n${refusalSheet}`.replace(/\/\*[\s\S]*?\*\//g, '').trim();

/** The policy the page comes back with, which the middleware completes as a page's. */
const POLICY = `style-src 'sha256-${createHash('sha256').update(STYLE).digest('base64')}'`;

/** The answer, with the link back to `back`, a path of this service, in the light or dark this device chose. */
export function filePage(
  settings: Pick<AppSettings, 'webOrigin' | 'organisation'>,
  locale: Locale,
  back: string,
  appearance?: Appearance,
): Response {
  const t = translator(locale);
  const title = t('applyFile.page.unavailable.title');
  const main = [
    `<h1>${escapeHtml(title)}</h1>`,
    `<p class="text">${escapeHtml(t('applyFile.page.unavailable.text'))}</p>`,
    `<p class="way"><a class="home" href="${escapeHtml(back)}">`,
    `${escapeHtml(t('applyFile.page.back'))}</a></p>`,
  ].join('');
  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': POLICY,
  });
  return new Response(
    frameDocument({
      frame: frameOf({
        locale,
        webOrigin: settings.webOrigin,
        organisation: settings.organisation,
        languages: false,
      }),
      title,
      style: STYLE,
      main,
      appearance,
    }),
    { status: 503, headers },
  );
}
