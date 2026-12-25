/**
 * Acceptance test 12 of docs/slices/P1-06.md, drawn through Astro's container API by `HomePage` with the
 * props "The pieces" gives it: the countdown (decision 8): the days, the small units and the start line in the season's
 * zone, the sentence for screen readers outside every live region, the digits hidden from them; nothing of it
 * without a start instant, in `in_mission` or in `thanks`, and the in-mission line past the instant in
 * `preparation` only (ruling 10 as ruling 20 reads it: in `in_mission` the countdown's place is empty and
 * the default headline says those words once). Beside it, ruling 8: the hover tints of the pause control
 * and of Prepare's cards are not animated; ruling 21: the pause control after the seconds.
 *
 * The markup is read as a small tree, so no assertion depends on the order of attributes or on the classes
 * a component writes. Words are read from `@platform/i18n` by key, never copied here.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';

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

const isHidden = (element: Node): boolean => element.attributes.get('aria-hidden') === 'true';

function ancestorsOf(node: Node): Node[] {
  const result: Node[] = [];
  for (let parent = node.parent; parent !== null; parent = parent.parent) result.push(parent);
  return result;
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

type SeasonState = PublicSeason['state'];

const ORGANISATION = 'Lantern Hollow Fellowship';
const APP = 'https://app.example.test';
const APPLY = `${APP}/apply/brindle-summer-2027`;
const SIGN_IN = `${APP}/auth/sign-in`;
/** 100 days, 3 hours, 4 minutes and 5 seconds before the start below. */
const NOW = new Date('2027-04-02T03:55:55Z');
/** 5 days, 3 hours, 4 minutes and 5 seconds before it: the last week, when the seconds are drawn too. */
const LAST_WEEK = new Date('2027-07-06T03:55:55Z');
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
/* Acceptance test 12                                                                                    */
/* ---------------------------------------------------------------------------------------------------- */

const COUNTING: readonly SeasonState[] = ['announced', 'registration_open', 'preparation'];
const PLURAL_FORMS = ['one', 'few', 'other'] as const;

const t = translator('en');

/** The text a screen reader reaches: everything outside the subtrees hidden from it. */
const spokenText = (root: Node): string => textOf(root, isHidden);

/** The digits drawn in the subtrees hidden from screen readers, in document order, nothing between. */
function hiddenDigits(root: Node): string {
  return elementsOf(root)
    .filter((element) => isHidden(element) && !ancestorsOf(element).some(isHidden))
    .map((element) => rawText(element, ''))
    .join('')
    .replace(/\D/g, '');
}

/** Whether any form of the countdown's sentence is in `text`. */
function holdsSentence(text: string): boolean {
  return PLURAL_FORMS.some((form) =>
    messagePattern(t(`home.countdown.sentence.${form}` as MessageKey)).test(text),
  );
}

/** The short offset name of `zone` at `instant` in `locale`, as `Intl` writes it (`GMT+3`). */
function zoneName(instant: Date, zone: string, locale: Locale): string {
  const part = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: 'shortOffset' })
    .formatToParts(instant)
    .find((each) => each.type === 'timeZoneName');
  if (part === undefined) throw new Error('no zone name');
  return part.value;
}

/** Whether anything of the countdown is drawn: the sentence, the instant or the pause control. */
function countdownDrawn(root: Node): boolean {
  return (
    holdsSentence(textOf(root)) ||
    withAttribute(root, 'data-starts-at').length > 0 ||
    elementsOf(root).some(
      (element) =>
        element.tag === 'button' &&
        [textOf(element), element.attributes.get('aria-label') ?? ''].some(
          (label) => label === t('home.countdown.pause') || label === t('home.countdown.play'),
        ),
    )
  );
}

