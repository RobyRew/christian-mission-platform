/**
 * `check` (docs/slices/P1-15.md, decisions 4 to 6, "src/check.ts"): the bundle read against the rules the
 * stores hold, with no database, so that the owner finds on his machine what `load` would refuse and what
 * is not yet translated. Each item goes through the rules of the slice that owns its table, imported from
 * it rather than restated (the lead's ruling 29): `@platform/season/input` for a region, a season, a cost's
 * note, a state's words and a hero; `@platform/contact/routes` (`checkInput`) for a contact route;
 * `resourceInput`, `seasonsInput`, `linkInput`, `parseBlocks`, `definitionSchema`, `redirectSource` and
 * `isRedirectTarget` for the rest. The amount and currency of a cost are held to `setCost`'s rules, which
 * its store does not export. References between sections are resolved within the bundle (a resource's
 * seasons, a cost's region), and each file named for a PDF or a picture is read for its first bytes and
 * its size.
 *
 * A finding names the section, the item's key, the field, the locale and a code; never a text, and no
 * name the owner made up (the lead's ruling 14): a field's name is written through `fieldStep`, a state
 * through `stateStep`, and a key only in the form of an item's key.
 */
import { checkInput, RouteError } from '@platform/contact/routes';
import {
  type Block,
  BLOCK_KEY,
  missingTranslations,
  parseBlocks,
  textsOf,
} from '@platform/content/blocks';
import { isRedirectTarget, redirectSource } from '@platform/core/redirects';
import { PUBLIC_STATES } from '@platform/core/season/states';
import {
  definitionSchema,
  OPTION_KEY,
  QUESTION_KEY,
  type Definition,
} from '@platform/forms/definition';
import { type Locale } from '@platform/i18n';
import { KINDS, type Kind, SNIFF_BYTES, sniff } from '@platform/media/kinds';
import { linkInput, resourceInput, seasonsInput } from '@platform/resources/input';
import {
  costNoteSchema,
  headlineSchema,
  heroAltSchema,
  isCurrency,
  REGION_KEY,
  regionInput,
  SeasonInput,
  sentenceSchema,
} from '@platform/season/input';
import type { z } from 'zod';

import {
  type Bundle,
  type BundleContactRoute,
  type BundleFiles,
  type BundlePage,
  type BundleRedirect,
  type BundleRegion,
  type BundleResource,
  type BundleSeason,
  fieldStep,
  issueCode,
  namedFiles,
  place,
  readHead,
  stateStep,
} from './bundle.ts';
import type { Finding, Section } from './finding.ts';

export interface CheckOptions {
  bundle: Bundle;
  files: BundleFiles;
  /** The bundle's directory, where each file named is read. */
  dir: string;
  /** The languages kept (decision 22); English is always among them. */
  languages: readonly Locale[];
}

/** The languages a text is translated into. */
type Translation = 'ro' | 'es';

type Step = string | number;

/** A translated text as the bundle holds it, or as a schema gave it back. */
interface Texts {
  en?: string | undefined;
  ro?: string | undefined;
  es?: string | undefined;
}

// --- Findings --------------------------------------------------------------------------------------------

/** Collects the findings of one item. */
class Item {
  readonly findings: Finding[] = [];
  readonly section: Section;
  readonly key: string;

  constructor(section: Section, key: string) {
    this.section = section;
    this.key = key;
  }

  error(field: readonly Step[], code: string): void {
    this.findings.push({ level: 'error', ...place(this.section, this.key, field), code });
  }

  /** Each issue of a failed parse, at `prefix` and the issue's path, each once. */
  issues(prefix: readonly Step[], issues: readonly z.core.$ZodIssue[]): void {
    const seen = new Set<string>();
    for (const issue of issues) {
      const path = issue.path.map((value) => (typeof value === 'number' ? value : String(value)));
      const finding: Finding = {
        level: 'error',
        ...place(this.section, this.key, [...prefix, ...path]),
        code: issueCode(issue),
      };
      const id = JSON.stringify(finding);
      if (seen.has(id)) continue;
      seen.add(id);
      this.findings.push(finding);
    }
  }

  /** `missing` and `same` for a text, in the languages asked. */
  texts(
    field: readonly Step[],
    value: Texts | null | undefined,
    locales: readonly Translation[],
  ): void {
    this.findings.push(...translationFindings(this.section, this.key, field, value, locales));
  }
}

