/**
 * The fields the page editor draws for each block type (docs/slices/P1-04.md, decision 6 and rulings 31 and
 * 37), in the order of the block library's own fields (packages/content/src/blocks.ts), each with its limit
 * from packages/content/src/limits.ts. A field is named in the form by its dotted path in the block
 * (`items.2.label.ro`), as `BlockError` names it, so that a fault of the store is drawn beside its field.
 *
 * The same description serves to draw a block, to read a post of it back into a block (./form.ts), and to
 * name a field at fault in words (`locate`).
 */
import type { BlockType } from '@platform/content/blocks';
import {
  ANSWER_MAX,
  type Count,
  FACT_LABEL_MAX,
  FACT_NOTE_MAX,
  FACT_VALUE_MAX,
  FACTS_COUNT,
  HEADING_MAX,
  HEADLINE_MAX,
  NAME_MAX,
  NUMBER_LABEL_MAX,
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
} from '@platform/content/limits';
import type { Locale } from '@platform/i18n';

/** The label of a field, as `content.field.<label>` of the messages says it. */
export type FieldLabel =
  | 'headline'
  | 'sentence'
  | 'picture'
  | 'link'
  | 'heading'
  | 'label'
  | 'value'
  | 'note'
  | 'words'
  | 'hour'
  | 'secondLine'
  | 'figure'
  | 'text'
  | 'question'
  | 'answer'
  | 'line'
  | 'action'
  | 'body'
  | 'name'
  | 'role'
  | 'region'
  | 'date'
  | 'contact'
  | 'title'
  | 'tone'
  | 'facts'
  | 'scenes'
  | 'figures'
  | 'steps'
  | 'questions'
  | 'people'
  | 'cards'
  | 'items';

/** An item of a list, as `content.item.<item>` of the messages names it with its number. */
export type ItemName =
  'fact' | 'scene' | 'figure' | 'step' | 'question' | 'person' | 'card' | 'rule';

/** A text in the three languages. `optional`: left out when every language is blank. */
export interface TextSpec {
  kind: 'text';
  name: string;
  label: FieldLabel;
  max: number;
  multiline: boolean;
  /**
   * A one-line text of the library drawn in text areas, so that the whole sentence is seen (ruling 50, as
   * docs/slices/P1-01.md ruling 47): each line break of the post becomes one space before the check.
   */
  oneLine: boolean;
  /** A rich text's source (decision 7): its syntax is named under it. */
  rich: boolean;
  optional: boolean;
  /**
   * The text may begin with an hour ("10:00 Games in the yard"), which the site sets apart from the words (`hourOf` of
   * packages/home): it has a field of its own, `<path>.hour`, one for the three languages.
   */
  hour: boolean;
}

/** A text in one language that is not translated: a person's name. */
export interface PlainSpec {
  kind: 'plain';
  name: string;
  label: FieldLabel;
  max: number;
}

/** A whole number from 0, written in digits. */
export interface NumberSpec {
  kind: 'number';
  name: string;
  label: FieldLabel;
}

/** A picture (decision 9): uploaded by a form of its own, described or marked decorative here. */
export interface PictureSpec {
  kind: 'picture';
  name: string;
  label: FieldLabel;
}

/** When a step happens: a day of the season, a day of the calendar or a few words (./when.ts). */
export interface WhenSpec {
  kind: 'when';
  name: string;
  label: FieldLabel;
}

/** The subject of the contact form a person's button chooses; none, and there is no button. */
export interface ContactSpec {
  kind: 'contact';
  name: string;
  label: FieldLabel;
}

/** A link: its label in the three languages and its address. Left wholly blank, there is no link. */
export interface LinkSpec {
  kind: 'link';
  name: string;
  label: FieldLabel;
}

/** The action of a call to action: apply, give, or a link with its label and address. */
export interface ActionSpec {
  kind: 'action';
  name: string;
  label: FieldLabel;
}

/** The tone of a rule card. */
export interface ToneSpec {
  kind: 'tone';
  name: string;
  label: FieldLabel;
}

