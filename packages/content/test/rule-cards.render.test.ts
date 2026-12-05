/**
 * `RuleCards.astro` drawn through Astro's container API (docs/slices/P1-07.md, decision 9; acceptance test
 * 15). Written from the specification. The markup is split at each card's title, so each card's icons and
 * items are counted between its title and the next one; the words of a tone are counted over the block,
 * since they stand beside the title, before or after it.
 *
 * The icons are the design system's (`@robyrew/ui/icons`): `check` for a `do` card and `x` for a `dont`
 * card, known here by the outline of their paths, so that a drawing of another glyph fails.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import { type Translated } from '@platform/forms/definition';
import { translator, type Locale } from '@platform/i18n';

import Blocks from '../src/components/Blocks.astro';
import RuleCards from '../src/components/RuleCards.astro';
import { type Block } from '../src/blocks.ts';
import { type Values } from '../src/values.ts';

type Component = Parameters<AstroContainer['renderToString']>[0];
type Tone = 'do' | 'dont' | 'bring' | 'note';

const LOCALES: Locale[] = ['en', 'ro', 'es'];
const TONES: Tone[] = ['do', 'dont', 'bring', 'note'];
const BLOCK_KEY = 'b0000000010';

/** The outlines of `check` and `x` in `@robyrew/ui/icons`. */
const CHECK_PATH = 'm5 12.5 4.5 4.5L19 7.5';
const CROSS_PATH = 'M6.5 6.5l11 11M17.5 6.5l-11 11';

async function render(component: Component, props: Record<string, unknown>): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(component, { props, partial: true });
}

/* ---------------------------------------------------------------------------------------------------- */
/* A small reader of the markup                                                                          */
/* ---------------------------------------------------------------------------------------------------- */

interface Element {
  tag: string;
  attributes: Map<string, string>;
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function unescapeEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z]+));/g, (whole, hex, dec, name) => {
    if (typeof hex === 'string') return String.fromCodePoint(Number.parseInt(hex, 16));
    if (typeof dec === 'string') return String.fromCodePoint(Number.parseInt(dec, 10));
    return typeof name === 'string' ? (NAMED[name] ?? whole) : whole;
  });
}

const TAG = /<!--[\s\S]*?-->|<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function elementsOf(markup: string): Element[] {
  const elements: Element[] = [];
  for (const match of markup.matchAll(TAG)) {
    const [, closing, tag, rest] = match;
    if (closing === undefined || tag === undefined || closing === '/') continue;
    const attributes = new Map<string, string>();
    for (const attribute of (rest ?? '').matchAll(ATTRIBUTE)) {
      const [, name, double, single, bare] = attribute;
      if (name === undefined) continue;
      attributes.set(name.toLowerCase(), unescapeEntities(double ?? single ?? bare ?? ''));
    }
    elements.push({ tag: tag.toLowerCase(), attributes });
  }
  return elements;
}

/** The text of the markup, a space where a tag was. */
function textOf(markup: string): string {
  return unescapeEntities(markup.replace(TAG, ' ')).replace(/\s+/g, ' ').trim();
}

function count(text: string, part: string): number {
  return text.split(part).length - 1;
}

interface Icon {
  hidden: boolean;
  paths: string[];
}

/** Each `svg` of the markup: its path outlines, and whether it or the element just around it is hidden. */
function iconsOf(markup: string): Icon[] {
  const icons: Icon[] = [];
  for (const match of markup.matchAll(/<svg\b[\s\S]*?<\/svg>/g)) {
    const [svg, ...inner] = elementsOf(match[0]);
    const before = elementsOf(markup.slice(0, match.index)).at(-1);
    const hidden =
      svg?.attributes.get('aria-hidden') === 'true' ||
      before?.attributes.get('aria-hidden') === 'true';
    icons.push({
      hidden,
      paths: inner
        .filter((element) => element.tag === 'path')
        .map((element) => (element.attributes.get('d') ?? '').trim()),
    });
  }
  return icons;
}

