/**
 * Acceptance test 14 of docs/slices/P1-06.md, drawn through Astro's container API by `HomePage` with the
 * props "The pieces" gives it: the hero picture (decision 15): a phone AVIF source that lists only the copies within
 * 120 000 bytes, `width` and `height`, `fetchpriority="high"` and `loading="eager"`; the story's pictures lazy.
 * The images are invented records with recorded sizes; no photograph is read.
 *
 * The markup is read as a small tree, so no assertion depends on the order of attributes or on the classes
 * a component writes. Words are read from `@platform/i18n` by key, never copied here.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { type Block } from '@platform/content/blocks';
import { type PublicImage } from '@platform/content/public';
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

function ancestorsOf(node: Node): Node[] {
  const result: Node[] = [];
  for (let parent = node.parent; parent !== null; parent = parent.parent) result.push(parent);
  return result;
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
/* Acceptance test 14                                                                                    */
/* ---------------------------------------------------------------------------------------------------- */

const HERO_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SCENE_A = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const SCENE_B = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const BLOCK_PICTURE = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

/** A public copy's name: 32 characters from the image, the width and the format, then the extension. */
function copyName(id: string, width: number, format: 'avif' | 'webp'): string {
  return `${id.slice(0, 8)}${String(width)}${format}`.padEnd(32, '0') + `.${format}`;
}

/** Recorded sizes: AVIF at 480 and 960 within the phone budget of 120 000 bytes, 1290 and 1920 above. */
const AVIF_BYTES: [number, number][] = [
  [480, 41_000],
  [960, 118_500],
  [1290, 120_001],
  [1920, 310_000],
];

function imageOf(id: string): PublicImage {
  return {
    id,
    width: 2400,
    height: 1600,
    variants: [
      // Out of order on purpose: the phone source lists its copies ascending whatever the stored order.
      ...[...AVIF_BYTES].reverse().map(([width, bytes]) => ({
        format: 'avif' as const,
        width,
        height: (width * 2) / 3,
        name: copyName(id, width, 'avif'),
        bytes,
      })),
      ...[480, 960, 1290, 1920].map((width) => ({
        format: 'webp' as const,
        width,
        height: (width * 2) / 3,
        name: copyName(id, width, 'webp'),
        bytes: width * 60,
      })),
    ],
  };
}

const IMAGES = new Map<string, PublicImage>(
  [HERO_ID, SCENE_A, SCENE_B, BLOCK_PICTURE].map((id) => [id, imageOf(id)]),
);

const ALT: Translated = { en: 'Generated gradient with shapes' };

const STORY: Block = {
  key: 'bstory00001',
  type: 'story',
  scenes: [
    { words: { en: 'Scene one of Harrowgate' }, picture: { asset: SCENE_A, alt: ALT } },
    { words: { en: 'Scene two of Harrowgate' }, picture: { asset: SCENE_B, alt: ALT } },
  ],
};

/** The addresses a `srcset` lists, in its order. */
function srcsetUrls(srcset: string): string[] {
  return srcset
    .split(',')
    .map((entry) => entry.trim().split(/\s+/)[0] ?? '')
    .filter((url) => url !== '');
}

/** Whether the element names a copy of the image `id` in `src` or `srcset`. */
function showsImage(element: Node, id: string): boolean {
  const prefix = id.slice(0, 8);
  return ['src', 'srcset'].some((name) => element.attributes.get(name)?.includes(prefix) === true);
}

/** The `picture` that holds an `img` of the image `id`. */
function pictureOf(root: Node, id: string): Node {
  const img = byTag(root, 'img').find((element) => showsImage(element, id));
  const picture =
    img === undefined ? undefined : ancestorsOf(img).find((node) => node.tag === 'picture');
  if (picture === undefined) throw new Error(`no picture of ${id}`);
  return picture;
}

/** The phone source: the AVIF `source` whose media query names the 48rem break. */
function phoneSource(picture: Node): Node | undefined {
  return byTag(picture, 'source').find(
    (source) =>
      source.attributes.get('type') === 'image/avif' &&
      /48\s*rem/.test(source.attributes.get('media') ?? ''),
  );
}

