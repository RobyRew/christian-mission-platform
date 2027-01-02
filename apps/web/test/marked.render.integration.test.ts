// Acceptance test 20 of docs/slices/P1-15.md (decision 18): no visible word of the frame or a public page is
// written outside the messages. Each public page is drawn with the container API against a migrated and
// seeded database, in Romanian, with every message replaced by a marked text, `⟦key⟧` followed by the
// message's holes. A text node, a visible attribute or a `data-*` attribute a script may draw may then hold
// only marked texts, the content of a row the listed pages read (ruling 24: never a text equal to a
// message in any language), the organisation's name, a language's own name, and what `Intl` writes
// (dates, figures, month, day, country and currency names, and the age a season states with its word for years); a
// letter left over is a word written into a
// component, and the test names the page and the text.
//
// The stand-in translator is the Romanian table of `MESSAGES` itself, every key set to its marked text for
// the file and set back after it: `translate` reads that table, so every component that translates draws
// the mark. A row's text counts in the runs rich text draws apart (paragraphs, headings, emphasis, links),
// with a season's variables filled by a row's text or a value of `Intl`, and as the monogram the people grid
// draws from a name. The deployment's settings turn on every optional part of the frame and the pages: the
// two forms, the donate action and the social links.
import { randomBytes } from 'node:crypto';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import {
  COUNTRIES,
  holesOf,
  LOCALE_NAMES,
  LOCALES,
  MESSAGES,
  type MessageKey,
} from '@platform/i18n';
import { yearsText } from '@platform/i18n/dates';
import { en } from '../../../packages/i18n/src/messages/en.ts';
import { withClient } from '../../../packages/db/src/client.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { webDatabase } from '../src/database.ts';
import NotFoundPage from '../src/pages/404.astro';
import AboutPage from '../src/pages/about.astro';
import ContactPage from '../src/pages/contact/index.astro';
import LocationPage from '../src/pages/contact/location.astro';
import GetInvolvedPage from '../src/pages/get-involved.astro';
import HomePage from '../src/pages/index.astro';
import PrivacyPage from '../src/pages/privacy.astro';
import RulesPage from '../src/pages/rules.astro';
import TermsPage from '../src/pages/terms.astro';
import { loadSettings, type WebSettings } from '../src/settings.ts';
import { testLocals } from './support/locals.ts';

const LONG_TIMEOUT = 120_000;

const ORIGIN = 'https://www.example.org';
const ORGANISATION = 'Lantern Hollow Fellowship';

/**
 * The pages of decision 18, by the path the site answers them at. The addresses that lead on
 * (docs/slices/P1-22.md, "Every old address of the site") draw nothing; the two of the forms draw the answer of a
 * post, which is asked of them here.
 */
const PAGES = [
  ['/', HomePage],
  ['/about', AboutPage],
  ['/rules', RulesPage],
  ['/get-involved', GetInvolvedPage],
  ['/contact', ContactPage],
  ['/contact/location', LocationPage],
  ['/privacy', PrivacyPage],
  ['/terms', TermsPage],
  ['/no-such-page', NotFoundPage],
] as const;

/** The addresses among them that answer a post. */
const POSTED: ReadonlySet<string> = new Set(['/contact', '/contact/location']);

const OPEN = '⟦';
const CLOSE = '⟧';

/** The marked text of a message: its key between the marks, then each of its holes, for the caller to fill. */
function marked(key: MessageKey): string {
  const holes = holesOf(en[key]).map((name) => ` {${name}}`);
  return `${OPEN}${key}${CLOSE}${holes.join('')}`;
}

// ---------------------------------------------------------------------------------------------------------
// What the pages may show that is not a message
// ---------------------------------------------------------------------------------------------------------

/**
 * The views the listed pages read their rows through (ruling 24 of docs/slices/P1-15.md): the pages'
 * revisions in force, the seasons shown with their words, costs and regions, the published resources with
 * their seasons and files, and the listed contact routes. A row no page reads (a draft, a form's question,
 * an unlisted route, a table of the staff application) is no content of a page.
 */