const isCheck = (icon: Icon): boolean => icon.paths.includes(CHECK_PATH);
const isCross = (icon: Icon): boolean => icon.paths.includes(CROSS_PATH);

/** The markup of each card: from its title to the next card's title, or to the end. */
function segments(markup: string, titles: string[]): string[] {
  const starts = titles.map((title) => markup.indexOf(title));
  for (const start of starts) expect(start).toBeGreaterThanOrEqual(0);
  return starts.map((start, at) => markup.slice(start, starts[at + 1] ?? markup.length));
}

/** The texts of the elements a sighted reader does not see (`sr-only`), as written in the markup. */
function hiddenTexts(markup: string): string[] {
  const found: string[] = [];
  const opening = /<([a-z]+)\b[^>]*\bclass\s*=\s*"[^"]*\bsr-only\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/g;
  for (const match of markup.matchAll(opening)) {
    const [, , inner] = match;
    found.push(textOf(inner ?? '').replace(/[\s:;,.–—-]+$/u, ''));
  }
  return found;
}

/** Each heading element of the markup: its level and its text. */
function headingsOf(markup: string): { level: number; text: string }[] {
  return [...markup.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/g)].map((match) => ({
    level: Number(match[1]),
    text: textOf(match[2] ?? ''),
  }));
}

/* ---------------------------------------------------------------------------------------------------- */
/* Fixtures                                                                                              */
/* ---------------------------------------------------------------------------------------------------- */

const T = (en: string): Translated => ({ en });
const ALL = (text: string): Translated => ({ en: text, ro: text, es: text });

function itemKey(card: number, item: number): string {
  return `i${String(card).padStart(2, '0')}${String(item).padStart(8, '0')}`;
}

interface CardSpec {
  tone: Tone;
  title: string;
  items: Translated[];
}

function ruleCards(cards: CardSpec[], heading?: Translated): Block {
  return {
    key: BLOCK_KEY,
    type: 'rule_cards',
    ...(heading === undefined ? {} : { heading }),
    cards: cards.map((card, at) => ({
      tone: card.tone,
      title: ALL(card.title),
      items: card.items.map((text, i) => ({ key: itemKey(at, i), text })),
    })),
  };
}

/** One card of each tone, in order, with two, three, one and two items. */
const FOUR: CardSpec[] = [
  { tone: 'do', title: 'Title Alpha', items: [ALL('Item Alpha one'), ALL('Item Alpha two')] },
  {
    tone: 'dont',
    title: 'Title Bravo',
    items: [ALL('Item Bravo one'), ALL('Item Bravo two'), ALL('Item Bravo three')],
  },
  { tone: 'bring', title: 'Title Charlie', items: [ALL('Item Charlie one')] },
  { tone: 'note', title: 'Title Delta', items: [ALL('Item Delta one'), ALL('Item Delta two')] },
];

async function draw(block: Block, locale: Locale = 'en', values?: Values): Promise<string> {
  return render(RuleCards, { block, locale, ...(values === undefined ? {} : { values }) });
}

/* ---------------------------------------------------------------------------------------------------- */
/* Acceptance test 15                                                                                    */
/* ---------------------------------------------------------------------------------------------------- */

