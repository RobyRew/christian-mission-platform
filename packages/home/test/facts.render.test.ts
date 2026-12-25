/**
 * The four facts of the home page (docs/slices/P1-22.md, 3.14) and acceptance test 13 of docs/slices/P1-06.md, drawn through Astro's container API by `HomePage` with the
 * props "The pieces" gives it: the facts (decisions 9 and 10): the contribution of the region the browser's languages
 * name chosen among the chips of every region, or none chosen when none is detected.
 *
 * The markup is read as a small tree, so no assertion depends on the order of attributes or on the classes
 * a component writes. Words are read from `@platform/i18n` by key, never copied here.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import { type Block } from '@platform/content/blocks';
import { type PublicImage } from '@platform/content/public';
import { translator } from '@platform/i18n';
import {
  type PublicRegion,
  type PublicSeason,
  type PublicSeasonCost,
} from '@platform/season/public';

import HomePage from '../src/components/HomePage.astro';

/* ---------------------------------------------------------------------------------------------------- */
/* A small reader of the markup: a tree of elements, so that a test can ask what lies inside what        */
/* ---------------------------------------------------------------------------------------------------- */

interface Node {
  tag: string;
  attributes: Map<string, string>;
  children: (Node | string)[];
  parent: Node | null;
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
const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

/** The tree of a fragment. The bodies of scripts and styles are dropped: they are code, not markup. */
function parse(markup: string): Node {
  const source = markup
    .replace(/(<script\b[^>]*>)[\s\S]*?(<\/script>)/gi, '$1$2')
    .replace(/(<style\b[^>]*>)[\s\S]*?(<\/style>)/gi, '$1$2');
  const root: Node = { tag: '#root', attributes: new Map(), children: [], parent: null };
  let current = root;
  let last = 0;
  for (const match of source.matchAll(TAG)) {
    const [whole, closing, name, rest] = match;
    if (match.index > last)
      current.children.push(unescapeEntities(source.slice(last, match.index)));
    last = match.index + whole.length;
    if (name === undefined) continue;
    const tag = name.toLowerCase();
    if (closing === '/') {
      let open: Node | null = current;
      while (open !== null && open.tag !== tag) open = open.parent;
      if (open?.parent) current = open.parent;
      continue;
    }
    const attributes = new Map<string, string>();
    for (const attribute of (rest ?? '').matchAll(ATTRIBUTE)) {
      const [, key, double, single, bare] = attribute;
      if (key === undefined) continue;
      attributes.set(key.toLowerCase(), unescapeEntities(double ?? single ?? bare ?? ''));
    }
    const node: Node = { tag, attributes, children: [], parent: current };
    current.children.push(node);
    if (!VOID.has(tag) && !whole.endsWith('/>')) current = node;
  }
  if (last < source.length) current.children.push(unescapeEntities(source.slice(last)));
  return root;
}

/** Every element under `node`, in document order. */
function elementsOf(node: Node): Node[] {
  return node.children.flatMap((child) =>
    typeof child === 'string' ? [] : [child, ...elementsOf(child)],
  );
}

function byTag(node: Node, tag: string): Node[] {
  return elementsOf(node).filter((element) => element.tag === tag);
}

/** The text under `node`, the pieces joined by `separator`; `skip` leaves out a subtree. */
function rawText(node: Node, separator: string, skip?: (element: Node) => boolean): string {
  return node.children
    .map((child) => {
      if (typeof child === 'string') return child;
      if (skip?.(child) === true) return '';
      return rawText(child, separator, skip);
    })
    .join(separator);
}

/** The text under `node` as a reader sees it, the white space collapsed. */
function textOf(node: Node, skip?: (element: Node) => boolean): string {
  return rawText(node, ' ', skip).replace(/\s+/g, ' ').trim();
}

/* ---------------------------------------------------------------------------------------------------- */
/* The page drawn with its props                                                                         */
/* ---------------------------------------------------------------------------------------------------- */

type Translated = PublicSeason['name'];
type SeasonState = PublicSeason['state'];

const ORGANISATION = 'Lantern Hollow Fellowship';
const APP = 'https://app.example.test';
const APPLY = `${APP}/apply/brindle-summer-2027`;
const SIGN_IN = `${APP}/auth/sign-in`;
/** 100 days, 3 hours, 4 minutes and 5 seconds before the start below. */
const NOW = new Date('2027-04-02T03:55:55Z');
/** 10:00 in Bucharest, summer time (UTC+3). */
const STARTS_AT = new Date('2027-07-11T07:00:00Z');

const src = (name: string): string => `/files/${name}`;

function seasonIn(state: SeasonState, overrides: Partial<PublicSeason> = {}): PublicSeason {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    slug: 'brindle-summer-2027',
    name: {
      en: 'Brindle Summer Season',
      ro: 'Sezonul de vară Brindle',
      es: 'Temporada de verano Brindle',
    },
    place: null,
    kind: 'mission',
    state,
    featured: true,
    timeZone: 'Europe/Bucharest',
    registrationOpensOn: '2027-01-15',
    registrationClosesOn: '2027-05-31',
    trainingDay: '2027-06-20',
    startsOn: '2027-07-11',
    endsOn: '2027-07-25',
    evaluationDay: null,
    answersOn: null,
    contributionDueOn: null,
    travelDueOn: null,
    statedAge: null,
    startHour: '10:00',
    startsAt: STARTS_AT,
    trainingVenue: null,
    trainingAddress: null,
    trainingHour: null,
    hero: null,
    words: null,
    costs: [],
    ...overrides,
  };
}