const READ_VIEWS = [
  'page_public',
  'season_public',
  'season_cost_public',
  'region_public',
  'resource_public',
  'resource_season_public',
  'resource_item_public',
  'contact_route_public',
  // docs/slices/P2-07.md: the public events Get ready lists.
  'event_public',
  // docs/slices/P2-09.md, P2-15.md: the published testimonials and gallery pictures, which the home page's
  // blocks and their own pages draw.
  'testimonial_public',
  'gallery_item_public',
] as const;

/** Every text the rows of `READ_VIEWS` hold, read through `to_jsonb` as the site's own role reads them. */
async function rowTexts(webUrl: string): Promise<Set<string>> {
  const texts = new Set<string>();
  const collect = (value: unknown): void => {
    if (typeof value === 'string') {
      texts.add(value);
    } else if (Array.isArray(value)) {
      for (const item of value) collect(item);
    } else if (typeof value === 'object' && value !== null) {
      // The type of a block is a name the library reads and never draws.
      for (const [name, item] of Object.entries(value)) if (name !== 'type') collect(item);
      // A person of a people block whose button names a subject is called there by the given name alone.
      if ('contact' in value && 'name' in value && typeof value.name === 'string') {
        texts.add(value.name.split(/\s+/u)[0] ?? '');
      }
    }
  };
  await withClient(webUrl, async (client) => {
    for (const view of READ_VIEWS) {
      const rows = await client.query<{ row: unknown }>(
        `select to_jsonb(v) as row from ${client.escapeIdentifier(view)} v`,
      );
      for (const row of rows.rows) collect(row.row);
    }
  });
  return texts;
}

/**
 * The texts of the messages in every language, whitespace squeezed: a row's text equal to one is never
 * taken as a row's content, so a component that writes a message's words without `translate` is found
 * even where a row happens to hold the same words. The Romanian table is read before it is marked.
 */
function messageTexts(): Set<string> {
  const texts = new Set<string>();
  for (const locale of LOCALES) {
    const table = locale === 'ro' ? original : MESSAGES[locale];
    for (const text of Object.values(table)) texts.add(squeezed(text));
  }
  return texts;
}

/** The mark set after a translation equal to a message: no message ends with it. */
const APART = ' ·';

/**
 * `text` with each line equal to a message followed by `APART`, and each link whose words are one: a rich text holds a
 * heading or an item on a line of its own ("## Who we are") and a link within a line ("[the rules](/rules)"), which the
 * page draws apart from the rest.
 */
