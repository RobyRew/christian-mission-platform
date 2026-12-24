import { describe, expect, test } from 'vitest';

import {
  canonicalAddress,
  jsonForScript,
  organisationData,
  pageTitle,
  robots,
  routePath,
  sitemap,
} from '../src/seo.ts';

const ORIGIN = 'https://example.org';

describe('pageTitle', () => {
  test("puts the page's own title before the organisation's name", () => {
    expect(pageTitle('About', 'Harvest Road Mission')).toBe('About · Harvest Road Mission');
  });

  test('is the name alone for a page without a title of its own', () => {
    expect(pageTitle(undefined, 'Harvest Road Mission')).toBe('Harvest Road Mission');
    expect(pageTitle('', 'Harvest Road Mission')).toBe('Harvest Road Mission');
  });
});

describe('routePath', () => {
  test('is the pattern itself for a route without parameters', () => {
    expect(routePath('/', {})).toBe('/');
    expect(routePath('/about', {})).toBe('/about');
    expect(routePath('/preview/shell', {})).toBe('/preview/shell');
  });

  test('fills each parameter in, escaped as an address writes it', () => {
    expect(routePath('/resources/[slug]', { slug: 'summer camp' })).toBe(
      '/resources/summer%20camp',
    );
    expect(routePath('/[year]/[slug]', { year: '2027', slug: 'a/b?c' })).toBe('/2027/a%2Fb%3Fc');
  });

  test('keeps the slashes of a parameter that takes the rest of a path', () => {
    expect(routePath('/files/[...path]', { path: 'a b/c' })).toBe('/files/a%20b/c');
  });

  test('ends without a slash when such a parameter is empty', () => {
    expect(routePath('/files/[...path]', { path: undefined })).toBe('/files');
    expect(routePath('/[...path]', {})).toBe('/');
  });
});

describe('canonicalAddress', () => {
  test('is the page on the public origin, without parameters', () => {
    expect(canonicalAddress(ORIGIN, '/about')).toBe('https://example.org/about');
    expect(canonicalAddress(ORIGIN, '/')).toBe('https://example.org/');
  });

  test('carries the language the request named', () => {
    expect(canonicalAddress(ORIGIN, '/about', 'ro')).toBe('https://example.org/about?lang=ro');
  });

  test('stays on the public origin whatever the path looks like', () => {
    expect(canonicalAddress(ORIGIN, '//evil.example/x')).toBe(
      'https://example.org//evil.example/x',
    );
    expect(new URL(canonicalAddress(ORIGIN, '//evil.example/x')).host).toBe('example.org');
  });
});

describe('the organisation as structured data', () => {
  test('gives its name and the address of the site', () => {
    expect(organisationData('Harvest Road Mission', ORIGIN)).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'Harvest Road Mission',
      url: 'https://example.org/',
    });
  });
});

describe('jsonForScript', () => {
  test('writes a value as JSON that reads back the same', () => {
    const value = { name: 'A & B <Mission> "quoted" \u2028 line', count: 3 };
    expect(JSON.parse(jsonForScript(value))).toEqual(value);
  });

  test('holds no character that could end the script element or start markup', () => {
    const written = jsonForScript({
      name: '</script><script>alert(1)</script> & <!-- \u2028\u2029',
    });
    expect(written).not.toMatch(/[<>&\u2028\u2029]/);
    expect(written).toContain('\\u003c/script\\u003e');
  });
});

describe('sitemap', () => {
  test('lists every page with its address in each language', () => {
    const written = sitemap(ORIGIN, ['/', '/about']);
    expect(written.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset ')).toBe(true);
    expect(written).toContain('<loc>https://example.org/</loc>');
    expect(written).toContain('<loc>https://example.org/about</loc>');
    expect(written).toContain(
      '<xhtml:link rel="alternate" hreflang="ro" href="https://example.org/about?lang=ro"/>',
    );
    expect(written).toContain(
      '<xhtml:link rel="alternate" hreflang="x-default" href="https://example.org/about"/>',
    );
    expect(written.match(/<url>/g)).toHaveLength(2);
    expect(written.match(/<xhtml:link /g)).toHaveLength(8);
    expect(written.endsWith('</urlset>\n')).toBe(true);
  });

  test('is an empty set for a site without pages', () => {
    expect(sitemap(ORIGIN, []).match(/<url>/g)).toBeNull();
    expect(sitemap(ORIGIN, [])).toContain('</urlset>');
  });

  test('keeps every address on the public origin', () => {
    const written = sitemap(ORIGIN, ['//evil.example/x']);
    expect(written).toContain('<loc>https://example.org//evil.example/x</loc>');
    expect(written).not.toContain('"https://evil.example');
  });

  test('writes the characters XML reserves as entities', () => {
    expect(sitemap(ORIGIN, ['/a&b'])).toContain('<loc>https://example.org/a&amp;b</loc>');
  });
});

describe('robots', () => {
  test('allows everything and names the sitemap when the site may be indexed', () => {
    expect(robots(ORIGIN, true)).toBe(
      'User-agent: *\nAllow: /\n\nSitemap: https://example.org/sitemap.xml\n',
    );
  });

  test('disallows everything otherwise, but for the readers of link previews, to the letter', () => {
    expect(robots(ORIGIN, false)).toBe(
      [
        'User-agent: Twitterbot',
        'User-agent: facebookexternalhit',
        'User-agent: LinkedInBot',
        'User-agent: redditbot',
        'User-agent: Discordbot',
        'User-agent: TelegramBot',
        'User-agent: WhatsApp',
        'Allow: /',
        '',
        'User-agent: *',
        'Disallow: /',
        '',
      ].join('\n'),
    );
  });
});