/** The props of `HomePage` (docs/slices/P1-06.md, "The pieces"), with `overrides` in place. */
function homeProps(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    blocks: [],
    images: new Map<string, PublicImage>(),
    season: null,
    regions: [],
    locale: 'en',
    acceptLanguage: null,
    links: { apply: APPLY, signIn: SIGN_IN },
    organisation: ORGANISATION,
    src,
    now: NOW,
    ...overrides,
  };
}

/** The home page drawn alone, as a fragment, read as a tree. */
async function drawHome(overrides: Record<string, unknown> = {}): Promise<Node> {
  const container = await AstroContainer.create();
  const markup = await container.renderToString(HomePage, {
    props: homeProps(overrides),
    partial: true,
  });
  return parse(markup);
}

/* ---------------------------------------------------------------------------------------------------- */
/* Acceptance test 13                                                                                    */
/* ---------------------------------------------------------------------------------------------------- */

const REGIONS: PublicRegion[] = [
  { key: 'west', name: { en: 'Westmarch region' }, countries: ['ES', 'PT'] },
  { key: 'east', name: { en: 'Eastvale region' }, countries: ['MD', 'RO'] },
  { key: 'far', name: { en: 'Farshore region' }, countries: ['CA', 'US'] },
];

const NOTE: Translated = { en: 'Covered by the Eastvale hosts' };

const COSTS: PublicSeasonCost[] = [
  {
    region: 'west',
    regionName: { en: 'Westmarch region' },
    amountMinor: 25_000,
    currency: 'EUR',
    note: null,
  },
  {
    region: 'east',
    regionName: { en: 'Eastvale region' },
    amountMinor: null,
    currency: null,
    note: NOTE,
  },
  {
    region: 'far',
    regionName: { en: 'Farshore region' },
    amountMinor: 30_000,
    currency: 'USD',
    note: null,
  },
];

const amount = (major: number, currency: string): string =>
  new Intl.NumberFormat('en', {
    style: 'currency',
    currency,
    trailingZeroDisplay: 'stripIfInteger',
  }).format(major);

/** Each region's name and the contribution drawn for it, in the regions' order. */
const SHOWN: { name: string; value: string }[] = [
  { name: 'Westmarch region', value: amount(250, 'EUR') },
  { name: 'Eastvale region', value: NOTE.en },
  { name: 'Farshore region', value: amount(300, 'USD') },
];

async function drawFacts(
  acceptLanguage: string | null,
  overrides: Record<string, unknown> = {},
): Promise<Node> {
  return drawHome({
    season: seasonIn('registration_open', { costs: COSTS }),
    regions: REGIONS,
    acceptLanguage,
    ...overrides,
  });
}

/** Whether `text` is in the subtree of `node`. */
const holds = (node: Node, text: string): boolean => textOf(node).includes(text);

/** The radio buttons of the contribution, in order, and the values of the checked ones. */
const radios = (root: Node): Node[] =>
  byTag(root, 'input').filter((input) => input.attributes.get('type') === 'radio');
const chosen = (root: Node): (string | undefined)[] =>
  radios(root)
    .filter((input) => input.attributes.has('checked'))
    .map((input) => input.attributes.get('value'));