function linesApart(text: string, messages: ReadonlySet<string>): string {
  return text
    .split('\n')
    .map((line) =>
      messages.has(squeezed(line.replace(/^\s*(?:#{1,6}|[-*>]|\d+\.)\s+/, '')))
        ? `${line}${APART}`
        : line,
    )
    .join('\n')
    .replaceAll(/\[([^\]]+)\](?=\()/g, (link: string, words: string) =>
      messages.has(squeezed(words)) ? `[${words}${APART}]` : link,
    );
}

/** `value` with each translation (the text of a language's code) set apart from the messages (`linesApart`). */
function apart(value: unknown, messages: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) return value.map((item) => apart(item, messages));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [
      name,
      typeof item === 'string' && (LOCALES as readonly string[]).includes(name)
        ? linesApart(item, messages)
        : apart(item, messages),
    ]),
  );
}

/**
 * Sets apart, in the test's own database, the seed's translations that are equal to a message: a page
 * publishes a new revision of its blocks with each such text followed by `APART`, and a season's words are
 * written so. A text equal to a message is never a row's content (ruling 24), and the seed shows some (a
 * step labelled as the apply action is): set apart, they are still drawn as rows, and a component that
 * writes a message's words is told from them.
 */
async function setApart(adminUrl: string, messages: ReadonlySet<string>): Promise<void> {
  await withClient(adminUrl, async (client) => {
    const pages = await client.query<{
      id: string;
      page_id: string;
      number: number;
      last: number;
      blocks: unknown;
      created_by: string;
      published_by: string;
    }>(
      `select r.id, r.page_id, r.number, r.blocks, r.created_by, r.published_by,
              -- The newest revision of the page, which may be a draft kept for a scheduled publication.
              (select max(number) from page_revision n where n.page_id = r.page_id) as last
         from page_revision r
        where r.status = 'published'
          and r.number = (select max(number) from page_revision l
                           where l.page_id = r.page_id and l.status = 'published')`,
    );
    for (const page of pages.rows) {
      const blocks = apart(page.blocks, messages);
      if (JSON.stringify(blocks) === JSON.stringify(page.blocks)) continue;
      // A page holds one draft: the seed's draft kept for a scheduled publication (docs/slices/P2-10.md)
      // makes room for this one, in the test's own database; its schedule goes with it.
      await client.query(`delete from page_revision where page_id = $1 and status = 'draft'`, [
        page.page_id,
      ]);
      // Written as a draft with the pictures of the revision in force, then published: the pictures of a
      // published revision are never written after it is.
      const draft = await client.query<{ id: string }>(
        `insert into page_revision (page_id, number, blocks, created_by)
         values ($1, $2, $3::jsonb, $4) returning id`,
        [page.page_id, page.last + 1, JSON.stringify(blocks), page.created_by],
      );
      const id = draft.rows[0]?.id;
      if (id === undefined) throw new Error('no draft was written');
      await client.query(
        `insert into page_revision_media (revision_id, asset_id)
         select $1, asset_id from page_revision_media where revision_id = $2`,
        [id, page.id],
      );
      await client.query(
        `update page_revision
            set status = 'published', published_at = now(), published_by = $2, version = version + 1
          where id = $1`,
        [id, page.published_by],
      );
    }
    // The place of an event is one text, not a translation: a meeting held "Online" is.
    await client.query('update event set place = place || $2 where place = any($1)', [
      [...messages],
      APART,
    ]);
    const words = await client.query<{
      season_id: string;
      state: string;
      headline: unknown;
      sentence: unknown;
    }>('select season_id, state, headline, sentence from season_state_text');
    for (const row of words.rows) {
      await client.query(
        `update season_state_text set headline = $3::jsonb, sentence = $4::jsonb
          where season_id = $1 and state = $2`,
        [
          row.season_id,
          row.state,
          JSON.stringify(apart(row.headline, messages)),
          row.sentence === null ? null : JSON.stringify(apart(row.sentence, messages)),
        ],
      );
    }
  });
}

/**
 * The names `Intl` writes that a page can show: months, days, countries, currencies and the word for years, in
 * Romanian and in the languages a row's text falls back to or is written in (a value filled into an English text is
 * written in English).
 */
function intlNames(): string[] {
  const names = new Set<string>();
  for (const locale of LOCALES) {
    for (const month of ['long', 'short'] as const) {
      const format = new Intl.DateTimeFormat(locale, { month, timeZone: 'UTC' });
      for (let index = 0; index < 12; index += 1) {
        names.add(format.format(Date.UTC(2027, index, 1)));
      }
    }
    for (const weekday of ['long', 'short'] as const) {
      const format = new Intl.DateTimeFormat(locale, { weekday, timeZone: 'UTC' });
      for (let index = 0; index < 7; index += 1) {
        names.add(format.format(Date.UTC(2027, 0, 4 + index)));
      }
    }
    const regions = new Intl.DisplayNames(locale, { type: 'region' });
    for (const code of COUNTRIES) names.add(regions.of(code) ?? code);
    const currencies = new Intl.DisplayNames(locale, { type: 'currency' });
    for (const code of ['EUR', 'RON', 'USD', 'GBP']) {
      names.add(currencies.of(code) ?? code);
      names.add(code);
      for (const currencyDisplay of ['symbol', 'narrowSymbol'] as const) {
        const sign = new Intl.NumberFormat(locale, {
          style: 'currency',
          currency: code,
          currencyDisplay,
        })
          .formatToParts(1)
          .find((part) => part.type === 'currency')?.value;
        if (sign !== undefined) names.add(sign);
      }
    }
  }
  return [...names].filter((name) => name.trim() !== '');
}

/** The names of the time zones as `Intl` writes them, short and long, in winter and summer. */
function zoneNames(): string[] {
  const names = new Set<string>();
  for (const timeZone of [...Intl.supportedValuesOf('timeZone'), 'UTC']) {
    for (const timeZoneName of ['short', 'long', 'longGeneric'] as const) {
      for (const locale of LOCALES) {
        const format = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName });
        for (const day of [Date.UTC(2027, 0, 15), Date.UTC(2027, 6, 15)]) {
          const name = format.formatToParts(day).find((part) => part.type === 'timeZoneName');
          if (name !== undefined) names.add(name.value);
        }
      }
    }
  }
  return [...names];
}

