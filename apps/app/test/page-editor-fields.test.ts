// The page editor writes a block back from its own description of the block's fields
// (src/components/page-editor/fields.ts): a field of the library the description does not hold is dropped at
// the next save, as a step's date, the picture of a donate block and a person's contact were. Each field of
// each block type of packages/content is therefore read from the library's own schema and looked for in the
// description, and one block of each type with every field given goes through the form and back. The words,
// the names and the ids are invented.
import { describe, expect, test } from 'vitest';
import { z } from 'zod';

import {
  type Block,
  BLOCK_TYPES,
  blocksSchema,
  type BlockType,
  type FedBlock,
  type FedBlockType,
  parseBlocks,
} from '@platform/content/blocks';

import { BLOCK_FIELDS, type FieldSpec } from '../src/components/page-editor/fields.ts';
import { BlockReader, blockValues, itemsOf, slotsOf } from '../src/components/page-editor/form.ts';
import { dayWords, whenOf } from '../src/components/page-editor/when.ts';

// ---------------------------------------------------------------------------------------------------------
// The fields of the library, by their paths
// ---------------------------------------------------------------------------------------------------------

/** What a schema takes, behind what is wrapped around it: an optional value, a transform, a check. */
function inner(schema: z.core.$ZodType): z.core.$ZodType {
  if (schema instanceof z.ZodOptional) return inner(schema.unwrap());
  if (schema instanceof z.ZodPipe) {
    // `z.preprocess` puts its transform first: the schema is then what comes out of the pipe.
    return inner(schema.in instanceof z.ZodTransform ? schema.out : schema.in);
  }
  return schema;
}

/** The paths of the values a schema holds, a list's items under `*`; a text in three languages is one value. */
function pathsOf(schema: z.core.$ZodType, path = ''): string[] {
  const at = (name: string): string => (path === '' ? name : `${path}.${name}`);
  const found = inner(schema);
  if (found instanceof z.ZodObject) {
    const shape: Record<string, z.core.$ZodType> = found.shape;
    if (['en', 'ro', 'es'].every((language) => language in shape)) return [path];
    return Object.entries(shape).flatMap(([name, value]) => pathsOf(value, at(name)));
  }
  if (found instanceof z.ZodArray) return pathsOf(found.element, at('*'));
  if (found instanceof z.ZodUnion) {
    return [...new Set(found.options.flatMap((option) => pathsOf(option, path)))];
  }
  return [path];
}

/** The paths of each block type, from the schema of a page. */
const LIBRARY: ReadonlyMap<string, string[]> = (() => {
  const page = inner(blocksSchema('publish'));
  const block = page instanceof z.ZodArray ? inner(page.element) : page;
  const options = block instanceof z.ZodUnion ? block.options : [];
  return new Map(
    options.map((option) => {
      const shape = inner(option);
      const fields: Record<string, z.core.$ZodType> =
        shape instanceof z.ZodObject ? shape.shape : {};
      const type = fields['type'] === undefined ? undefined : inner(fields['type']);
      const [name] = type instanceof z.ZodLiteral ? [...type.values] : [];
      return [String(name), pathsOf(option)];
    }),
  );
})();

/** The paths the editor's description of a type writes; the block's own key and type are kept as stored. */
function described(specs: readonly FieldSpec[], path = ''): string[] {
  return specs.flatMap((spec) => {
    const own = path === '' ? spec.name : `${path}.${spec.name}`;
    switch (spec.kind) {
      case 'picture':
        return ['asset', 'alt', 'decorative'].map((name) => `${own}.${name}`);
      case 'link':
        return [`${own}.label`, `${own}.href`];
      case 'action':
        return ['kind', 'label', 'href'].map((name) => `${own}.${name}`);
      case 'list':
        return [...(spec.keyed ? [`${own}.*.key`] : []), ...described(spec.fields, `${own}.*`)];
      default:
        return [own];
    }
  });
}

