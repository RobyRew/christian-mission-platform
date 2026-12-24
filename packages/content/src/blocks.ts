// The block library (docs/slices/P1-04.md, "src/blocks.ts"): the ten launch blocks and `rule_cards`
// (docs/slices/P1-07.md, decision 9), their fields and their limits, checked in two modes. `draft` lets English be blank and a list be short; `publish` asks for every
// required English text and every count. Both refuse what no draft may hold: a text over its limit, markup,
// a control character, a refused link, an unknown block type or field, more than `MAX_BLOCKS` blocks.
// Whether a picture is processed is the store's to check (`not_ready`); here a picture is any asset id.

import { z } from 'zod';
import { newKey, type Translated } from '@platform/forms/definition';
import { charCount, normaliseText } from '@platform/forms/text';
import type { BlockError, BlockErrorCode } from './errors.ts';
import {
  ALT_MAX,
  ANSWER_MAX,
  BLOCKS_MAX_BYTES,
  BUTTON_LABEL_MAX,
  type Count,
  FACT_LABEL_MAX,
  FACT_NOTE_MAX,
  FACT_VALUE_MAX,
  FACTS_COUNT,
  HEADING_MAX,
  HEADLINE_MAX,
  MAX_BLOCKS,
  NAME_MAX,
  NUMBER_LABEL_MAX,
  NUMBER_VALUE_MAX,
  NUMBERS_COUNT,
  PEOPLE_COUNT,
  QUESTION_MAX,
  QUESTIONS_COUNT,
  REGION_MAX,
  RICH_TEXT_MAX,
  ROLE_MAX,
  RULE_CARDS_COUNT,
  RULE_ITEMS_COUNT,
  SCENE_LINE_MAX,
  SCENE_WORDS_MAX,
  SCENES_COUNT,
  SENTENCE_MAX,
  STEP_LABEL_MAX,
  STEP_TEXT_MAX,
  STEPS_COUNT,
} from './limits.ts';
import { safeHref } from './links.ts';
import { parseRichText } from './rich-text.ts';

export type { BlockError, BlockErrorCode } from './errors.ts';

export const BLOCK_TYPES = [
  'hero',
  'facts',
  'story',
  'numbers',
  'steps',
  'donate',
  'questions',
  'call_to_action',
  'rich_text',
  'people',
  'rule_cards',
  // docs/slices/P2-15.md, choice 8: blocks the site fills from what is published.
  'resources_teaser',
  'events_teaser',
  'testimonials',
  'gallery',
] as const;

/** The block types whose items the site reads from what is published (docs/slices/P2-15.md). */
export const FED_BLOCK_TYPES = [
  'resources_teaser',
  'events_teaser',
  'testimonials',
  'gallery',
] as const;
export type FedBlockType = (typeof FED_BLOCK_TYPES)[number];

/** The pages of the site (decision 11); `apply` is `app`'s. */
export const PAGE_KEYS = [
  'home',
  'about',
  'mission',
  'resources',
  'rules',
  'calendar',
  'get-involved',
  'contact',
  'privacy',
  'terms',
] as const;

/** A block's key: `b` and ten characters of `a-z0-9`, as `newKey('b')` makes. */
export const BLOCK_KEY = /^b[a-z0-9]{10}$/;

/**
 * The tones of a `rule_cards` card (docs/slices/P1-07.md, decision 9): permitted conduct, conduct not
 * permitted, what to bring (the packing list) and anything neutral, such as dress or preparation.
 */
export const RULE_TONES = ['do', 'dont', 'bring', 'note'] as const;

/**
 * The key of an item of a `rule_cards` card: `i` and ten characters of `a-z0-9`, as `newKey('i')` makes. It is
 * kept through every draft and revision, so a person's state of an item can follow it (decision 9).
 */
export const ITEM_KEY = /^i[a-z0-9]{10}$/;

export type BlockType = (typeof BLOCK_TYPES)[number];
export type RuleTone = (typeof RULE_TONES)[number];
export type PageKey = (typeof PAGE_KEYS)[number];
export type Mode = 'draft' | 'publish';

/** The most characters of a step's date: a few words and one variable of the season. */
export const STEP_DATE_MAX = 40;

/** The key of a route of the contact form, as `contact_route` holds one (migrations/0018_contact.sql). */
const ROUTE_KEY = /^[a-z][a-z0-9_]{0,39}$/;

/** A `media_asset` image (decision 9). A decorative picture is drawn with an empty `alt`. */
export interface Picture {
  asset: string;
  alt: Translated;
  decorative?: true;
}

/** A link: its label and an address `safeHref` accepts. In a draft the label may be blank. */
export interface Link {
  label: Translated;
  href: string;
}