/**
 * The ages the shown seasons state, as the pages write them: `Intl` writes the word for years beside the figure
 * (`yearsText`), and only these ages count, so a figure of years written into a component is still found.
 */
async function statedAges(webUrl: string): Promise<string[]> {
  return withClient(webUrl, async (client) => {
    const { rows } = await client.query<{ stated_age: number }>(
      'select distinct stated_age from season_public where stated_age is not null',
    );
    return rows.map(({ stated_age: age }) => yearsText(age, 'ro'));
  });
}

/** A person's monogram as the people grid draws it: the first letter of the first and of the last word. */
function monogramOf(text: string): string {
  const words = text.trim().split(/\s+/);
  const first = words[0]?.slice(0, 1) ?? '';
  const last = words.length > 1 ? (words.at(-1)?.slice(0, 1) ?? '') : '';
  return `${first}${last}`.toLocaleUpperCase('ro');
}

interface Allowed {
  /**
   * Texts a node may hold whole: the organisation's name, the languages' own names, the rows' texts and the
   * monograms drawn from them.
   */
  whole: ReadonlySet<string>;
  /**
   * The rows' texts that hold variables of a season (`{season.start}`), each as a pattern whose variables
   * take any value: the page draws the text with the values filled in.
   */
  templates: readonly RegExp[];
  /** The names `Intl` writes and the texts a node may hold beside them, the longest first. */
  parts: readonly string[];
}

/** Whether `text` holds a letter. */
function hasWord(text: string): boolean {
  return /\p{L}/u.test(text);
}

