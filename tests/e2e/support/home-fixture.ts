/**
 * The home page's fixture (docs/slices/P1-06.md, decision 24 and acceptance tests 23 to 35): the database of
 * the fifth instance of the site (`WEB_HOME_ORIGIN`), and the functions a test calls to put the featured
 * season and the page into the form it reads.
 *
 * Run once by the test runner before the first test (the default export): the database is created,
 * migrated and seeded as the integration tests' helpers make theirs (P-48), then pictures generated here
 * (gradients and shapes drawn by `sharp`, P-70) are uploaded, processed and published as the season's hero
 * and as the pictures of a story added to the seeded home page. No photograph enters the repository or a
 * test, and every text below is invented.
 *
 * Every write goes through the superuser's address, as the seed's do (P-55). A season's row is written
 * under a context of the seeded System Admin holding `seasons.manage`, since the table's guard refuses a
 * change made outside one (migrations/0016_season.sql).
 */
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

import { type Block, type BlockOf, parseStoredBlock } from '@platform/content/blocks';
import {
  ALT_MAX,
  BUTTON_LABEL_MAX,
  FACT_LABEL_MAX,
  FACT_VALUE_MAX,
  FACTS_COUNT,
  HEADING_MAX,
  HEADLINE_MAX,
  SENTENCE_MAX,
} from '@platform/content/limits';
import { publishPage } from '@platform/content/publish';
import { openDraft, saveDraft } from '@platform/content/store';
import { type SeasonState } from '@platform/core/season/states';
import { withDatabase } from '@platform/db/address';
import { type Client, withClient } from '@platform/db/client';
import { type Context, withContext } from '@platform/db/context';
import { createDatabase } from '@platform/db/database';
import { migrate, readMigrations } from '@platform/db/migrate';
import { secureDatabase } from '@platform/db/secure';
import { seed } from '@platform/db/seed';
import {
  SEED_ASSIGNMENTS,
  SEED_PAGE_REVISIONS,
  SEED_PAGES,
  SEED_REGIONS,
  SEED_SEASON_COSTS,
  SEED_SEASON_STATE_TEXTS,
  SEED_SEASONS,
} from '@platform/db/seed/data';
import { processAsset } from '@platform/media/process';
import { publishAsset } from '@platform/media/publish';
import { directoryStore, type MediaStores } from '@platform/media/store';
import { acceptUpload } from '@platform/media/upload';
import { type VariantFormat } from '@platform/media/variants';
import sharp from 'sharp';

import { MIGRATIONS_DIRECTORY } from '../../../packages/db/test/support/database.ts';
import { HOME_DATABASE } from './servers.ts';

type Translated = BlockOf<'hero'>['headline'];

/** The states in which a season is public, and so can be the home page's featured season. */
export type PublicState = Exclude<SeasonState, 'draft' | 'archived'>;

/** Where the fifth instance's files are: outside the repository, the same place for every process. */
export const HOME_FILES_DIR = join(tmpdir(), 'mission-platform-e2e', 'home');

/** The public file store the fifth instance is started with (`FILES_PUBLIC_DIR`). */
export const HOME_PUBLIC_DIR = join(HOME_FILES_DIR, 'public');

/** The private file store the fifth instance and `app` are started with (`FILES_PRIVATE_DIR`). */
export const HOME_PRIVATE_DIR = join(HOME_FILES_DIR, 'private');

/** What the global setup wrote down for the tests, which run in other processes. */
const RECORD_FILE = join(HOME_FILES_DIR, 'record.json');

const STORES: MediaStores = {
  private: directoryStore(HOME_PRIVATE_DIR),
  public: directoryStore(HOME_PUBLIC_DIR),
};

/** The repository's `.env`, which `npm run db:setup` writes with the addresses of the local server. */
const ENV_FILE = fileURLToPath(new URL('../../../.env', import.meta.url));

let localEnvironment: Readonly<Record<string, string | undefined>> | undefined;

/**
 * A setting of the database: from the environment, else from the local `.env`, as the integration tests
 * read theirs (a name the environment sets wins, which is how CI gives its own). The file is read without
 * being loaded into this process's environment: every service the runner starts inherits that
 * environment, and only the fifth instance of the site is to have a database.
 */
