/**
 * Acceptance test 11 of docs/slices/P1-06.md, drawn through Astro's container API by `HomePage` with the
 * props "The pieces" gives it: the hero (decision 5): the season's name above the page's only `h1`, the season's words for its
 * state, else the state's default, else (no season) the hero block's words, else the organisation's name; the
 * apply action carries `data-apply-anchor` in `registration_open` only (P1-05's bar hides its pill by it).
 *
 * The markup is read as a small tree, so no assertion depends on the order of attributes or on the classes
 * a component writes. Words are read from `@platform/i18n` by key, never copied here.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

import { type Block, type HeroBlock } from '@platform/content/blocks';
import { type PublicImage } from '@platform/content/public';
import { translator, type Locale, type MessageKey } from '@platform/i18n';
import { type PublicSeason } from '@platform/season/public';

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

function withAttribute(node: Node, name: string): Node[] {
  return elementsOf(node).filter((element) => element.attributes.has(name));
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

/** Whether `a` comes before `b` in document order. */
function precedes(root: Node, a: Node, b: Node): boolean {
  const order = elementsOf(root);
  return order.indexOf(a) < order.indexOf(b);
}

/** A pattern for a message whose holes match `hole` (by default, anything). */
function messagePattern(message: string, hole = '[\\s\\S]+?'): RegExp {
  const escape = (part: string): string => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    message
      .split(/\{[A-Za-z0-9_.-]+\}/)
      .map(escape)
      .join(hole),
  );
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
/* Acceptance test 11                                                                                    */
/* ---------------------------------------------------------------------------------------------------- */

const PUBLIC_STATES: readonly SeasonState[] = [
  'announced',
  'registration_open',
  'preparation',
  'in_mission',
  'thanks',
];
const LOCALES: readonly Locale[] = ['en', 'ro', 'es'];

const SEASON_WORDS: { headline: Translated; sentence: Translated } = {
  headline: {
    en: 'Quillon headline words',
    ro: 'Cuvinte Quillon de titlu',
    es: 'Palabras Quillon',
  },
  sentence: {
    en: 'A Quillon sentence beneath the headline.',
    ro: 'O propoziție Quillon sub titlu.',
    es: 'Una frase Quillon bajo el titular.',
  },
};

const HERO_HEADLINE: Translated = {
  en: 'Marrowfield block headline',
  ro: 'Titlul Marrowfield',
  es: 'Titular Marrowfield',
};
const HERO_SENTENCE: Translated = {
  en: 'The Marrowfield block sentence.',
  ro: 'Propoziția Marrowfield a blocului.',
  es: 'La frase Marrowfield del bloque.',
};
const HERO_BLOCK: HeroBlock = {
  key: 'bhero000001',
  type: 'hero',
  headline: HERO_HEADLINE,
  sentence: HERO_SENTENCE,
};

/** The only `h1` of the page; the test fails when there is not exactly one. */
function onlyHeading(root: Node): Node {
  const headings = byTag(root, 'h1');
  expect(headings).toHaveLength(1);
  const [heading] = headings;
  if (heading === undefined) throw new Error('no h1');
  return heading;
}

/** The first element, in document order, whose own text holds `text`. */
function firstHolding(root: Node, text: string): Node | undefined {
  return elementsOf(root).find((element) =>
    element.children.some((child) => typeof child === 'string' && child.includes(text)),
  );
}

