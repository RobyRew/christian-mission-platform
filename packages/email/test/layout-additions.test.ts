/**
 * The two additions to the base template (docs/slices/P1-14.md, decision 12 and acceptance test 8): a code
 * of 1 to 32 characters in a row of its own, and a plain footer link on an allowed origin. And the paragraphs a page
 * shows of a message before it goes (docs/slices/P1-22.md, 3.1), read back from its text part.
 */
import { describe, expect, test } from 'vitest';

import { EmailError } from '../src/errors.ts';
import { LAYOUT_COLOURS, paragraphsOf, renderLayout, type LayoutInput } from '../src/layout.ts';

function input(patch: Partial<LayoutInput> = {}): LayoutInput {
  return {
    locale: 'en',
    orgName: 'Example Mission',
    heading: 'Your sign-in code',
    paragraphs: ['Use the code below.'],
    allowedOrigins: ['https://app.example.org', 'https://example.org'],
    ...patch,
  };
}

const ACTION = { label: 'Open the table', href: 'https://app.example.org/admin/applications' };
const FOOTER_LINK = {
  label: 'Change these emails',
  href: 'https://app.example.org/settings/notifications',
};

function failure(patch: Partial<LayoutInput>): EmailError {
  try {
    renderLayout(input(patch));
  } catch (error) {
    expect(error).toBeInstanceOf(EmailError);
    if (error instanceof EmailError) return error;
  }
  throw new Error('renderLayout did not throw');
}

/** The `<tr>` … `</tr>` that holds the text, or undefined. */
function rowHolding(html: string, text: string): string | undefined {
  return html.split(/(?=<tr\b)/).find((part) => part.includes(text) && part.includes('</tr>'));
}

function visibleText(fragment: string): string {
  return fragment.replace(/<[^>]*>/g, '').trim();
}

/** The links whose style fills them with the brand colour: the buttons. */
function buttons(html: string): string[] {
  return (html.match(/<a\b[^>]*>/g) ?? []).filter((link) =>
    new RegExp(`background(-color)?\\s*:\\s*${LAYOUT_COLOURS.brand}`, 'i').test(link),
  );
}

describe('8. renderLayout code', () => {
  test('8. writes {{code}} once, in a row of its own', () => {
    const { html } = renderLayout(input({ code: '{{code}}' }));
    expect(html.split('{{code}}')).toHaveLength(2);
    const row = rowHolding(html, '{{code}}');
    expect(row).toBeDefined();
    expect(visibleText(row ?? '')).toBe('{{code}}');
  });

  test('8. draws the code larger than a paragraph', () => {
    const { html } = renderLayout(input({ code: '{{code}}' }));
    const sizes = [
      ...(rowHolding(html, '{{code}}') ?? '').matchAll(/font-size\s*:\s*(\d+)px/g),
    ].map((match) => Number(match[1]));
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.max(...sizes)).toBeGreaterThan(16);
  });

  test('8. puts the code on a line of its own in the text part, once', () => {
    const { text } = renderLayout(input({ code: '{{code}}' }));
    expect(text.split('{{code}}')).toHaveLength(2);
    expect(text.split('\n').map((line) => line.trim())).toContain('{{code}}');
  });

  test('8. escapes the code in the HTML and leaves it as written in the text part', () => {
    const { html, text } = renderLayout(input({ code: '<b>&"1</b>' }));
    expect(html).not.toContain('<b>&');
    expect(html).toContain('&lt;b&gt;&amp;&quot;1&lt;/b&gt;');
    expect(text.split('\n').map((line) => line.trim())).toContain('<b>&"1</b>');
  });

  test('8. takes a code of 32 characters', () => {
    const code = 'A'.repeat(32);
    const { html, text } = renderLayout(input({ code }));
    expect(html).toContain(code);
    expect(text).toContain(code);
  });

  test('8. refuses a code of 33 characters', () => {
    const error = failure({ code: 'A'.repeat(33) });
    expect(error.code).toBe('invalid');
  });

  test('8. refuses an empty code', () => {
    const error = failure({ code: '' });
    expect(error.code).toBe('invalid');
  });

  test('8. without a code no code row is written', () => {
    const { html } = renderLayout(input());
    expect(html).not.toContain('{{code}}');
  });
});

describe('8. renderLayout footerLink', () => {
  test('8. writes the footer link, escaped, after the paragraphs, and in the text part', () => {
    const { html, text } = renderLayout(
      input({ footerLink: { label: 'Change <these> emails', href: FOOTER_LINK.href } }),
    );
    expect(html).toContain(`href="${FOOTER_LINK.href}"`);
    expect(html).toContain('Change &lt;these&gt; emails');
    expect(html).not.toContain('<these>');
    expect(html.indexOf('Change &lt;these&gt; emails')).toBeGreaterThan(
      html.indexOf('Use the code below.'),
    );
    expect(text).toContain('Change <these> emails');
    expect(text).toContain(FOOTER_LINK.href);
  });

  test.each([
    ['an origin that is not allowed', 'https://evil.example.net/settings'],
    ['a javascript address', 'javascript:alert(1)'],
    ['plain http on a public host', 'http://app.example.org/settings'],
    ['a user name', 'https://user@app.example.org/settings'],
    ['a path with no origin', '/settings/notifications'],
  ])('8. refuses a footer link on %s', (_name, href) => {
    const error = failure({ footerLink: { label: 'Change these emails', href } });
    expect(error.code).toBe('invalid');
    expect(error.message).not.toContain('evil');
  });

  test('8. a message with a footer link and an action holds one button', () => {
    const { html } = renderLayout(input({ action: ACTION, footerLink: FOOTER_LINK }));
    expect(html.match(/<a\b/g) ?? []).toHaveLength(2);
    const found = buttons(html);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(`href="${ACTION.href}"`);
  });

  test('8. a message with a footer link and no action holds no button', () => {
    const { html } = renderLayout(input({ footerLink: FOOTER_LINK }));
    expect(html.match(/<a\b/g) ?? []).toHaveLength(1);
    expect(buttons(html)).toHaveLength(0);
  });

  test('8. a code, an action and a footer link together still hold one button', () => {
    const { html } = renderLayout(
      input({ code: '{{code}}', action: ACTION, footerLink: FOOTER_LINK }),
    );
    expect(buttons(html)).toHaveLength(1);
    expect(html.split('{{code}}')).toHaveLength(2);
  });
});

// Added by the lead after the mutation checks of part 1.
describe('8. a code that holds a control character', () => {
  test.each(['12\u000734', 'AB\u0000CD', '12\n34', '\u001b[0m'])('is refused (%j)', (code) => {
    expect(() => renderLayout(input({ code }))).toThrow(EmailError);
    try {
      renderLayout(input({ code }));
    } catch (error) {
      expect(error).toMatchObject({ code: 'invalid', field: 'code' });
    }
  });
});

describe('the paragraphs of a message', () => {
  const PARAGRAPHS = ['The first one.', 'The second one,\non two lines.', 'The last one.'];

  test.each([
    ['with a button', { action: ACTION }],
    ['without one', {}],
    ['with a link in its footer', { footerLink: FOOTER_LINK }],
    ['with both', { action: ACTION, footerLink: FOOTER_LINK }],
  ])('%s are those it was made of, and nothing of what stands around them', (_, patch) => {
    const { text } = renderLayout(input({ paragraphs: PARAGRAPHS, ...patch }));
    expect(paragraphsOf(text)).toEqual(PARAGRAPHS);
  });

  test('are none for a message of a heading alone', () => {
    expect(paragraphsOf(renderLayout(input({ paragraphs: [] })).text)).toEqual([]);
  });
});