/** A text as compared with another: NFC, trimmed, its runs of white space as one space. */
function comparable(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

/**
 * The `missing` and `same` findings of one translated text (decision 4): for each language asked, `missing`
 * when its text is absent or blank, `same` when it equals the English one. A text with no English (an
 * optional field left out, a draft's blank) gives none. Exported for `report.ts`, which reads the same
 * texts from the database.
 */
export function translationFindings(
  section: Section,
  key: string,
  field: readonly Step[],
  value: Texts | null | undefined,
  locales: readonly Translation[],
): Finding[] {
  if (value === null || value === undefined) return [];
  const english = value.en === undefined ? '' : comparable(value.en);
  if (english === '') return [];
  const findings: Finding[] = [];
  for (const locale of locales) {
    const text = value[locale];
    const level =
      text === undefined || comparable(text) === ''
        ? 'missing'
        : comparable(text) === english
          ? 'same'
          : null;
    if (level !== null) findings.push({ level, ...place(section, key, field), locale });
  }
  return findings;
}

// --- Files -----------------------------------------------------------------------------------------------

/** Reads each file once for its first bytes and size, and says whether it is of the kind asked. */
class FileChecker {
  private readonly read = new Map<
    string,
    Promise<{ kind: Kind; size: number } | { code: string }>
  >();
  private readonly dir: string;
  private readonly files: BundleFiles;

  constructor(dir: string, files: BundleFiles) {
    this.dir = dir;
    this.files = files;
  }

  private sniffed(name: string): Promise<{ kind: Kind; size: number } | { code: string }> {
    const known = this.read.get(name);
    if (known !== undefined) return known;
    const made = (async (): Promise<{ kind: Kind; size: number } | { code: string }> => {
      if (!this.files.has(name)) return { code: 'file_missing' };
      const head = await readHead(this.dir, name, SNIFF_BYTES);
      if ('code' in head) return head;
      const found = sniff(head.head);
      return found === null ? { code: 'type' } : { kind: found.kind, size: head.size };
    })();
    this.read.set(name, made);
    return made;
  }

  /**
   * The code of what is wrong with a file named for `kind`, or `null`: `type` when its first bytes are of
   * no accepted type or of another kind (a PNG named as a PDF), `too_large` past its kind's limit (P-72).
   */
  async fault(name: string, kind: Kind): Promise<string | null> {
    const found = await this.sniffed(name);
    if ('code' in found) return found.code;
    if (found.kind !== kind) return 'type';
    return found.size > KINDS[kind].maxBytes ? 'too_large' : null;
  }
}

// --- Sections --------------------------------------------------------------------------------------------

function checkRegion(region: BundleRegion, locales: readonly Translation[]): Finding[] {
  const item = new Item('regions', region.key);
  const parsed = regionInput.safeParse(region);
  if (!parsed.success) item.issues([], parsed.error.issues);
  item.texts(['name'], region.name, locales);
  return item.findings;
}

/** The fields of `SeasonInput` from a season of the bundle: its key is the slug. */
function seasonInputOf(season: BundleSeason): Record<string, unknown> {
  return {
    slug: season.key,
    name: season.name,
    place: season.place,
    kind: season.kind,
    timeZone: season.timeZone,
    registrationOpensOn: season.registrationOpensOn,
    registrationClosesOn: season.registrationClosesOn,
    trainingDay: season.trainingDay,
    startsOn: season.startsOn,
    endsOn: season.endsOn,
    evaluationDay: season.evaluationDay,
    startHour: season.startHour,
    trainingVenue: season.trainingVenue,
    trainingAddress: season.trainingAddress,
    trainingHour: season.trainingHour,
  };
}

/** Each string of `steps` written as a field's name, each index as it is. */
function fieldSteps(steps: readonly Step[]): Step[] {
  return steps.map((value) => (typeof value === 'number' ? value : fieldStep(value)));
}

/**
 * A question's or an option's place: its key when in form, its index otherwise; every other string of
 * the path is a field's name.
 */
function questionPath(path: readonly PropertyKey[], raw: unknown): Step[] {
  const steps = fieldSteps(
    path.map((value) => (typeof value === 'number' ? value : String(value))),
  );
  const questions = isRecord(raw) && Array.isArray(raw['questions']) ? raw['questions'] : [];
  const [first, index, ...rest] = steps;
  if (first !== 'questions' || typeof index !== 'number') return steps;
  const question: unknown = questions[index];
  const key = isRecord(question) ? question['key'] : undefined;
  const named: Step = typeof key === 'string' && QUESTION_KEY.test(key) ? key : index;
  const [option, optionIndex, ...tail] = rest;
  if (option === 'options' && typeof optionIndex === 'number' && isRecord(question)) {
    const options = Array.isArray(question['options']) ? question['options'] : [];
    const candidate: unknown = options[optionIndex];
    const optionKey = isRecord(candidate) ? candidate['key'] : undefined;
    const optionNamed: Step =
      typeof optionKey === 'string' && OPTION_KEY.test(optionKey) ? optionKey : optionIndex;
    return [named, 'options', optionNamed, ...tail];
  }
  return [named, ...rest];
}

function questionTexts(item: Item, definition: Definition, locales: readonly Translation[]): void {
  for (const question of definition.questions) {
    item.texts(['questions', question.key, 'label'], question.label, locales);
    item.texts(['questions', question.key, 'hint'], question.hint, locales);
    if (question.type === 'single_choice' || question.type === 'multiple_choice') {
      for (const option of question.options) {
        item.texts(
          ['questions', question.key, 'options', option.key, 'label'],
          option.label,
          locales,
        );
      }
    }
  }
}

async function checkSeason(
  season: BundleSeason,
  regions: ReadonlySet<string>,
  files: FileChecker,
  locales: readonly Translation[],
): Promise<Finding[]> {
  const item = new Item('seasons', season.key);

  const parsed = SeasonInput.safeParse(seasonInputOf(season));
  if (!parsed.success) {
    // The slug is the season's key in a bundle, and is named so.
    const issues = parsed.error.issues.map((issue) =>
      issue.path[0] === 'slug' ? { ...issue, path: ['key', ...issue.path.slice(1)] } : issue,
    );
    item.issues([], issues);
  }
  item.texts(['name'], season.name, locales);
  item.texts(['place'], season.place, locales);

  for (const [region, cost] of Object.entries(season.costs ?? {})) {
    // The region's key is written by `place` when it is in the form of a key, and as `?` otherwise.
    const at = ['costs', region];
    if (!REGION_KEY.test(region)) item.error(at, 'format');
    else if (!regions.has(region)) item.error(at, 'unknown_region');
    // `setCost`'s rules: an amount in minor units with its currency, a note, or both.
    const amount = cost.amountMinor ?? null;
    const currency = cost.currency ?? null;
    if (amount !== null && !(Number.isSafeInteger(amount) && amount >= 0)) {
      item.error([...at, 'amountMinor'], 'invalid');
    }
    if (currency !== null && !isCurrency(currency)) item.error([...at, 'currency'], 'invalid');
    if ((amount === null) !== (currency === null)) item.error(at, 'amount_and_currency');
    const note = costNoteSchema.safeParse(cost.note ?? null);
    if (!note.success) item.issues([...at, 'note'], note.error.issues);
    else if (amount === null && note.data === null) item.error(at, 'amount_or_note');
    item.texts([...at, 'note'], cost.note, locales);
  }

  for (const [state, words] of Object.entries(season.words ?? {})) {
    const at = ['words', stateStep(state)];
    if (!(PUBLIC_STATES as readonly string[]).includes(state)) item.error(at, 'state');
    const parsedHeadline = headlineSchema.safeParse(words.headline);
    if (!parsedHeadline.success) item.issues([...at, 'headline'], parsedHeadline.error.issues);
    const parsedSentence = sentenceSchema.safeParse(words.sentence ?? null);
    if (!parsedSentence.success) item.issues([...at, 'sentence'], parsedSentence.error.issues);
    item.texts([...at, 'headline'], words.headline, locales);
    item.texts([...at, 'sentence'], words.sentence, locales);
  }

  if (season.hero !== undefined) {
    const fault = await files.fault(season.hero.file, 'image');
    if (fault !== null) item.error(['hero', 'file'], fault);
    const alt = heroAltSchema.safeParse(season.hero.alt);
    if (!alt.success) item.issues(['hero', 'alt'], alt.error.issues);
    item.texts(['hero', 'alt'], season.hero.alt, locales);
  }

  if (season.questions !== undefined) {
    const definition = definitionSchema.safeParse(season.questions);
    if (definition.success) questionTexts(item, definition.data, locales);
    else {
      for (const issue of definition.error.issues) {
        item.issues(
          ['questions'],
          [{ ...issue, path: questionPath(issue.path, season.questions) }],
        );
      }
    }
  }
  return item.findings;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The blocks with each picture written `{ file, … }` turned into a stored picture `{ asset, … }` with a
 * placeholder id, so that P1-04's library reads them; whether each file is a picture is checked apart.
 */
function withPlaceholders(blocks: readonly unknown[]): unknown[] {
  let count = 0;
  const replace = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(replace);
    if (!isRecord(node)) return node;
    const entries = Object.entries(node).map(([name, child]) => [name, replace(child)] as const);
    if (typeof node['file'] !== 'string') return Object.fromEntries(entries);
    count += 1;
    const asset = `00000000-0000-4000-8000-${String(count).padStart(12, '0')}`;
    return Object.fromEntries([
      ...entries.filter(([name]) => name !== 'file'),
      ['asset', asset] as const,
    ]);
  };
  return blocks.map(replace);
}

/**
 * A block's field as a finding names it: the block's key (or its index when out of form), then the path,
 * each name in it written through `fieldStep`.
 */
function blockField(block: string, field: string, index: number | undefined): Step[] {
  const head: Step[] = BLOCK_KEY.test(block) ? [block] : index === undefined ? [] : [index];
  // The library writes an index into its dotted path as digits; it is an index here too.
  const steps =
    field === ''
      ? []
      : field.split('.').map((step) => (/^[0-9]+$/.test(step) ? Number(step) : step));
  return [...head, ...fieldSteps(steps)];
}

async function checkPage(
  page: BundlePage,
  files: FileChecker,
  locales: readonly Translation[],
): Promise<Finding[]> {
  const item = new Item('pages', page.key);

  for (const file of namedFiles(page.blocks)) {
    const [index, ...rest] = file.path;
    const block: unknown = typeof index === 'number' ? page.blocks[index] : undefined;
    const blockKey = isRecord(block) ? block['key'] : undefined;
    const fault = await files.fault(file.name, 'image');
    if (fault !== null) {
      const head: Step[] =
        typeof blockKey === 'string' && BLOCK_KEY.test(blockKey) ? [blockKey] : [index ?? 0];
      item.error([...head, ...fieldSteps(rest)], fault);
    }
  }

  const blocks = withPlaceholders(page.blocks);
  const published = parseBlocks(blocks, 'publish');
  let readable: Block[] | null = null;
  if ('errors' in published) {
    for (const error of published.errors) {
      const index = page.blocks.findIndex(
        (raw) => isRecord(raw) && raw['key'] === error.block && error.block !== '',
      );
      item.error(
        blockField(error.block, error.field, index === -1 ? undefined : index),
        error.code,
      );
    }
    // The texts of a page publish mode refuses are still read for their translations, as a draft reads them.
    const draft = parseBlocks(blocks, 'draft');
    if ('blocks' in draft) readable = draft.blocks;
  } else {
    readable = published.blocks;
  }

  if (readable !== null) {
    for (const missing of missingTranslations(readable)) {
      if (!locales.includes(missing.locale)) continue;
      item.findings.push({
        level: 'missing',
        ...place('pages', page.key, blockField(missing.block, missing.field, undefined)),
        locale: missing.locale,
      });
    }
    for (const block of readable) {
      for (const [field, value] of textsOf(block)) {
        const same = translationFindings(
          'pages',
          page.key,
          blockField(block.key, field, undefined),
          value,
          locales,
        );
        item.findings.push(...same.filter((finding) => finding.level === 'same'));
      }
    }
  }
  return item.findings;
}

/** A placeholder id for a season of the bundle, so that `seasonsInput` counts and compares the tags. */
function seasonPlaceholder(index: number): string {
  return `00000000-0000-4000-9000-${String(index).padStart(12, '0')}`;
}

async function checkResource(
  resource: BundleResource,
  seasons: ReadonlyMap<string, { index: number; state: BundleSeason['state'] }>,
  files: FileChecker,
  locales: readonly Translation[],
): Promise<Finding[]> {
  const item = new Item('resources', resource.key);

  const input = resourceInput.safeParse({
    kind: resource.kind,
    title: resource.title,
    description: resource.description,
  });
  if (!input.success) item.issues([], input.error.issues);
  item.texts(['title'], resource.title, locales);
  item.texts(['description'], resource.description, locales);

  const resolved: string[] = [];
  const states: BundleSeason['state'][] = [];
  resource.seasons.forEach((slug, index) => {
    const season = seasons.get(slug);
    if (season === undefined) {
      item.error(['seasons', index], 'unknown_season');
      return;
    }
    resolved.push(seasonPlaceholder(season.index));
    states.push(season.state);
  });
  const tags = seasonsInput.safeParse(resolved);
  if (!tags.success) item.issues(['seasons'], tags.error.issues);

  const items = Object.entries(resource.items);
  for (const [locale, value] of items) {
    if (value === undefined) continue;
    if ('file' in value) {
      const fault = await files.fault(value.file, 'pdf');
      if (fault !== null) item.error(['items', locale, 'file'], fault);
    } else {
      const link = linkInput.safeParse(value.url);
      if (!link.success) item.issues(['items', locale, 'url'], link.error.issues);
    }
  }

  if (resource.published) {
    // `publishResource`'s refusals that the bundle alone can tell: no item, or tags of draft seasons only.
    if (items.every(([, value]) => value === undefined)) item.error(['items'], 'invalid');
    const allResolved = resolved.length === resource.seasons.length;
    if (allResolved && states.length > 0 && states.every((state) => state === 'draft')) {
      item.error(['seasons'], 'not_visible');
    }
  }
  return item.findings;
}

/**
 * The field and code of a refusal of `checkInput`, named as `check` names a field: a key out of form is
 * `format`, a role out of form `format` (a route of the bundle names a role and never a person, so a
 * refused addressee is its role), a position out of range `invalid`; `listed` and `label` keep their
 * reasons. `checkInput` stops at the first fault, so a route gives one error at most.
 */
function routeFault(error: RouteError): { field: Step[]; code: string } {
  if (error.reason === 'invalid' && error.field === 'key')
    return { field: ['key'], code: 'format' };
  if (error.reason === 'invalid' && error.field === 'position') {
    return { field: ['position'], code: 'invalid' };
  }
  if (error.reason === 'listed') return { field: ['key'], code: 'listed' };
  if (error.reason === 'label') return { field: ['label'], code: 'label' };
  if (error.reason === 'addressee') return { field: ['role'], code: 'format' };
  return { field: [], code: error.reason };
}

function checkContactRoute(route: BundleContactRoute, locales: readonly Translation[]): Finding[] {
  const item = new Item('contactRoutes', route.key);
  const { en, ro, es } = route.label;
  try {
    // A route of the bundle is listed and goes to a role (decision 6).
    checkInput({
      key: route.key,
      label: { en, ...(ro === undefined ? {} : { ro }), ...(es === undefined ? {} : { es }) },
      addressedPerson: null,
      addressedRole: route.role,
      listed: true,
      position: route.position,
    });
  } catch (error) {
    if (!(error instanceof RouteError)) throw error;
    const fault = routeFault(error);
    item.error(fault.field, fault.code);
  }
  item.texts(['label'], route.label, locales);
  return item.findings;
}

/** An old address of the bundle reduced as the map keys it, or `null` when it is no path of a site. */
function sourceOf(from: string): string | null {
  if (!from.startsWith('/') || from.startsWith('//')) return null;
  let url: URL;
  try {
    url = new URL(from, 'https://bundle.invalid');
  } catch {
    return null;
  }
  return redirectSource(url.pathname, url.searchParams);
}

function checkRedirects(redirects: readonly BundleRedirect[]): Finding[] {
  const findings: Finding[] = [];
  const sources = new Set<string>();
  for (const redirect of redirects) {
    const item = new Item('redirects', redirect.key);
    // The address reader takes a backslash for a slash, and would store another address than the one
    // written (the lead's ruling 18).
    const source = redirect.from.includes('\\') ? undefined : sourceOf(redirect.from);
    if (source === undefined) item.error(['from'], 'format');
    else if (source === null) item.error(['from'], 'source');
    else if (sources.has(source)) item.error(['from'], 'duplicate_source');
    else sources.add(source);
    if (!isRedirectTarget(redirect.to)) item.error(['to'], 'target');
    findings.push(...item.findings);
  }
  return findings;
}

// --- The bundle ------------------------------------------------------------------------------------------

/**
 * Every finding of a bundle `readBundle` read, section by section in the order of a run, item by item:
 * `error` for what `load` would refuse or a file of the wrong kind, `missing` and `same` for the texts of
 * the languages asked. An empty list is a bundle `load` can take whole.
 */
export async function checkBundle(options: CheckOptions): Promise<Finding[]> {
  const { bundle, files: named, dir, languages } = options;
  const locales = (['ro', 'es'] as const).filter((locale) => languages.includes(locale));
  const files = new FileChecker(dir, named);

  const regions = new Set((bundle.regions ?? []).map((region) => region.key));
  const seasons = new Map(
    (bundle.seasons ?? []).map(
      (season, index) => [season.key, { index, state: season.state }] as const,
    ),
  );

  const findings: Finding[] = [];
  for (const region of bundle.regions ?? []) findings.push(...checkRegion(region, locales));
  for (const season of bundle.seasons ?? []) {
    findings.push(...(await checkSeason(season, regions, files, locales)));
  }
  for (const page of bundle.pages ?? []) findings.push(...(await checkPage(page, files, locales)));
  for (const resource of bundle.resources ?? []) {
    findings.push(...(await checkResource(resource, seasons, files, locales)));
  }
  for (const route of bundle.contactRoutes ?? []) {
    findings.push(...checkContactRoute(route, locales));
  }
  findings.push(...checkRedirects(bundle.redirects ?? []));
  return findings;
}