describe('acceptance 11: the hero', () => {
  it('11: draws exactly one h1 in every state and with no season', async () => {
    for (const state of PUBLIC_STATES) onlyHeading(await drawHome({ season: seasonIn(state) }));
    onlyHeading(await drawHome());
    onlyHeading(await drawHome({ blocks: [HERO_BLOCK] }));
  });

  it("11: draws the season's name above the h1", async () => {
    for (const locale of LOCALES) {
      const season = seasonIn('registration_open', { words: SEASON_WORDS });
      const root = await drawHome({ season, locale });
      const heading = onlyHeading(root);
      const name = season.name[locale] ?? season.name.en;
      expect(textOf(heading)).not.toContain(name);
      const holder = firstHolding(root, name);
      expect(holder).toBeDefined();
      if (holder !== undefined) expect(precedes(root, holder, heading)).toBe(true);
    }
  });

  it("11: draws the season's words for its state as the headline and the sentence", async () => {
    for (const state of PUBLIC_STATES) {
      for (const locale of LOCALES) {
        const root = await drawHome({
          season: seasonIn(state, { words: SEASON_WORDS }),
          blocks: [HERO_BLOCK],
          locale,
        });
        const headline = SEASON_WORDS.headline[locale] ?? SEASON_WORDS.headline.en;
        const sentence = SEASON_WORDS.sentence[locale] ?? SEASON_WORDS.sentence.en;
        expect(textOf(onlyHeading(root))).toBe(headline);
        expect(textOf(root)).toContain(sentence);
        // With a featured season the hero block's words give way to the season's.
        expect(textOf(root)).not.toContain(HERO_HEADLINE.en);
        expect(textOf(root)).not.toContain(HERO_SENTENCE.en);
      }
    }
  });

  it("11: draws the state's default words when the season has none for its state", async () => {
    for (const state of PUBLIC_STATES) {
      for (const locale of LOCALES) {
        const t = translator(locale);
        const root = await drawHome({ season: seasonIn(state), blocks: [HERO_BLOCK], locale });
        const headline = textOf(onlyHeading(root));
        // A default may name a variable of the season (P-197), so the holes match any value.
        expect(headline).toMatch(messagePattern(t(`home.state.${state}.headline` as MessageKey)));
        expect(textOf(root)).toMatch(
          messagePattern(t(`home.state.${state}.sentence` as MessageKey)),
        );
        expect(headline).not.toContain(HERO_HEADLINE.en);
      }
    }
  });

  it("11: draws the hero block's words with no featured season", async () => {
    for (const locale of LOCALES) {
      const root = await drawHome({ blocks: [HERO_BLOCK], locale });
      expect(textOf(onlyHeading(root))).toBe(HERO_HEADLINE[locale] ?? HERO_HEADLINE.en);
      expect(textOf(root)).toContain(HERO_SENTENCE[locale] ?? HERO_SENTENCE.en);
    }
  });

  it("11: draws the organisation's name as the headline with neither a season nor a hero block", async () => {
    for (const locale of LOCALES) {
      const root = await drawHome({ locale });
      expect(textOf(onlyHeading(root))).toBe(ORGANISATION);
    }
  });

  it('11: puts the hero first even when the hero block is not the first block given', async () => {
    const facts: Block = {
      key: 'bfacts00001',
      type: 'facts',
      items: [{ label: { en: 'Pellmoor label' }, value: { en: 'Pellmoor value' } }],
    };
    const root = await drawHome({ blocks: [facts] });
    const heading = onlyHeading(root);
    const fact = firstHolding(root, 'Pellmoor label');
    expect(fact).toBeDefined();
    if (fact !== undefined) expect(precedes(root, heading, fact)).toBe(true);
  });

  it('11: the apply action carries data-apply-anchor in registration_open, inside the hero', async () => {
    const root = await drawHome({ season: seasonIn('registration_open') });
    const anchors = withAttribute(root, 'data-apply-anchor');
    expect(anchors.length).toBeGreaterThan(0);
    for (const anchor of anchors) expect(anchor.attributes.get('href')).toBe(APPLY);
    const [first] = anchors;
    const heading = onlyHeading(root);
    // The season's facts (a description list) follow the hero; the anchored action lies between.
    const [list] = byTag(root, 'dl');
    if (first === undefined || list === undefined) throw new Error('no anchor or no facts');
    expect(precedes(root, heading, first)).toBe(true);
    expect(precedes(root, first, list)).toBe(true);
  });

  it('11: no element carries data-apply-anchor in any other state, nor without an apply address', async () => {
    for (const state of PUBLIC_STATES.filter((each) => each !== 'registration_open')) {
      const root = await drawHome({ season: seasonIn(state) });
      expect(withAttribute(root, 'data-apply-anchor'), state).toEqual([]);
    }
    expect(withAttribute(await drawHome(), 'data-apply-anchor')).toEqual([]);
    expect(
      withAttribute(
        await drawHome({ season: seasonIn('registration_open'), links: { signIn: SIGN_IN } }),
        'data-apply-anchor',
      ),
    ).toEqual([]);
  });
});

