/**
 * The give band without a button id (docs/slices/P1-07.md, acceptance test 19; after the review of part 1,
 * ruling 9): the band draws its sentence and its link to the other ways to give, and nothing of the donate
 * action, neither a form nor a button nor a hidden field. The one instance of the browser tests with a
 * database has a button id, so this half of test 19 is held here; the band with an id is the browser's.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import { translator } from '@platform/i18n';

import Blocks from '../src/components/Blocks.astro';
import { type Block } from '../src/blocks.ts';
import { type PublicImage } from '../src/public.ts';

const OTHER_WAYS = '/get-involved#other-ways';
const BUTTON = 'EXAMPLEBUTTON1';

const band: Block = {
  key: 'b0000000005',
  type: 'donate',
  sentence: { en: 'Every gift buys paint for a schoolyard.' },
  link: { label: { en: 'Other ways to give' }, href: OTHER_WAYS },
};

/** The band drawn through the page's blocks with the site's `actions`. */
async function drawn(actions: Record<string, string>): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(Blocks, {
    props: {
      blocks: [band],
      locale: 'en',
      images: new Map<string, PublicImage>(),
      src: (name: string) => `/files/${name}`,
      actions,
    },
    partial: true,
  });
}

/** The address of every link in `markup`, in order. */
function linksOf(markup: string): string[] {
  return [...markup.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((match) => match[1] ?? '');
}

describe('the give band without a button id', () => {
  it.each([
    ['no action', {}],
    ['an empty button id', { donateButtonId: '' }],
    ['the apply action alone', { apply: '/apply/2027-summer' }],
  ])('draws its sentence and only its link, with %s', async (_, actions) => {
    const markup = await drawn(actions);

    expect(markup).toContain('Every gift buys paint for a schoolyard.');
    expect(linksOf(markup)).toEqual([OTHER_WAYS]);
    expect(markup).toContain('Other ways to give');
    expect(markup).not.toMatch(/<form\b/);
    expect(markup).not.toMatch(/<button\b/);
    expect(markup).not.toMatch(/<input\b/);
    expect(markup).not.toContain(translator('en')('shell.donate'));
  });

  it('draws the donate form beside the link once a button id is given', async () => {
    const markup = await drawn({ donateButtonId: BUTTON });

    expect(linksOf(markup)).toEqual([OTHER_WAYS]);
    expect(markup).toMatch(/<form\b/);
    expect(markup).toContain(BUTTON);
    expect(markup).toContain(translator('en')('shell.donate'));
  });
});

/**
 * The design pass of 2026-12-09: the band's sentence is body text, one step below the heading size it had,
 * so that it does not read as a heading; the band stands out by its panel. The browser tests measure it on
 * the home page and on Get involved (tests/e2e/specs/home.spec.ts, pages.spec.ts).
 */
describe('the give band sentence', () => {
  it('is a paragraph at the body size inside the band panel, with no heading', async () => {
    const markup = await drawn({ donateButtonId: BUTTON });

    const panel = /<div\b[^>]*\bdata-donate-panel\b[^>]*>/.exec(markup)?.[0] ?? '';
    expect(panel).toMatch(/\bclass="[^"]*\bbg-ground-2\b/);
    expect(panel).toMatch(/\bclass="[^"]*\brounded-card\b/);
    const sentence = /<p\b[^>]*>\s*Every gift buys paint for a schoolyard\.\s*<\/p>/.exec(
      markup,
    )?.[0];
    expect(sentence).toBeDefined();
    const classes = /\bclass="([^"]*)"/.exec(sentence ?? '')?.[1]?.split(/\s+/) ?? [];
    expect(classes).toContain('text-body');
    expect(classes).not.toContain('text-heading');
    expect(classes).not.toContain('text-title');
    expect(markup.indexOf('data-donate-panel')).toBeLessThan(markup.indexOf(sentence ?? '<none>'));
    expect(markup).not.toMatch(/<h[1-6]\b/);
  });
});
