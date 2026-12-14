/**
 * Acceptance test 13 of docs/slices/P1-06.md, drawn through Astro's container API by `HomePage` with the
 * props "The pieces" gives it: the facts (decisions 9 and 10): the contribution of the region the browser's languages
 * name, with a `<details>` of the other regions, or every region when none is detected.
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
    pagePaths: [],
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
  new Intl.NumberFormat('en', { style: 'currency', currency }).format(major);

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

/** The text of the page outside every `details` element. */
const outsideDetails = (root: Node): string => textOf(root, (element) => element.tag === 'details');

describe('acceptance 13: the facts', () => {
  it('13: the region figures are written as Intl writes them in English', () => {
    expect(SHOWN[0]?.value).toBe('€250.00');
    expect(SHOWN[2]?.value).toBe('$300.00');
  });

  it("13: detected from en-ES, draws that region's contribution and a details of the others", async () => {
    const root = await drawFacts('en-ES');
    const [west, east, far] = SHOWN;
    if (west === undefined || east === undefined || far === undefined) throw new Error('fixture');
    const outside = outsideDetails(root);
    expect(outside).toContain(west.name);
    expect(outside).toContain(west.value);
    const details = byTag(root, 'details');
    expect(details).toHaveLength(1);
    const [disclosure] = details;
    if (disclosure === undefined) throw new Error('no details');
    for (const other of [east, far]) {
      expect(holds(disclosure, other.name)).toBe(true);
      expect(holds(disclosure, other.value)).toBe(true);
      expect(outside).not.toContain(other.name);
    }
    expect(holds(disclosure, west.value)).toBe(false);
  });

  it('13: the details opens on a summary that names the other regions', async () => {
    const root = await drawFacts('es-ES,es;q=0.9');
    const [disclosure] = byTag(root, 'details');
    if (disclosure === undefined) throw new Error('no details');
    const summaries = byTag(disclosure, 'summary');
    expect(summaries).toHaveLength(1);
    expect(textOf(summaries[0] ?? disclosure)).toContain(
      translator('en')('home.facts.otherRegions'),
    );
    expect(disclosure.attributes.has('open')).toBe(false);
  });

  it("13: detected from ro-MD, draws the region's note where it has no amount", async () => {
    const root = await drawFacts('ro-MD');
    const outside = outsideDetails(root);
    expect(outside).toContain('Eastvale region');
    expect(outside).toContain(NOTE.en);
    const [disclosure] = byTag(root, 'details');
    if (disclosure === undefined) throw new Error('no details');
    expect(holds(disclosure, 'Westmarch region')).toBe(true);
    expect(holds(disclosure, 'Farshore region')).toBe(true);
    expect(holds(disclosure, NOTE.en)).toBe(false);
  });

  it('13: without detection, draws every region with its contribution in the regions order, and no details', async () => {
    for (const header of [null, 'en', 'es-419', 'en-GB', '']) {
      const root = await drawFacts(header);
      expect(byTag(root, 'details'), String(header)).toEqual([]);
      const text = textOf(root);
      let from = 0;
      for (const { name, value } of SHOWN) {
        const at = text.indexOf(name, from);
        expect(at, `${String(header)}: ${name}`).toBeGreaterThanOrEqual(from);
        expect(text.indexOf(value, at)).toBeGreaterThan(at);
        from = at + name.length;
      }
    }
  });

  it("13: draws the season's facts and the facts block's items in one description list, in concept C's order", async () => {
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
    // When, the block's items, the contribution, the deadline (concept C, D-44).
    expect(text.indexOf('Thornbury place')).toBeLessThan(text.indexOf(amount(250, 'EUR')));
    expect(text.indexOf(translator('en')('home.facts.when'))).toBeLessThan(
      text.indexOf('Thornbury place'),
    );
  });

  it('13: draws "When" first and the deadline last in the list, each under its label', async () => {
    const t = translator('en');
    const root = await drawFacts('en-ES');
    const [list] = byTag(root, 'dl');
    if (list === undefined) throw new Error('no list');
    const text = textOf(list);
    const when = text.indexOf(t('home.facts.when'));
    const applyBy = text.indexOf(t('home.facts.applyBy'));
    expect(when).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('July', when)).toBeGreaterThan(when);
    expect(applyBy).toBeGreaterThan(when);
    // English days are written day before month (concept C, D-44).
    expect(text.indexOf('31 May 2027', applyBy)).toBeGreaterThan(applyBy);
    expect(text.indexOf(amount(250, 'EUR'))).toBeLessThan(applyBy);
    expect(text.indexOf(amount(250, 'EUR'))).toBeGreaterThan(when);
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

describe('design round 1: the region disclosure', () => {
  const classesOf = (node: Node): string[] =>
    (node.attributes.get('class') ?? '').split(/\s+/).filter((name) => name !== '');

  it('opens on a summary of 44 pt that carries a turning chevron, hidden from screen readers', async () => {
    const root = await drawFacts('en-ES');
    const [summary] = byTag(root, 'summary');
    if (summary === undefined) throw new Error('no summary');
    expect(classesOf(summary)).toContain('min-h-target');
    const [chevron] = byTag(summary, 'svg');
    if (chevron === undefined) throw new Error('no chevron');
    expect(chevron.attributes.get('aria-hidden')).toBe('true');
    expect(classesOf(chevron)).toContain('group-open:rotate-180');
  });

  it("draws the detected region's name after its contribution, as the value's caption", async () => {
    const root = await drawFacts('en-ES');
    const [west] = SHOWN;
    if (west === undefined) throw new Error('fixture');
    const outside = outsideDetails(root);
    expect(outside.indexOf(west.value)).toBeGreaterThanOrEqual(0);
    expect(outside.indexOf(west.value)).toBeLessThan(outside.indexOf(west.name));
  });
});