describe('acceptance test 15: RuleCards draws a card per entry', () => {
  it('draws each title once, in order, and the heading', async () => {
    const markup = await draw(ruleCards(FOUR, ALL('Rules heading')));
    const text = textOf(markup);
    expect(count(text, 'Rules heading')).toBe(1);
    const places = FOUR.map((card) => text.indexOf(card.title));
    for (const card of FOUR) expect(count(text, card.title)).toBe(1);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
    expect(text.indexOf('Rules heading')).toBeLessThan(places[0] ?? -1);
  });

  it('draws each item text once, under its own card, as an item of a list', async () => {
    const markup = await draw(ruleCards(FOUR));
    const parts = segments(
      markup,
      FOUR.map((card) => card.title),
    );
    FOUR.forEach((card, at) => {
      const part = parts[at] ?? '';
      expect(elementsOf(part).filter((element) => element.tag === 'li')).toHaveLength(
        card.items.length,
      );
      for (const item of card.items) expect(count(textOf(part), item.en)).toBe(1);
    });
  });

  it('draws the texts in the locale, and English where the locale has none', async () => {
    const block = ruleCards([
      {
        tone: 'do',
        title: 'Title Alpha',
        items: [{ en: 'In English', ro: 'În română' }, T('Only English')],
      },
    ]);
    const text = textOf(await draw(block, 'ro'));
    expect(text).toContain('În română');
    expect(text).not.toContain('In English');
    expect(text).toContain('Only English');
  });

  it('draws each title in the locale, and in English where the locale has none', async () => {
    const block: Block = {
      key: BLOCK_KEY,
      type: 'rule_cards',
      cards: [
        {
          tone: 'do',
          title: { en: 'Title in English', ro: 'Titlu în română' },
          items: [{ key: itemKey(0, 0), text: ALL('Item Alpha one') }],
        },
        {
          tone: 'note',
          title: T('Title Bravo only English'),
          items: [{ key: itemKey(1, 0), text: ALL('Item Bravo one') }],
        },
      ],
    };
    const headings = headingsOf(await draw(block, 'ro')).map((heading) => heading.text);
    expect(headings.some((heading) => heading.includes('Titlu în română'))).toBe(true);
    expect(headings.some((heading) => heading.includes('Title in English'))).toBe(false);
    expect(headings.some((heading) => heading.includes('Title Bravo only English'))).toBe(true);
  });

  it("draws a title holding a variable with the variable's value", async () => {
    const block = ruleCards([
      { tone: 'bring', title: 'Pack by {season.start}', items: [ALL('Item Alpha one')] },
    ]);
    const values: Values = new Map([['season.start', '1 July']]);
    const headings = headingsOf(await draw(block, 'en', values)).map((heading) => heading.text);
    expect(headings.some((heading) => heading.includes('Pack by 1 July'))).toBe(true);
    expect(headings.some((heading) => heading.includes('{season.start}'))).toBe(false);
  });
});

describe("acceptance test 15: the level of the titles, by the lead's ruling", () => {
  it('draws each title as an h2 when the block has no heading', async () => {
    const headings = headingsOf(await draw(ruleCards(FOUR)));
    for (const card of FOUR) {
      const found = headings.filter((heading) => heading.text.includes(card.title));
      expect(found).toHaveLength(1);
      expect(found[0]?.level).toBe(2);
    }
    expect(headings.filter((heading) => heading.level !== 2)).toEqual([]);
  });

  it('draws the heading as an h2 and each title as an h3 under it', async () => {
    const headings = headingsOf(await draw(ruleCards(FOUR, ALL('Rules heading'))));
    expect(headings.filter((heading) => heading.text === 'Rules heading')).toEqual([
      { level: 2, text: 'Rules heading' },
    ]);
    for (const card of FOUR) {
      const found = headings.filter((heading) => heading.text.includes(card.title));
      expect(found).toHaveLength(1);
      expect(found[0]?.level).toBe(3);
    }
    expect(headings[0]?.text).toBe('Rules heading');
  });
});