/** `text` with whitespace runs made one space, trimmed. */
function squeezed(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * The runs of a row's text a page draws as nodes of their own: a stored text may be rich text, whose
 * paragraphs, headings, items, emphasis and links are each drawn apart from the marks that set them.
 */
function segmentsOf(text: string): string[] {
  return text
    .split(/\n+|\*\*|__|\]\([^)]*\)|\[/)
    .map((line) => squeezed(line.replace(/^\s*(?:#{1,6}|[-*>]|\d+\.)\s+/, '')))
    .filter((line) => line !== '');
}

/** A season's variable in a stored text, as `@platform/core/season/variables` reads it. */
const VARIABLE = /\{[a-z][a-z0-9_]*(?:\.[a-z0-9_-]+){0,2}\}/g;

/** A row's text with variables as a pattern whose variables take any value, or null without one. */
function templateOf(row: string): RegExp | null {
  const literals = row.split(VARIABLE);
  if (literals.length < 2) return null;
  const escaped = literals.map((literal) => literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${escaped.join('(.+?)')}$`, 'u');
}

/**
 * Whether `text` is a value `Intl` writes (a date with its month and its zone, a sum with its currency),
 * with the organisation's name or a language's name beside it: each is taken out, the longest first, so
 * that a short name never cuts a longer one, and no letter may be left.
 */
function isWritten(text: string, allowed: Allowed): boolean {
  let rest = text;
  for (const part of allowed.parts) {
    if (rest.includes(part)) rest = rest.replaceAll(part, ' ');
  }
  return !hasWord(rest);
}

/** The words of `piece` no source accounts for, or null when it holds none. */
function unaccounted(piece: string, allowed: Allowed): string | null {
  const text = squeezed(piece);
  if (!hasWord(text) || allowed.whole.has(text)) return null;
  // A row's text with its variables filled in: each value is a row's text or a value `Intl` writes.
  for (const template of allowed.templates) {
    const values = template.exec(text)?.slice(1);
    if (values?.every((value) => allowed.whole.has(value) || isWritten(value, allowed)) === true) {
      return null;
    }
  }
  return isWritten(text, allowed) ? null : text;
}

// ---------------------------------------------------------------------------------------------------------
// Reading the markup
// ---------------------------------------------------------------------------------------------------------

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** `text` with its character references decoded. */
function decoded(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (reference, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#X')) {
      return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    }
    if (name.startsWith('#')) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    return ENTITIES[name.toLowerCase()] ?? reference;
  });
}

/** The attributes whose value a reader sees or hears. */
const VISIBLE_ATTRIBUTES = ['alt', 'title', 'aria-label', 'placeholder', 'aria-description'];

/** A `data-*` attribute, its name and its value: a client script may write the value into the page. */
const DATA_ATTRIBUTE = /\s(data-[a-z0-9-]+)="([^"]*)"/gi;

/**
 * The `data-*` attributes whose value is a name a script, a style or the bot check reads and never draws:
 * the theme, a countdown's unit and icon, a rule card's tone, the state of a step on the dated line (whose word
 * stands beside it as a text), the language's code, the bot check's action,
 * look, callback, key, field and script, a contact form's kind, the apply action's markers, the start as an
 * instant, the titles of a resource as the search compares them, the route a person's button chooses, the id
 * of a picture, the address of the Share popup's panel, the place a Settings sheet
 * stands at, and the mark Astro sets for a component's scoped styles. Any other `data-*` value that holds
 * a letter is read as a text the page shows.
 */
const NAME_ATTRIBUTE =
  /^data-(?:theme|unit|icon|tone|state|locale|language|action|appearance|callback|sitekey|response-field-name|contact-form|apply-anchor|apply-end|bar-apply|menu-action|starts-at|search-key|write-to|script|gallery-open|gallery-slide|share-open|site-settings|astro-cid-[a-z0-9]+)$/;

/** A message's hole as a marked text carries it, which a client script fills before it draws the text. */
const HOLE = /\{[a-z][A-Za-z0-9]*\}/g;

/**
 * The texts a visitor sees or hears in `markup`: each text node outside scripts, styles and comments, the
 * visible attributes of each element, and each `data-*` attribute whose value holds a letter.
 */
function visibleTexts(markup: string): string[] {
  const body = markup
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '');
  const texts: string[] = [];
  for (const node of body.split(/<[^>]*>/)) {
    if (node.trim() !== '') texts.push(decoded(node));
  }
  for (const tag of body.matchAll(/<[a-z][^>]*>/gi)) {
    for (const name of VISIBLE_ATTRIBUTES) {
      const value = new RegExp(`\\s${name}="([^"]*)"`, 'i').exec(tag[0])?.[1];
      if (value !== undefined && value.trim() !== '') texts.push(decoded(value));
    }
    for (const [, name = '', raw = ''] of tag[0].matchAll(DATA_ATTRIBUTE)) {
      const value = decoded(raw).replace(HOLE, ' ');
      if (!NAME_ATTRIBUTE.test(name) && hasWord(value)) texts.push(value);
    }
  }
  return texts;
}

/** The pieces of `text` outside the marked texts. */
function unmarkedPieces(text: string): string[] {
  return text.split(/⟦[^⟦⟧]*⟧/u);
}

// ---------------------------------------------------------------------------------------------------------
// The database and the stand-in translator
// ---------------------------------------------------------------------------------------------------------

let database: MigratedDatabase;
let allowed: Allowed;
const original = { ...MESSAGES.ro };

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  const messages = messageTexts();
  await setApart(database.urls.admin, messages);
  const rows = [...(await rowTexts(database.urls.web))].flatMap(segmentsOf).filter(hasWord);
  // A text a page reads that is still equal to a message is one `setApart` does not reach: it is named.
  expect(rows.filter((text) => messages.has(text))).toEqual([]);
  const named = [ORGANISATION, ...Object.values(LOCALE_NAMES)];
  allowed = {
    whole: new Set([...named, ...rows, ...rows.map(monogramOf)]),
    templates: rows.map(templateOf).filter((template) => template !== null),
    parts: [...named, ...intlNames(), ...zoneNames(), ...(await statedAges(database.urls.web))]
      .filter(hasWord)
      .sort((a, b) => b.length - a.length),
  };

  // The site's readers take their database from the environment, read at their first call.
  vi.stubEnv('WEB_ORIGIN', ORIGIN);
  vi.stubEnv('APP_ORIGIN', 'https://app.example.org');
  vi.stubEnv('ORG_NAME', ORGANISATION);
  vi.stubEnv('DATABASE_WEB_URL', database.urls.web);

  for (const key of Object.keys(en) as MessageKey[]) MESSAGES.ro[key] = marked(key);
}, LONG_TIMEOUT);

