/**
 * Acceptance test 23 of docs/slices/P1-01.md, part 1 (decision 13, "packages/content"): the block library
 * drawn through Astro's container API with the values of a season's variables. A text whose variables all
 * have a value is drawn with them; a text with one that has none resolves to nothing: an optional field is
 * not drawn, and a block that loses a required text is left out. Rich text resolves in its text and link
 * text after parsing, never in an address, so a value never becomes syntax.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import { type SeasonFacts, seasonValues } from '@platform/core/season/variables';

import Blocks from '../src/components/Blocks.astro';
import { type Block } from '../src/blocks.ts';
import { siteDateLocale } from '../src/dates.ts';
import { fallbackLang, pageValues } from '../src/values.ts';

type Locale = 'en' | 'ro' | 'es';

const LOCALES: readonly Locale[] = ['en', 'ro', 'es'];

/** The markup the blocks draw, as a fragment. */
async function draw(props: {
  blocks: Block[];
  locale: Locale;
  values?: ReadonlyMap<string, string> | undefined;
}): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(Blocks, {
    props: { images: new Map(), src: (name: string) => `/files/${name}`, ...props },
    partial: true,
  });
}

/* A small reader of the markup, as in rendering.test.ts: elements with their attributes, and the text. */

interface Element {
  tag: string;
  attributes: Map<string, string>;
}

