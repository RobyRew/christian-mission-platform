/**
 * The content pages' fixture (docs/slices/P1-07.md, acceptance tests 16 to 24): invented published
 * revisions of the six pages in the database of the fifth instance of the site (`WEB_HOME_ORIGIN`), and the
 * functions a test calls to publish them or to take a page's published revisions away.
 *
 * The spec publishes these revisions in its `beforeAll` whatever the seed holds, so that what it reads does
 * not follow the seed's words. Every text is invented; no block has a picture. Each page holds English
 * everywhere and Romanian or Spanish in some fields only, so that a test reads both a translated text and
 * the English shown where a translation is missing (I18N-01).
 *
 * Every write goes through the superuser's address, as the home fixture's do, and the revisions are written
 * and published by the seeded System Admin through the block library (packages/content).
 */
import { join } from 'node:path';

import { type Block, type PageKey } from '@platform/content/blocks';
import { publishPage } from '@platform/content/publish';
import { openDraft, saveDraft } from '@platform/content/store';
import { withClient } from '@platform/db/client';
import { SEED_ASSIGNMENTS } from '@platform/db/seed/data';
import { directoryStore, type MediaStores } from '@platform/media/store';

import {
  HOME_FILES_DIR,
  HOME_PUBLIC_DIR,
  homeDatabaseUrls,
  withHomeAdmin,
} from './home-fixture.ts';

/** The stores of the fifth instance, as the home fixture opens them. No page of this file names a picture. */
const STORES: MediaStores = {
  private: directoryStore(join(HOME_FILES_DIR, 'private')),
  public: directoryStore(HOME_PUBLIC_DIR),
};

const ADMIN = SEED_ASSIGNMENTS.find((assignment) => assignment.role === 'system_admin')?.personId;
if (ADMIN === undefined) throw new Error('The seed holds no System Admin');

/** The seeded System Admin, who writes and publishes the fixture's revisions. */
const PERSON: string = ADMIN;

/** The six pages of the slice, by key, with their paths (decision 2). */
export const CONTENT_PAGES = [
  { key: 'about', path: '/about' },
  { key: 'mission', path: '/mission' },
  { key: 'rules', path: '/rules' },
  { key: 'get-involved', path: '/get-involved' },
  { key: 'privacy', path: '/privacy' },
  { key: 'terms', path: '/terms' },
] as const satisfies readonly { key: PageKey; path: string }[];

export type ContentPageKey = (typeof CONTENT_PAGES)[number]['key'];

// ---------------------------------------------------------------------------------------------------------
// About: a hero first, which carries the page's `h1` and gives its description (decisions 4 and 15)
// ---------------------------------------------------------------------------------------------------------

/** The About page's hero: a headline in the three languages, a sentence in English only. */
export const ABOUT_HERO = {
  headline: { en: 'Who we are', ro: 'Cine suntem', es: 'Así somos' },
  sentence: 'An invented organisation that runs summer camps in five villages.',
} as const;

export const ABOUT_TEAM = { en: 'The team', ro: 'Echipa' } as const;

const ABOUT_BLOCKS: Block[] = [
  {
    key: 'bpageabout1',
    type: 'hero',
    headline: { ...ABOUT_HERO.headline },
    sentence: { en: ABOUT_HERO.sentence },
  },
  {
    key: 'bpageabout2',
    type: 'people',
    heading: { ...ABOUT_TEAM },
    people: [
      { name: 'Ada Example', role: { en: 'Director', ro: 'Director' } },
      { name: 'Teo Example', role: { en: 'Camp coordinator' } },
    ],
  },
];

// ---------------------------------------------------------------------------------------------------------
// Mission: steps and questions, some of whose texts hold the season's variables (decision 16)
// ---------------------------------------------------------------------------------------------------------

export const MISSION_STEPS_HEADING = { en: 'How to take part', ro: 'Cum participi' } as const;

/** A step whose text holds `{season.start}`, in English and Romanian, with the date's place marked. */
export const MISSION_LEAVE = {
  en: { before: 'We leave together on ', after: '.' },
  ro: { before: 'Plecăm împreună pe ', after: '.' },
} as const;

/** A step label in English only, with a text that holds no variable. */
export const MISSION_TRAIN = { label: 'Train', text: 'A Saturday of preparation with your team.' };

/** A question and answer that hold no variable: shown with a featured season and without one. */
export const MISSION_QUESTION = {
  question: 'What does it cost?',
  answer: 'The contribution depends on the region you travel from.',
} as const;

