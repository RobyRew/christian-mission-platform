/**
 * The frame of `app`'s pages (docs/slices/P1-12.md, part 2): the mark, the language switch, the main
 * region and a footer with the legal links of the public site. What the frame shows is made here once, and
 * drawn by two hands: `App.astro` for the pages of the framework, and `frameDocument` for the page that the
 * session's callback writes itself (src/session.ts, the refusal of an account the deployment does not
 * list). Both draw the same elements with the same classes, styled by `frame.css`.
 *
 * The mark and the legal links lead to the public site (`WEB_ORIGIN`) with `?lang=` of the page's
 * language, so the site opens in the language the reader was reading (D-08, PUB-12).
 */
import { LEGAL_PATHS } from '@platform/core/identity';
import { LANGUAGE_PARAMETER, LOCALE_NAMES, LOCALES, type Locale, translator } from '@platform/i18n';

export interface FrameOptions {
  locale: Locale;
  /** The public site's origin, without a trailing slash. */
  webOrigin: string;
  /** The organisation's name (`ORG_NAME`), the mark and the footer's line. */
  organisation: string;
  /**
   * Whether the frame offers the language switch: links to the page it is on with `?lang=`. A page whose
   * address cannot be opened again leaves it out. True unless given.
   */
  languages?: boolean;
  /**
   * The address of the page, whose parameters the language switch keeps, so that a reader stays on their step
   * or their filtered list (docs/slices/P1-12.md, ruling 60). Without one the switch names the language alone.
   */
  url?: URL | undefined;
  /** The year of the footer's line; the current year unless given. */
  year?: number;
}

export interface FrameLink {
  label: string;
  href: string;
}

export interface FrameLanguage {
  locale: Locale;
  /** The language's name in that language. */
  name: string;
  /** The page it is on, in that language. */
  href: string;
  current: boolean;
}

export interface Frame {
  locale: Locale;
  /** The words of the link that skips to the main region. */
  skip: string;
  /** The organisation's name, leading to the public site's home page. */
  mark: { name: string; label: string; href: string };
  /** The language switch, or `undefined` when the page leaves it out. */
  languages: { label: string; links: readonly FrameLanguage[] } | undefined;
  /** The legal pages of the public site. */
  legal: { label: string; links: readonly FrameLink[] };
  /** The footer's line: the year and the organisation's name. */
  line: string;
}

/** The address of `path` on the public site, in `locale`. */
export function webAddress(webOrigin: string, path: string, locale: Locale): string {
  const url = new URL(path, webOrigin);
  url.searchParams.set(LANGUAGE_PARAMETER, locale);
  return url.href;
}

/**
 * The parameters that say what was just done on a page, which the language switch leaves out: the line has
 * been read, and what it speaks of is not done again by changing the language.
 */
const JUST_DONE: ReadonlySet<string> = new Set([
  'asked',
  'asset',
  'changed',
  'done',
  'error',
  // The version a refused post of a file carried (components/apply-file/notice.ts).
  'expected',
  'file',
  // The assignment a role screen comes back from (components/roles/page.ts); no page reads it.
  'id',
  'left',
  'question',
  'saved',
  'sent',
  'withdrawn',
]);

/** The address of the page `url` names, in `locale`, relative to it: its parameters but the ones above. */
function languageAddress(url: URL | undefined, locale: Locale): string {
  const query = new URLSearchParams();
  for (const [name, value] of url?.searchParams ?? []) {
    if (name !== LANGUAGE_PARAMETER && !JUST_DONE.has(name)) query.append(name, value);
  }
  query.set(LANGUAGE_PARAMETER, locale);
  return `?${query.toString()}`;
}

/** What the frame shows for a page in `options.locale`. */
export function frameOf(options: FrameOptions): Frame {
  const { locale, webOrigin, organisation: name } = options;
  const t = translator(locale);
  const year = options.year ?? new Date().getFullYear();
  return {
    locale,
    skip: t('app.frame.skip'),
    mark: {
      name,
      label: t('app.frame.home', { organisation: name }),
      href: webAddress(webOrigin, '/', locale),
    },
    languages:
      options.languages === false
        ? undefined
        : {
            label: t('app.frame.language'),
            links: LOCALES.map((other) => ({
              locale: other,
              name: LOCALE_NAMES[other],
              href: languageAddress(options.url, other),
              current: other === locale,
            })),
          },
    legal: {
      label: t('app.frame.legal'),
      links: [
        // Named as the public site names them in its own footer.
        { label: t('nav.privacy'), href: webAddress(webOrigin, LEGAL_PATHS.privacy, locale) },
        { label: t('nav.terms'), href: webAddress(webOrigin, LEGAL_PATHS.terms, locale) },
      ],
    },
    line: `© ${String(year)} ${name}`,
  };
}

/** Text written into markup, with the characters of markup escaped. */
export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export interface FrameDocument {
  frame: Frame;
  /** The page's title, as text. */
  title: string;
  /** The page's one style sheet, as text: the tokens, `frame.css` and the page's own rules. */
  style: string;
  /** The main region's content, as markup the caller has escaped. */
  main: string;
}

/**
 * The whole page of `document`, as `App.astro` draws it without an account: the light theme declared on the
 * root element, one style element and no script.
 */
export function frameDocument(document: FrameDocument): string {
  const { frame, title, style, main } = document;
  const languages =
    frame.languages === undefined
      ? ''
      : [
          `<nav class="app-languages" aria-label="${escapeHtml(frame.languages.label)}"><ul>`,
          ...frame.languages.links.map(
            (link) =>
              `<li><a class="app-language" href="${escapeHtml(link.href)}" hreflang="${link.locale}" ` +
              `lang="${link.locale}"${link.current ? ' aria-current="true"' : ''}>` +
              `${escapeHtml(link.name)}</a></li>`,
          ),
          '</ul></nav>',
        ].join('');
  const legal = frame.legal.links
    .map(
      (link) =>
        `<li><a class="app-legal" href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></li>`,
    )
    .join('');
  return [
    '<!doctype html>',
    `<html lang="${frame.locale}" data-theme="light">`,
    '<head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta name="robots" content="noindex">',
    `<title>${escapeHtml(title)}</title><style>${style}</style></head>`,
    '<body class="app">',
    `<a class="app-skip" href="#main">${escapeHtml(frame.skip)}</a>`,
    '<header class="app-bar"><div class="app-row app-bar-row">',
    `<a class="app-mark" href="${escapeHtml(frame.mark.href)}" aria-label="${escapeHtml(frame.mark.label)}">`,
    `${escapeHtml(frame.mark.name)}</a>`,
    languages === '' ? '' : `<div class="app-tools">${languages}</div>`,
    '</div></header>',
    `<main id="main" tabindex="-1" class="app-main">${main}</main>`,
    '<footer class="app-foot"><div class="app-row app-foot-row">',
    `<nav aria-label="${escapeHtml(frame.legal.label)}"><ul class="app-legal-list">${legal}</ul></nav>`,
    `<p class="app-line">${escapeHtml(frame.line)}</p>`,
    '</div></footer></body></html>',
  ].join('');
}