export interface HeroBlock {
  key: string;
  type: 'hero';
  headline: Translated;
  sentence?: Translated;
  picture?: Picture;
  /** The quiet second action; the main one follows the season (decision 3). */
  link?: Link;
}

export interface FactItem {
  label: Translated;
  value: Translated;
  /** A short line drawn under the value ("Under 18 with a guardian's consent"). */
  note?: Translated;
}

export interface FactsBlock {
  key: string;
  type: 'facts';
  heading?: Translated;
  items: FactItem[];
}

export interface StoryScene {
  words: Translated;
  /** A second line drawn under the scene's few large words ("Stories that stay."). */
  line?: Translated;
  /** Required to publish; a draft's scene may wait for its picture. */
  picture?: Picture;
}

export interface StoryBlock {
  key: string;
  type: 'story';
  scenes: StoryScene[];
}

export interface NumberItem {
  /** A whole number from 0 to `NUMBER_VALUE_MAX`. */
  value: number;
  label: Translated;
}

export interface NumbersBlock {
  key: string;
  type: 'numbers';
  heading?: Translated;
  items: NumberItem[];
}

export interface StepItem {
  label: Translated;
  /** When the step happens, mostly a variable of the season ("Until {season.registration_closes}"). */
  date?: Translated;
  text?: Translated;
}

export interface StepsBlock {
  key: string;
  type: 'steps';
  heading?: Translated;
  items: StepItem[];
}

export interface DonateBlock {
  key: string;
  type: 'donate';
  sentence: Translated;
  /** Drawn by the giving section of Get involved; the season's own picture stands in without one. */
  picture?: Picture;
  /** To "other ways to give". */
  link?: Link;
}

export interface QuestionItem {
  question: Translated;
  answer: Translated;
}

export interface QuestionsBlock {
  key: string;
  type: 'questions';
  heading?: Translated;
  items: QuestionItem[];
}

export type CallToActionAction =
  { kind: 'apply' } | { kind: 'donate' } | { kind: 'link'; label: Translated; href: string };

export interface CallToActionBlock {
  key: string;
  type: 'call_to_action';
  line: Translated;
  action: CallToActionAction;
}

export interface RichTextBlock {
  key: string;
  type: 'rich_text';
  /** The source of the rich text in each language, which `parseRichText` parses. */
  body: Translated;
}

export interface Person {
  /** One string, not translated. */
  name: string;
  role: Translated;
  region?: Translated;
  picture?: Picture;
  /** The key of the route a message to this person takes: the card then leads to the contact form. */
  contact?: string;
}

export interface PeopleBlock {
  key: string;
  type: 'people';
  heading?: Translated;
  people: Person[];
}

export interface RuleItem {
  key: string;
  /** One line. */
  text: Translated;
}

export interface RuleCard {
  tone: RuleTone;
  title: Translated;
  items: RuleItem[];
}

export interface RuleCardsBlock {
  key: string;
  type: 'rule_cards';
  heading?: Translated;
  cards: RuleCard[];
}

/**
 * A block the site fills from what is published (docs/slices/P2-15.md, choice 8): the resources of the featured
 * season, the next public events, the voices of the testimonials, the gallery. It holds its heading alone,
 * which publishing asks for as it asks for every block's first text.
 */
export interface FedBlock {
  key: string;
  type: FedBlockType;
  heading: Translated;
}

export type Block =
  | FedBlock
  | HeroBlock
  | FactsBlock
  | StoryBlock
  | NumbersBlock
  | StepsBlock
  | DonateBlock
  | QuestionsBlock
  | CallToActionBlock
  | RichTextBlock
  | PeopleBlock
  | RuleCardsBlock;

export type BlockOf<T extends BlockType> = Extract<Block, { type: T }>;

/** A Romanian or Spanish text a block lacks, for the editor's markers and SEA-05. */
export interface MissingTranslation {
  block: string;
  /** A dotted path into the block, such as `items.2.label`. */
  field: string;
  locale: 'ro' | 'es';
}

const BLOCK_ERROR_CODES: readonly BlockErrorCode[] = [
  'blank',
  'too_long',
  'too_few',
  'too_many',
  'markup',
  'control_character',
  'link',
  'type',
  'duplicate_key',
  'position',
  'too_large',
  'not_ready',
];