/**
 * A list of items with its count. `keyed`: each item carries a key of its own (`i` and ten characters),
 * made when the item is added and kept from then on (docs/slices/P1-07.md, decision 9).
 */
export interface ListSpec {
  kind: 'list';
  name: string;
  label: FieldLabel;
  item: ItemName;
  count: Count;
  keyed: boolean;
  fields: readonly FieldSpec[];
}

export type FieldSpec =
  | TextSpec
  | PlainSpec
  | NumberSpec
  | PictureSpec
  | WhenSpec
  | ContactSpec
  | LinkSpec
  | ActionSpec
  | ToneSpec
  | ListSpec;

/** A text field, labelled by its own name. */
function text(
  name: FieldLabel,
  max: number,
  options: {
    multiline?: boolean;
    oneLine?: boolean;
    rich?: boolean;
    optional?: boolean;
    hour?: boolean;
  } = {},
): TextSpec {
  return {
    kind: 'text',
    name,
    label: name,
    max,
    multiline: options.multiline ?? false,
    oneLine: options.oneLine ?? false,
    rich: options.rich ?? false,
    optional: options.optional ?? false,
    hour: options.hour ?? false,
  };
}

function list(
  name: string,
  label: FieldLabel,
  item: ItemName,
  count: Count,
  fields: readonly FieldSpec[],
  keyed = false,
): ListSpec {
  return { kind: 'list', name, label, item, count, keyed, fields };
}

const HEADING = text('heading', HEADING_MAX, { optional: true });
const PICTURE: PictureSpec = { kind: 'picture', name: 'picture', label: 'picture' };
const LINK: LinkSpec = { kind: 'link', name: 'link', label: 'link' };

/** The fields of each block type, in the order the library holds them. */
export const BLOCK_FIELDS: Readonly<Record<BlockType, readonly FieldSpec[]>> = {
  hero: [
    text('headline', HEADLINE_MAX),
    text('sentence', SENTENCE_MAX, { oneLine: true, optional: true }),
    PICTURE,
    LINK,
  ],
  facts: [
    HEADING,
    list('items', 'facts', 'fact', FACTS_COUNT, [
      text('label', FACT_LABEL_MAX),
      text('value', FACT_VALUE_MAX),
      text('note', FACT_NOTE_MAX, { optional: true }),
    ]),
  ],
  story: [
    list('scenes', 'scenes', 'scene', SCENES_COUNT, [
      text('words', SCENE_WORDS_MAX, { hour: true }),
      { ...text('line', SCENE_LINE_MAX, { optional: true }), label: 'secondLine' },
      PICTURE,
    ]),
  ],
  numbers: [
    HEADING,
    list('items', 'figures', 'figure', NUMBERS_COUNT, [
      { kind: 'number', name: 'value', label: 'figure' },
      text('label', NUMBER_LABEL_MAX),
    ]),
  ],
  steps: [
    HEADING,
    list('items', 'steps', 'step', STEPS_COUNT, [
      text('label', STEP_LABEL_MAX),
      { kind: 'when', name: 'date', label: 'date' },
      text('text', STEP_TEXT_MAX, { multiline: true, optional: true }),
    ]),
  ],
  donate: [text('sentence', SENTENCE_MAX, { oneLine: true }), PICTURE, LINK],
  questions: [
    HEADING,
    list('items', 'questions', 'question', QUESTIONS_COUNT, [
      text('question', QUESTION_MAX),
      text('answer', ANSWER_MAX, { multiline: true }),
    ]),
  ],
  call_to_action: [text('line', HEADING_MAX), { kind: 'action', name: 'action', label: 'action' }],
  rich_text: [text('body', RICH_TEXT_MAX, { multiline: true, rich: true })],
  people: [
    HEADING,
    list('people', 'people', 'person', PEOPLE_COUNT, [
      { kind: 'plain', name: 'name', label: 'name', max: NAME_MAX },
      text('role', ROLE_MAX),
      text('region', REGION_MAX, { optional: true }),
      PICTURE,
      { kind: 'contact', name: 'contact', label: 'contact' },
    ]),
  ],
  rule_cards: [
    HEADING,
    list('cards', 'cards', 'card', RULE_CARDS_COUNT, [
      { kind: 'tone', name: 'tone', label: 'tone' },
      text('title', HEADING_MAX),
      list('items', 'items', 'rule', RULE_ITEMS_COUNT, [text('text', SENTENCE_MAX)], true),
    ]),
  ],
  // docs/slices/P2-15.md, choice 8: the site fills these from what is published; they hold a heading.
  resources_teaser: [text('heading', HEADING_MAX)],
  events_teaser: [text('heading', HEADING_MAX)],
  testimonials: [text('heading', HEADING_MAX)],
  gallery: [text('heading', HEADING_MAX)],
};