// ---------------------------------------------------------------------------------------------------------
// A block of each type with every field given
// ---------------------------------------------------------------------------------------------------------

const text = (words: string) => ({ en: words, ro: `${words} ro`, es: `${words} es` });
const picture = (n: number) => ({
  asset: `5eed0098-0000-4000-8000-00000000000${String(n)}`,
  alt: text('Example picture'),
});
const link = { label: text('Example link'), href: '/contact' };

const WHOLE: {
  [T in BlockType]: T extends FedBlockType ? FedBlock : Extract<Block, { type: T }>;
} = {
  hero: {
    key: 'bwholehero1',
    type: 'hero',
    headline: text('Example headline'),
    sentence: text('An example sentence.'),
    picture: { ...picture(1), alt: { en: '' }, decorative: true },
    link,
  },
  facts: {
    key: 'bwholefact1',
    type: 'facts',
    heading: text('Example facts'),
    items: [
      { label: text('Where'), value: text('Example'), note: text('A note') },
      { label: text('Who'), value: text('Anyone') },
    ],
  },
  story: {
    key: 'bwholestor1',
    type: 'story',
    scenes: [1, 2, 3].map((n) => ({
      words: text('Example words'),
      line: text('A second line'),
      picture: picture(n),
    })),
  },
  numbers: {
    key: 'bwholenumb1',
    type: 'numbers',
    heading: text('Example figures'),
    items: [12, 0, 340].map((value) => ({ value, label: text('Example') })),
  },
  steps: {
    key: 'bwholestep1',
    type: 'steps',
    heading: text('Example steps'),
    items: [
      {
        label: text('Apply'),
        date: {
          en: 'Until {season.registration_closes}',
          ro: 'Până pe {season.registration_closes}',
          es: 'Hasta el {season.registration_closes}',
        },
        text: text('An example line.'),
      },
      {
        label: text('Meet'),
        date: { en: '19 June 2027', ro: '19 iunie 2027', es: '19 de junio de 2027' },
      },
      { label: text('Go'), date: { en: 'In {season.year}, early' } },
      { label: text('Tell') },
    ],
  },
  donate: {
    key: 'bwholedona1',
    type: 'donate',
    sentence: text('An example gift.'),
    picture: picture(4),
    link,
  },
  questions: {
    key: 'bwholeques1',
    type: 'questions',
    heading: text('Example questions'),
    items: [{ question: text('An example?'), answer: text('Yes.\n\nIt is.') }],
  },
  call_to_action: {
    key: 'bwholecall1',
    type: 'call_to_action',
    line: text('Example line'),
    action: { kind: 'link', ...link },
  },
  rich_text: { key: 'bwholerich1', type: 'rich_text', body: text('## Example\n\nWords') },
  people: {
    key: 'bwholepeop1',
    type: 'people',
    heading: text('Example people'),
    people: [
      {
        name: 'Ana Example',
        role: text('Office'),
        region: text('East'),
        picture: picture(5),
        contact: 'example_east',
      },
      { name: 'Dan Example', role: text('Director') },
    ],
  },
  rule_cards: {
    key: 'bwholerule1',
    type: 'rule_cards',
    heading: text('Example rules'),
    cards: [
      {
        tone: 'bring',
        title: text('To bring'),
        items: [{ key: 'iwhole00001', text: text('A bottle') }],
      },
    ],
  },
  resources_teaser: { key: 'bwholereso1', type: 'resources_teaser', heading: text('Resources') },
  events_teaser: { key: 'bwholeeven1', type: 'events_teaser', heading: text('Events') },
  testimonials: { key: 'bwholetest1', type: 'testimonials', heading: text('Voices') },
  gallery: { key: 'bwholegall1', type: 'gallery', heading: text('Gallery') },
};

/** The paths a stored value holds, as `pathsOf` writes those of a schema. */
function held(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => held(item, `${path}.*`));
  if (typeof value !== 'object' || value === null || 'en' in value) return [path];
  return Object.entries(value).flatMap(([name, own]) =>
    held(own, path === '' ? name : `${path}.${name}`),
  );
}