/** A question whose answer holds `{season.registration_closes}`. */
export const MISSION_DEADLINE_QUESTION = 'When do applications close?';

const MISSION_BLOCKS: Block[] = [
  {
    key: 'bpagemiss01',
    type: 'steps',
    heading: { ...MISSION_STEPS_HEADING },
    items: [
      { label: { en: 'Apply', ro: 'Înscrie-te' }, text: { en: 'One form, in ten minutes.' } },
      { label: { en: MISSION_TRAIN.label }, text: { en: MISSION_TRAIN.text } },
      {
        label: { en: 'Travel', ro: 'Călătoria' },
        text: {
          en: `${MISSION_LEAVE.en.before}{season.start}${MISSION_LEAVE.en.after}`,
          ro: `${MISSION_LEAVE.ro.before}{season.start}${MISSION_LEAVE.ro.after}`,
        },
      },
    ],
  },
  {
    key: 'bpagemiss02',
    type: 'questions',
    heading: { en: 'Questions', ro: 'Întrebări', es: 'Preguntas' },
    items: [
      {
        question: { en: MISSION_QUESTION.question },
        answer: { en: MISSION_QUESTION.answer },
      },
      {
        question: { en: MISSION_DEADLINE_QUESTION },
        answer: { en: 'On {season.registration_closes}, at the end of the day.' },
      },
    ],
  },
];

// ---------------------------------------------------------------------------------------------------------
// Rules: one card of each tone, and a text naming the training day (decisions 8, 9 and 16)
// ---------------------------------------------------------------------------------------------------------

export const RULES_HEADING = { en: 'How we serve together', ro: 'Cum slujim împreună' } as const;

/** The cards of the Rules page, in order: the title and the items of each, in English. */
export const RULE_CARDS = [
  { tone: 'do', title: 'Serve as a team', items: ['Arrive on time', 'Listen to the team leader'] },
  {
    tone: 'dont',
    title: 'Leave behind',
    items: ['Phones during the games', 'Sweets for the children'],
  },
  { tone: 'bring', title: 'What to bring', items: ['A sleeping bag', 'A water bottle', 'A torch'] },
  { tone: 'note', title: 'What to wear', items: ['Clothes you can play in', 'Closed shoes'] },
] as const;

/** The Romanian title of the `do` card; the other titles are in English only. */
export const RULE_DO_TITLE_RO = 'Slujim ca echipă';

const RULES_BLOCKS: Block[] = [
  {
    key: 'bpagerule01',
    type: 'rule_cards',
    heading: { ...RULES_HEADING },
    cards: RULE_CARDS.map((card, cardIndex) => ({
      tone: card.tone,
      title: card.tone === 'do' ? { en: card.title, ro: RULE_DO_TITLE_RO } : { en: card.title },
      items: card.items.map((text, itemIndex) => ({
        key: `ipagerule${String(cardIndex)}${String(itemIndex)}`,
        text: { en: text },
      })),
    })),
  },
  {
    key: 'bpagerule02',
    type: 'rich_text',
    body: {
      en: '## Training day\n\nEvery team meets on {season.training_day} to prepare together.',
    },
  },
];

// ---------------------------------------------------------------------------------------------------------
// Get involved: steps, the donate band linking to "other ways to give", and the apply call (decision 11)
// ---------------------------------------------------------------------------------------------------------

export const GIVE_STEPS_HEADING = { en: 'Ways to take part', ro: 'Moduri de a participa' } as const;

/** The donate band: its key, which is its section's id, and its words, in English only. */
export const DONATE_BAND = {
  key: 'bpagedonat1',
  sentence: 'Every gift brings one more child to camp.',
  link: 'Other ways to give',
} as const;

/** The "other ways to give" section the band's link names by its key. */
export const OTHER_WAYS = {
  key: 'bpageother1',
  heading: 'Other ways to give',
  text: 'Pray for the teams, lend a van for a week or cook for a training day.',
} as const;