interface Reading {
  elements: Element[];
  text: string;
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

function read(markup: string): Reading {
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
  // Each tag becomes a space, so that the words on either side of one stay apart.
  return { elements, text: unescapeEntities(markup.replace(TAG, ' ')).replace(/\s+/g, ' ') };
}

function all(reading: Reading, tag: string): Element[] {
  return reading.elements.filter((element) => element.tag === tag);
}

function hasBlock(reading: Reading, key: string): boolean {
  return reading.elements.some((element) => element.attributes.get('id') === key);
}

/* Fixtures */

const HERO_KEY = 'bherokey001';
const DONATE_KEY = 'bdonatekey1';
const RICH_KEY = 'brichtext01';

const FACTS: SeasonFacts = {
  name: { en: 'Example Camps 2027', ro: 'Tabere Example 2027' },
  registrationOpensOn: '2026-11-01',
  registrationClosesOn: '2027-05-31',
  trainingDay: '2027-07-10',
  startsOn: '2027-08-02',
  endsOn: '2027-08-13',
  evaluationDay: '2027-08-28',
  answersOn: null,
  contributionDueOn: null,
  travelDueOn: null,
  statedAge: null,
  startHour: null,
  trainingHour: '10:00',
  trainingVenue: 'Example Community Hall',
  trainingAddress: '1 Example Street, Example Town',
  costs: [],
};

/** A calendar day written as decision 13 writes it, in `locale`. */
/** A day as the public site writes it: English as British English, day before month (concept C, D-44). */
function longDate(locale: Locale, year: number, month: number, day: number): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

function donate(): Block {
  return {
    key: DONATE_KEY,
    type: 'donate',
    sentence: { en: 'Give with joy' },
    link: { label: { en: 'Other ways' }, href: '/contact' },
  };
}

describe('test 23: a block text with a variable and the values of the season', () => {
  it.each(LOCALES)(
    'renders {season.start} as the date in the language of the page (%s)',
    async (locale) => {
      const hero: Block = {
        key: HERO_KEY,
        type: 'hero',
        headline: {
          en: 'Camp starts {season.start}',
          ro: 'Tabăra începe {season.start}',
          es: 'El campamento empieza {season.start}',
        },
      };
      const words = { en: 'Camp starts', ro: 'Tabăra începe', es: 'El campamento empieza' }[locale];

      const reading = read(
        await draw({
          blocks: [hero],
          locale,
          values: seasonValues(FACTS, locale),
        }),
      );

      expect(reading.text).toContain(`${words} ${longDate(locale, 2027, 8, 2)}`);
      expect(reading.text).not.toContain('{season.start}');
    },
  );

  it('writes the dates of each language differently, so the language is seen to count', () => {
    expect(new Set(LOCALES.map((locale) => longDate(locale, 2027, 8, 2))).size).toBe(3);
  });

  it('resolves the English text of a field with no text in the language, with the values given', async () => {
    const hero: Block = {
      key: HERO_KEY,
      type: 'hero',
      headline: { en: 'Camp starts {season.start}' },
    };
    const values = new Map([['season.start', '2 de agosto de 2027']]);

    const reading = read(await draw({ blocks: [hero], locale: 'es', values }));

    expect(reading.text).toContain('Camp starts 2 de agosto de 2027');
  });

  it('resolves every variable of a text', async () => {
    const hero: Block = {
      key: HERO_KEY,
      type: 'hero',
      headline: { en: '{season.name}: {season.start} to {season.end}' },
    };
    const values = new Map([
      ['season.name', 'Example Camps'],
      ['season.start', 'the second'],
      ['season.end', 'the thirteenth'],
    ]);

    const reading = read(await draw({ blocks: [hero], locale: 'en', values }));

    expect(reading.text).toContain('Example Camps: the second to the thirteenth');
  });

  it('writes a value as text: markup and braces in it are neither elements nor resolved again', async () => {
    const hero: Block = {
      key: HERO_KEY,
      type: 'hero',
      headline: { en: 'Meet at {season.training_venue}' },
    };
    const values = new Map([
      ['season.training_venue', '<b>Hall</b> & {season.name}'],
      ['season.name', 'NEVER-DRAWN'],
    ]);

    const markup = await draw({ blocks: [hero], locale: 'en', values });
    const reading = read(markup);

    expect(reading.text).toContain('Meet at <b>Hall</b> & {season.name}');
    expect(all(reading, 'b')).toHaveLength(0);
    expect(markup).not.toContain('<b>');
    expect(reading.text).not.toContain('NEVER-DRAWN');
  });
});

describe('test 23: a text with a variable that has no value', () => {
  it('leaves out an optional field and draws the rest of its block', async () => {
    const hero: Block = {
      key: HERO_KEY,
      type: 'hero',
      headline: { en: 'Camp starts {season.start}' },
      sentence: { en: 'The cost is {cost}' },
    };
    const values = new Map([['season.start', 'the second']]);

    const reading = read(await draw({ blocks: [hero], locale: 'en', values }));

    expect(hasBlock(reading, HERO_KEY)).toBe(true);
    expect(reading.text).toContain('Camp starts the second');
    expect(reading.text).not.toContain('The cost is');
    expect(reading.text).not.toContain('{cost}');
  });

  it('draws the optional field when its variable has a value', async () => {
    const hero: Block = {
      key: HERO_KEY,
      type: 'hero',
      headline: { en: 'Camp starts {season.start}' },
      sentence: { en: 'The cost is {cost}' },
    };
    const values = new Map([
      ['season.start', 'the second'],
      ['cost', '$300.00'],
    ]);

    const reading = read(await draw({ blocks: [hero], locale: 'en', values }));

    expect(reading.text).toContain('The cost is $300.00');
  });

  it('leaves out a block that loses a required text, and draws the other blocks of the page', async () => {
    const hero: Block = {
      key: HERO_KEY,
      type: 'hero',
      headline: { en: 'HEADLINE-OF-A-LOST-BLOCK {contact.east}' },
      sentence: { en: 'SENTENCE-OF-A-LOST-BLOCK' },
    };
    const values = new Map([['season.start', 'the second']]);

    const reading = read(await draw({ blocks: [hero, donate()], locale: 'en', values }));

    expect(hasBlock(reading, HERO_KEY)).toBe(false);
    expect(reading.text).not.toContain('LOST-BLOCK');
    expect(reading.text).not.toContain('{contact.east}');
    expect(reading.text).toContain('Give with joy');
  });

  it('resolves nothing without values: a text with a variable is missing, one without is drawn', async () => {
    const hero: Block = {
      key: HERO_KEY,
      type: 'hero',
      headline: { en: 'Camp starts {season.start}' },
    };

    const reading = read(await draw({ blocks: [hero, donate()], locale: 'en' }));

    expect(hasBlock(reading, HERO_KEY)).toBe(false);
    expect(reading.text).not.toContain('{season.start}');
    expect(reading.text).not.toContain('Camp starts');
    expect(reading.text).toContain('Give with joy');
  });

  it('keeps a brace that is not a variable as text, with or without values', async () => {
    const hero: Block = {
      key: HERO_KEY,
      type: 'hero',
      headline: { en: 'Braces { season } and {Season.start} stay' },
    };

    for (const values of [undefined, new Map<string, string>()]) {
      const reading = read(
        await draw({ blocks: [hero], locale: 'en', ...(values === undefined ? {} : { values }) }),
      );
      expect(reading.text).toContain('Braces { season } and {Season.start} stay');
    }
  });
});

describe('test 23: rich text', () => {
  const SOURCE =
    'Join us on {season.start}.\n\n' +
    '[Apply by {season.registration_closes}](https://example.org/apply?year={season.year})';

  it('resolves in text and in link text, and never in the address of a link', async () => {
    const block: Block = { key: RICH_KEY, type: 'rich_text', body: { en: SOURCE } };
    const values = seasonValues(FACTS, 'en');

    const reading = read(await draw({ blocks: [block], locale: 'en', values }));
    const links = all(reading, 'a');

    expect(reading.text).toContain(`Join us on ${longDate('en', 2027, 8, 2)}.`);
    expect(reading.text).toContain(`Apply by ${longDate('en', 2027, 5, 31)}`);
    expect(links.map((link) => link.attributes.get('href'))).toEqual([
      'https://example.org/apply?year={season.year}',
    ]);
    expect(values.get('season.year')).toBe('2027');
  });

  it('resolves in the language of the page', async () => {
    const block: Block = {
      key: RICH_KEY,
      type: 'rich_text',
      body: { en: SOURCE, ro: 'Vă așteptăm pe {season.start}.' },
    };

    const reading = read(
      await draw({ blocks: [block], locale: 'ro', values: seasonValues(FACTS, 'ro') }),
    );

    expect(reading.text).toContain(`Vă așteptăm pe ${longDate('ro', 2027, 8, 2)}.`);
  });

  it('never turns a value into syntax: a link, a strong mark or markup in a value is text', async () => {
    const block: Block = {
      key: RICH_KEY,
      type: 'rich_text',
      body: { en: 'Meet at {season.training_venue}' },
    };
    const values = new Map([
      ['season.training_venue', '[Hall](https://example.org/x) **loud** <i>tag</i>'],
    ]);

    const reading = read(await draw({ blocks: [block], locale: 'en', values }));

    expect(reading.text).toContain('Meet at [Hall](https://example.org/x) **loud** <i>tag</i>');
    expect(all(reading, 'a')).toHaveLength(0);
    expect(all(reading, 'strong')).toHaveLength(0);
    expect(all(reading, 'i')).toHaveLength(0);
  });

  it('never draws an unresolved variable of rich text as written', async () => {
    const block: Block = {
      key: RICH_KEY,
      type: 'rich_text',
      body: { en: 'The cost is {cost}.' },
    };

    const reading = read(
      await draw({ blocks: [block, donate()], locale: 'en', values: seasonValues(FACTS, 'en') }),
    );

    expect(reading.text).not.toContain('{cost}');
    expect(reading.text).toContain('Give with joy');
  });
});

describe('a text drawn in English for want of the page language (I18N-01, WCAG 3.1.2)', () => {
  it.each(['ro', 'es'] as const)(
    'resolves with the English values and marks the element lang="en" on a page in %s',
    async (locale) => {
      const hero: Block = {
        key: HERO_KEY,
        type: 'hero',
        headline: { en: 'Camp starts {season.start}' },
        sentence: { en: 'Come with us.', [locale]: 'Vino.' },
      };

      const markup = await draw({ blocks: [hero], locale, values: pageValues(FACTS, locale) });
      const reading = read(markup);
      const headline = all(reading, 'h1')[0];

      expect(reading.text).toContain(`Camp starts ${longDate('en', 2027, 8, 2)}`);
      expect(reading.text).not.toContain(longDate(locale, 2027, 8, 2));
      expect(headline?.attributes.get('lang')).toBe('en');
      expect(all(reading, 'p').every((element) => !element.attributes.has('lang'))).toBe(true);
    },
  );

  it('keeps the page values for a text in the page language', async () => {
    const hero: Block = {
      key: HERO_KEY,
      type: 'hero',
      headline: { en: 'Camp starts {season.start}', ro: 'Tabăra începe {season.start}' },
    };

    const reading = read(
      await draw({ blocks: [hero], locale: 'ro', values: pageValues(FACTS, 'ro') }),
    );

    expect(reading.text).toContain(`Tabăra începe ${longDate('ro', 2027, 8, 2)}`);
    expect(all(reading, 'h1')[0]?.attributes.has('lang')).toBe(false);
  });

  it('marks a rich text that falls back to English on its section', async () => {
    const block: Block = { key: RICH_KEY, type: 'rich_text', body: { en: 'Join us.' } };

    const reading = read(
      await draw({ blocks: [block], locale: 'es', values: pageValues(FACTS, 'es') }),
    );
    const section = reading.elements.find((element) => element.attributes.get('id') === RICH_KEY);

    expect(section?.attributes.get('lang')).toBe('en');
  });

  it('gives no lang on an English page or for a text the page language has', () => {
    expect(fallbackLang({ en: 'Hello' }, 'en')).toBeUndefined();
    expect(fallbackLang({ en: 'Hello', ro: 'Salut' }, 'ro')).toBeUndefined();
    expect(fallbackLang({ en: 'Hello' }, 'ro')).toBe('en');
    expect(fallbackLang(undefined, 'es')).toBeUndefined();
  });

  it('holds no English values on an English page', () => {
    expect(pageValues(FACTS, 'en').english).toBeUndefined();
    expect(pageValues(FACTS, 'es').english?.get('season.start')).toBe(longDate('en', 2027, 8, 2));
  });
});
