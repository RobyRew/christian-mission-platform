/**
 * What a search engine and a link preview read of a page (PUB-14): the title, the page's own address, the
 * organisation as structured data, the sitemap and the robots file.
 */
import { alternates, LANGUAGE_PARAMETER, type Locale } from '@platform/i18n';

/** The title of a page: its own, then the organisation's name; or the name alone. */
export function pageTitle(page: string | undefined, organisation: string): string {
  return page === undefined || page === '' ? organisation : `${page} · ${organisation}`;
}

/**
 * The path a route answers, as the site writes it: the route's pattern with each parameter filled in. A page
 * declares this one as its own whatever the request looked like, because the router also answers a path
 * with a slash at its end, a doubled slash or an escaped letter.
 */
export function routePath(
  pattern: string,
  parameters: Readonly<Record<string, string | undefined>>,
): string {
  const path = pattern.replace(
    /\[(\.\.\.)?([^\]]+)\]/g,
    (_whole, rest: string | undefined, name: string) => {
      const value = parameters[name] ?? '';
      // A parameter that takes the rest of a path keeps its slashes.
      return rest === undefined
        ? encodeURIComponent(value)
        : value.split('/').map(encodeURIComponent).join('/');
    },
  );
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

/**
 * The address a page declares as its own: on the site's public origin, without parameters, and with
 * `?lang=` when the request named a language, so that each alternate is its own canonical address.
 */
export function canonicalAddress(origin: string, pathname: string, requested?: Locale): string {
  const address = `${origin}${pathname}`;
  return requested === undefined ? address : `${address}?${LANGUAGE_PARAMETER}=${requested}`;
}

/** The organisation as schema.org describes one. */
export function organisationData(name: string, origin: string): Record<string, string> {
  return { '@context': 'https://schema.org', '@type': 'Organization', name, url: `${origin}/` };
}

/**
 * A value as JSON for a script element. The characters that could end the element or start markup are
 * written as escapes, so a value can hold `</script>` and stay data.
 */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

function xml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** The sitemap: every page with its address in each language. */
export function sitemap(origin: string, paths: readonly string[]): string {
  const entries = paths.map((path) => {
    const address = new URL(`${origin}${path}`);
    const links = alternates(address).map(
      ({ hreflang, href }) =>
        `    <xhtml:link rel="alternate" hreflang="${hreflang}" href="${xml(href)}"/>`,
    );
    return ['  <url>', `    <loc>${xml(`${origin}${path}`)}</loc>`, ...links, '  </url>'].join(
      '\n',
    );
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...entries,
    '</urlset>',
    '',
  ].join('\n');
}

/**
 * The readers of link previews that obey a robots file, by the names their makers give them. They index
 * nothing: each reads an address somebody posted.
 */
const PREVIEW_READERS: readonly string[] = [
  'Twitterbot',
  'facebookexternalhit',
  'LinkedInBot',
  'redditbot',
  'Discordbot',
  'TelegramBot',
  'WhatsApp',
];

/**
 * The robots file: everything and the sitemap when the site may be indexed. Otherwise nothing, but for the
 * readers of link previews (docs/slices/P1-21.md, "Robots"): refused with the rest, a deployment under test
 * showed no preview at X, which obeys. Its pages ask not to be indexed all the same.
 */
export function robots(origin: string, indexed: boolean): string {
  if (indexed) return `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`;
  const readers = PREVIEW_READERS.map((name) => `User-agent: ${name}\n`).join('');
  return `${readers}Allow: /\n\nUser-agent: *\nDisallow: /\n`;
}