function isBlockErrorCode(value: unknown): value is BlockErrorCode {
  return typeof value === 'string' && (BLOCK_ERROR_CODES as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Adds an issue whose message and code are `code` alone: no message holds a text of the page. */
function fault(ctx: z.RefinementCtx, code: BlockErrorCode, path: (string | number)[] = []): void {
  ctx.addIssue({ code: 'custom', path, message: code, params: { code } });
}

/** Sets an optional property when its value is not `undefined`, so no key holds `undefined`. */
function put<T extends object, K extends keyof T>(
  target: T,
  key: K,
  value: Exclude<T[K], undefined> | undefined,
): void {
  if (value !== undefined) target[key] = value;
}

/** How a translated field treats a blank English text. */
type Requirement =
  /** English is needed to publish. */
  | 'required'
  /** The field is left out when every language is blank; English is needed to publish otherwise. */
  | 'optional'
  /** English may be blank in either mode; the enclosing object decides (a picture's `alt`). */
  | 'loose';

/**
 * One text, normalised by `normaliseText` and refused for what it refuses, for being longer than `max`
 * code points, or for what `extra` refuses. A blank text comes out as `''`; with `blankFault`, a blank
 * text is refused with `blank`.
 */
function oneText(
  max: number,
  multiline: boolean,
  blankFault: boolean,
  extra?: (text: string) => BlockErrorCode | null,
): z.ZodType<string> {
  // A missing text is read as a blank one, so a missing English text gives `blank` where one is needed.
  return z
    .string()
    .optional()
    .transform((value = '', ctx): string => {
      const result = normaliseText(value, multiline);
      if ('error' in result) {
        fault(ctx, result.error);
        return z.NEVER;
      }
      const { text } = result;
      if (text === '') {
        if (blankFault) {
          fault(ctx, 'blank');
          return z.NEVER;
        }
        return '';
      }
      if (charCount(text) > max) {
        fault(ctx, 'too_long');
        return z.NEVER;
      }
      const refused = extra?.(text) ?? null;
      if (refused !== null) {
        fault(ctx, refused);
        return z.NEVER;
      }
      return text;
    });
}

/** A rich text's source: a link `parseRichText` refuses gives `link`. */
function richTextFault(text: string): BlockErrorCode | null {
  return 'error' in parseRichText(text) ? 'link' : null;
}

interface TextOptions {
  max: number;
  multiline: boolean;
  requirement: Requirement;
  extra?: (text: string) => BlockErrorCode | null;
}

/**
 * A text in the three languages (decision 4), each normalised and counted on its own; a blank Romanian or
 * Spanish text is left out. English may be blank in `draft` mode; in `publish` mode a `required` field
 * refuses a blank English text with `blank` at `en`.
 */
function translatedText(mode: Mode, options: TextOptions): z.ZodType<Translated | undefined> {
  const { max, multiline, requirement, extra } = options;
  const englishFault = mode === 'publish' && requirement === 'required';
  return z
    .strictObject({
      en: oneText(max, multiline, englishFault, extra),
      ro: oneText(max, multiline, false, extra),
      es: oneText(max, multiline, false, extra),
    })
    .transform((value, ctx): Translated | undefined => {
      const text: Translated = { en: value.en };
      if (value.ro !== '') text.ro = value.ro;
      if (value.es !== '') text.es = value.es;
      if (text.en === '' && requirement === 'optional') {
        if (text.ro === undefined && text.es === undefined) return undefined;
        if (mode === 'publish') {
          fault(ctx, 'blank', ['en']);
          return z.NEVER;
        }
      }
      return text;
    });
}

/** A translated field that is always present in the output (`required` or `loose`). */
function text(mode: Mode, options: TextOptions): z.ZodType<Translated> {
  return translatedText(mode, options).transform((value): Translated => value ?? { en: '' });
}

/** A translated field that may be left out, and is when every language is blank. */
function optionalText(mode: Mode, max: number, multiline: boolean) {
  return translatedText(mode, { max, multiline, requirement: 'optional' }).optional();
}

/** An address through `safeHref`, in either mode: a blank one is refused with `link`, as `safeHref` does. */
function href(): z.ZodType<string> {
  return z.string().transform((value, ctx): string => {
    const result = safeHref(value);
    if ('error' in result) {
      fault(ctx, 'link');
      return z.NEVER;
    }
    return result.href;
  });
}

function linkFields(mode: Mode) {
  return {
    label: text(mode, { max: BUTTON_LABEL_MAX, multiline: false, requirement: 'required' }),
    href: href(),
  };
}

function linkSchema(mode: Mode): z.ZodType<Link> {
  return z
    .strictObject(linkFields(mode))
    .transform((value): Link => ({ label: value.label, href: value.href }));
}

/** True for a string that is blank once trimmed, as `normaliseText` trims it. */
function isBlankString(value: unknown): boolean {
  return typeof value === 'string' && value.trim() === '';
}

/**
 * An optional link given with a blank label in every language and a blank address, as a form without
 * script sends the empty inputs of a link the editor did not fill, is read as no link.
 */
function isBlankLink(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  if (!keys.every((key) => key === 'label' || key === 'href')) return false;
  const { label } = value;
  if (!isRecord(label)) return false;
  const labelKeys = Object.keys(label);
  if (!labelKeys.every((key) => key === 'en' || key === 'ro' || key === 'es')) return false;
  return (
    isBlankString(value['href']) &&
    labelKeys.every((key) => isBlankString(label[key])) &&
    'en' in label
  );
}

function optionalLink(mode: Mode) {
  return z.preprocess(
    (value) => (isBlankLink(value) ? undefined : value),
    linkSchema(mode).optional(),
  );
}

/**
 * A picture (decision 9). The asset is a UUID, written in lower case; in `publish` mode a picture that is
 * not decorative needs its English alternative text.
 */
function pictureSchema(mode: Mode): z.ZodType<Picture> {
  return z
    .strictObject({
      asset: z.uuid(),
      alt: text(mode, { max: ALT_MAX, multiline: false, requirement: 'loose' }),
      decorative: z.literal(true).optional(),
    })
    .transform((value, ctx): Picture => {
      if (mode === 'publish' && value.decorative !== true && value.alt.en === '') {
        fault(ctx, 'blank', ['alt', 'en']);
        return z.NEVER;
      }
      const picture: Picture = { asset: value.asset.toLowerCase(), alt: value.alt };
      if (value.decorative === true) picture.decorative = true;
      return picture;
    });
}

/** A list: never more than `count.max` items; in `publish` mode never fewer than `count.min`. */
function list<T>(item: z.ZodType<T>, count: Count, mode: Mode): z.ZodType<T[]> {
  const items = z.array(item).max(count.max);
  return mode === 'publish' ? items.min(count.min) : items;
}

/**
 * The item keys of a `rule_cards` block are unique across its cards: a key in form met a second time gives
 * `duplicate_key` on the later item. It reads only the keys, so it runs even when another field failed.
 */
function checkItemKeys(block: unknown, ctx: z.RefinementCtx): void {
  // It runs whatever the parse found, so the value may be no object at all.
  if (!isRecord(block)) return;
  const { cards } = block;
  if (!Array.isArray(cards)) return;
  const seen = new Set<string>();
  cards.forEach((card: unknown, cardIndex) => {
    if (!isRecord(card)) return;
    const { items } = card;
    if (!Array.isArray(items)) return;
    items.forEach((item: unknown, itemIndex) => {
      if (!isRecord(item)) return;
      const { key } = item;
      if (typeof key !== 'string' || !ITEM_KEY.test(key)) return;
      if (seen.has(key))
        fault(ctx, 'duplicate_key', ['cards', cardIndex, 'items', itemIndex, 'key']);
      seen.add(key);
    });
  });
}

/** The schema of each block type in one mode. */
function blockSchemas(mode: Mode) {
  const required = (max: number, multiline = false) =>
    text(mode, { max, multiline, requirement: 'required' });
  const optional = (max: number, multiline = false) => optionalText(mode, max, multiline);
  const picture = pictureSchema(mode);
  const key = z.string().regex(BLOCK_KEY);

  const hero = z
    .strictObject({
      key,
      type: z.literal('hero'),
      headline: required(HEADLINE_MAX),
      sentence: optional(SENTENCE_MAX),
      picture: picture.optional(),
      link: optionalLink(mode),
    })
    .transform((value): HeroBlock => {
      const block: HeroBlock = { key: value.key, type: 'hero', headline: value.headline };
      put(block, 'sentence', value.sentence);
      put(block, 'picture', value.picture);
      put(block, 'link', value.link);
      return block;
    });

  const factItem = z
    .strictObject({
      label: required(FACT_LABEL_MAX),
      value: required(FACT_VALUE_MAX),
      note: optional(FACT_NOTE_MAX),
    })
    .transform((value): FactItem => {
      const item: FactItem = { label: value.label, value: value.value };
      put(item, 'note', value.note);
      return item;
    });
  const facts = z
    .strictObject({
      key,
      type: z.literal('facts'),
      heading: optional(HEADING_MAX),
      items: list(factItem, FACTS_COUNT, mode),
    })
    .transform((value): FactsBlock => {
      const block: FactsBlock = { key: value.key, type: 'facts', items: value.items };
      put(block, 'heading', value.heading);
      return block;
    });

  // A scene's picture is required to publish. The check runs whatever the scene's other fields gave, so a
  // scene whose words fail still has its missing picture named.
  const scene = z
    .strictObject({
      words: required(SCENE_WORDS_MAX),
      line: optional(SCENE_LINE_MAX),
      picture: picture.optional(),
    })
    .superRefine(
      (value: unknown, ctx) => {
        if (mode === 'publish' && isRecord(value) && value['picture'] === undefined) {
          fault(ctx, 'blank', ['picture']);
        }
      },
      { when: () => true },
    )
    .transform((value): StoryScene => {
      const result: StoryScene = { words: value.words };
      put(result, 'line', value.line);
      put(result, 'picture', value.picture);
      return result;
    });
  const story = z
    .strictObject({
      key,
      type: z.literal('story'),
      scenes: list(scene, SCENES_COUNT, mode),
    })
    .transform((value): StoryBlock => ({ key: value.key, type: 'story', scenes: value.scenes }));

  const numberItem = z
    .strictObject({
      value: z.number().int().min(0).max(NUMBER_VALUE_MAX),
      label: required(NUMBER_LABEL_MAX),
    })
    .transform((value): NumberItem => ({ value: value.value, label: value.label }));
  const numbers = z
    .strictObject({
      key,
      type: z.literal('numbers'),
      heading: optional(HEADING_MAX),
      items: list(numberItem, NUMBERS_COUNT, mode),
    })
    .transform((value): NumbersBlock => {
      const block: NumbersBlock = { key: value.key, type: 'numbers', items: value.items };
      put(block, 'heading', value.heading);
      return block;
    });

  const stepItem = z
    .strictObject({
      label: required(STEP_LABEL_MAX),
      date: optional(STEP_DATE_MAX),
      text: optional(STEP_TEXT_MAX, true),
    })
    .transform((value): StepItem => {
      const item: StepItem = { label: value.label };
      put(item, 'date', value.date);
      put(item, 'text', value.text);
      return item;
    });
  const steps = z
    .strictObject({
      key,
      type: z.literal('steps'),
      heading: optional(HEADING_MAX),
      items: list(stepItem, STEPS_COUNT, mode),
    })
    .transform((value): StepsBlock => {
      const block: StepsBlock = { key: value.key, type: 'steps', items: value.items };
      put(block, 'heading', value.heading);
      return block;
    });

  const donate = z
    .strictObject({
      key,
      type: z.literal('donate'),
      sentence: required(SENTENCE_MAX),
      picture: picture.optional(),
      link: optionalLink(mode),
    })
    .transform((value): DonateBlock => {
      const block: DonateBlock = { key: value.key, type: 'donate', sentence: value.sentence };
      put(block, 'picture', value.picture);
      put(block, 'link', value.link);
      return block;
    });

  const questionItem = z
    .strictObject({ question: required(QUESTION_MAX), answer: required(ANSWER_MAX, true) })
    .transform((value): QuestionItem => ({ question: value.question, answer: value.answer }));
  const questions = z
    .strictObject({
      key,
      type: z.literal('questions'),
      heading: optional(HEADING_MAX),
      items: list(questionItem, QUESTIONS_COUNT, mode),
    })
    .transform((value): QuestionsBlock => {
      const block: QuestionsBlock = { key: value.key, type: 'questions', items: value.items };
      put(block, 'heading', value.heading);
      return block;
    });

  const action = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('apply') }),
    z.strictObject({ kind: z.literal('donate') }),
    z.strictObject({ kind: z.literal('link'), ...linkFields(mode) }),
  ]);
  const callToAction = z
    .strictObject({
      key,
      type: z.literal('call_to_action'),
      line: required(HEADING_MAX),
      action,
    })
    .transform((value): CallToActionBlock => {
      const chosen: CallToActionAction =
        value.action.kind === 'link'
          ? { kind: 'link', label: value.action.label, href: value.action.href }
          : { kind: value.action.kind };
      return { key: value.key, type: 'call_to_action', line: value.line, action: chosen };
    });

  const richText = z
    .strictObject({
      key,
      type: z.literal('rich_text'),
      body: text(mode, {
        max: RICH_TEXT_MAX,
        multiline: true,
        requirement: 'required',
        extra: richTextFault,
      }),
    })
    .transform((value): RichTextBlock => ({ key: value.key, type: 'rich_text', body: value.body }));

  const person = z
    .strictObject({
      name: oneText(NAME_MAX, false, mode === 'publish'),
      role: required(ROLE_MAX),
      region: optional(REGION_MAX),
      picture: picture.optional(),
      contact: z.string().regex(ROUTE_KEY).optional(),
    })
    .transform((value): Person => {
      const result: Person = { name: value.name, role: value.role };
      put(result, 'region', value.region);
      put(result, 'picture', value.picture);
      put(result, 'contact', value.contact);
      return result;
    });
  const people = z
    .strictObject({
      key,
      type: z.literal('people'),
      heading: optional(HEADING_MAX),
      people: list(person, PEOPLE_COUNT, mode),
    })
    .transform((value): PeopleBlock => {
      const block: PeopleBlock = { key: value.key, type: 'people', people: value.people };
      put(block, 'heading', value.heading);
      return block;
    });

  const ruleItem = z
    .strictObject({ key: z.string().regex(ITEM_KEY), text: required(SENTENCE_MAX) })
    .transform((value): RuleItem => ({ key: value.key, text: value.text }));
  const ruleCard = z
    .strictObject({
      tone: z.enum(RULE_TONES),
      title: required(HEADING_MAX),
      items: list(ruleItem, RULE_ITEMS_COUNT, mode),
    })
    .transform((value): RuleCard => ({ tone: value.tone, title: value.title, items: value.items }));
  const ruleCards = z
    .strictObject({
      key,
      type: z.literal('rule_cards'),
      heading: optional(HEADING_MAX),
      cards: list(ruleCard, RULE_CARDS_COUNT, mode),
    })
    .superRefine(checkItemKeys, { when: () => true })
    .transform((value): RuleCardsBlock => {
      const block: RuleCardsBlock = { key: value.key, type: 'rule_cards', cards: value.cards };
      put(block, 'heading', value.heading);
      return block;
    });

  const fed = <T extends FedBlockType>(type: T) =>
    z
      .strictObject({ key, type: z.literal(type), heading: required(HEADING_MAX) })
      .transform((value): FedBlock => ({ key: value.key, type, heading: value.heading }));

  return z.discriminatedUnion('type', [
    fed('resources_teaser'),
    fed('events_teaser'),
    fed('testimonials'),
    fed('gallery'),
    hero,
    facts,
    story,
    numbers,
    steps,
    donate,
    questions,
    callToAction,
    richText,
    people,
    ruleCards,
  ]);
}

