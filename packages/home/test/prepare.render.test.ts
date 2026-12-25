/**
 * Acceptance test 15 of docs/slices/P1-06.md, drawn through Astro's container API by `HomePage` with the
 * props "The pieces" gives it: Prepare (decision 17): a card for each of resources, rules and calendar whose page is
 * given in `pagePaths`, and nothing at all when none is.
 *
 * The markup is read as a small tree, so no assertion depends on the order of attributes or on the classes
 * a component writes. Words are read from `@platform/i18n` by key, never copied here.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import type { Block } from '@platform/content/blocks';
import { type PublicImage } from '@platform/content/public';
import { translator, type MessageKey } from '@platform/i18n';
import { type PublicSeason } from '@platform/season/public';

import HomePage from '../src/components/HomePage.astro';
import Prepare from '../src/components/Prepare.astro';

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

function ancestorsOf(node: Node): Node[] {
  const result: Node[] = [];
  for (let parent = node.parent; parent !== null; parent = parent.parent) result.push(parent);
  return result;
}

/* ---------------------------------------------------------------------------------------------------- */
/* The page drawn with its props                                                                         */
/* ---------------------------------------------------------------------------------------------------- */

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
/* Acceptance test 15                                                                                    */
/* ---------------------------------------------------------------------------------------------------- */

/** The three cards of decision 17, in their order: the page each leads to and its name. */
const CARDS: { path: string; label: MessageKey }[] = [
  { path: '/resources', label: 'nav.resources' },
  { path: '/rules', label: 'nav.rules' },
  { path: '/calendar', label: 'nav.calendar' },
];

/** The links of the page that lead to `path` on the site, whatever their query. */
function linksTo(root: Node, path: string): Node[] {
  return byTag(root, 'a').filter((link) => {
    const href = link.attributes.get('href');
    if (href === undefined) return false;
    const url = new URL(href, 'https://site.example.test');
    return url.origin === 'https://site.example.test' && url.pathname === path;
  });
}

/** The card that holds a link: its list item or article, else the link itself. */
function cardOf(link: Node): Node {
  return ancestorsOf(link).find((node) => node.tag === 'li' || node.tag === 'article') ?? link;
}

/** Every subset of the three cards' paths. */
const SUBSETS: string[][] = Array.from({ length: 8 }, (_, mask) =>
  CARDS.filter((_, index) => (mask & (1 << index)) !== 0).map((card) => card.path),
);

describe('acceptance 15: Prepare', () => {
  it('15: draws a card for each page given and none for a page not given', async () => {
    for (const locale of ['en', 'ro', 'es'] as const) {
      const t = translator(locale);
      for (const pagePaths of SUBSETS) {
        const root = await drawHome({ locale, pagePaths: [...pagePaths, '/about'] });
        for (const card of CARDS) {
          const links = linksTo(root, card.path);
          const label = `${locale} ${pagePaths.join(' ')}: ${card.path}`;
          if (pagePaths.includes(card.path)) {
            expect(links, label).toHaveLength(1);
            expect(textOf(links[0] ?? root), label).toContain(t(card.label));
          } else {
            expect(links, label).toEqual([]);
            expect(textOf(root), label).not.toContain(t(card.label));
          }
        }
      }
    }
  });

  it('15: draws the cards in the order resources, rules, calendar', async () => {
    const root = await drawHome({ pagePaths: ['/calendar', '/rules', '/resources'] });
    const order = elementsOf(root);
    const positions = CARDS.map((card) => {
      const [link] = linksTo(root, card.path);
      return link === undefined ? -1 : order.indexOf(link);
    });
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('15: draws one sentence of its own on each card', async () => {
    const root = await drawHome({ pagePaths: CARDS.map((card) => card.path) });
    const texts = CARDS.map((card) => {
      const [link] = linksTo(root, card.path);
      if (link === undefined) throw new Error(`no card for ${card.path}`);
      return textOf(cardOf(link));
    });
    for (const [index, text] of texts.entries()) {
      const name = translator('en')(CARDS[index]?.label ?? 'nav.resources');
      // The card says more than the page's name.
      expect(text.length).toBeGreaterThan(name.length);
    }
    expect(new Set(texts).size).toBe(CARDS.length);
  });

  it('leaves out a page that a list of the home page leads to, and a card left alone', async () => {
    const pagePaths = CARDS.map((card) => card.path);
    const line = { title: 'An invented line', href: '/an-invented-line' };
    const EVENTS: Block = { key: 'bevents0001', type: 'events_teaser', heading: { en: 'Coming' } };
    const RESOURCES: Block = {
      key: 'bresource01',
      type: 'resources_teaser',
      heading: { en: 'Songs' },
    };
    const cardsOf = (root: Node): (string | undefined)[] =>
      elementsOf(root)
        .filter((element) => element.attributes.get('id') === 'prepare')
        .flatMap((section) => elementsOf(section))
        .filter((element) => element.tag === 'a')
        .map((link) => link.attributes.get('href'));

    const one = { blocks: [EVENTS], feeds: { events_teaser: [line] }, pagePaths };
    expect(cardsOf(await drawHome(one))).toEqual(['/resources', '/rules']);
    const both = {
      blocks: [EVENTS, RESOURCES],
      feeds: { events_teaser: [line], resources_teaser: [line] },
      pagePaths,
    };
    expect(cardsOf(await drawHome(both))).toEqual([]);
    // A list without a line is not drawn, so its page keeps its card.
    expect(cardsOf(await drawHome({ ...both, feeds: {} }))).toEqual(pagePaths);
  });

  it('15: draws nothing with no page given', async () => {
    const empty = await drawHome({ pagePaths: [] });
    const others = await drawHome({ pagePaths: ['/about', '/contact'] });
    for (const root of [empty, others]) {
      for (const card of CARDS) {
        expect(linksTo(root, card.path)).toEqual([]);
        expect(textOf(root)).not.toContain(translator('en')(card.label));
      }
    }
    // The page without Prepare draws exactly what it draws with no path at all.
    expect(elementsOf(others).length).toBe(elementsOf(empty).length);
    // And no section of its own: neither its heading nor its anchor.
    for (const root of [empty, others]) {
      expect(textOf(root)).not.toContain(translator('en')('home.prepare.heading'));
      expect(elementsOf(root).some((element) => element.attributes.get('id') === 'prepare')).toBe(
        false,
      );
    }
  });

  it('15: the component itself draws nothing without a card, and its section with one', async () => {
    const container = await AstroContainer.create();
    const draw = (pagePaths: string[]): Promise<string> =>
      container.renderToString(Prepare, { props: { locale: 'en', pagePaths }, partial: true });
    expect((await draw([])).trim()).toBe('');
    expect((await draw(['/about'])).trim()).toBe('');
    const withCard = parse(await draw(['/rules']));
    expect(textOf(withCard)).toContain(translator('en')('home.prepare.heading'));
    expect(linksTo(withCard, '/rules')).toHaveLength(1);
  });

  it('15: shows in the states that keep it and not in in_mission or thanks', async () => {
    const pagePaths = CARDS.map((card) => card.path);
    for (const state of ['announced', 'registration_open', 'preparation'] as const) {
      const root = await drawHome({ season: seasonIn(state), pagePaths });
      for (const card of CARDS) expect(linksTo(root, card.path), state).toHaveLength(1);
    }
    for (const state of ['in_mission', 'thanks'] as const) {
      const root = await drawHome({ season: seasonIn(state), pagePaths });
      for (const card of CARDS) expect(linksTo(root, card.path), state).toEqual([]);
    }
  });
});