describe('acceptance 14: the hero picture', () => {
  const heroSeason = (): PublicSeason =>
    seasonIn('registration_open', { hero: { asset: HERO_ID, alt: ALT } });

  it('14: has a phone AVIF source listing only the copies within the budget, ascending', async () => {
    const root = await drawHome({ season: heroSeason(), images: IMAGES });
    const picture = pictureOf(root, HERO_ID);
    const phone = phoneSource(picture);
    expect(phone).toBeDefined();
    expect(srcsetUrls(phone?.attributes.get('srcset') ?? '')).toEqual([
      src(copyName(HERO_ID, 480, 'avif')),
      src(copyName(HERO_ID, 960, 'avif')),
    ]);
  });

  it('14: the phone source comes first, and the wide sources still offer the larger copies', async () => {
    const root = await drawHome({ season: heroSeason(), images: IMAGES });
    const picture = pictureOf(root, HERO_ID);
    const sources = byTag(picture, 'source');
    expect(sources[0]).toBe(phoneSource(picture));
    const wide = sources
      .slice(1)
      .flatMap((source) => srcsetUrls(source.attributes.get('srcset') ?? ''));
    expect(wide).toContain(src(copyName(HERO_ID, 1920, 'avif')));
    for (const source of sources) expect(source.attributes.get('srcset') ?? '').not.toBe('');
  });

  it('14: the img has width and height in the proportion of the image', async () => {
    const root = await drawHome({ season: heroSeason(), images: IMAGES });
    const [img] = byTag(pictureOf(root, HERO_ID), 'img');
    const width = Number(img?.attributes.get('width'));
    const height = Number(img?.attributes.get('height'));
    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);
    expect(width / height).toBeCloseTo(1.5, 2);
  });

  it('14: the img is fetched first and at once: fetchpriority high, loading eager', async () => {
    const root = await drawHome({ season: heroSeason(), images: IMAGES });
    const [img] = byTag(pictureOf(root, HERO_ID), 'img');
    expect(img?.attributes.get('fetchpriority')).toBe('high');
    expect(img?.attributes.get('loading')).toBe('eager');
  });

  it("14: with no season the hero block's picture is the hero picture, with the same rules", async () => {
    const hero: Block = {
      key: 'bhero000001',
      type: 'hero',
      headline: { en: 'Harrowgate block headline' },
      picture: { asset: BLOCK_PICTURE, alt: ALT },
    };
    const root = await drawHome({ blocks: [hero], images: IMAGES });
    const picture = pictureOf(root, BLOCK_PICTURE);
    expect(srcsetUrls(phoneSource(picture)?.attributes.get('srcset') ?? '')).toEqual([
      src(copyName(BLOCK_PICTURE, 480, 'avif')),
      src(copyName(BLOCK_PICTURE, 960, 'avif')),
    ]);
    const [img] = byTag(picture, 'img');
    expect(img?.attributes.get('fetchpriority')).toBe('high');
    expect(img?.attributes.get('loading')).toBe('eager');
  });

  it("14: the story's pictures are lazy and not fetched first", async () => {
    const root = await drawHome({ season: heroSeason(), images: IMAGES, blocks: [STORY] });
    const scenes = byTag(root, 'img').filter(
      (img) => showsImage(img, SCENE_A) || showsImage(img, SCENE_B),
    );
    expect(scenes.length).toBeGreaterThanOrEqual(2);
    for (const img of scenes) {
      expect(img.attributes.get('loading')).toBe('lazy');
      expect(img.attributes.get('fetchpriority')).not.toBe('high');
    }
  });

  it('14: only the hero picture is fetched with high priority', async () => {
    const root = await drawHome({ season: heroSeason(), images: IMAGES, blocks: [STORY] });
    const high = byTag(root, 'img').filter((img) => img.attributes.get('fetchpriority') === 'high');
    expect(high).toHaveLength(1);
    expect(high[0] === undefined ? false : showsImage(high[0], HERO_ID)).toBe(true);
  });
});

/* ---------------------------------------------------------------------------------------------------- */
/* Ruling 7: the picture takes the height the hero's content leaves                                      */
/* ---------------------------------------------------------------------------------------------------- */

/*
 * The container draws markup and lays nothing out, so these tests read the frame's layout from the classes
 * it writes, the one place a rendering test can see it; the browser test of acceptance 26 measures it.
 */

const HERO_SOURCE = readFileSync(
  fileURLToPath(new URL('../src/components/HomeHero.astro', import.meta.url)),
  'utf8',
);

function classesOf(node: Node): string[] {
  return (node.attributes.get('class') ?? '').split(/\s+/).filter((name) => name !== '');
}