describe('acceptance test 15: the icons of the tones', () => {
  it('marks each item of a do card with the check icon and no cross', async () => {
    const parts = segments(
      await draw(ruleCards(FOUR)),
      FOUR.map((card) => card.title),
    );
    const icons = iconsOf(parts[0] ?? '');
    expect(icons.filter(isCheck)).toHaveLength(2);
    expect(icons.filter(isCross)).toHaveLength(0);
  });

  it('marks each item of a dont card with the cross icon and no check', async () => {
    const parts = segments(
      await draw(ruleCards(FOUR)),
      FOUR.map((card) => card.title),
    );
    const icons = iconsOf(parts[1] ?? '');
    expect(icons.filter(isCross)).toHaveLength(3);
    expect(icons.filter(isCheck)).toHaveLength(0);
  });

  it('marks the items of bring and note cards with neither icon, as list items', async () => {
    const parts = segments(
      await draw(ruleCards(FOUR)),
      FOUR.map((card) => card.title),
    );
    for (const at of [2, 3]) {
      const part = parts[at] ?? '';
      const icons = iconsOf(part);
      expect(icons.filter(isCheck)).toHaveLength(0);
      expect(icons.filter(isCross)).toHaveLength(0);
      expect(elementsOf(part).filter((element) => element.tag === 'li')).toHaveLength(
        FOUR[at]?.items.length ?? -1,
      );
    }
  });

  it('hides every icon from screen readers', async () => {
    const icons = iconsOf(await draw(ruleCards(FOUR)));
    expect(icons.filter((icon) => isCheck(icon) || isCross(icon))).toHaveLength(5);
    for (const icon of icons) expect(icon.hidden).toBe(true);
  });

  it('gives no icon a name of its own', async () => {
    const svgs = elementsOf(await draw(ruleCards(FOUR))).filter((element) => element.tag === 'svg');
    expect(svgs.length).toBeGreaterThanOrEqual(5);
    for (const svg of svgs) {
      expect(svg.attributes.get('role')).not.toBe('img');
      expect(svg.attributes.has('aria-label')).toBe(false);
    }
  });
});

describe('acceptance test 15: the tone said in words', () => {
  for (const locale of LOCALES) {
    it(`says each card's tone in ${locale}, hidden from sight`, async () => {
      const t = translator(locale);
      const hidden = hiddenTexts(await draw(ruleCards(FOUR), locale));
      for (const tone of TONES) {
        const words = t(`blocks.ruleCards.${tone}`);
        expect(words.length).toBeGreaterThan(0);
        expect(hidden.filter((text) => text === words)).toHaveLength(1);
      }
    });
  }

  it('says the tone once per card, for two cards of one tone', async () => {
    const block = ruleCards([
      { tone: 'dont', title: 'Title Alpha', items: [ALL('One')] },
      { tone: 'dont', title: 'Title Bravo', items: [ALL('Two')] },
    ]);
    const hidden = hiddenTexts(await draw(block));
    expect(
      hidden.filter((text) => text === translator('en')('blocks.ruleCards.dont')),
    ).toHaveLength(2);
    expect(hidden.filter((text) => text === translator('en')('blocks.ruleCards.do'))).toHaveLength(
      0,
    );
  });
});

