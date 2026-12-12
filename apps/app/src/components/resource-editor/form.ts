/**
 * The fields of the forms of a resource, read from a post and drawn again (docs/slices/P1-08.md, decision 18
 * and rulings 19 to 21). A form names each field as the store names it, and a translated text by its name
 * and the language (`title.en`, `title.ro`, `title.es`), so that a refusal of the store lands beside the
 * field it names. The seasons are the one field of several values: a box per season, each `seasons` with
 * the season's id.
 *
 * The faults are found with the store's own schemas (packages/resources/src/input.ts) before the store is
 * called, so that each field is told what is wrong with it; the store checks the input again before it
 * writes.
 */
import {
  linkInput,
  resourceInput,
  type ResourceInput,
  type ResourceKind,
  seasonsInput,
} from '@platform/resources/input';
import type { Resource } from '@platform/resources/store';

import type { Faults, Values } from '../staff/form.ts';

export const NO_FAULTS: Faults = new Map();

/** The fields of the texts form, as a new resource's form and the `save` action post them. */
export const TEXT_FIELDS = [
  'kind',
  'title.en',
  'title.ro',
  'title.es',
  'description.en',
  'description.ro',
  'description.es',
] as const;

/** The kind, title and description a form posts, each text as it was typed. */
export function inputOf(form: URLSearchParams): ResourceInput {
  const text = (name: string): string => form.get(name) ?? '';
  const translated = (name: string) => ({
    en: text(`${name}.en`),
    ro: text(`${name}.ro`),
    es: text(`${name}.es`),
  });
  return {
    // A value that is no kind is refused by the schema as `unknown`, beside the select.
    kind: text('kind') as ResourceKind,
    title: translated('title'),
    description: translated('description'),
  };
}

/**
 * The faults the schema finds in the texts, by the name of the field in the form. The schema asks for the
 * English text of the title only once its other languages pass, so a blank one is named here first: every
 * fault of a post is said at once.
 */
export function inputFaults(input: ResourceInput): Faults {
  const parsed = resourceInput.safeParse(input);
  const faults = new Map<string, string>();
  if (input.title.en.trim() === '') faults.set('title.en', 'blank');
  for (const issue of parsed.error?.issues ?? []) {
    const field = issue.path.map(String).join('.');
    if (!faults.has(field)) faults.set(field, issue.message);
  }
  return faults;
}

/** The fault of a list of season ids, under `seasons`, or none. */
export function seasonsFaults(seasons: readonly string[]): Faults {
  const [issue] = seasonsInput.safeParse([...seasons]).error?.issues ?? [];
  return issue === undefined ? NO_FAULTS : new Map([['seasons', issue.message]]);
}

/** The fault of a link's address, under `url`, or none: `blank` when nothing was typed. */
export function linkFaults(url: string): Faults {
  if (url.trim() === '') return new Map([['url', 'blank']]);
  return linkInput.safeParse(url).success ? NO_FAULTS : new Map([['url', 'link']]);
}

/** The values the texts form is drawn with: what is stored. */
export function textValues(resource: Resource): Values {
  const { kind, title, description } = resource;
  return {
    kind,
    'title.en': title.en,
    'title.ro': title.ro ?? '',
    'title.es': title.es ?? '',
    'description.en': description?.en ?? '',
    'description.ro': description?.ro ?? '',
    'description.es': description?.es ?? '',
  };
}