/** The number of bytes `text` takes in UTF-8. */
function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * The page's rules across its blocks: keys unique (`duplicate_key` on the later block), a `hero` only as the
 * first block (`position`). They read only each block's `key` and `type`, so they run even when a block
 * failed, and an editor sees every fault at once.
 */
function checkKeysAndPositions(blocks: unknown, ctx: z.RefinementCtx): void {
  // It runs whatever the parse found, so the value may be no list at all.
  if (!Array.isArray(blocks)) return;
  const seen = new Set<string>();
  blocks.forEach((block: unknown, index) => {
    if (!isRecord(block)) return;
    const { key, type } = block;
    if (typeof key === 'string' && BLOCK_KEY.test(key)) {
      if (seen.has(key)) fault(ctx, 'duplicate_key', [index, 'key']);
      seen.add(key);
    }
    if (type === 'hero' && index > 0) fault(ctx, 'position', [index, 'type']);
  });
}

const schemas: Partial<Record<Mode, { block: z.ZodType<Block>; blocks: z.ZodType<Block[]> }>> = {};

function schemasOf(mode: Mode): { block: z.ZodType<Block>; blocks: z.ZodType<Block[]> } {
  const known = schemas[mode];
  if (known !== undefined) return known;
  const block: z.ZodType<Block> = blockSchemas(mode);
  const blocks: z.ZodType<Block[]> = z
    .array(block)
    .max(MAX_BLOCKS)
    .superRefine(checkKeysAndPositions, { when: () => true })
    .superRefine((value, ctx) => {
      if (utf8Length(JSON.stringify(value)) > BLOCKS_MAX_BYTES) fault(ctx, 'too_large');
    });
  const made = { block, blocks };
  schemas[mode] = made;
  return made;
}