describe('acceptance 13: the facts', () => {
  it('13: the region figures are written as Intl writes them in English', () => {
    expect(SHOWN[0]?.value).toBe('€250');
    expect(SHOWN[2]?.value).toBe('$300');
  });

  it('13: the detected region is the one chosen among the regions, in their order', async () => {
    for (const [header, region] of [
      ['en-ES', 'west'],
      ['es-ES,es;q=0.9', 'west'],
      ['ro-MD', 'east'],
    ] as const) {
      const root = await drawFacts(header);
      expect(radios(root).map((input) => input.attributes.get('value'))).toEqual([
        'west',
        'east',
        'far',
      ]);
      expect(chosen(root), header).toEqual([region]);
      // One radio button of the group can be chosen; it belongs to no form, so nothing is sent.
      expect(new Set(radios(root).map((input) => input.attributes.get('name'))).size).toBe(1);
      expect(byTag(root, 'form')).toEqual([]);
    }
  });

  it('13: a region without an amount has its note as its value, and one region alone asks nothing', async () => {
    expect(holds(await drawFacts('ro-MD'), NOTE.en)).toBe(true);
    const root = await drawFacts(null, {
      season: seasonIn('registration_open', { costs: COSTS.slice(0, 1) }),
    });
    expect(radios(root)).toEqual([]);
    expect(holds(root, amount(250, 'EUR'))).toBe(true);
  });

  it('13: without detection, chooses no region and asks for the choice, each amount in the regions order', async () => {
    for (const header of [null, 'en', 'es-419', 'en-GB', '']) {
      const root = await drawFacts(header);
      expect(byTag(root, 'details'), String(header)).toEqual([]);
      expect(chosen(root), String(header)).toEqual([]);
      expect(holds(root, translator('en')('home.facts.chooseRegion'))).toBe(true);
      const list = byTag(root, 'ul').find((element) => holds(element, amount(250, 'EUR')));
      if (list === undefined) throw new Error('no list of amounts');
      const text = textOf(list);
      let from = 0;
      for (const { name, value } of SHOWN) {
        const at = text.indexOf(name, from);
        expect(at, `${String(header)}: ${name}`).toBeGreaterThanOrEqual(from);
        expect(text.indexOf(value, at)).toBeGreaterThan(at);
        from = at + name.length;
      }
    }
  });

  it("13: draws the season's facts and the facts block's items in one description list, the season's first", async () => {
    const block: Block = {
      key: 'bfacts00001',
      type: 'facts',
      items: [{ label: { en: 'Thornbury place' }, value: { en: 'Thornbury valley' } }],
    };
    const root = await drawFacts('en-ES', { blocks: [block] });
    const lists = byTag(root, 'dl');
    expect(lists).toHaveLength(1);
    const [list] = lists;
    if (list === undefined) throw new Error('no list');
    const text = textOf(list);
    expect(text).toContain('Thornbury valley');
    expect(text).toContain(amount(250, 'EUR'));
    // The season's own facts, then the block's items, as the Mission page orders its three.
    expect(text.indexOf(amount(250, 'EUR'))).toBeLessThan(text.indexOf('Thornbury place'));
    expect(text.indexOf(translator('en')('home.facts.when'))).toBeLessThan(
      text.indexOf(amount(250, 'EUR')),
    );
  });

  it('draws when, where, who can come and what it costs, in that order and no more than four', async () => {
    const t = translator('en');
    const block: Block = {
      key: 'bfacts00001',
      type: 'facts',
      items: [
        { label: { en: 'Where' }, value: { en: 'Thornbury valley' }, note: { en: 'By the river' } },
        { label: { en: 'Language' }, value: { en: 'Two languages' } },
      ],
    };
    const season = seasonIn('registration_open', {
      costs: COSTS,
      statedAge: 16,
      place: { en: 'Villages of Thornbury' },
    });
    const root = await drawFacts('en-ES', { season, blocks: [block] });
    const [list] = byTag(root, 'dl');
    if (list === undefined) throw new Error('no list');
    expect(byTag(list, 'dt').map((term) => textOf(term))).toEqual([
      t('home.facts.when'),
      t('home.facts.where'),
      t('home.facts.who'),
      t('home.facts.cost'),
    ]);
    // The season says where, and the editor's words for it stand under that.
    const [when, where, who] = byTag(list, 'dd').map((value) => textOf(value));
    expect(when).toContain('Training together on 20 June');
    expect(where).toBe('Villages of Thornbury By the river');
    expect(who).toContain('From 16 years');
    // The last day of registration stands beside the action of the opening, not among the facts.
    expect(textOf(list)).not.toContain('31 May');
  });

  it('says that a place or a fact nobody translated is English, so that it is read as such', async () => {
    const block: Block = {
      key: 'bfacts00001',
      type: 'facts',
      items: [{ label: { en: 'Language', ro: 'Limba' }, value: { en: 'Two languages' } }],
    };
    const season = seasonIn('registration_open', { place: { en: 'Villages of Thornbury' } });
    /** The `lang` of each element whose own text is `text`. */
    const languages = (root: Node, text: string) =>
      elementsOf(root)
        .filter((node) =>
          node.children.some((child) => typeof child === 'string' && child.trim() === text),
        )
        .map((node) => node.attributes.get('lang'));
    const root = await drawFacts('ro-RO', { season, blocks: [block], locale: 'ro' });
    expect(languages(root, 'Villages of Thornbury')).toEqual(['en']);
    expect(languages(root, 'Two languages')).toEqual(['en']);
    expect(new Set(languages(root, 'Limba'))).toEqual(new Set([undefined]));
    const english = await drawFacts('en-GB', { season, blocks: [block] });
    expect(languages(english, 'Villages of Thornbury')).toEqual([undefined]);
  });

  it('13: draws no contribution in in_mission and no facts at all in thanks', async () => {
    for (const state of ['in_mission', 'thanks'] as const) {
      const root = await drawFacts('en-ES', { season: seasonIn(state, { costs: COSTS }) });
      const text = textOf(root);
      for (const { value } of SHOWN) expect(text, state).not.toContain(value);
      expect(byTag(root, 'details')).toEqual([]);
    }
  });
});