/* ---------------------------------------------------------------------------------------------------- */
/* Ruling 7: the hero within the first viewport, where its content allows                                */
/* ---------------------------------------------------------------------------------------------------- */

/*
 * The container draws markup and lays nothing out, so these tests read the hero's layout from the classes
 * it writes, the one place a rendering test can see it; the browser test of acceptance 26 measures it.
 */

const PICTURE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PICTURE: PublicImage = {
  id: PICTURE_ID,
  width: 2400,
  height: 1600,
  variants: [
    { format: 'avif', width: 960, height: 640, name: 'bbbbbbbb960avif.avif', bytes: 60_000 },
    { format: 'webp', width: 960, height: 640, name: 'bbbbbbbb960webp.webp', bytes: 80_000 },
  ],
};
const PICTURE_ALT: Translated = { en: 'Generated gradient with shapes' };

/** The section of the hero, by the attribute P1-05's bar and the browser tests find it by. */
function heroOf(root: Node): Node {
  const [hero] = withAttribute(root, 'data-home-hero');
  if (hero === undefined) throw new Error('no hero');
  return hero;
}

function classesOf(node: Node): string[] {
  return (node.attributes.get('class') ?? '').split(/\s+/).filter((name) => name !== '');
}

/** The first element child of `node`. */
function firstChild(node: Node): Node | undefined {
  return node.children.find((child): child is Node => typeof child !== 'string');
}

// Concept C (D-44) changes ruling 7: the picture comes first, in a frame of the theme's hero height, and
// the hero no longer holds the first viewport's height.
describe('ruling 7, as concept C changes it: the picture first, then the words', () => {
  it("7: with a picture, the frame is the hero's first part and the hero sets no viewport height", async () => {
    for (const state of PUBLIC_STATES) {
      const root = await drawHome({
        season: seasonIn(state, { hero: { asset: PICTURE_ID, alt: PICTURE_ALT } }),
        images: new Map([[PICTURE_ID, PICTURE]]),
      });
      const hero = heroOf(root);
      const [img] = byTag(hero, 'img');
      const first = firstChild(hero);
      expect(first === undefined ? [] : byTag(first, 'img'), state).toContain(img);
      expect(
        classesOf(hero).some((name) => name.includes('svh')),
        state,
      ).toBe(false);
    }
  });

  it("7: the hero block's picture comes first alike", async () => {
    const root = await drawHome({
      blocks: [{ ...HERO_BLOCK, picture: { asset: PICTURE_ID, alt: PICTURE_ALT } }],
      images: new Map([[PICTURE_ID, PICTURE]]),
    });
    const hero = heroOf(root);
    const first = firstChild(hero);
    expect(first === undefined ? [] : byTag(first, 'img')).toHaveLength(1);
  });

  it('7: a hero of words, or one whose picture has no copy, takes only the height of its content', async () => {
    const words = await drawHome({ season: seasonIn('registration_open') });
    expect(classesOf(heroOf(words)).some((name) => name.includes('svh'))).toBe(false);
    const empty = await drawHome({
      season: seasonIn('registration_open', { hero: { asset: PICTURE_ID, alt: PICTURE_ALT } }),
      images: new Map([[PICTURE_ID, { ...PICTURE, variants: [] }]]),
    });
    expect(byTag(heroOf(empty), 'img')).toEqual([]);
    expect(classesOf(heroOf(empty)).some((name) => name.includes('svh'))).toBe(false);
  });

  it('7: the words, the actions and the countdown follow the picture, in that order', async () => {
    const root = await drawHome({
      season: seasonIn('registration_open', { hero: { asset: PICTURE_ID, alt: PICTURE_ALT } }),
      images: new Map([[PICTURE_ID, PICTURE]]),
    });
    const hero = heroOf(root);
    const [img] = byTag(hero, 'img');
    const [anchor] = withAttribute(hero, 'data-apply-anchor');
    if (img === undefined || anchor === undefined) throw new Error('no picture or no action');
    const [countdown] = withAttribute(hero, 'data-countdown');
    if (countdown === undefined) throw new Error('no countdown');
    expect(precedes(root, img, onlyHeading(root))).toBe(true);
    expect(precedes(root, onlyHeading(root), anchor)).toBe(true);
    expect(precedes(root, anchor, countdown)).toBe(true);
  });
});

