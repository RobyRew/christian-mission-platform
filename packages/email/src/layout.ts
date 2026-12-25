/**
 * The base template of every email (docs/slices/P0-08.md, decision 17; docs/plan/05-design.md §7): one
 * column of 600 px, the system font stack, the organisation's name as a wordmark at the top, one accent
 * button at most, and a plain footer.
 *
 * It is a function of plain text. Every string it is given is escaped, and no caller passes markup, so no
 * staff or user text reaches an email as HTML (docs/plan/04-security-privacy.md §2). The address of the
 * action must lie on one of the origins the caller allows.
 *
 * P1-14 (decision 12) adds two rows that are neither a paragraph nor a button: a short code drawn large, for
 * the identity provider's `{{code}}`, and a plain link in the footer, for "Change these emails" in the staff
 * notices. A message still holds one button at most. The check in mail clients in light and dark (COM-03) is
 * owed by hand; the page declares a light colour scheme.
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
  /**
   * A short text of 1 to 32 characters drawn large in a row of its own, after the first paragraph (after
   * the heading when there is none), and on a line of its own in the text part.
   */
  code?: string;
  /** A plain link in the footer, not a button; its address is checked as an action's. */
  footerLink?: { label: string; href: string };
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
  code: 'padding:16px 24px;',
  codeText: 'margin:0;font-size:32px;line-height:40px;font-weight:700;letter-spacing:0.12em;',
  action: 'padding:16px 24px;',
  button: `display:inline-block;padding:12px 24px;border-radius:12px;background-color:${LAYOUT_COLOURS.brand};color:${LAYOUT_COLOURS.onBrand};font-size:16px;line-height:24px;font-weight:600;text-decoration:none;`,
  footer: 'padding:24px 24px 32px;font-size:13px;line-height:20px;',
  footerLink: `color:${LAYOUT_COLOURS.ink};text-decoration:underline;`,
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
 * The address of a link as the template writes it: absolute, on one of the allowed origins, with no user
 * name or password. Anything else, `javascript:` among it, is `EmailError('invalid', field)`: `action` for
 * the button, `footerLink` for the footer's link.
 */
function linkAddress(
  href: string,
  origins: ReadonlySet<string>,
  field: 'action' | 'footerLink',
): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    throw new EmailError('invalid', field);
  }
  if (url.username !== '' || url.password !== '' || !origins.has(url.origin)) {
    throw new EmailError('invalid', field);
  }
  return url.href;
}

/** The longest code, in code points. */
const CODE_CHARACTERS = 32;

/**
 * The code as given, when it holds 1 to 32 code points and no character of U+0000 to U+001F or U+007F (it
 * stands on one line of the text part). Anything else is `EmailError('invalid', 'code')`.
 */
function checkedCode(code: string): string {
  const points = Array.from(code);
  const control = points.some((point) => {
    const value = point.codePointAt(0) ?? 0;
    return value <= 0x1f || value === 0x7f;
  });
  if (points.length < 1 || points.length > CODE_CHARACTERS || control) {
    throw new EmailError('invalid', 'code');
  }
  return code;
}

function row(cellStyle: string, content: string): string {
  return `<tr><td style="${cellStyle}">${content}</td></tr>`;
}

/**
 * The HTML and the text part of a message. The text part holds the same words: the wordmark, the heading,
 * the paragraphs with the code on a line of its own after the first, the action as its label and then its
 * address on a line of its own, the footer, and the footer's link as its label and then its address.
 */
export function renderLayout(input: LayoutInput): { html: string; text: string } {
  const origins = allowed(input.allowedOrigins);
  const action =
    input.action === undefined
      ? undefined
      : { label: input.action.label, href: linkAddress(input.action.href, origins, 'action') };
  const footerLink =
    input.footerLink === undefined
      ? undefined
      : {
          label: input.footerLink.label,
          href: linkAddress(input.footerLink.href, origins, 'footerLink'),
        };
  const code = input.code === undefined ? undefined : checkedCode(input.code);
  const footer = translate(input.locale, 'email.footer.automatic', {
    organisation: input.orgName,
  });

  // The code stands after the first paragraph, so that a note that follows it (how long it is valid) reads
  // below it.
  const [first, ...rest] = input.paragraphs;
  const before = first === undefined ? [] : [first];
  const paragraphRow = (paragraph: string): string =>
    row(STYLE.paragraph, `<p style="${STYLE.paragraphText}">${escape(paragraph)}</p>`);

  const rows = [
    row(STYLE.wordmark, escape(input.orgName)),
    row(STYLE.heading, `<h1 style="${STYLE.headingText}">${escape(input.heading)}</h1>`),
    ...before.map(paragraphRow),
    ...(code === undefined
      ? []
      : [row(STYLE.code, `<p style="${STYLE.codeText}">${escape(code)}</p>`)]),
    ...rest.map(paragraphRow),
    ...(action === undefined
      ? []
      : [
          row(
            STYLE.action,
            `<a href="${escape(action.href)}" style="${STYLE.button}">${escape(action.label)}</a>`,
          ),
        ]),
    row(
      STYLE.footer,
      footerLink === undefined
        ? escape(footer)
        : `${escape(footer)}<br><a href="${escape(footerLink.href)}" style="${STYLE.footerLink}">${escape(footerLink.label)}</a>`,
    ),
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
    ...before,
    ...(code === undefined ? [] : [code]),
    ...rest,
    ...(action === undefined ? [] : [`${action.label}\n${action.href}`]),
    footer,
    ...(footerLink === undefined ? [] : [`${footerLink.label}\n${footerLink.href}`]),
  ].join('\n\n');

  return { html, text: `${text}\n` };
}

/** Whether a part of the text ends with an address on a line of its own: the button, or the footer's link. */
const isLink = (part: string | undefined): boolean =>
  part !== undefined && /\nhttps?:\/\/\S+$/.test(part);

/**
 * The paragraphs of a message, from the text part `renderLayout` made: without the organisation's name and the
 * heading over them, and without the button and the footer under them, which are the same in every message. For a page
 * that shows what an email says before it goes.
 */
export function paragraphsOf(text: string): string[] {
  const parts = text.trim().split('\n\n');
  if (isLink(parts.at(-1))) parts.pop();
  parts.pop();
  if (isLink(parts.at(-1))) parts.pop();
  return parts.slice(2);
}