/**
 * The schema of a page's blocks in `mode`: each block, at most `MAX_BLOCKS`, keys unique, a `hero` only at
 * index 0, and the UTF-8 bytes of the JSON of the output at most `BLOCKS_MAX_BYTES`.
 */
export function blocksSchema(mode: Mode): z.ZodType<Block[]> {
  return schemasOf(mode).blocks;
}

/** The error code of an issue of the schema. */
function codeOf(issue: z.core.$ZodIssue): BlockErrorCode {
  switch (issue.code) {
    case 'custom': {
      const code: unknown = issue.params?.['code'];
      return isBlockErrorCode(code) ? code : 'type';
    }
    case 'too_big':
      if (issue.origin === 'array') return 'too_many';
      return issue.origin === 'number' ? 'too_long' : 'type';
    case 'too_small':
      return issue.origin === 'array' ? 'too_few' : 'type';
    default:
      return 'type';
  }
}

/**
 * The faults of a parse as `BlockError`s. The first step of a path is the index of a block, which is named
 * by its key, or `''` when it has no valid key; the rest is the field. An issue of the page as a whole has
 * an empty block and field. An unknown field is reported on the object that holds it, without its name,
 * which the caller typed.
 */
function toBlockErrors(issues: readonly z.core.$ZodIssue[], input: unknown): BlockError[] {
  const errors: BlockError[] = [];
  const seen = new Set<string>();
  for (const issue of issues) {
    const path = issue.path.map((step) => (typeof step === 'number' ? step : String(step)));
    const [first, ...rest] = path;
    let error: BlockError;
    if (typeof first !== 'number') {
      error = { block: '', field: path.join('.'), code: codeOf(issue) };
    } else {
      const raw: unknown = Array.isArray(input) ? input[first] : undefined;
      const key = isRecord(raw) ? raw['key'] : undefined;
      const block = typeof key === 'string' && BLOCK_KEY.test(key) ? key : '';
      error = { block, field: rest.join('.'), code: codeOf(issue) };
    }
    const id = `${error.block}\u0000${error.field}\u0000${error.code}`;
    if (seen.has(id)) continue;
    seen.add(id);
    errors.push(error);
  }
  return errors;
}