describe('acceptance test 15: what does not resolve is left out', () => {
  const NONE: Values = new Map();

  it('leaves out an item whose text holds a variable without a value', async () => {
    const block = ruleCards([
      {
        tone: 'do',
        title: 'Title Alpha',
        items: [ALL('Arrive on {season.start}'), ALL('Kept item')],
      },
    ]);
    const markup = await draw(block, 'en', NONE);
    const text = textOf(markup);
    expect(text).toContain('Kept item');
    expect(text).not.toContain('Arrive on');
    expect(text).not.toContain('{season.start}');
    expect(elementsOf(markup).filter((element) => element.tag === 'li')).toHaveLength(1);
    expect(iconsOf(markup).filter(isCheck)).toHaveLength(1);
  });

  it('draws an item whose variable has a value, with the value', async () => {
    const block = ruleCards([
      { tone: 'do', title: 'Title Alpha', items: [ALL('Arrive on {season.start}')] },
    ]);
    const values: Values = new Map([['season.start', '1 July']]);
    expect(textOf(await draw(block, 'en', values))).toContain('Arrive on 1 July');
  });

  it('does not draw a card whose items are all left out, and draws the others', async () => {
    const block = ruleCards([
      {
        tone: 'do',
        title: 'Title Alpha',
        items: [ALL('{season.start}'), ALL('Also {cost.north}')],
      },
      { tone: 'note', title: 'Title Bravo', items: [ALL('Kept item')] },
    ]);
    const markup = await draw(block, 'en', NONE);
    const text = textOf(markup);
    expect(text).not.toContain('Title Alpha');
    expect(text).toContain('Title Bravo');
    expect(iconsOf(markup).filter(isCheck)).toHaveLength(0);
    const hidden = hiddenTexts(markup);
    expect(hidden).not.toContain(translator('en')('blocks.ruleCards.do'));
    expect(hidden).toContain(translator('en')('blocks.ruleCards.note'));
  });

  it('does not draw a card whose title does not resolve, and draws the others', async () => {
    const block: Block = {
      key: BLOCK_KEY,
      type: 'rule_cards',
      cards: [
        {
          tone: 'dont',
          title: ALL('Title Alpha {season.start}'),
          items: [{ key: itemKey(0, 0), text: ALL('Item Alpha one') }],
        },
        {
          tone: 'note',
          title: ALL('Title Bravo'),
          items: [{ key: itemKey(1, 0), text: ALL('Item Bravo one') }],
        },
      ],
    };
    const markup = await draw(block, 'en', NONE);
    const text = textOf(markup);
    expect(text).not.toContain('Title Alpha');
    expect(text).not.toContain('Item Alpha one');
    expect(text).toContain('Title Bravo');
    expect(text).toContain('Item Bravo one');
    expect(iconsOf(markup).filter(isCross)).toHaveLength(0);
    expect(elementsOf(markup).filter((element) => element.tag === 'li')).toHaveLength(1);
  });

  it('does not draw a block whose cards are all left out, heading included', async () => {
    const block = ruleCards(
      [
        { tone: 'do', title: 'Title Alpha', items: [ALL('{season.start}')] },
        { tone: 'bring', title: 'Title Bravo', items: [ALL('{season.end} too')] },
      ],
      ALL('Rules heading'),
    );
    const markup = await draw(block, 'en', NONE);
    expect(elementsOf(markup)).toEqual([]);
    expect(textOf(markup)).toBe('');
  });

  it('does not draw a block through Blocks whose cards are all left out', async () => {
    const block = ruleCards([{ tone: 'do', title: 'Title Alpha', items: [ALL('{season.start}')] }]);
    const markup = await render(Blocks, {
      blocks: [block],
      locale: 'en',
      images: new Map(),
      src: (name: string) => `/files/${name}`,
      values: NONE,
    });
    expect(textOf(markup)).not.toContain('Title Alpha');
    expect(elementsOf(markup).filter((element) => element.tag === 'li')).toHaveLength(0);
  });

  it('is drawn by Blocks, card by card', async () => {
    const markup = await render(Blocks, {
      blocks: [ruleCards(FOUR)],
      locale: 'en',
      images: new Map(),
      src: (name: string) => `/files/${name}`,
    });
    const text = textOf(markup);
    for (const card of FOUR) expect(text).toContain(card.title);
    expect(iconsOf(markup).filter(isCheck)).toHaveLength(2);
    expect(iconsOf(markup).filter(isCross)).toHaveLength(3);
  });
});

describe('acceptance test 15: what the markup and the sources may not hold', () => {
  it('writes no style attribute and no attribute starting with on', async () => {
    const markup = await draw(ruleCards(FOUR, ALL('Rules heading')));
    for (const element of elementsOf(markup)) {
      for (const name of element.attributes.keys()) {
        expect(name, `an attribute of <${element.tag}>`).not.toBe('style');
        expect(name.startsWith('on'), `an attribute of <${element.tag}>`).toBe(false);
      }
    }
  });

  it('writes a text holding markup as text', async () => {
    const block = ruleCards([
      { tone: 'note', title: 'Title Alpha', items: [ALL('<b>bold</b> & "q"')] },
    ]);
    const markup = await draw(block);
    expect(elementsOf(markup).filter((element) => element.tag === 'b')).toHaveLength(0);
    expect(textOf(markup)).toContain('<b>bold</b> & "q"');
  });

  for (const name of ['RuleCards.astro', 'RuleCard.astro']) {
    it(`${name} holds no set:html, no style attribute and no define:vars`, () => {
      const source = readFileSync(
        fileURLToPath(new URL(`../src/components/${name}`, import.meta.url)),
        'utf8',
      );
      expect(source).not.toContain('set:html');
      expect(source).not.toMatch(/\sstyle\s*=|define:vars/);
    });
  }
});