describe('acceptance 12: the countdown', () => {
  it('12: draws the days large and, in the last week, the hours, minutes and seconds padded, hidden from screen readers', async () => {
    for (const state of COUNTING) {
      const root = await drawHome({ season: seasonIn(state), now: LAST_WEEK });
      // 5 days, 03 hours, 04 minutes, 05 seconds, in that order (decision 8).
      expect(hiddenDigits(root), state).toContain('5030405');
    }
  });

  it('draws the days alone while more than seven remain, with nothing that ticks and nothing to pause', async () => {
    const units = (root: Node): (string | undefined)[] =>
      withAttribute(root, 'data-unit').map((element) => element.attributes.get('data-unit'));
    const far = await drawHome({ season: seasonIn('registration_open') });
    expect(hiddenDigits(far)).toBe('100');
    expect(units(far)).toEqual(['days']);
    expect(withAttribute(far, 'data-countdown-pause')).toEqual([]);
    // Eight days and a second, then a second under eight: the row joins with the seventh day.
    const at = (left: number): Date => new Date(STARTS_AT.getTime() - left * 1000);
    const eight = await drawHome({ season: seasonIn('preparation'), now: at(8 * 86_400 + 1) });
    expect(units(eight)).toEqual(['days']);
    const seven = await drawHome({ season: seasonIn('preparation'), now: at(8 * 86_400 - 1) });
    expect(units(seven)).toEqual(['days', 'hours', 'minutes', 'seconds']);
  });

  it('12: writes the instant it counts to for the script', async () => {
    const root = await drawHome({ season: seasonIn('registration_open') });
    const holders = withAttribute(root, 'data-starts-at');
    expect(holders).toHaveLength(1);
    expect(Date.parse(holders[0]?.attributes.get('data-starts-at') ?? '')).toBe(
      STARTS_AT.getTime(),
    );
  });

  it('12: draws the sentence in the plural form of the day count, read by screen readers', async () => {
    const root = await drawHome({ season: seasonIn('preparation') });
    const spoken = spokenText(root);
    // The count fills the hole: one run of characters without a space.
    const match = messagePattern(t('home.countdown.sentence.other'), '(\\S+)').exec(spoken);
    expect(match).not.toBeNull();
    expect(match?.slice(1)).toContain('100');
  });

  it('12: draws the sentence in an element with no aria-live, nor inside one', async () => {
    const root = await drawHome({ season: seasonIn('announced') });
    expect(holdsSentence(spokenText(root))).toBe(true);
    for (const live of withAttribute(root, 'aria-live')) {
      expect(holdsSentence(textOf(live))).toBe(false);
    }
    const role = elementsOf(root).filter((element) =>
      ['status', 'alert', 'log', 'timer'].includes(element.attributes.get('role') ?? ''),
    );
    for (const region of role) expect(holdsSentence(textOf(region))).toBe(false);
  });

  it("12: draws the start line in the season's zone, with the zone named", async () => {
    for (const locale of ['en', 'ro', 'es'] as const) {
      const root = await drawHome({ season: seasonIn('registration_open'), locale });
      const spoken = spokenText(root);
      expect(spoken).toMatch(messagePattern(translator(locale)('home.countdown.startsZone')));
      expect(spoken).toContain(zoneName(STARTS_AT, 'Europe/Bucharest', locale));
      // 07:00 UTC is 10:00 in Bucharest in July.
      expect(spoken).toContain('10:00');
    }
  });

  it('12: names the zone of the season, whichever it is', async () => {
    const lisbon = seasonIn('registration_open', { timeZone: 'Europe/Lisbon' });
    const spoken = spokenText(await drawHome({ season: lisbon }));
    // 07:00 UTC is 08:00 in Lisbon in July (UTC+1).
    expect(spoken).toContain(zoneName(STARTS_AT, 'Europe/Lisbon', 'en'));
    expect(spoken).toContain('8:00');
    expect(spoken).not.toContain(zoneName(STARTS_AT, 'Europe/Bucharest', 'en'));
  });

  it('12: draws no in-mission line before the instant', async () => {
    const root = await drawHome({ season: seasonIn('registration_open') });
    expect(textOf(root)).not.toContain(t('home.countdown.now'));
  });

  it('12: is absent without startsAt', async () => {
    for (const state of COUNTING) {
      const season = seasonIn(state, { startsAt: null, startsOn: null, endsOn: null });
      const root = await drawHome({ season });
      expect(countdownDrawn(root), state).toBe(false);
      expect(textOf(root)).not.toContain(t('home.countdown.now'));
    }
  });

  it('12: is absent in in_mission and in thanks', async () => {
    for (const state of ['in_mission', 'thanks'] as const) {
      const past = new Date(STARTS_AT.getTime() + 3 * 86_400_000);
      for (const now of [NOW, past]) {
        const root = await drawHome({ season: seasonIn(state), now });
        expect(countdownDrawn(root), `${state} at ${now.toISOString()}`).toBe(false);
        expect(hiddenDigits(root)).not.toContain('030405');
      }
    }
    const thanks = await drawHome({ season: seasonIn('thanks') });
    expect(textOf(thanks)).not.toContain(t('home.countdown.now'));
  });

  it("20: leaves the countdown's place empty in in_mission, where the default headline says the line once", async () => {
    for (const locale of ['en', 'ro', 'es'] as const) {
      const words = translator(locale);
      for (const now of [STARTS_AT, new Date(STARTS_AT.getTime() + 3 * 86_400_000)]) {
        const root = await drawHome({ season: seasonIn('in_mission'), locale, now });
        const label = `${locale} in_mission at ${now.toISOString()}`;
        const line = words('home.countdown.now');
        const headings = elementsOf(root).filter((element) => element.tag === 'h1');
        expect(
          headings.map((heading) => textOf(heading)),
          label,
        ).toEqual([line]);
        // Said once: the page's text holds the line only in its headline.
        expect(textOf(root).split(line).length - 1, label).toBe(1);
        expect(holdsSentence(textOf(root)), label).toBe(false);
        expect(withAttribute(root, 'data-starts-at'), label).toHaveLength(0);
      }
    }
  });

  it("20: draws no in-mission line in in_mission under the season's own headline", async () => {
    const words = { headline: { en: 'The Brindle team is with the children' }, sentence: null };
    const root = await drawHome({ season: seasonIn('in_mission', { words }) });
    expect(textOf(root)).toContain(words.headline.en);
    expect(textOf(root)).not.toContain(t('home.countdown.now'));
  });

  it('12: is absent with no featured season', async () => {
    expect(countdownDrawn(await drawHome())).toBe(false);
  });

  it('12: draws the in-mission line in preparation past the instant, and no figures', async () => {
    for (const now of [new Date(STARTS_AT.getTime() + 60_000), STARTS_AT]) {
      const root = await drawHome({ season: seasonIn('preparation'), now });
      expect(textOf(root)).toContain(t('home.countdown.now'));
      expect(holdsSentence(textOf(root))).toBe(false);
    }
  });
});