/** The block as a save of its form, posted as it was drawn, gives it to the store. */
function saved(block: Block, change: Readonly<Record<string, string>> = {}) {
  const form = new URLSearchParams({ ...drawnValues(block), ...change });
  const read = new BlockReader(form).block(block);
  return { ...read, parsed: parseBlocks([read.value], 'publish') };
}

/** What the drawn form posts: the values of the stored block, and those of the empty item of each list. */
function drawnValues(block: Block): Record<string, string> {
  const values: Record<string, string> = { ...blockValues(block) };
  const visit = (specs: readonly FieldSpec[], stored: unknown, path: string): void => {
    for (const spec of specs) {
      const own = path === '' ? spec.name : `${path}.${spec.name}`;
      const kept = (stored as Record<string, unknown> | undefined)?.[spec.name];
      if (spec.kind === 'when') values[`${own}.kind`] ??= 'none';
      if (spec.kind === 'tone') values[own] ??= 'do';
      if (spec.kind !== 'list') continue;
      const items = itemsOf(kept);
      for (let index = 0; index < slotsOf(spec, items); index += 1) {
        visit(spec.fields, items[index], `${own}.${String(index)}`);
      }
    }
  };
  visit(BLOCK_FIELDS[block.type], block, '');
  return values;
}

/** The steps block with `date` on its first step alone. */
function stepsWith(date: { en: string; ro?: string; es?: string } | undefined): Block {
  const items = WHOLE.steps.items.map(({ label }, index) =>
    index === 0 && date !== undefined ? { label, date } : { label },
  );
  return { ...WHOLE.steps, items };
}

/** The date of the first step of a parsed page. */
function firstDate(parsed: ReturnType<typeof parseBlocks>): unknown {
  const [block] = 'blocks' in parsed ? parsed.blocks : [];
  return block?.type === 'steps' ? block.items[0]?.date : 'not the steps';
}

// ---------------------------------------------------------------------------------------------------------

describe('the editor describes every field of the block library', () => {
  test('the schema of a page is read type by type', () => {
    expect([...LIBRARY.keys()].sort()).toEqual([...BLOCK_TYPES].sort());
  });

  test.each(BLOCK_TYPES)('%s: a field of the library has its field in the editor', (type) => {
    const library = (LIBRARY.get(type) ?? []).filter((path) => path !== 'key' && path !== 'type');
    expect(library.length).toBeGreaterThan(0);
    expect(described(BLOCK_FIELDS[type]).sort()).toEqual(library.sort());
  });

  test.each(BLOCK_TYPES)('%s: the example below gives every field', (type) => {
    // The action of a call holds its label and address for a link alone, and a picture is decorative or
    // described: the examples of a hero and of the others give both.
    const missing = (LIBRARY.get(type) ?? []).filter(
      (path) => !held(WHOLE[type]).includes(path) && !path.endsWith('picture.decorative'),
    );
    expect(missing).toEqual([]);
  });
});

