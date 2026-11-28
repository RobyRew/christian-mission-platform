import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { EmailError } from '../src/errors.ts';
import { LAYOUT_COLOURS, renderLayout, type LayoutInput } from '../src/layout.ts';

const TOKENS = readFileSync(new URL('../../ui/src/tokens.css', import.meta.url), 'utf8');

function token(name: string): string {
  const found = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{3,8})\\s*;`).exec(TOKENS);
  if (found?.[1] === undefined) throw new Error(`token ${name} not found`);
  return found[1].toLowerCase();
}

function input(patch: Partial<LayoutInput> = {}): LayoutInput {
  return {
    locale: 'en',
    orgName: 'Example Mission',
    heading: 'Your application arrived',
    paragraphs: ['We received it.', 'We will write again soon.'],
    allowedOrigins: ['https://app.example.org', 'https://example.org'],
    ...patch,
  };
}

const ACTION = { label: 'Open your application', href: 'https://app.example.org/apply/42' };

function failure(patch: Partial<LayoutInput>): EmailError {
  try {
    renderLayout(input(patch));
  } catch (error) {
    expect(error).toBeInstanceOf(EmailError);
    if (error instanceof EmailError) return error;
  }
  throw new Error('renderLayout did not throw');
}

describe('renderLayout escaping', () => {
  test('writes a heading holding a script tag as escaped text', () => {
    const { html, text } = renderLayout(input({ heading: '<script>alert(1)</script>' }));
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(text).toContain('<script>alert(1)</script>');
  });

  test('writes a paragraph holding a link as escaped text', () => {
    const { html, text } = renderLayout(
      input({ paragraphs: ['Click <a href="x">here</a> now', 'Plain.'] }),
    );
    expect(html).not.toContain('<a href="x">');
    expect(html).not.toMatch(/<a\b/);
    expect(html).toContain('&lt;a href=');
    expect(html).toContain('&lt;/a&gt;');
    expect(text).toContain('Click <a href="x">here</a> now');
  });

  test('escapes an ampersand once, and leaves it as it is in the text part', () => {
    const { html, text } = renderLayout(input({ paragraphs: ['Tom & Jerry &amp; co'] }));
    expect(html).toContain('Tom &amp; Jerry &amp;amp; co');
    expect(text).toContain('Tom & Jerry &amp; co');
  });

  test('escapes the action label and the organisation name', () => {
    const { html } = renderLayout(
      input({
        orgName: 'Mission <b>One</b>',
        action: { label: '<i>Open</i>', href: ACTION.href },
      }),
    );
    expect(html).not.toContain('<b>One</b>');
    expect(html).not.toContain('<i>Open</i>');
    expect(html).toContain('&lt;b&gt;One&lt;/b&gt;');
    expect(html).toContain('&lt;i&gt;Open&lt;/i&gt;');
  });

  test('escapes the preheader', () => {
    const { html } = renderLayout(input({ preheader: '<img src=x onerror=1>' }));
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });

  test('puts the heading and each paragraph in the text part', () => {
    const { text } = renderLayout(input());
    expect(text).toContain('Your application arrived');
    expect(text).toContain('We received it.');
    expect(text).toContain('We will write again soon.');
  });
});

describe('renderLayout action', () => {
  test('writes exactly one link, styled as a button, and its address in the text part', () => {
    const { html, text } = renderLayout(input({ action: ACTION }));
    const links = html.match(/<a\b[^>]*>/g) ?? [];
    expect(links).toHaveLength(1);
    const [link] = links;
    expect(link).toContain(`href="${ACTION.href}"`);
    expect(link).toContain(LAYOUT_COLOURS.brand);
    expect(link).toContain(LAYOUT_COLOURS.onBrand);
    expect(html).toContain('Open your application');
    const lines = text.split('\n').map((line) => line.trim());
    expect(lines).toContain(ACTION.href);
    expect(lines).toContain(ACTION.label);
  });

  test('writes no link and no address without an action', () => {
    const { html, text } = renderLayout(input());
    expect(html).not.toMatch(/<a\b/);
    expect(html).not.toContain('href=');
    expect(text).not.toContain('https://');
  });

  test('accepts an action on another allowed origin', () => {
    const { text } = renderLayout(
      input({ action: { label: 'Visit', href: 'https://example.org/contact' } }),
    );
    expect(text).toContain('https://example.org/contact');
  });

  test.each([
    ['a javascript address', 'javascript:alert(1)'],
    ['an origin that is not allowed', 'https://evil.example.net/apply'],
    ['an origin that only begins like an allowed one', 'https://app.example.org.evil.test/x'],
    ['the allowed origin on http', 'http://app.example.org/apply'],
    ['a user name', 'https://user@app.example.org/apply'],
    ['a user name and a password', 'https://user:secret@app.example.org/apply'],
    ['a user name that disguises the host', 'https://app.example.org@evil.example.net/apply'],
    ['no address', ''],
    ['a path with no origin', '/apply/42'],
  ])('refuses an action on %s as invalid at the action', (_name, href) => {
    const error = failure({ action: { label: 'Open', href } });
    expect(error.code).toBe('invalid');
    expect(error.field).toBe('action');
    expect(error.message).not.toContain('secret');
    expect(error.message).not.toContain('evil');
  });

  test('refuses an allowed origin on http that is not the loopback address as a config fault', () => {
    const error = failure({
      allowedOrigins: ['http://example.org'],
      action: { label: 'Open', href: 'http://example.org/apply' },
    });
    expect(error.code).toBe('config');
    expect(error.field).toBe('allowedOrigins');
  });

  test('refuses an allowed origin that is not an origin as a config fault', () => {
    for (const origin of ['example.org', 'https://example.org/path', 'https://example.org?x=1']) {
      const error = failure({
        allowedOrigins: [origin],
        action: { label: 'Open', href: 'https://example.org/x' },
      });
      expect(error.code).toBe('config');
      expect(error.field).toBe('allowedOrigins');
    }
  });

  test('accepts the loopback address on http', () => {
    const { html, text } = renderLayout(
      input({
        allowedOrigins: ['http://127.0.0.1:4321'],
        action: { label: 'Open', href: 'http://127.0.0.1:4321/apply' },
      }),
    );
    expect(html).toContain('http://127.0.0.1:4321/apply');
    expect(text).toContain('http://127.0.0.1:4321/apply');
  });
});

describe('renderLayout look', () => {
  const html = renderLayout(input({ action: ACTION })).html;

  test('sets the colours to the values of the theme tokens', () => {
    expect(LAYOUT_COLOURS).toEqual({
      brand: token('--mp-brand'),
      onBrand: token('--mp-on-brand'),
      ground: token('--ground'),
      ink: token('--ink'),
    });
  });

  test('sets one column 600 pixels wide', () => {
    expect(html).toMatch(/width\s*[=:]\s*"?600(px)?/);
    expect(html).not.toMatch(/width\s*[=:]\s*"?(6[1-9]\d|[7-9]\d\d|\d{4,})(px)?\b/);
  });

  test('writes the text in the system font stack', () => {
    const families = [...html.matchAll(/font-family\s*:\s*([^;"]+)/g)].map((m) => m[1] ?? '');
    expect(families.length).toBeGreaterThan(0);
    for (const family of families) {
      expect(family).toMatch(/-apple-system|system-ui|BlinkMacSystemFont|Segoe UI/);
      expect(family).toMatch(/sans-serif/);
    }
  });

  test('declares a light colour scheme', () => {
    expect(html).toMatch(/<meta\s+name="color-scheme"\s+content="light"/);
  });

  test('uses no colour that is not one of the layout colours', () => {
    const allowed = new Set(Object.values(LAYOUT_COLOURS).map((value) => value.toLowerCase()));
    const written = (html.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).map((value) => value.toLowerCase());
    expect(written.length).toBeGreaterThan(0);
    for (const colour of written) expect(allowed.has(colour)).toBe(true);
    expect(html).not.toMatch(/\b(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\(/i);
  });

  test('uses the brand colour on the button with the on-brand colour on it', () => {
    const [button] = html.match(/<a\b[^>]*>/g) ?? [];
    expect(button).toBeDefined();
    expect(button).toMatch(new RegExp(`background(-color)?\\s*:\\s*${LAYOUT_COLOURS.brand}`, 'i'));
    expect(button).toMatch(new RegExp(`[^-]color\\s*:\\s*${LAYOUT_COLOURS.onBrand}`, 'i'));
  });

  test('sets the page on the ground colour with the ink colour for text', () => {
    expect(html.toLowerCase()).toContain(LAYOUT_COLOURS.ground);
    expect(html.toLowerCase()).toContain(LAYOUT_COLOURS.ink);
  });
});

describe('renderLayout footer and language', () => {
  const FOOTERS = {
    en: 'This message was sent by Example Mission.',
    ro: 'Acest mesaj a fost trimis de Example Mission.',
    es: 'Este mensaje lo ha enviado Example Mission.',
  } as const;

  test.each(['en', 'ro', 'es'] as const)(
    'holds the footer in %s with the organisation name, and sets the document language',
    (locale) => {
      const { html, text } = renderLayout(input({ locale }));
      expect(html).toContain(FOOTERS[locale]);
      expect(text).toContain(FOOTERS[locale]);
      expect(html).toMatch(new RegExp(`<html[^>]*\\blang="${locale}"`));
    },
  );

  test('holds the footer of one language only', () => {
    const { html } = renderLayout(input({ locale: 'ro' }));
    expect(html).not.toContain(FOOTERS.en);
    expect(html).not.toContain(FOOTERS.es);
  });

  test('writes the organisation name as the wordmark at the top', () => {
    const { html } = renderLayout(input());
    const mark = html.indexOf('Example Mission');
    expect(mark).toBeGreaterThan(-1);
    expect(mark).toBeLessThan(html.indexOf('Your application arrived'));
  });

  test('hides the preheader and puts it before the heading', () => {
    const { html } = renderLayout(input({ preheader: 'Preview words' }));
    const at = html.indexOf('Preview words');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(html.indexOf('Your application arrived'));
    const before = html.slice(Math.max(0, at - 300), at);
    expect(before).toMatch(
      /display\s*:\s*none|max-height\s*:\s*0|opacity\s*:\s*0|visibility\s*:\s*hidden/,
    );
  });
});