afterAll(async () => {
  Object.assign(MESSAGES.ro, original);
  // The readers' pool is closed before its database is dropped, which would end its connections.
  await webDatabase().pool?.().end();
  vi.unstubAllEnvs();
  await database.drop();
}, LONG_TIMEOUT);

/** The settings of a deployment that draws every part of the frame: the forms, donate and the social links. */
function fullSettings(): WebSettings {
  return loadSettings({
    WEB_ORIGIN: ORIGIN,
    APP_ORIGIN: 'https://app.example.org',
    ORG_NAME: ORGANISATION,
    DATABASE_WEB_URL: database.urls.web,
    DONATE_PAYPAL_BUTTON_ID: 'EXAMPLE0BUTTON',
    // The bot check's published keys that always pass.
    TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
    TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    WEB_FORM_SECRET: randomBytes(32).toString('base64'),
    SOCIAL_INSTAGRAM_URL: 'https://www.instagram.com/example.mission',
    SOCIAL_FACEBOOK_URL: 'https://facebook.com/example.mission',
  });
}

/** The words of `markup` no source accounts for, outside its marked texts. */
function unmarkedWords(markup: string): string[] {
  return visibleTexts(markup)
    .flatMap(unmarkedPieces)
    .map((piece) => unaccounted(piece, allowed))
    .filter((piece) => piece !== null);
}

describe('acceptance 20: the marked rendering of the public pages in Romanian', () => {
  test('20: every message is marked, with its holes after the mark', () => {
    expect(MESSAGES.ro['nav.about']).toBe(`${OPEN}nav.about${CLOSE}`);
    expect(MESSAGES.ro['shell.home']).toBe(`${OPEN}shell.home${CLOSE} {organisation}`);
  });

  test('20: the check finds a word planted in a node, beside a mark or in a visible attribute', () => {
    const planted = [
      '<p>⟦nav.about⟧ Apasă aici</p>',
      '<button aria-label="Deschide meniul">✕</button>',
      '<img src="/files/a.webp" alt="O fotografie">',
      '<h2>Întrebări frecvente</h2>',
      '<span data-label="Language" data-unit="days" data-done="⟦shell.skip⟧ gata"></span>',
      '<p>99 ani</p>',
    ].join('');
    expect(unmarkedWords(planted)).toEqual([
      'Apasă aici',
      'Întrebări frecvente',
      // An age no season states is a word of the component that wrote it.
      '99 ani',
      'Deschide meniul',
      'O fotografie',
      'Language',
      'gata',
    ]);
  });

  test("20: the check takes a row's text, a value of Intl, the organisation's and a language's name", () => {
    const date = new Intl.DateTimeFormat('ro', { dateStyle: 'long', timeZone: 'UTC' }).format(
      Date.UTC(2027, 7, 2),
    );
    const accounted = [
      `<title>⟦nav.mission⟧ · ${ORGANISATION}</title>`,
      `<p>⟦mission.date.start⟧</p><p>${date}</p>`,
      '<a href="?lang=es" lang="es">Español</a>',
      '<h3>Dan Example</h3><span aria-hidden="true">DE</span>',
      '<script>const ignored = "Cuvinte dintr-un script";</script>',
      '<p>© 2026 &amp; ✕</p>',
      '<span data-theme="light" data-unit="days" data-template="⟦home.countdown.startsLocal⟧ {date} {time}"></span>',
    ].join('');
    expect(unmarkedWords(accounted)).toEqual([]);
  });

  test.each(PAGES)(
    '20: %s shows no word written outside the messages',
    async (path, page) => {
      const container = await AstroContainer.create();
      const markup = await container.renderToString(page, {
        locals: testLocals('ro', { path, settings: fullSettings() }),
        request: new Request(`${ORIGIN}${path}`, {
          headers: {
            'accept-language': 'ro',
            ...(POSTED.has(path) ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
          },
          ...(POSTED.has(path) ? { method: 'POST', body: 'name=' } : {}),
        }),
      });
      expect(markup).toContain(`${OPEN}shell.skip${CLOSE}`);

      expect(unmarkedWords(markup), `words written outside the messages on ${path}`).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});