/** The path of a field inside its parent's: `name`, or `parent.name`. */
export function pathOf(parent: string, name: string): string {
  return parent === '' ? name : `${parent}.${name}`;
}

/** The id of a control of a block's form, unique on the page: the block's key and the field's path. */
export function controlId(block: string, path: string): string {
  return `${block}-${path.replaceAll('.', '-')}`;
}

/** One step of the words that name a field: a field's label, an item and its number, or a language. */
export type Part =
  | { kind: 'field'; label: FieldLabel }
  | { kind: 'item'; item: ItemName; number: number }
  | { kind: 'language'; locale: Locale };

const LANGUAGE_STEPS: readonly string[] = ['en', 'ro', 'es'];

function isLanguageStep(value: string | undefined): value is Locale {
  return value !== undefined && LANGUAGE_STEPS.includes(value);
}

/**
 * The words that name the field `field` of a block of `type`, and the path of the control a link to it
 * leads to, from the dotted path a fault names. A step the description does not hold ends the walk: the
 * field is then named as far as it is known, and the link leads to the nearest control.
 */
export function locate(type: BlockType, field: string): { parts: Part[]; control: string } {
  const steps = field === '' ? [] : field.split('.');
  const parts: Part[] = [];
  let specs: readonly FieldSpec[] = BLOCK_FIELDS[type];
  let path = '';
  let index = 0;
  for (;;) {
    const step = steps[index];
    const spec = specs.find((candidate) => candidate.name === step);
    if (step === undefined || spec === undefined) return { parts, control: path };
    path = pathOf(path, step);
    parts.push({ kind: 'field', label: spec.label });
    index += 1;
    const next = steps[index];
    switch (spec.kind) {
      case 'text': {
        if (spec.hour && next === 'hour') {
          parts.splice(-1, 1, { kind: 'field', label: 'hour' });
          return { parts, control: pathOf(path, 'hour') };
        }
        const language = isLanguageStep(next) ? next : 'en';
        if (isLanguageStep(next)) parts.push({ kind: 'language', locale: next });
        return { parts, control: pathOf(path, language) };
      }
      case 'picture':
        if (next === 'alt') {
          const language = isLanguageStep(steps[index + 1]) ? (steps[index + 1] ?? 'en') : 'en';
          return { parts, control: pathOf(path, `alt.${language}`) };
        }
        return { parts, control: pathOf(path, next === 'decorative' ? 'decorative' : 'file') };
      case 'when': {
        // The words of a step's day are named by their language, a day of the calendar by its own control.
        if (isLanguageStep(next)) parts.push({ kind: 'language', locale: next });
        return {
          parts,
          control: isLanguageStep(next) || next === 'day' ? pathOf(path, next) : path,
        };
      }
      case 'link':
      case 'action': {
        if (next === 'href' || next === 'kind') return { parts, control: pathOf(path, next) };
        const language = isLanguageStep(steps[index + 1]) ? (steps[index + 1] ?? 'en') : 'en';
        if (next === 'label') return { parts, control: pathOf(path, `label.${language}`) };
        return { parts, control: pathOf(path, spec.kind === 'action' ? 'kind' : 'label.en') };
      }
      case 'list': {
        if (next === undefined || !/^[0-9]{1,3}$/.test(next)) return { parts, control: path };
        path = pathOf(path, next);
        parts.push({ kind: 'item', item: spec.item, number: Number(next) + 1 });
        index += 1;
        specs = spec.fields;
        break;
      }
      default:
        return { parts, control: path };
    }
  }
}