describe("design round 1: the hero's words and its quiet link", () => {
  it("draws the state's default words in the page's language when the season's words are in English only", async () => {
    const english = {
      headline: { en: SEASON_WORDS.headline.en },
      sentence: { en: SEASON_WORDS.sentence.en },
    };
    for (const locale of ['ro', 'es'] as const) {
      const t = translator(locale);
      const root = await drawHome({
        season: seasonIn('registration_open', { words: english }),
        locale,
      });
      expect(textOf(onlyHeading(root))).toMatch(
        messagePattern(t('home.state.registration_open.headline')),
      );
      expect(textOf(root)).toMatch(messagePattern(t('home.state.registration_open.sentence')));
      expect(textOf(root)).not.toContain(SEASON_WORDS.headline.en);
      expect(textOf(root)).not.toContain(english.sentence.en);
    }
  });

  const LINKED: HeroBlock = {
    ...HERO_BLOCK,
    link: { label: { en: 'See the mission' }, href: '/the-mission' },
  };

  /** The hero's link to `/the-mission`. */
  function quietLink(root: Node): Node {
    const [link] = byTag(heroOf(root), 'a').filter(
      (element) => element.attributes.get('href') === '/the-mission',
    );
    if (link === undefined) throw new Error('no quiet link');
    return link;
  }

  // Concept C draws the quiet link as underlined text with no inline padding, so it starts on the left
  // edge of the words when it is alone and needs no padding taken off.
  it('draws the quiet link underlined with no inline padding, alone or after a main action', async () => {
    for (const state of ['announced', 'thanks', 'registration_open', 'in_mission'] as const) {
      const root = await drawHome({
        season: seasonIn(state),
        blocks: [LINKED],
        donateButtonId: 'HOSTEDBUTTON1',
      });
      const classes = classesOf(quietLink(root));
      expect(classes, state).toContain('underline');
      expect(classes, state).toContain('min-h-target');
      expect(
        classes.filter((name) => /^p[xs]-/.test(name)),
        state,
      ).toEqual([]);
    }
  });

  it('gives the quiet link an arrow across to another page and down to a part of this one', async () => {
    const arrowOf = (root: Node): string =>
      textOf(quietLink(root)).replace('See the mission', '').trim();
    expect(arrowOf(await drawHome({ blocks: [LINKED] }))).toBe('→');
    const inPage = await drawHome({
      blocks: [{ ...HERO_BLOCK, link: { label: { en: 'See the mission' }, href: '/#story' } }],
    });
    const [link] = byTag(heroOf(inPage), 'a').filter(
      (element) => element.attributes.get('href') === '/#story',
    );
    expect(link === undefined ? '' : textOf(link).replace('See the mission', '').trim()).toBe('↓');
  });
});

