// The summary at the top of a form refused for its fields (docs/slices/P1-09.md, decision 8 step 6, and
// ruling 20 after the review): one link per field at fault, each with the height of a touch target and
// still free to wrap onto more lines.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import type { FieldError } from '@platform/contact/fields';
import { translator } from '@platform/i18n';

import ErrorSummary from '../src/components/contact/ErrorSummary.astro';
import { testLocals } from './support/locals.ts';

const ERRORS: readonly FieldError[] = [
  { field: 'name', code: 'blank' },
  { field: 'body', code: 'too_short' },
];

const LABELS = { name: 'Your name', body: 'Your message' };

/** The class attribute of every link in the markup. */
function linkClasses(markup: string): string[][] {
  return [...markup.matchAll(/<a\b[^>]*\bclass="([^"]*)"/g)].map((match) =>
    (match[1] ?? '').split(/\s+/),
  );
}

describe('ErrorSummary', () => {
  test('draws one link per field at fault, to the field, with its label and its fault', async () => {
    const container = await AstroContainer.create();
    const markup = await container.renderToString(ErrorSummary, {
      props: { form: 'contact', errors: ERRORS, labels: LABELS },
      locals: testLocals('en'),
      partial: true,
    });
    expect(markup).toContain(translator('en')('contact.summary'));
    expect(markup).toContain('href="#contact-name"');
    expect(markup).toContain('href="#contact-body"');
    expect(linkClasses(markup)).toHaveLength(2);
  });

  test('gives each link the height of a touch target and lets its words wrap', async () => {
    const container = await AstroContainer.create();
    const markup = await container.renderToString(ErrorSummary, {
      props: { form: 'contact', errors: ERRORS, labels: LABELS },
      locals: testLocals('en'),
      partial: true,
    });
    const links = linkClasses(markup);
    expect(links).toHaveLength(2);
    for (const classes of links) {
      // A minimum height holds only on a box that is not inline: the link is an inline flex box.
      expect(classes).toContain('min-h-target');
      expect(classes).toContain('inline-flex');
      expect(classes).toContain('items-center');
      // It wraps: no width of its own past the line, a long word broken, and nothing that keeps one line.
      expect(classes).toContain('max-w-full');
      expect(classes).toContain('wrap-break-word');
      expect(classes).not.toContain('whitespace-nowrap');
      expect(classes).not.toContain('truncate');
    }
  });

  test('draws nothing without a fault', async () => {
    const container = await AstroContainer.create();
    const markup = await container.renderToString(ErrorSummary, {
      props: { form: 'contact', errors: [], labels: LABELS },
      locals: testLocals('en'),
      partial: true,
    });
    expect(markup.trim()).toBe('');
  });
});