/** The hero picture's frame, which holds the picture's `img`. */
function frameOf(root: Node, id: string): Node {
  const img = byTag(root, 'img').find((element) => showsImage(element, id));
  const frame =
    img === undefined
      ? undefined
      : ancestorsOf(img).find((node) => classesOf(node).includes('hero-frame'));
  if (frame === undefined) throw new Error(`no frame of ${id}`);
  return frame;
}

describe("ruling 7, as concept C changes it: the hero picture's frame of a fixed height", () => {
  const heroSeason = (): PublicSeason =>
    seasonIn('registration_open', { hero: { asset: HERO_ID, alt: ALT } });

  it("7: the frame takes the theme's hero heights and the corners of large media, whatever the words", async () => {
    const root = await drawHome({ season: heroSeason(), images: IMAGES });
    expect(byTag(frameOf(root, HERO_ID), 'img')).toHaveLength(1);
    const yard = await drawHome({ season: seasonIn('registration_open') });
    const frames = elementsOf(yard).filter((node) => classesOf(node).includes('hero-frame'));
    expect(frames).toHaveLength(1);
    // --mp-hero-frame on a phone, its least on a short one, --mp-hero-frame-wide from 48 rem (concept C, D-44).
    const rule = /\.hero-frame \{([^}]*)\}/g;
    const [narrow, short, wide] = [...HERO_SOURCE.matchAll(rule)].map(([, body]) => body ?? '');
    expect(narrow).toContain('height: var(--mp-hero-frame);');
    expect(narrow).toContain('border-radius: var(--mp-radius-media);');
    expect(short).toContain('height: 12.5rem;');
    expect(wide).toContain('height: var(--mp-hero-frame-wide);');
  });

  it('7: the img covers the frame, its crop anchored at 50% across and 45% down, with no ratio of its own', async () => {
    const root = await drawHome({ season: heroSeason(), images: IMAGES });
    const [img] = byTag(pictureOf(root, HERO_ID), 'img');
    const classes = img === undefined ? [] : classesOf(img);
    expect(classes).toContain('size-full');
    expect(classes).toContain('object-cover');
    expect(classes).toContain('object-[50%_45%]');
    expect(classes.filter((name) => /(^|:)aspect-/.test(name))).toEqual([]);
  });
});

// docs/slices/P1-22.md, 3.14, "a day at camp": the scenes are the radio buttons of one group, so the part needs no
// script; the style sheet draws the one chosen large.
describe('a day at camp', () => {
  const scene = (words: string, line?: string) => ({
    words: { en: words },
    ...(line === undefined ? {} : { line: { en: line } }),
  });
  const textOf = (node: Node): string =>
    node.children
      .map((child) => (typeof child === 'string' ? child : textOf(child)))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  const dayOf = (root: Node): Node[] =>
    elementsOf(root).filter((node) => node.attributes.has('data-home-day'));
  const day = (scenes: unknown[]) => ({ blocks: [{ ...STORY, scenes }], images: IMAGES });

  it('sets the hour a scene begins with apart from its words, and the first scene is chosen', async () => {
    const root = await drawHome(
      day([
        scene('10:00 Games in the yard', 'Harrowgate races.'),
        scene('Songs'),
        scene('20.30 Stories'),
      ]),
    );
    const [part] = dayOf(root);
    if (part === undefined) throw new Error('no day');
    const names = byTag(part, 'label').map((label) => textOf(label));
    expect(names).toEqual(['10:00 Games in the yard', 'Songs', '20.30 Stories']);
    const holding = (name: string): string[] =>
      elementsOf(part)
        .filter((node) => classesOf(node).includes(name))
        .map((node) => textOf(node));
    expect(holding('day-hour')).toEqual(['10:00', '20.30']);
    expect(holding('day-words')).toEqual(['Games in the yard', 'Songs', 'Stories']);
    expect(holding('day-line')).toEqual(['Harrowgate races.']);
    const radios = byTag(part, 'input');
    expect(radios.map((radio) => radio.attributes.has('checked'))).toEqual([true, false, false]);
    expect(new Set(radios.map((radio) => radio.attributes.get('name'))).size).toBe(1);
  });

  it('leaves out a scene with blank words, and the part with none left', async () => {
    const one = await drawHome(day([scene(' '), scene('Songs')]));
    expect(byTag(one, 'input')).toHaveLength(1);
    expect(dayOf(await drawHome(day([scene('')])))).toEqual([]);
  });
});