// docs/slices/P1-10.md, part 2, 6: the give band posts with `from`; the final call, and the hero
// of a page without a band, lead to the giving section with it, since a press of theirs would leave the site
// without a word on what a gift does. The hero of a page with a band leads to the band.
describe('the donate actions of a season in its mission', () => {
  const BAND: Block = {
    key: 'bdonate0001',
    type: 'donate',
    sentence: { en: 'An invented sentence on giving.' },
  };
  const CALL: Block = {
    key: 'bcall000001',
    type: 'call_to_action',
    line: { en: 'An invented last line' },
    action: { kind: 'donate' },
  };

  const actionsIn = (node: Node): (string | undefined)[] =>
    byTag(node, 'form').map((form) => form.attributes.get('action'));

  const linksIn = (node: Node): (string | undefined)[] =>
    byTag(node, 'a')
      .map((link) => link.attributes.get('href'))
      .filter((href) => href?.includes('#give'));

  it('carry the site the visitor came from in their address, the hero’s included', async () => {
    const root = await drawHome({
      season: seasonIn('in_mission'),
      blocks: [CALL],
      donateButtonId: 'HOSTEDBUTTON1',
      from: 'search.example',
    });
    expect(actionsIn(root)).toEqual([]);
    expect(linksIn(heroOf(root))).toEqual(['/get-involved?from=search.example#give']);
    expect(linksIn(root)).toEqual(Array(2).fill('/get-involved?from=search.example#give'));
  });

  it('lead from the hero to the band of the page, whose form carries that site', async () => {
    const root = await drawHome({
      season: seasonIn('in_mission'),
      blocks: [BAND, CALL],
      donateButtonId: 'HOSTEDBUTTON1',
      from: 'search.example',
    });
    const hrefs = byTag(heroOf(root), 'a').map((link) => link.attributes.get('href'));
    expect(hrefs).toEqual(['#bdonate0001']);
    expect(actionsIn(heroOf(root))).toEqual([]);
    expect(actionsIn(root)).toEqual(['/donate?from=search.example']);
    expect(linksIn(root)).toEqual(['/get-involved?from=search.example#give']);
    // The button is described by the note beside it, which names the provider.
    const [button] = byTag(root, 'button').filter((element) =>
      element.attributes.has('aria-describedby'),
    );
    const note = button?.attributes.get('aria-describedby');
    expect(note).toBe('bdonate0001-opens');
    expect(byTag(root, 'span').some((span) => span.attributes.get('id') === note)).toBe(true);
  });

  it('carry none for a visitor of no other site', async () => {
    const root = await drawHome({
      season: seasonIn('in_mission'),
      blocks: [BAND, CALL],
      donateButtonId: 'HOSTEDBUTTON1',
    });
    expect(actionsIn(root)).toEqual(['/donate']);
    expect(linksIn(root)).toEqual(['/get-involved#give']);
  });
});

describe("design round 2: the quiet link alone, and the page's last band", () => {
  const LINKED: HeroBlock = {
    ...HERO_BLOCK,
    link: { label: { en: 'See the mission' }, href: '/the-mission' },
  };

  /** The still wrapper around the row of actions that holds the hero's link to `/the-mission`. */
  function actionsWrapper(root: Node): Node {
    const [link] = byTag(heroOf(root), 'a').filter(
      (element) => element.attributes.get('href') === '/the-mission',
    );
    let node = link?.parent ?? null;
    while (node !== null && !classesOf(node).includes('hero-clip--ring')) node = node.parent;
    if (node === null) throw new Error('no wrapper of the actions');
    return node;
  }

  // Concept C sets the actions at a fixed distance below the sentence, so the row alone takes no
  // compensating margin.
  it('keeps one wrapper of the row whether the quiet link is alone in it or not', async () => {
    for (const state of ['announced', 'thanks'] as const) {
      const root = await drawHome({ season: seasonIn(state), blocks: [LINKED] });
      expect(classesOf(actionsWrapper(root)), state).toEqual(['hero-clip', 'hero-clip--ring']);
    }
  });

  it('keeps the row at the main action’s height when the quiet link follows one', async () => {
    for (const state of ['registration_open', 'preparation', 'in_mission'] as const) {
      const root = await drawHome({
        season: seasonIn(state),
        blocks: [LINKED],
        donateButtonId: 'HOSTEDBUTTON1',
      });
      expect(classesOf(actionsWrapper(root)), state).not.toContain('hero-clip--lone');
    }
  });

  it('adds no space below the last section: the footer’s own section gap follows it', async () => {
    const root = await drawHome({ season: seasonIn('thanks'), blocks: [LINKED] });
    const [page] = root.children.filter((child): child is Node => typeof child !== 'string');
    if (page === undefined) throw new Error('no page');
    expect(classesOf(page).filter((name) => /^(pb|py|mb|my)-/.test(name))).toEqual([]);
  });
});