/** Checks a page's blocks in `mode`: the blocks normalised, or every fault found. */
export function parseBlocks(
  value: unknown,
  mode: Mode,
): { blocks: Block[] } | { errors: BlockError[] } {
  const parsed = blocksSchema(mode).safeParse(value);
  if (parsed.success) return { blocks: parsed.data };
  return { errors: toBlockErrors(parsed.error.issues, value) };
}

/**
 * One stored block, checked on its own in `publish` mode for rendering (decision 18): the block, or `null`
 * when it no longer passes. It never throws.
 */
export function parseStoredBlock(value: unknown): Block | null {
  try {
    const parsed = schemasOf('publish').block.safeParse(value);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Block types taken out of `BLOCK_TYPES`. A type removed from `BLOCK_TYPES` is added here, so that a stored
 * block of it, which no longer passes, is still named by its type (`storedBlockName`). None is yet.
 */
export const RETIRED_BLOCK_TYPES: readonly string[] = [];

/** The types a stored block is named by: the library's own and the retired ones. */
function isNamedType(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    ((BLOCK_TYPES as readonly string[]).includes(value) || RETIRED_BLOCK_TYPES.includes(value))
  );
}

/**
 * What a stored block that is left out is named by (decision 18; the review's ruling 22,
 * docs/slices/P1-04.md): its key when the key is in form, and its type when it is one of `BLOCK_TYPES` or
 * `RETIRED_BLOCK_TYPES`; an empty text otherwise. Never any other text of the block: a row written past
 * this library could hold any word under `key` and `type`.
 */
export function storedBlockName(value: unknown): { key: string; type: string } {
  const key = isRecord(value) ? value['key'] : undefined;
  const type = isRecord(value) ? value['type'] : undefined;
  return {
    key: typeof key === 'string' && BLOCK_KEY.test(key) ? key : '',
    type: isNamedType(type) ? type : '',
  };
}

/** The pictures of a block, in the order of its fields. */
function picturesOf(block: Block): Picture[] {
  switch (block.type) {
    case 'hero':
    case 'donate':
      return block.picture === undefined ? [] : [block.picture];
    case 'story':
      return block.scenes.flatMap((scene) => (scene.picture === undefined ? [] : [scene.picture]));
    case 'people':
      return block.people.flatMap((person) =>
        person.picture === undefined ? [] : [person.picture],
      );
    default:
      return [];
  }
}

/** The distinct asset ids of the blocks' pictures, in order of appearance. */
export function assetsOf(blocks: readonly Block[]): string[] {
  const assets = new Set<string>();
  for (const block of blocks) {
    for (const picture of picturesOf(block)) assets.add(picture.asset);
  }
  return [...assets];
}

/** The alternative text of a picture that has one: a decorative picture's is never shown. */
function altOf(picture: Picture | undefined, path: string): [string, Translated][] {
  if (picture === undefined || picture.decorative === true) return [];
  return [[path, picture.alt]];
}

function optionalField(value: Translated | undefined, path: string): [string, Translated][] {
  return value === undefined ? [] : [[path, value]];
}

/**
 * The translated texts of a block with their paths, in the order of its fields. The readiness check of a
 * season reads the variables of each (docs/slices/P1-01.md, decision 12).
 */
export function textsOf(block: Block): [string, Translated][] {
  switch (block.type) {
    case 'resources_teaser':
    case 'events_teaser':
    case 'testimonials':
    case 'gallery':
      return [['heading', block.heading]];
    case 'hero':
      return [
        ['headline', block.headline],
        ...optionalField(block.sentence, 'sentence'),
        ...altOf(block.picture, 'picture.alt'),
        ...optionalField(block.link?.label, 'link.label'),
      ];
    case 'facts':
      return [
        ...optionalField(block.heading, 'heading'),
        ...block.items.flatMap((item, index): [string, Translated][] => [
          [`items.${index}.label`, item.label],
          [`items.${index}.value`, item.value],
          ...optionalField(item.note, `items.${index}.note`),
        ]),
      ];
    case 'story':
      return block.scenes.flatMap((scene, index): [string, Translated][] => [
        [`scenes.${index}.words`, scene.words],
        ...optionalField(scene.line, `scenes.${index}.line`),
        ...altOf(scene.picture, `scenes.${index}.picture.alt`),
      ]);
    case 'numbers':
      return [
        ...optionalField(block.heading, 'heading'),
        ...block.items.map((item, index): [string, Translated] => [
          `items.${index}.label`,
          item.label,
        ]),
      ];
    case 'steps':
      return [
        ...optionalField(block.heading, 'heading'),
        ...block.items.flatMap((item, index): [string, Translated][] => [
          [`items.${index}.label`, item.label],
          ...optionalField(item.date, `items.${index}.date`),
          ...optionalField(item.text, `items.${index}.text`),
        ]),
      ];
    case 'donate':
      return [
        ['sentence', block.sentence],
        ...altOf(block.picture, 'picture.alt'),
        ...optionalField(block.link?.label, 'link.label'),
      ];
    case 'questions':
      return [
        ...optionalField(block.heading, 'heading'),
        ...block.items.flatMap((item, index): [string, Translated][] => [
          [`items.${index}.question`, item.question],
          [`items.${index}.answer`, item.answer],
        ]),
      ];
    case 'call_to_action':
      return [
        ['line', block.line],
        ...(block.action.kind === 'link'
          ? ([['action.label', block.action.label]] as [string, Translated][])
          : []),
      ];
    case 'rich_text':
      return [['body', block.body]];
    case 'people':
      return [
        ...optionalField(block.heading, 'heading'),
        ...block.people.flatMap((person, index): [string, Translated][] => [
          [`people.${index}.role`, person.role],
          ...optionalField(person.region, `people.${index}.region`),
          ...altOf(person.picture, `people.${index}.picture.alt`),
        ]),
      ];
    case 'rule_cards':
      return [
        ...optionalField(block.heading, 'heading'),
        ...block.cards.flatMap((card, cardIndex): [string, Translated][] => [
          [`cards.${cardIndex}.title`, card.title],
          ...card.items.map((item, itemIndex): [string, Translated] => [
            `cards.${cardIndex}.items.${itemIndex}.text`,
            item.text,
          ]),
        ]),
      ];
  }
}

const TRANSLATED_LOCALES = ['ro', 'es'] as const;

/**
 * Every Romanian and Spanish text the blocks lack (decision 5): in block order, within a block in the order
 * of its fields, within a field Romanian before Spanish. A field whose English text is blank (a draft not
 * yet written) and a decorative picture's alternative text are not listed.
 */
export function missingTranslations(blocks: readonly Block[]): MissingTranslation[] {
  const missing: MissingTranslation[] = [];
  for (const block of blocks) {
    for (const [field, value] of textsOf(block)) {
      if (value.en === '') continue;
      for (const locale of TRANSLATED_LOCALES) {
        if (value[locale] === undefined) missing.push({ block: block.key, field, locale });
      }
    }
  }
  return missing;
}

const blankText = (): Translated => ({ en: '' });

/** `count` items made by `make`. */
function times<T>(count: number, make: () => T): T[] {
  return Array.from({ length: count }, make);
}

/**
 * An empty block of `type`, valid in `draft` mode: every required text blank and every list holding its
 * least count of empty items, so the editor shows the rows to fill and `publish` mode names each blank
 * field. The key is `newKey('b')` unless one is given.
 */
export function newBlock(type: BlockType, key: string = newKey('b')): Block {
  switch (type) {
    case 'resources_teaser':
    case 'events_teaser':
    case 'testimonials':
    case 'gallery':
      return { key, type, heading: blankText() };
    case 'hero':
      return { key, type, headline: blankText() };
    case 'facts':
      return {
        key,
        type,
        items: times(FACTS_COUNT.min, () => ({ label: blankText(), value: blankText() })),
      };
    case 'story':
      return { key, type, scenes: times(SCENES_COUNT.min, () => ({ words: blankText() })) };
    case 'numbers':
      return {
        key,
        type,
        items: times(NUMBERS_COUNT.min, () => ({ value: 0, label: blankText() })),
      };
    case 'steps':
      return { key, type, items: times(STEPS_COUNT.min, () => ({ label: blankText() })) };
    case 'donate':
      return { key, type, sentence: blankText() };
    case 'questions':
      return {
        key,
        type,
        items: times(QUESTIONS_COUNT.min, () => ({ question: blankText(), answer: blankText() })),
      };
    case 'call_to_action':
      return { key, type, line: blankText(), action: { kind: 'apply' } };
    case 'rich_text':
      return { key, type, body: blankText() };
    case 'people':
      return {
        key,
        type,
        people: times(PEOPLE_COUNT.min, () => ({ name: '', role: blankText() })),
      };
    case 'rule_cards':
      // One card of tone `do` holding one item, whose key is made here and kept from then on (decision 9).
      return {
        key,
        type,
        cards: [
          { tone: 'do', title: blankText(), items: [{ key: newKey('i'), text: blankText() }] },
        ],
      };
  }
}