const GET_INVOLVED_BLOCKS: Block[] = [
  {
    key: 'bpagegive01',
    type: 'steps',
    heading: { ...GIVE_STEPS_HEADING },
    items: [
      { label: { en: 'Join a team', ro: 'Intră într-o echipă' } },
      { label: { en: 'Pray' }, text: { en: 'For the teams and the villages.' } },
      { label: { en: 'Prepare' }, text: { en: 'Read the rules and pack your bag.' } },
    ],
  },
  {
    key: DONATE_BAND.key,
    type: 'donate',
    sentence: { en: DONATE_BAND.sentence },
    link: { label: { en: DONATE_BAND.link }, href: `/get-involved#${OTHER_WAYS.key}` },
  },
  {
    key: 'bpagegive02',
    type: 'questions',
    heading: { en: 'Questions' },
    items: [
      {
        question: { en: 'Can I give without travelling?' },
        answer: { en: 'Yes. Most of those who help never travel.' },
      },
      {
        question: { en: 'Can my church send a team?' },
        answer: { en: 'Yes. Write to us and we will plan it together.' },
      },
      {
        question: { en: 'Is there an age limit?' },
        answer: { en: 'Anyone over sixteen can apply.' },
      },
    ],
  },
  {
    key: OTHER_WAYS.key,
    type: 'rich_text',
    body: { en: `## ${OTHER_WAYS.heading}\n\n${OTHER_WAYS.text}` },
  },
  {
    key: 'bpagegive03',
    type: 'call_to_action',
    line: { en: 'Ready to come along?', ro: 'Vii cu noi?' },
    action: { kind: 'apply' },
  },
];

// ---------------------------------------------------------------------------------------------------------
// The legal pages: two sections each, the first saying that the text is an invented example
// ---------------------------------------------------------------------------------------------------------

/** The first section of each legal page, in English and Romanian; the second is in English only. */
export const LEGAL_TEXTS = {
  privacy: {
    first: {
      en: 'This notice is an invented example: no organisation uses it.',
      ro: 'Această notă este un exemplu inventat: nicio organizație nu o folosește.',
    },
    second: 'The site keeps one cookie, the language you chose.',
  },
  terms: {
    first: {
      en: 'These terms are an invented example: no organisation uses them.',
      ro: 'Acești termeni sunt un exemplu inventat: nicio organizație nu îi folosește.',
    },
    second: 'A visitor reads the pages and may send the forms.',
  },
} as const;

function legalBlocks(key: 'privacy' | 'terms', prefix: string): Block[] {
  const texts = LEGAL_TEXTS[key];
  return [
    {
      key: `${prefix}1`,
      type: 'rich_text',
      body: {
        en: `## An example\n\n${texts.first.en}`,
        ro: `## Un exemplu\n\n${texts.first.ro}`,
      },
    },
    {
      key: `${prefix}2`,
      type: 'rich_text',
      body: { en: `## What happens\n\n${texts.second}` },
    },
  ];
}

/** The blocks the fixture publishes for each page. */
export const PAGE_BLOCKS: Readonly<Record<ContentPageKey, readonly Block[]>> = {
  about: ABOUT_BLOCKS,
  mission: MISSION_BLOCKS,
  rules: RULES_BLOCKS,
  'get-involved': GET_INVOLVED_BLOCKS,
  privacy: legalBlocks('privacy', 'bpageprivc'),
  terms: legalBlocks('terms', 'bpageterms'),
};

// ---------------------------------------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------------------------------------

/**
 * Publishes `blocks` as the next revision of the page `key`, through the block library, as the System
 * Admin: the draft is opened (which makes the page's row when it has none) and saved in one transaction,
 * then published.
 */
export async function publishContent(key: PageKey, blocks: readonly Block[]): Promise<void> {
  await withClient(homeDatabaseUrls().admin, async (client) => {
    let expected: number;
    await client.query('begin');
    try {
      const draft = await openDraft(client, { key, personId: PERSON });
      const saved = await saveDraft(client, {
        key,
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
    await publishPage({ client, stores: STORES, key, expected, personId: PERSON });
  });
}

/** Publishes the fixture's revision of every one of the six pages. */
export async function publishContentPages(): Promise<void> {
  for (const { key } of CONTENT_PAGES) {
    await publishContent(key, PAGE_BLOCKS[key]);
  }
}

/**
 * Takes away every revision of the page `key`, published or draft, so that the public site finds no
 * published revision for it (acceptance test 20). The table's guard refuses to remove a published revision:
 * it is turned off for this one statement inside the transaction, which turns it back on (`always`, as the
 * migration leaves it) before it commits. None of the fixture's revisions names a picture, so no row of
 * `page_revision_media` goes with them.
 */
export async function withdrawContent(key: PageKey): Promise<void> {
  await withHomeAdmin(async (client) => {
    await client.query('begin');
    try {
      await client.query('alter table page_revision disable trigger page_revision_guard_row');
      await client.query(
        `delete from page_revision r using page p where p.id = r.page_id and p.key = $1`,
        [key],
      );
      await client.query('alter table page_revision enable always trigger page_revision_guard_row');
      await client.query('commit');
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    }
  });
}