describe('design pass 2: rulings 19, 20, 23 and 24', () => {
  /** The element children of `node`. */
  const elementChildren = (node: Node): Node[] =>
    node.children.filter((child): child is Node => typeof child !== 'string');

  /** The child of `ancestor` that holds `node`. */
  function childHolding(ancestor: Node, node: Node): Node {
    let current: Node | null = node;
    while (current !== null && current.parent !== ancestor) current = current.parent;
    if (current === null) throw new Error('not inside');
    return current;
  }

  it('19: a season with a headline and no sentence shows none, and its actions follow the headline', async () => {
    for (const locale of LOCALES) {
      const t = translator(locale);
      const words = {
        headline: { en: 'Marrowfield season headline', [locale]: 'Marrowfield season headline' },
        sentence: null,
      };
      const root = await drawHome({ season: seasonIn('registration_open', { words }), locale });
      const hero = heroOf(root);
      const heading = onlyHeading(root);
      expect(textOf(heading), locale).toBe('Marrowfield season headline');
      expect(textOf(root), locale).not.toMatch(
        messagePattern(t('home.state.registration_open.sentence')),
      );
      // The headline ends the panel of words, and the row of actions is the column's next part, with
      // nothing drawn where a sentence was.
      const [anchor] = withAttribute(hero, 'data-apply-anchor');
      if (anchor === undefined) throw new Error('no action');
      let column: Node | null = heading.parent;
      while (column !== null && !byTag(column, 'a').includes(anchor)) column = column.parent;
      if (column === null) throw new Error('no column holding the words and the actions');
      const group = childHolding(column, heading);
      expect(elementChildren(group).at(-1), locale).toBe(childHolding(group, heading));
      const parts = elementChildren(column);
      expect(parts.indexOf(childHolding(column, anchor)), locale).toBe(parts.indexOf(group) + 1);
    }
  });

  it('20: the default headline of in_mission is the in-mission line, at most 40 characters', async () => {
    for (const locale of LOCALES) {
      const t = translator(locale);
      const root = await drawHome({ season: seasonIn('in_mission'), locale });
      const headline = textOf(onlyHeading(root));
      expect(headline, locale).toBe(t('home.countdown.now'));
      expect(Array.from(headline).length, locale).toBeLessThanOrEqual(40);
    }
  });

  it("23: the season's name keeps the sentence's measure", async () => {
    const root = await drawHome({ season: seasonIn('registration_open') });
    const name = firstHolding(root, 'Brindle Summer Season');
    if (name === undefined) throw new Error('no season name');
    expect(classesOf(name)).toContain('max-w-measure');
  });

  it('24: a hero with a picture that ends the page leaves the space below it to the footer', async () => {
    const root = await drawHome({
      season: seasonIn('thanks', { hero: { asset: PICTURE_ID, alt: PICTURE_ALT } }),
      images: new Map([[PICTURE_ID, PICTURE]]),
    });
    const hero = heroOf(root);
    expect(hero.parent === null ? undefined : elementChildren(hero.parent).at(-1)).toBe(hero);
    // Concept C: the hero has no bottom padding and no least height, so the footer's section gap is the
    // one space below it.
    expect(classesOf(hero).filter((name) => /^(last:)?(pb|py|min-h)-/.test(name))).toEqual([]);
  });
});
