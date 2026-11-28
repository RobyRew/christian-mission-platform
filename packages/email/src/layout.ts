/**
 * The base template of every email (docs/slices/P0-08.md, decision 17; docs/plan/05-design.md §7): one
 * column of 600 px, the system font stack, the organisation's name as a wordmark at the top, one accent
 * button at most, and a plain footer.
 *
 * It is a function of plain text. Every string it is given is escaped, and no caller passes markup, so no
 * staff or user text reaches an email as HTML (docs/plan/04-security-privacy.md §2). The address of the
 * action must lie on one of the origins the caller allows.
 *
 * The logo and the designed templates come with P1-14, and so does the check in mail clients in light and
 * dark (COM-03); the page declares a light colour scheme.
 */
import { isOrigin } from '@platform/core/origin';
import { type Locale, translate } from '@platform/i18n';

import { EmailError } from './errors.ts';

export interface LayoutInput {
  locale: Locale;
  orgName: string;
  /** The line a mail program shows beside the subject in a list; hidden in the message itself. */
  preheader?: string;
  heading: string;
  paragraphs: readonly string[];
  action?: { label: string; href: string };
  /** The origins an action may point to: the services' `APP_ORIGIN` and `WEB_ORIGIN`. */
  allowedOrigins: readonly string[];
}

/*
 * A mail program reads no style sheet of the platform and no custom property, so the template writes the
 * theme's values out. Each is the value of the token named beside it in packages/ui/src/tokens.css; a test
 * reads them back from that file. The lengths below are an email's too.
 */
// theme-lint-allow-start: an email carries its colours and lengths written out (docs/development.md)
export const LAYOUT_COLOURS = {
  /** --mp-brand: the fill of the one button. */
  brand: '#f8981d',
  /** --mp-on-brand: the label on the button. */
  onBrand: '#1d1d1f',
  /** --ground: the canvas. */
  ground: '#fbf8f3',
  /** --ink: the text. */
  ink: '#1d1d1f',
} as const;

/** The system font stack of --g-font, without the web font, which a mail program does not fetch. */
export const LAYOUT_FONT =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

const COLUMN = 600;

const STYLE = {
  body: `margin:0;padding:0;background-color:${LAYOUT_COLOURS.ground};color:${LAYOUT_COLOURS.ink};`,
  preheader:
    'display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;',
  table: `width:100%;max-width:${String(COLUMN)}px;margin:0 auto;background-color:${LAYOUT_COLOURS.ground};color:${LAYOUT_COLOURS.ink};font-family:${LAYOUT_FONT};`,
  wordmark:
    'padding:32px 24px 8px;font-size:18px;line-height:24px;font-weight:700;letter-spacing:-0.01em;',
  heading: 'padding:16px 24px 8px;',
  headingText: 'margin:0;font-size:24px;line-height:30px;font-weight:700;letter-spacing:-0.02em;',
  paragraph: 'padding:8px 24px;',
  paragraphText: 'margin:0;font-size:16px;line-height:24px;',
  action: 'padding:16px 24px;',
  button: `display:inline-block;padding:12px 24px;border-radius:12px;background-color:${LAYOUT_COLOURS.brand};color:${LAYOUT_COLOURS.onBrand};font-size:16px;line-height:24px;font-weight:600;text-decoration:none;`,
  footer: 'padding:24px 24px 32px;font-size:13px;line-height:20px;',
} as const;

/**
 * The page around the rows: the document, the hidden preheader and the one table of the column. `title` and
 * `preheader` arrive escaped.
 */
function page(locale: Locale, title: string, preheader: string | undefined, rows: string): string {
  return [
    '<!doctype html>',
    `<html lang="${locale}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light">',
    '<meta name="supported-color-schemes" content="light">',
    `<title>${title}</title>`,
    '</head>',
    `<body style="${STYLE.body}">`,
    ...(preheader === undefined ? [] : [`<div style="${STYLE.preheader}">${preheader}</div>`]),
    `<table role="presentation" width="${String(COLUMN)}" align="center" cellpadding="0" cellspacing="0" border="0" style="${STYLE.table}">`,
    rows,
    '</table>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
// theme-lint-allow-end

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** A string as text inside an element or inside a quoted attribute. */
function escape(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);
}

/** The origins the caller allows, each as `URL.origin` gives it. One that fails `isOrigin` is a setting at fault. */
function allowed(origins: readonly string[]): Set<string> {
  const set = new Set<string>();
  for (const origin of origins) {
    if (!isOrigin(origin)) throw new EmailError('config', 'allowedOrigins');
    set.add(new URL(origin).origin);
  }
  return set;
}

/**
 * The address of the action as the template writes it: absolute, on one of the allowed origins, with no
 * user name or password. Anything else, `javascript:` among it, is `EmailError('invalid', 'action')`.
 */
function actionAddress(href: string, origins: ReadonlySet<string>): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    throw new EmailError('invalid', 'action');
  }
  if (url.username !== '' || url.password !== '' || !origins.has(url.origin)) {
    throw new EmailError('invalid', 'action');
  }
  return url.href;
}

function row(cellStyle: string, content: string): string {
  return `<tr><td style="${cellStyle}">${content}</td></tr>`;
}

/**
 * The HTML and the text part of a message. The text part holds the same words: the wordmark, the heading,
 * the paragraphs, the action as its label and then its address on a line of its own, and the footer.
 */
export function renderLayout(input: LayoutInput): { html: string; text: string } {
  const origins = allowed(input.allowedOrigins);
  const action =
    input.action === undefined
      ? undefined
      : { label: input.action.label, href: actionAddress(input.action.href, origins) };
  const footer = translate(input.locale, 'email.footer.automatic', {
    organisation: input.orgName,
  });

  const rows = [
    row(STYLE.wordmark, escape(input.orgName)),
    row(STYLE.heading, `<h1 style="${STYLE.headingText}">${escape(input.heading)}</h1>`),
    ...input.paragraphs.map((paragraph) =>
      row(STYLE.paragraph, `<p style="${STYLE.paragraphText}">${escape(paragraph)}</p>`),
    ),
    ...(action === undefined
      ? []
      : [
          row(
            STYLE.action,
            `<a href="${escape(action.href)}" style="${STYLE.button}">${escape(action.label)}</a>`,
          ),
        ]),
    row(STYLE.footer, escape(footer)),
  ].join('\n');

  // The title is the organisation's name, so the heading appears once, after the hidden preheader.
  const html = page(
    input.locale,
    escape(input.orgName),
    input.preheader === undefined ? undefined : escape(input.preheader),
    rows,
  );

  const text = [
    input.orgName,
    input.heading,
    ...input.paragraphs,
    ...(action === undefined ? [] : [`${action.label}\n${action.href}`]),
    footer,
  ].join('\n\n');

  return { html, text: `${text}\n` };
}