describe('a block goes through the editor unchanged', () => {
  test.each(BLOCK_TYPES)('%s, every field given', (type) => {
    const block = WHOLE[type];
    expect(parseBlocks([block], 'publish')).toEqual({ blocks: [block] });
    const { faults, parsed } = saved(block);
    expect([...faults]).toEqual([]);
    expect(parsed).toEqual({ blocks: [block] });
  });

  test("a step's date", () => {
    for (const date of [
      { en: '{season.start}', ro: '{season.start}', es: '{season.start}' },
      { en: '{season.training_day}', ro: '{season.training_day}', es: '{season.training_day}' },
      { en: '1 January 2028', ro: '1 ianuarie 2028', es: '1 de enero de 2028' },
      // A language that is missing, or a day that differs from one language to another, is kept as written.
      { en: '{season.start}' },
      { en: '1 January 2028', ro: '2 ianuarie 2028', es: '1 de enero de 2028' },
      { en: 'Within two weeks', es: 'En menos de dos semanas' },
      undefined,
    ]) {
      expect(firstDate(saved(stepsWith(date)).parsed)).toEqual(date);
    }
  });

  test("a donate block's picture", () => {
    const { parsed } = saved(WHOLE.donate);
    expect(parsed).toMatchObject({ blocks: [{ picture: WHOLE.donate.picture }] });
    expect(saved(WHOLE.donate, { 'picture.remove': 'yes' }).parsed).not.toHaveProperty(
      'blocks.0.picture',
    );
  });

  test("a person's contact", () => {
    const { parsed } = saved(WHOLE.people);
    expect(parsed).toHaveProperty('blocks.0.people.0.contact', 'example_east');
    expect(parsed).not.toHaveProperty('blocks.0.people.1.contact');
    expect(saved(WHOLE.people, { 'people.0.contact': '' }).parsed).not.toHaveProperty(
      'blocks.0.people.0.contact',
    );
    expect(saved(WHOLE.people, { 'people.0.contact': 'Not a key' }).parsed).toEqual({
      errors: [{ block: WHOLE.people.key, field: 'people.0.contact', code: 'type' }],
    });
  });
});

describe('when a step happens is a choice', () => {
  const none = stepsWith(undefined);

  test('a day picked is written in the three languages, and read back as that day', () => {
    const { parsed } = saved(none, {
      'items.0.date.kind': 'day',
      'items.0.date.day': '2027-05-09',
    });
    const words = { en: '9 May 2027', ro: '9 mai 2027', es: '9 de mayo de 2027' };
    expect(firstDate(parsed)).toEqual(words);
    expect(whenOf(words)).toEqual({ when: 'day', day: '2027-05-09' });
  });

  test('the ends of every month are read back as themselves', () => {
    for (let month = 0; month < 12; month += 1) {
      for (const at of [Date.UTC(2028, month, 1), Date.UTC(2028, month + 1, 0)]) {
        const day = new Date(at).toISOString().slice(0, 10);
        expect(whenOf(dayWords(day))).toEqual({ when: 'day', day });
      }
    }
  });

  test('the choice says which field is read: the others are left out', () => {
    const typed = { 'items.0.date.day': '2027-05-09', 'items.0.date.en': 'Example words' };
    expect(firstDate(saved(none, { ...typed, 'items.0.date.kind': 'none' }).parsed)).toBe(
      undefined,
    );
    expect(firstDate(saved(none, { ...typed, 'items.0.date.kind': 'words' }).parsed)).toEqual({
      en: 'Example words',
    });
    expect(firstDate(saved(none, { ...typed, 'items.0.date.kind': 'start' }).parsed)).toEqual({
      en: '{season.start}',
      ro: '{season.start}',
      es: '{season.start}',
    });
  });

  test('a day left empty, one the calendar lacks and a choice of no list are faults of their field', () => {
    const faultsOf = (change: Record<string, string>) => [...saved(none, change).faults];
    expect(faultsOf({ 'items.0.date.kind': 'day' })).toEqual([['items.0.date.day', 'blank']]);
    for (const day of ['2027-04-31', '2027-13-01', '27-04-01', 'tomorrow']) {
      expect(faultsOf({ 'items.0.date.kind': 'day', 'items.0.date.day': day })).toEqual([
        ['items.0.date.day', 'format'],
      ]);
    }
    expect(faultsOf({ 'items.0.date.kind': 'someday' })).toEqual([['items.0.date.kind', 'format']]);
  });

  test('a new step with a day alone is kept, so that its missing label is asked for', () => {
    const last = `items.${String(WHOLE.steps.items.length)}`;
    const { value } = saved(none, { [`${last}.date.kind`]: 'start' });
    expect(value['items']).toHaveLength(WHOLE.steps.items.length + 1);
    expect(saved(none).value['items']).toHaveLength(WHOLE.steps.items.length);
  });
});