function setting(name: string): string {
  localEnvironment ??= existsSync(ENV_FILE) ? parseEnv(readFileSync(ENV_FILE, 'utf8')) : {};
  const value = process.env[name] ?? localEnvironment[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set: run npm run db:setup`);
  }
  return value;
}

/** The addresses of the home database, for the superuser, its owner, the public site's role and `app`'s. */
export function homeDatabaseUrls(): {
  admin: string;
  migrator: string;
  web: string;
  app: string;
} {
  return {
    admin: withDatabase(setting('DATABASE_ADMIN_URL'), HOME_DATABASE),
    migrator: withDatabase(setting('DATABASE_MIGRATOR_URL'), HOME_DATABASE),
    web: withDatabase(setting('DATABASE_WEB_URL'), HOME_DATABASE),
    // The role `app_rw`, which `app` is started with (docs/slices/P0-02c.md, part 2, decision 25).
    app: withDatabase(setting('DATABASE_APP_URL'), HOME_DATABASE),
  };
}

/**
 * Runs `work` on the superuser's connection to the home database, outside any context, and closes the
 * connection after it. Shared by the specs of the content pages, the resources and the contact forms
 * (P1-07, P1-08, P1-09): what a spec puts in place in its `beforeAll` and what a test reads back, such as
 * the rows a form stored. A table whose guard asks for a context is written through the functions above.
 */
export async function withHomeAdmin<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(homeDatabaseUrls().admin, work);
}

// ---------------------------------------------------------------------------------------------------------
// The seeded rows the fixture works on
// ---------------------------------------------------------------------------------------------------------

const [SEASON] = SEED_SEASONS;
if (SEASON === undefined) throw new Error('The seed holds no season');

/** The seeded season: the featured one, in `registration_open`, as the seed writes it. */
export const HOME_SEASON = {
  id: SEASON.id,
  slug: SEASON.slug,
  state: 'registration_open',
} as const;

/** The seeded season's days, in the order `setSeasonStart` writes them, the ones it promises last. */
const SEASON_DAYS = [
  SEASON.registrationOpensOn,
  SEASON.registrationClosesOn,
  SEASON.trainingDay,
  SEASON.startsOn,
  SEASON.endsOn,
  SEASON.evaluationDay,
  SEASON.answersOn,
  SEASON.contributionDueOn,
  SEASON.travelDueOn,
];

/** The seeded season's name, which `resetHome` writes back. */
const SEASON_NAME = SEASON.name;

const ADMIN = SEED_ASSIGNMENTS.find((assignment) => assignment.role === 'system_admin')?.personId;
if (ADMIN === undefined) throw new Error('The seed holds no System Admin');

/** The seeded System Admin, who writes and publishes the fixture's revisions and changes the season. */
const PERSON: string = ADMIN;

/** For a season's row: the System Admin, holding `seasons.manage` for the organisation. */
const MANAGER: Context = {
  actor: {
    person: PERSON,
    purpose: 'seasons.manage',
    permissions: ['seasons.manage'],
    regions: [],
    seasons: [],
    teams: [],
  },
};

const HOME_PAGE_ID = SEED_PAGES.find((page) => page.key === 'home')?.id;

/** The blocks of the seeded home page's published revision, as the block library reads them. */
function seededHomeBlocks(): Block[] {
  const revision = SEED_PAGE_REVISIONS.find((row) => row.pageId === HOME_PAGE_ID);
  const stored: unknown = revision?.blocks;
  if (!Array.isArray(stored)) throw new Error('The seed holds no home page');
  return stored.map((value: unknown) => {
    const block = parseStoredBlock(value);
    if (block === null)
      throw new Error('A block of the seeded home page does not pass the library');
    return block;
  });
}

// ---------------------------------------------------------------------------------------------------------
// Generated pictures
// ---------------------------------------------------------------------------------------------------------

/** A sequence of numbers in [0, 1) that is the same for the same seed (mulberry32). */
function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface PictureRecipe {
  width: number;
  height: number;
  /** The two ends of the diagonal gradient behind the shapes. */
  ground: readonly [string, string];
  /** The colours of the shapes. */
  colours: readonly string[];
  shapes: number;
  /** The largest radius of a shape, in pixels. */
  size: number;
  seed: number;
}

/**
 * A PNG of a diagonal gradient under circles and turned rectangles of the recipe's colours, at places,
 * sizes and opacities drawn from its seed, so that a run encodes the same picture every time.
 */
async function generatedPicture(recipe: PictureRecipe): Promise<Buffer> {
  const next = sequence(recipe.seed);
  const pick = (): string => recipe.colours[Math.floor(next() * recipe.colours.length)] ?? '#000';
  const shapes: string[] = [];
  for (let index = 0; index < recipe.shapes; index += 1) {
    const x = (next() * recipe.width).toFixed(1);
    const y = (next() * recipe.height).toFixed(1);
    const size = 4 + next() * recipe.size;
    const opacity = (0.25 + next() * 0.6).toFixed(2);
    const colour = pick();
    shapes.push(
      next() < 0.6
        ? `<circle cx="${x}" cy="${y}" r="${size.toFixed(1)}" fill="${colour}" fill-opacity="${opacity}"/>`
        : `<rect x="${x}" y="${y}" width="${(size * 1.6).toFixed(1)}" height="${size.toFixed(1)}" ` +
            `fill="${colour}" fill-opacity="${opacity}" transform="rotate(${(next() * 90).toFixed(0)} ${x} ${y})"/>`,
    );
  }
  const [from, to] = recipe.ground;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(recipe.width)}" height="${String(recipe.height)}">` +
    `<defs><linearGradient id="ground" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>` +
    `<rect width="100%" height="100%" fill="url(#ground)"/>${shapes.join('')}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/**
 * The hero: 2560 pixels wide, so that it has every width of the ladder, and with enough small shapes that
 * its wider AVIF copies pass the phone budget of 120 000 bytes while the narrower ones keep within it
 * (decision 15); the sizes encoded are recorded, since they follow the encoder's version.
 */
const HERO_RECIPE: PictureRecipe = {
  width: 2560,
  height: 1707,
  ground: ['#1d3557', '#e76f51'],
  colours: ['#f2a65a', '#e5567a', '#3f6fb5', '#f7e3a1', '#2d8a7a'],
  shapes: 3000,
  size: 40,
  seed: 7,
};

/** The three scenes of the day at camp: fewer, larger shapes, each picture in colours of its own. */
const STORY_RECIPES: readonly PictureRecipe[] = [
  {
    width: 1600,
    height: 1200,
    ground: ['#264653', '#2a9d8f'],
    colours: ['#e9c46a', '#f4a261', '#ffffff'],
    shapes: 60,
    size: 160,
    seed: 11,
  },
  {
    width: 1600,
    height: 1200,
    ground: ['#3d405b', '#81b29a'],
    colours: ['#f2cc8f', '#e07a5f', '#f4f1de'],
    shapes: 60,
    size: 160,
    seed: 23,
  },
  {
    width: 1600,
    height: 1200,
    ground: ['#5f0f40', '#fb8b24'],
    colours: ['#e36414', '#9a031e', '#0f4c5c'],
    shapes: 60,
    size: 160,
    seed: 37,
  },
];

const HERO_ALT: Translated = {
  en: 'Warm circles and squares scattered over a blue and orange ground',
  ro: 'Cercuri și pătrate calde risipite pe un fond albastru și portocaliu',
  es: 'Círculos y cuadrados cálidos sobre un fondo azul y naranja',
};

const SCENES: readonly { words: Translated; alt: Translated }[] = [
  {
    words: { en: 'Games in the yard', ro: 'Jocuri în curte', es: 'Juegos en el patio' },
    alt: { en: 'Pale shapes on a green ground', ro: 'Forme deschise pe un fond verde' },
  },
  {
    words: { en: 'Songs after lunch', ro: 'Cântece după prânz', es: 'Canciones tras comer' },
    alt: { en: 'Soft shapes on a grey and green ground', ro: 'Forme blânde pe un fond gri' },
  },
  {
    words: { en: 'Stories at dusk', ro: 'Povești la apus', es: 'Cuentos al atardecer' },
    alt: { en: 'Dark shapes on a purple and orange ground', ro: 'Forme închise pe un fond mov' },
  },
];

/** One published copy of the hero, as the store holds it. */
export interface RecordedVariant {
  format: VariantFormat;
  width: number;
  height: number;
  /** The size of the encoded file. */
  bytes: number;
  /** Its name in the public store, served at `/files/<name>`. */
  name: string;
}

/** What the global setup made: the ids of the pictures, and the sizes of the hero's copies. */
export interface HomeRecord {
  hero: { id: string; width: number; height: number; variants: RecordedVariant[] };
  /** The asset of each scene of the day at camp, in order. */
  story: string[];
}

/** Uploads a picture, makes its variants and publishes them, all as the superuser. */
async function publishedPicture(
  client: Client,
  body: Buffer,
  name: string,
): Promise<{ id: string; width: number; height: number; variants: RecordedVariant[] }> {
  const { id } = await acceptUpload({
    client,
    store: STORES.private,
    body,
    kinds: ['image'],
    name,
    uploadedBy: PERSON,
  });
  const outcome = await processAsset({ client, store: STORES.private, id });
  if (outcome?.state !== 'ready')
    throw new Error(`The generated picture ${name} was not processed`);
  const asset = await publishAsset({ client, stores: STORES, id });
  if (asset.width === null || asset.height === null) {
    throw new Error(`The generated picture ${name} has no size`);
  }
  const variants = asset.variants.map(({ format, width, height, bytes, publicName }) => {
    if (publicName === undefined) throw new Error(`A copy of ${name} was not published`);
    return { format, width, height, bytes, name: publicName };
  });
  return { id, width: asset.width, height: asset.height, variants };
}

/** The record the global setup wrote for this run. */
export async function homeRecord(): Promise<HomeRecord> {
  return JSON.parse(await readFile(RECORD_FILE, 'utf8')) as HomeRecord;
}

// ---------------------------------------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------------------------------------

/** The key of the story block the fixture adds. */
export const STORY_BLOCK_KEY = 'bfixstory01';

/**
 * The fixture's home page: the seeded blocks, with a story of the generated pictures after the facts
 * block, which the page draws as a day at camp (docs/slices/P1-22.md, 3.14).
 */
export async function homeBlocks(): Promise<Block[]> {
  const { story } = await homeRecord();
  const scenes = SCENES.map((scene, index) => {
    const asset = story[index];
    if (asset === undefined) throw new Error('The record holds fewer story pictures than scenes');
    return { words: scene.words, picture: { asset, alt: scene.alt } };
  });
  const storyBlock: Block = { key: STORY_BLOCK_KEY, type: 'story', scenes };
  const blocks = seededHomeBlocks();
  const facts = blocks.findIndex((block) => block.type === 'facts');
  blocks.splice(facts + 1, 0, storyBlock);
  return blocks;
}

/** The keys of the numbers block and the donate band `everySectionBlocks` adds. */
const NUMBERS_KEY = 'bfixnumber1';
const DONATE_KEY = 'bfixdonate1';

/** The heading of the numbers block `everySectionBlocks` adds. */
export const NUMBERS_HEADING = 'In numbers';

/** The labels of its figures, in order; a figure past the fourth is labelled "Figure". */
export const NUMBER_LABELS = ['Volunteers', 'Villages', 'Songs learnt', 'Camp days'] as const;

/** The donate band's sentence. */
export const DONATE_SENTENCE = 'Give so that one more child can come to camp.';

/** The donate band's link to the other ways to give, which the editor writes (the lead's ruling 12). */
export const OTHER_WAYS = { label: 'Other ways to give', href: '/give' } as const;

/** A numbers block of the given figures, under `NUMBERS_HEADING`. */
function numbersBlock(values: readonly number[]): Block {
  return {
    key: NUMBERS_KEY,
    type: 'numbers',
    heading: { en: NUMBERS_HEADING },
    items: values.map((value, index) => ({
      value,
      label: { en: NUMBER_LABELS[index] ?? 'Figure' },
    })),
  };
}

const DONATE_BLOCK: Block = {
  key: DONATE_KEY,
  type: 'donate',
  sentence: { en: DONATE_SENTENCE },
  link: { label: { en: OTHER_WAYS.label }, href: OTHER_WAYS.href },
};

/**
 * The fixture's page with a numbers block of `numbers` after the steps and a donate band, which carries a
 * link, before the questions, so that each state has every kind of section to show, hide or move; the
 * seeded final call stays last. The browser tests of the states and the capture command both publish it
 * (docs/slices/P1-06.md, ruling 26).
 */
export async function everySectionBlocks(
  numbers: readonly number[] = [120, 15, 640],
): Promise<Block[]> {
  const blocks = await homeBlocks();
  const steps = blocks.findIndex((block) => block.type === 'steps');
  blocks.splice(steps + 1, 0, numbersBlock(numbers));
  const questions = blocks.findIndex((block) => block.type === 'questions');
  blocks.splice(questions, 0, DONATE_BLOCK);
  return blocks;
}

/**
 * Publishes `blocks` as the home page's next revision, through the block library, as the System Admin:
 * the draft is opened and saved in one transaction, then published, which publishes the pictures it names
 * and withdraws the ones no current revision or public season uses any more.
 */
export async function publishHome(blocks: readonly Block[]): Promise<void> {
  await withClient(homeDatabaseUrls().admin, async (client) => {
    let expected: number;
    await client.query('begin');
    try {
      const draft = await openDraft(client, { key: 'home', personId: PERSON });
      const saved = await saveDraft(client, {
        key: 'home',
        blocks,
        expected: draft.version,
        personId: PERSON,
      });
      expected = saved.version;
      await client.query('commit');
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    }
    await publishPage({ client, stores: STORES, key: 'home', expected, personId: PERSON });
  });
}

// ---------------------------------------------------------------------------------------------------------
// The featured season
// ---------------------------------------------------------------------------------------------------------

/** Runs `work` on the superuser's connection, in a transaction acting for the System Admin. */
async function asManager<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(homeDatabaseUrls().admin, (client) => withContext(client, MANAGER, work));
}

/**
 * Makes the seeded season the featured one, in `state`. The table's guard lets a person move a season one
 * state forward only, and a test sets the states in any order: the guard is turned off for this one
 * statement inside the transaction, which turns it back on (`always`, as the migration leaves it) before it
 * commits. The trigger that writes the history stays on, so the move is in the history under the System
 * Admin.
 */
export async function setFeaturedState(state: PublicState): Promise<void> {
  await asManager(async (client) => {
    await client.query('alter table season disable trigger season_guard');
    await client.query(
      `update season set state = $2, featured = true, version = version + 1, updated_at = now()
        where id = $1`,
      [HOME_SEASON.id, state],
    );
    await client.query('alter table season enable always trigger season_guard');
  });
}

/**
 * Moves the seeded season's days so that it starts `days` days from today, or back to the seed's with `null`:
 * the countdown draws hours, minutes and seconds in its last week alone. The guard of the table is turned off
 * for the statement, as `setFeaturedState` does, since an open registration would not take such days. Its
 * registration is over, or opens `opensIn` days from today for a month.
 */
export async function setSeasonStart(days: number | null, opensIn?: number): Promise<void> {
  const day = (offset: number): string =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  // The answers come between the last day to apply and the first day, and both dues by the first day (0088).
  const [opens, closes, training, starts, ends, evaluation, answers, contribution, travel] =
    days === null
      ? SEASON_DAYS
      : [
          ...(opensIn === undefined ? [-60, -1, 0] : [opensIn, opensIn + 30, opensIn + 31]),
          ...[days, days + 10, days + 20, days - 1, days, days],
        ].map(day);
  await asManager(async (client) => {
    await client.query('alter table season disable trigger season_guard');
    await client.query(
      `update season set registration_opens_on = $2, registration_closes_on = $3, training_day = $4,
              starts_on = $5, ends_on = $6, evaluation_day = $7, answers_on = $8,
              contribution_due_on = $9, travel_due_on = $10, version = version + 1, updated_at = now()
        where id = $1`,
      [
        HOME_SEASON.id,
        opens,
        closes,
        training,
        starts,
        ends,
        evaluation,
        answers,
        contribution,
        travel,
      ],
    );
    await client.query('alter table season enable always trigger season_guard');
  });
}

/** Leaves no season featured: the home page is then the evergreen one. */
export async function unfeatureSeason(): Promise<void> {
  await asManager(async (client) => {
    await client.query(
      `update season set featured = false, version = version + 1, updated_at = now()
        where id = $1 and featured`,
      [HOME_SEASON.id],
    );
  });
}

/** The season's words for one state, as `season_state_text` holds them; English is required. */
export interface SeasonWords {
  headline: Translated;
  sentence?: Translated;
}

/** Writes the season's words for `state`, or removes them with `null`, so that the defaults show. */
export async function setSeasonWords(state: PublicState, words: SeasonWords | null): Promise<void> {
  await withClient(homeDatabaseUrls().admin, async (client) => {
    if (words === null) {
      await client.query('delete from season_state_text where season_id = $1 and state = $2', [
        HOME_SEASON.id,
        state,
      ]);
      return;
    }
    await client.query(
      `insert into season_state_text (season_id, state, headline, sentence)
       values ($1, $2, $3::jsonb, $4::jsonb)
       on conflict (season_id, state)
       do update set headline = excluded.headline, sentence = excluded.sentence, updated_at = now()`,
      [
        HOME_SEASON.id,
        state,
        JSON.stringify(words.headline),
        words.sentence === undefined ? null : JSON.stringify(words.sentence),
      ],
    );
  });
}

// ---------------------------------------------------------------------------------------------------------
// Every field at its limit, in Romanian
// ---------------------------------------------------------------------------------------------------------

/** The limits of the season's columns (migrations/0004_base_tables.sql and 0016_season.sql). */
const SEASON_NAME_MAX = 200;
const COST_NOTE_MAX = 120;
const REGION_NAME_MAX = 60;

/** Long Romanian words, the kind that stretch a line: invented sentences about a summer of camps. */
const ROMANIAN =
  'Înscrierile voluntarilor pentru taberele misionare de vară încep întotdeauna împreună cu pregătirea ' +
  'echipelor, binecuvântarea familiilor și responsabilitățile organizatorilor, până la sfârșitul ' +
  'primăverii următoare, în fiecare localitate participantă.';

const ROMANIAN_WORDS = ROMANIAN.split(' ');

/**
 * A Romanian text of exactly `max` code points: the words of `ROMANIAN` from the word at `offset` on
 * (counted round the text), so that two fields do not read the same, cut at `max`. A cut that ends on a
 * space ends on a full stop instead, since a stored text is trimmed.
 */
export function romanianAt(max: number, offset = 0): string {
  const start = offset % ROMANIAN_WORDS.length;
  const words = [...ROMANIAN_WORDS.slice(start), ...ROMANIAN_WORDS.slice(0, start)];
  let source = words.join(' ');
  while (Array.from(source).length < max) source = `${source} ${words.join(' ')}`;
  const cut = Array.from(source).slice(0, max);
  if (cut[cut.length - 1] === ' ') cut[cut.length - 1] = '.';
  return cut.join('');
}

/**
 * `text` with its Romanian at `max` code points; a field that had no text gets `english` as its English,
 * which every stored text holds.
 */
function withRomanian(
  text: Translated | undefined,
  max: number,
  offset: number,
  english: string,
): Translated {
  return { ...(text ?? { en: english }), ro: romanianAt(max, offset) };
}

/** The labels and values of the facts the fixture gives six items, the most a block holds. */
const EXTRA_FACTS: readonly { label: string; value: string }[] = [
  { label: 'Travel', value: 'By coach' },
  { label: 'Food', value: 'Three meals a day' },
];

/**
 * Puts every field of the hero, of the season's words for its present state and of the facts at its limit
 * in Romanian (acceptance test 23): the season's name and its hero's alternative text, its words, the
 * notes of its costs and the names of the regions, and in a new revision of the page the hero block's
 * words and link, and the facts block's heading and six items. The English stays as it was. The page's
 * revision is made from `base`, the fixture's page (`homeBlocks`) when none is given; its other blocks
 * are published as they are.
 */
export async function fillToLimits(base?: readonly Block[]): Promise<void> {
  const { admin } = homeDatabaseUrls();
  const state = await withClient(admin, async (client) => {
    const { rows } = await client.query<{ state: PublicState }>(
      'select state from season where id = $1',
      [HOME_SEASON.id],
    );
    const [row] = rows;
    if (row === undefined) throw new Error('The seeded season is not in the database');
    return row.state;
  });

  await asManager(async (client) => {
    await client.query(
      `update season
          set name = name || jsonb_build_object('ro', $2::text),
              hero_alt = hero_alt || jsonb_build_object('ro', $3::text),
              version = version + 1, updated_at = now()
        where id = $1`,
      [HOME_SEASON.id, romanianAt(SEASON_NAME_MAX), romanianAt(ALT_MAX, 7)],
    );
  });

  await withClient(admin, async (client) => {
    const words = await client.query<{ headline: Translated; sentence: Translated | null }>(
      'select headline, sentence from season_state_text where season_id = $1 and state = $2',
      [HOME_SEASON.id, state],
    );
    const [current] = words.rows;
    await client.query(
      `insert into season_state_text (season_id, state, headline, sentence)
       values ($1, $2, $3::jsonb, $4::jsonb)
       on conflict (season_id, state)
       do update set headline = excluded.headline, sentence = excluded.sentence, updated_at = now()`,
      [
        HOME_SEASON.id,
        state,
        JSON.stringify(
          withRomanian(current?.headline, HEADLINE_MAX, 11, 'Summer camps are coming'),
        ),
        JSON.stringify(
          withRomanian(current?.sentence ?? undefined, SENTENCE_MAX, 19, 'Ten days with a team.'),
        ),
      ],
    );
    await client.query(
      `update season_cost set note = note || jsonb_build_object('ro', $2::text), updated_at = now()
        where season_id = $1 and note is not null`,
      [HOME_SEASON.id, romanianAt(COST_NOTE_MAX, 29)],
    );
    let offset = 31;
    for (const region of SEED_REGIONS) {
      offset += 13;
      await client.query(
        `update region set name = name || jsonb_build_object('ro', $2::text) where id = $1`,
        [region.id, romanianAt(REGION_NAME_MAX, offset)],
      );
    }
  });

  const blocks = (base ?? (await homeBlocks())).map((block, index): Block => {
    const offset = 41 + index * 17;
    if (block.type === 'hero') {
      return {
        ...block,
        headline: withRomanian(block.headline, HEADLINE_MAX, offset, 'Welcome'),
        sentence: withRomanian(block.sentence, SENTENCE_MAX, offset + 5, 'Ten days with a team.'),
        ...(block.link === undefined
          ? {}
          : {
              link: {
                ...block.link,
                label: withRomanian(block.link.label, BUTTON_LABEL_MAX, offset + 9, 'Read more'),
              },
            }),
      };
    }
    if (block.type === 'facts') {
      const items = [
        ...block.items,
        ...EXTRA_FACTS.map((fact) => ({ label: { en: fact.label }, value: { en: fact.value } })),
      ].slice(0, FACTS_COUNT.max);
      return {
        ...block,
        heading: withRomanian(block.heading, HEADING_MAX, offset, 'The mission'),
        items: items.map((item, position) => ({
          label: withRomanian(item.label, FACT_LABEL_MAX, offset + position * 3, 'Detail'),
          value: withRomanian(item.value, FACT_VALUE_MAX, offset + position * 3 + 1, 'Example'),
        })),
      };
    }
    return block;
  });
  await publishHome(blocks);
}

/**
 * Puts everything back as the global setup left it: the seeded season featured in `registration_open`,
 * with the seed's name, words, cost notes and region names and the generated hero, and the fixture's home
 * page published again as a new revision.
 */
export async function resetHome(): Promise<void> {
  const { admin } = homeDatabaseUrls();
  await setFeaturedState(HOME_SEASON.state);
  await asManager(async (client) => {
    await client.query(
      `update season set name = $2::jsonb, hero_alt = $3::jsonb, version = version + 1, updated_at = now()
        where id = $1`,
      [HOME_SEASON.id, JSON.stringify(SEASON_NAME), JSON.stringify(HERO_ALT)],
    );
  });
  await withClient(admin, async (client) => {
    await client.query('delete from season_state_text where season_id = $1', [HOME_SEASON.id]);
    for (const words of SEED_SEASON_STATE_TEXTS) {
      await client.query(
        `insert into season_state_text (season_id, state, headline, sentence)
         values ($1, $2, $3::jsonb, $4::jsonb)`,
        [
          words.seasonId,
          words.state,
          JSON.stringify(words.headline),
          words.sentence === undefined || words.sentence === null
            ? null
            : JSON.stringify(words.sentence),
        ],
      );
    }
    for (const cost of SEED_SEASON_COSTS) {
      await client.query(
        `update season_cost set note = $3::jsonb, updated_at = now()
          where season_id = $1 and region_id = $2`,
        [
          cost.seasonId,
          cost.regionId,
          cost.note === undefined || cost.note === null ? null : JSON.stringify(cost.note),
        ],
      );
    }
    for (const region of SEED_REGIONS) {
      await client.query('update region set name = $2::jsonb where id = $1', [
        region.id,
        JSON.stringify(region.name),
      ]);
    }
  });
  await publishHome(await homeBlocks());
}

// ---------------------------------------------------------------------------------------------------------
// The global setup
// ---------------------------------------------------------------------------------------------------------

/** Drops the home database, closing what is still connected to it. */
async function dropHomeDatabase(): Promise<void> {
  await withClient(setting('DATABASE_ADMIN_URL'), async (client) => {
    await client.query(
      `drop database if exists ${client.escapeIdentifier(HOME_DATABASE)} with (force)`,
    );
  });
}

/**
 * Creates the home database as `freshDatabase` and `migratedDatabase` of the integration tests do, under
 * the fixed name the fifth instance is started with (the helpers draw a name at random, and the instance's
 * address is written before they run): owned by `migrator`, marked `ci` as a database without real people
 * (P-56), secured as a bootstrap secures the platform's own, every migration applied, then seeded.
 */
async function createHomeDatabase(): Promise<void> {
  const urls = homeDatabaseUrls();
  await dropHomeDatabase();
  await withClient(setting('DATABASE_ADMIN_URL'), async (client) => {
    await createDatabase(client, HOME_DATABASE, 'migrator');
    await client.query(
      `alter database ${client.escapeIdentifier(HOME_DATABASE)} set platform.environment = 'ci'`,
    );
  });
  await withClient(urls.admin, secureDatabase);
  await migrate({
    connectionString: urls.migrator,
    migrations: readMigrations(MIGRATIONS_DIRECTORY),
  });
  await seed({ adminUrl: urls.admin });
}

/**
 * Run once by the test runner before the first test, after the servers have started: the instance opens
 * its connections at its first read, so the database may come after it. Returns what the runner calls
 * after the last test: the database is dropped, and the files are left for the next run to replace.
 */
export default async function prepareHome(): Promise<() => Promise<void>> {
  await rm(HOME_FILES_DIR, { recursive: true, force: true });
  await mkdir(HOME_PRIVATE_DIR, { recursive: true, mode: 0o700 });
  await mkdir(HOME_PUBLIC_DIR, { recursive: true, mode: 0o700 });
  await createHomeDatabase();

  const { admin } = homeDatabaseUrls();
  const record = await withClient(admin, async (client): Promise<HomeRecord> => {
    const hero = await publishedPicture(
      client,
      await generatedPicture(HERO_RECIPE),
      'generated-hero.png',
    );
    const story: string[] = [];
    for (const [index, recipe] of STORY_RECIPES.entries()) {
      const picture = await publishedPicture(
        client,
        await generatedPicture(recipe),
        `generated-scene-${String(index + 1)}.png`,
      );
      story.push(picture.id);
    }
    return { hero, story };
  });
  await writeFile(RECORD_FILE, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });

  await asManager(async (client) => {
    await client.query(
      `update season set hero_asset_id = $2, hero_alt = $3::jsonb, version = version + 1,
              updated_at = now()
        where id = $1`,
      [HOME_SEASON.id, record.hero.id, JSON.stringify(HERO_ALT)],
    );
  });
  await publishHome(await homeBlocks());

  return dropHomeDatabase;
}
