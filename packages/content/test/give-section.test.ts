/**
 * The giving section of Get involved (docs/plan/05-design.md §7): the first donate block of a page that gives
 * `giving` is drawn at `#give`, with the other ways to give folded into it, and the slot `before-call` stands
 * before a last block that is a call. Every text is invented.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import type { Block } from '../src/blocks.ts';
import Blocks from '../src/components/Blocks.astro';
import { giveHref } from '../src/components/give.ts';

const DONATE: Block = {
  key: 'bgivedonat1',
  type: 'donate',
  sentence: { en: 'Every camp is a gift' },
  link: { label: { en: 'Other ways' }, href: '/get-involved#bgiveother1' },
};
const OTHERS: Block = {
  key: 'bgiveother1',
  type: 'rich_text',
  body: { en: '## Other ways\n\nBy bank transfer to the invented account.' },
};
const CALL: Block = {
  key: 'bgivecalls1',
  type: 'call_to_action',
  line: { en: 'Come with us' },
  action: { kind: 'link', label: { en: 'Go' }, href: '/mission' },
};

async function draw(blocks: Block[], donateButtonId?: string): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(Blocks, {
    props: {
      blocks,
      locale: 'en',
      images: new Map(),
      src: (name: string) => name,
      actions: { donateButtonId },
      giving: {},
    },
    slots: { 'before-call': '<p>Before the call</p>' },
    partial: true,
  });
}

describe('the giving section', () => {
  it('holds the sentence, the form, and the other ways once, folded, without their own heading', async () => {
    const markup = await draw([DONATE, OTHERS, CALL], 'TESTBUTTON0001');
    expect(markup).toContain('id="give"');
    expect(markup).toContain('id="bgivedonat1"');
    expect(markup).toContain('Every camp is a gift');
    expect(markup.match(/<form\b/g)).toHaveLength(1);
    const details = /<details\b[\s\S]*?<\/details>/.exec(markup)?.[0] ?? '';
    expect(details).toContain('id="bgiveother1"');
    expect(details).toContain('By bank transfer');
    expect(details).not.toContain('<h2');
    expect(markup.match(/By bank transfer/g)).toHaveLength(1);
    expect(/<details\b[^>]*\bopen\b/.test(markup)).toBe(false);
  });

  it('opens the other ways where there is no donate action, and draws nothing with neither', async () => {
    const without = await draw([DONATE, OTHERS]);
    expect(without).not.toContain('<form');
    expect(/<details\b[^>]*\bopen\b/.test(without)).toBe(true);
    const bare: Block = { key: 'bgivedonat1', type: 'donate', sentence: { en: 'Every camp' } };
    expect(await draw([bare])).not.toContain('Every camp');
  });

  it('keeps the other ways as a section of their own when the link has no words to fold them under', async () => {
    const blank: Block = {
      ...DONATE,
      link: { label: { en: '{season.name}' }, href: '/get-involved#bgiveother1' },
    };
    const markup = await draw([blank, OTHERS], 'TESTBUTTON0001');
    expect(markup).toContain('By bank transfer');
    expect(markup).not.toContain('<details');
  });

  it('draws the slot before a last call, and after every block without one', async () => {
    const called = await draw([DONATE, CALL], 'TESTBUTTON0001');
    expect(called.indexOf('Before the call')).toBeLessThan(called.indexOf('Come with us'));
    expect(called.indexOf('Before the call')).toBeGreaterThan(called.indexOf('id="give"'));
    const open = await draw([CALL, DONATE], 'TESTBUTTON0001');
    expect(open.indexOf('Before the call')).toBeGreaterThan(open.indexOf('id="give"'));
  });
});

describe('giveHref', () => {
  it('is the section, with the host the visitor came from when there is one', () => {
    expect(giveHref()).toBe('/get-involved#give');
    expect(giveHref('')).toBe('/get-involved#give');
    expect(giveHref('news.example')).toBe('/get-involved?from=news.example#give');
  });
});
