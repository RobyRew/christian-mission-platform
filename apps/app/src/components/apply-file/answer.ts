/**
 * The page an endpoint of a file answers with when it cannot send the person back to the step: a body
 * refused before it was read (413, 415), one that was no form (400), too many posts (429), and a service that
 * does not answer (503). Each holds one sentence and the way back to the step, in the person's language.
 *
 * An endpoint draws no page of the framework, so this one is written as the page of a refused sign-in is
 * (src/session.ts): `app`'s frame with the instance theme's tokens, one style element allowed by its hash,
 * no script. Nothing of the post is in it.
 */
import { createHash } from 'node:crypto';

import { type Locale, type MessageKey, translator } from '@platform/i18n';
import tokens from '@platform/ui/tokens.css?raw';

import frameSheet from '../../layouts/frame.css?raw';
import { escapeHtml, frameDocument, frameOf } from '../../layouts/frame.ts';
import refusalSheet from '../../refusal.css?raw';
import type { AppSettings } from '../../settings.ts';

export type FilePageStatus = 400 | 413 | 415 | 429 | 503;

/** The heading and the sentence of each status. */
const WORDS = {
  400: { title: 'applyFile.page.form.title', text: 'applyFile.page.form.text' },
  413: { title: 'applyFile.page.size.title', text: 'applyFile.page.size.text' },
  415: { title: 'applyFile.page.form.title', text: 'applyFile.page.form.text' },
  429: { title: 'applyFile.page.limit.title', text: 'applyFile.page.limit.text' },
  503: { title: 'applyFile.page.unavailable.title', text: 'applyFile.page.unavailable.text' },
} as const satisfies Record<FilePageStatus, { title: MessageKey; text: MessageKey }>;

const STYLE = `${tokens}\n${frameSheet}\n${refusalSheet}`.replace(/\/\*[\s\S]*?\*\//g, '').trim();

/** The policy the page comes back with, which the middleware completes as a page's. */
const POLICY = `style-src 'sha256-${createHash('sha256').update(STYLE).digest('base64')}'`;

/** The answer of `status`, with the link back to `back`, a path of this service. */
export function filePage(
  settings: Pick<AppSettings, 'webOrigin' | 'organisation'>,
  locale: Locale,
  status: FilePageStatus,
  back: string,
  retryAfter?: number,
): Response {
  const t = translator(locale);
  const title = t(WORDS[status].title);
  const main = [
    `<h1>${escapeHtml(title)}</h1>`,
    `<p class="text">${escapeHtml(t(WORDS[status].text))}</p>`,
    `<p class="way"><a class="home" href="${escapeHtml(back)}">`,
    `${escapeHtml(t('applyFile.page.back'))}</a></p>`,
  ].join('');
  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': POLICY,
  });
  if (retryAfter !== undefined) {
    headers.set('Retry-After', String(Math.max(1, Math.ceil(retryAfter))));
  }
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
    }),
    { status, headers },
  );
}