describe('ruling 8: no colour is animated (05 §3)', () => {
  /** A class that animates a property of colour: `transition`, `transition-colors` or `transition-all`. */
  const COLOUR_TRANSITION = /^transition(?:-colors|-all)?$/;

  it("changes the tint of the pause control and of Prepare's cards at once on hover", async () => {
    const root = await drawHome({
      season: seasonIn('preparation'),
      now: LAST_WEEK,
      pagePaths: ['/resources', '/rules', '/calendar'],
    });
    const pause = elementsOf(root).filter((element) =>
      element.attributes.has('data-countdown-pause'),
    );
    const cards = elementsOf(root).filter(
      (element) =>
        element.tag === 'a' &&
        ['/resources', '/rules', '/calendar'].includes(element.attributes.get('href') ?? '') &&
        ancestorsOf(element).some((parent) => parent.attributes.get('id') === 'prepare'),
    );
    expect(pause).toHaveLength(1);
    expect(cards).toHaveLength(3);
    for (const element of [...pause, ...cards]) {
      const classes = (element.attributes.get('class') ?? '').split(/\s+/);
      expect(classes.filter((name) => COLOUR_TRANSITION.test(name))).toEqual([]);
    }
  });
});

describe('design round 1: the pause control and the in-mission line', () => {
  const classesOf = (node: Node): string[] =>
    (node.attributes.get('class') ?? '').split(/\s+/).filter((name) => name !== '');

  /** The countdown's pause control; the test fails when there is not exactly one. */
  function pauseOf(root: Node): Node {
    const controls = withAttribute(root, 'data-countdown-pause');
    expect(controls).toHaveLength(1);
    const [control] = controls;
    if (control === undefined) throw new Error('no pause control');
    return control;
  }

  it('draws the pause control as a 44 pt icon button named by its label, with no words of its own', async () => {
    const control = pauseOf(
      await drawHome({ season: seasonIn('registration_open'), now: LAST_WEEK }),
    );
    expect(control.tag).toBe('button');
    expect(control.attributes.get('aria-label')).toBe(t('home.countdown.pause'));
    expect(textOf(control)).toBe('');
    const icons = elementsOf(control).filter((element) => element.tag === 'svg');
    expect(icons.length).toBeGreaterThan(0);
    for (const icon of icons) expect(isHidden(icon)).toBe(true);
    expect(classesOf(control)).toEqual(expect.arrayContaining(['size-target']));
  });

  it('21: sets the pause control after the seconds, on their line at every width', async () => {
    const root = await drawHome({ season: seasonIn('registration_open'), now: LAST_WEEK });
    const control = pauseOf(root);
    const [seconds] = elementsOf(root).filter(
      (element) => element.attributes.get('data-unit') === 'seconds',
    );
    const [line] = withAttribute(root, 'data-start-line');
    if (seconds === undefined || line === undefined) throw new Error('no seconds or start line');
    const order = elementsOf(root);
    expect(order.indexOf(seconds)).toBeLessThan(order.indexOf(control));
    expect(order.indexOf(control)).toBeLessThan(order.indexOf(line));
    // The nearest element holding both is a row that never wraps, so the control cannot leave the line.
    const shared = ancestorsOf(control).find((parent) => ancestorsOf(seconds).includes(parent));
    if (shared === undefined) throw new Error('no element holds the seconds and the control');
    expect(classesOf(shared)).toContain('flex');
    expect(classesOf(shared)).not.toContain('flex-wrap');
    expect(ancestorsOf(line)).not.toContain(shared);
    // No variant of width or of container moves it, and screen readers reach it.
    expect(classesOf(control).filter((name) => /^(@|sm:|md:|lg:|xl:|max-)/.test(name))).toEqual([]);
    expect([control, ...ancestorsOf(control)].some(isHidden)).toBe(false);
  });

  it('9: draws the pause control hidden until its script runs, its room kept', async () => {
    const control = pauseOf(
      await drawHome({ season: seasonIn('registration_open'), now: LAST_WEEK }),
    );
    expect(classesOf(control)).toContain('invisible');
    expect(classesOf(control)).not.toContain('hidden');
  });

  it("draws the in-mission line as the countdown's state, in a paragraph at the start line's ink", async () => {
    const root = await drawHome({
      season: seasonIn('preparation'),
      now: new Date(STARTS_AT.getTime() + 60_000),
    });
    // The innermost element holding the line alone: its wrappers hold the same text.
    const line = elementsOf(root)
      .filter((element) => textOf(element) === t('home.countdown.now'))
      .at(-1);
    if (line === undefined) throw new Error('no in-mission line');
    expect(line.tag).toBe('p');
    expect(classesOf(line)).toContain('text-ink-2');
    expect(classesOf(line)).not.toContain('text-heading');
  });
});
