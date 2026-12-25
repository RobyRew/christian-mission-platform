/**
 * The readiness check (docs/slices/P1-01.md, decision 12): what stands in the way of a change of state, and
 * what is only worth saying. A check has a weight fixed in code. A blocking item refuses the change, for a
 * person and for the worker; a warning is listed, and the person may go on. Items name fields, pages,
 * blocks, regions, locales, variables, resources and questions by key or id, never by text.
 *
 * Each later slice adds its check to `READINESS_CHECKS` (P1-08 untagged resources, P1-12 a sensitive file
 * question and an unpublished privacy page, P1-14 and P2-08 templates that resolve to nothing). Every function runs inside its caller's `withContext`.
 */
import {
  type Block,
  missingTranslations as blocksMissing,
  PAGE_KEYS,
  textsOf,
} from '@platform/content/blocks';
import { type Inline, parseRichText } from '@platform/content/rich-text';
import { currentRevision, type Revision } from '@platform/content/store';
import { PUBLIC_STATES, type SeasonState } from '@platform/core/season/states';
import {
  isKnownVariable,
  type SeasonFacts,
  seasonValues,
  variablesIn,
} from '@platform/core/season/variables';
import type { Queryable } from '@platform/db/context';
import { missingTranslations as formMissing, type Translated } from '@platform/forms/definition';
import { currentPublished } from '@platform/forms/store';
import { untaggedResources } from '@platform/resources/store';

import type { ReadinessItem } from './errors.ts';
import { listCosts, listRegions, listWords, type Season } from './store.ts';

export type { ReadinessItem } from './errors.ts';

export type Weight = 'blocking' | 'warning';

export interface ReadinessCheck {
  name: string;
  weight: Weight;
  /**
   * The items of this check for a change of `season` into `target`. `featuredAfter`: the season is featured,
   * or will be by the move of decision 10. Every item carries this check's weight.
   */
  run(
    client: Queryable,
    season: Season,
    target: SeasonState,
    featuredAfter: boolean,
  ): Promise<ReadinessItem[]>;
}

/** An item as a check finds it; `check` gives it the check's weight. */
type Found = Omit<ReadinessItem, 'weight'>;

type Find = (
  client: Queryable,
  season: Season,
  target: SeasonState,
  featuredAfter: boolean,
) => Promise<Found[]> | Found[];

/** The connection as `@platform/forms` and `@platform/content` read it: `pg`'s result, rows and count. */
interface RowsClient {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>;
}

const TRANSLATED_LOCALES = ['ro', 'es'] as const;

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The caller's connection, typed as the readers of forms and pages take it; each query goes to it unchanged. */
function rowsClient(client: Queryable): RowsClient {
  return {
    async query(text, values) {
      return (await client.query(text, values)) as { rows: unknown[]; rowCount: number | null };
    },
  };
}

function blank(text: string | null | undefined): boolean {
  return text === null || text === undefined || text.trim() === '';
}

/** Every change: the five public states (decision 12; archiving runs no check). */
function everyChange(target: SeasonState): boolean {
  return PUBLIC_STATES.includes(target);
}

/** A change into `first` or a public state after it. */
function from(first: SeasonState): (target: SeasonState) => boolean {
  const start = PUBLIC_STATES.indexOf(first);
  return (target) => everyChange(target) && PUBLIC_STATES.indexOf(target) >= start;
}

/** A check of `weight` that runs `find` before the targets `before` accepts, and gives nothing before others. */
function check(
  name: string,
  weight: Weight,
  before: (target: SeasonState) => boolean,
  find: Find,
): ReadinessCheck {
  return {
    name,
    weight,
    async run(client, season, target, featuredAfter) {
      if (!before(target)) return [];
      const found = await find(client, season, target, featuredAfter);
      return found.map((entry) => ({ ...entry, weight }));
    },
  };
}

type DateProperty = 'registrationOpensOn' | 'registrationClosesOn' | 'startsOn' | 'endsOn';

/** `date_missing` for each of `fields` (column, property) the season has no day in. */
function missingDates(fields: readonly (readonly [string, DateProperty])[]): Find {
  return (_client, season) =>
    fields
      .filter(([, property]) => season[property] === null)
      .map(([field]) => ({ code: 'date_missing', field }));
}

/** `form_unpublished`: the season has no published `application` definition. */
async function formUnpublished(client: Queryable, season: Season): Promise<Found[]> {
  const current = await currentPublished(rowsClient(client), season.id, 'application');
  return current === null ? [{ code: 'form_unpublished' }] : [];
}

/**
 * `form_sensitive_file` for each question of the current published application definition whose type is
 * `file` and which is marked sensitive (class `C3`), named by its key, in the order of the questions
 * (docs/slices/P1-12.md, decision 29). The files store holds no sealed bytes, so such a question could not
 * be answered (decision 28). Nothing without a published definition: `form_unpublished` names that.
 */
async function formSensitiveFile(client: Queryable, season: Season): Promise<Found[]> {
  const current = await currentPublished(rowsClient(client), season.id, 'application');
  if (current === null) return [];
  return current.definition.questions
    .filter((question) => question.type === 'file' && question.class === 'C3')
    .map((question) => ({ code: 'form_sensitive_file', question: question.key }));
}

/**
 * `privacy_unpublished` when the page `privacy` has no published revision (docs/slices/P1-12.md, decision
 * 29): a consent given at sending names the version of that page, and there would be none to name.
 */
async function privacyUnpublished(client: Queryable): Promise<Found[]> {
  const revision = await currentRevision(rowsClient(client), 'privacy');
  return revision === null ? [{ code: 'privacy_unpublished', page: 'privacy' }] : [];
}

/** `name_untranslated` for each of Romanian and Spanish the season's name lacks. */
function nameUntranslated(_client: Queryable, season: Season): Found[] {
  return TRANSLATED_LOCALES.filter((locale) => blank(season.name[locale])).map((locale) => ({
    code: 'name_untranslated',
    field: 'name',
    locale,
  }));
}

/**
 * `words_missing` when the target state has no English headline; otherwise `words_untranslated` for each
 * Romanian and Spanish text its headline and sentence lack.
 */
async function wordsOfTarget(
  client: Queryable,
  season: Season,
  target: SeasonState,
): Promise<Found[]> {
  const words = (await listWords(client, season.id)).find((row) => row.state === target);
  if (words === undefined || blank(words.headline.en)) {
    return [{ code: 'words_missing', field: 'headline' }];
  }
  const texts = [
    ['headline', words.headline],
    ['sentence', words.sentence],
  ] as const;
  const found: Found[] = [];
  for (const [field, text] of texts) {
    if (text === null || blank(text.en)) continue;
    for (const locale of TRANSLATED_LOCALES) {
      if (blank(text[locale])) found.push({ code: 'words_untranslated', field, locale });
    }
  }
  return found;
}

/** `cost_missing` for each region, in the regions' order, the season has no cost row in. */
async function costMissing(client: Queryable, season: Season): Promise<Found[]> {
  const costs = new Set((await listCosts(client, season.id)).map((cost) => cost.region));
  return (await listRegions(client))
    .filter((region) => !costs.has(region.key))
    .map((region) => ({ code: 'cost_missing', region: region.key }));
}

/**
 * `contact_missing` for each region, in the regions' order, the season has no contact in. Asks whether a
 * row is there, never whose: no name is read, so no access to a person is recorded.
 */
async function contactMissing(client: Queryable, season: Season): Promise<Found[]> {
  const regions = rowsOf<{ key: string }>(
    await client.query(
      `select r.key from region r
        where not exists (
          select from season_region_contact c where c.season_id = $1::uuid and c.region_id = r.id
        )
        order by r.position, r.key`,
      [season.id],
    ),
  );
  return regions.map((region) => ({ code: 'contact_missing', region: region.key }));
}

/**
 * `training_missing` for each of the training's venue, address and hour that is empty, `evaluation_missing`
 * without an evaluation day, `start_hour_default` without a start hour (the start counts 10:00, A-16).
 */
function trainingAndHours(_client: Queryable, season: Season): Found[] {
  const found: Found[] = [];
  const training = [
    ['training_venue', season.trainingVenue],
    ['training_address', season.trainingAddress],
    ['training_hour', season.trainingHour],
  ] as const;
  for (const [field, value] of training) {
    if (blank(value)) found.push({ code: 'training_missing', field });
  }
  if (season.evaluationDay === null) {
    found.push({ code: 'evaluation_missing', field: 'evaluation_day' });
  }
  if (season.startHour === null) found.push({ code: 'start_hour_default', field: 'start_hour' });
  return found;
}

/** `hero_missing` without a hero picture; `hero_not_ready` when its asset is not `ready` (pending or failed). */
async function heroOf(client: Queryable, season: Season): Promise<Found[]> {
  if (season.hero === null) return [{ code: 'hero_missing', field: 'hero_asset_id' }];
  const [asset] = rowsOf<{ state: string }>(
    await client.query(`select state from media_asset where id = $1::uuid`, [season.hero.asset]),
  );
  return asset?.state === 'ready' ? [] : [{ code: 'hero_not_ready', field: 'hero_asset_id' }];
}

/**
 * `form_untranslated` for each of Romanian and Spanish that a text of the current published application
 * definition lacks (P-90), once per locale. Nothing without a published definition: `form_unpublished`
 * names that before registration opens.
 */
async function formUntranslated(client: Queryable, season: Season): Promise<Found[]> {
  const current = await currentPublished(rowsClient(client), season.id, 'application');
  if (current === null) return [];
  const locales = new Set(formMissing(current.definition).map((missing) => missing.locale));
  return TRANSLATED_LOCALES.filter((locale) => locales.has(locale)).map((locale) => ({
    code: 'form_untranslated',
    locale,
  }));
}

/** Each page key with its current published revision, in the order of `PAGE_KEYS`; a page with none is left out. */
async function currentPages(client: Queryable): Promise<Revision[]> {
  const reader = rowsClient(client);
  const revisions: Revision[] = [];
  for (const key of PAGE_KEYS) {
    const revision = await currentRevision(reader, key);
    if (revision !== null) revisions.push(revision);
  }
  return revisions;
}

/**
 * `block_untranslated` for each block of a current published page that lacks a Romanian or Spanish text
 * (P1-04 `missingTranslations`), once per page, block and locale.
 */
async function blockUntranslated(client: Queryable): Promise<Found[]> {
  const found: Found[] = [];
  for (const revision of await currentPages(client)) {
    const seen = new Set<string>();
    for (const missing of blocksMissing(revision.blocks)) {
      const id = `${missing.block} ${missing.locale}`;
      if (seen.has(id)) continue;
      seen.add(id);
      found.push({
        code: 'block_untranslated',
        page: revision.pageKey,
        block: missing.block,
        locale: missing.locale,
      });
    }
  }
  return found;
}

/** The texts of a translation that are given, by locale, as the variables read them. */
function givenTexts(text: Translated): Record<string, string> {
  const given: Record<string, string> = { en: text.en };
  for (const locale of TRANSLATED_LOCALES) {
    const value = text[locale];
    if (value !== undefined) given[locale] = value;
  }
  return given;
}

/** The facts of the season the variables read, without contacts: a page is public (decision 13). */
async function factsOf(client: Queryable, season: Season): Promise<SeasonFacts> {
  const costs = await listCosts(client, season.id);
  return {
    name: givenTexts(season.name),
    registrationOpensOn: season.registrationOpensOn,
    registrationClosesOn: season.registrationClosesOn,
    trainingDay: season.trainingDay,
    startsOn: season.startsOn,
    endsOn: season.endsOn,
    evaluationDay: season.evaluationDay,
    answersOn: season.answersOn,
    contributionDueOn: season.contributionDueOn,
    travelDueOn: season.travelDueOn,
    statedAge: season.statedAge,
    startHour: season.startHour,
    trainingHour: season.trainingHour,
    trainingVenue: season.trainingVenue,
    trainingAddress: season.trainingAddress,
    costs: costs.map((cost) => ({
      region: cost.region,
      amountMinor: cost.amountMinor,
      currency: cost.currency,
      note: cost.note === null ? null : givenTexts(cost.note),
    })),
  };
}

/**
 * The variables of a rich text source, read after parsing as the page resolves it (the lead's ruling 17):
 * in the text of each inline of its paragraphs, headings and list items, the text of a link included, and
 * never in a link's address. A source the parser refuses gives none: the page leaves such a text out.
 */
function richTextVariables(source: string): string[] {
  const parsed = parseRichText(source);
  if (!('blocks' in parsed)) return [];
  const inlines: Inline[] = [];
  for (const block of parsed.blocks) {
    switch (block.type) {
      case 'paragraph':
        for (const line of block.lines) inlines.push(...line);
        break;
      case 'heading':
        inlines.push(...block.content);
        break;
      case 'list':
        for (const item of block.items) inlines.push(...item);
        break;
    }
  }
  return inlines.flatMap((inline) => variablesIn(inline.text));
}

/** The variables of every text of `block`, in each language; a rich text's body is read after parsing. */
function blockVariables(block: Block): Set<string> {
  const read = block.type === 'rich_text' ? richTextVariables : variablesIn;
  const names = new Set<string>();
  for (const [, text] of textsOf(block)) {
    for (const value of Object.values(text)) {
      if (typeof value === 'string') for (const name of read(value)) names.add(name);
    }
  }
  return names;
}

/** The names whose value is the region of the reader (a visitor's on the home page, P1-06). */
const REGION_NAMES: ReadonlySet<string> = new Set(['cost', 'cost.note']);

/**
 * `variable_unknown` for a name decision 13 does not know for this season's regions, and
 * `variable_unresolved` for a known name this season gives no value in English, in every text of every
 * block of each current published page, once per page, block and name; a rich text is read after parsing,
 * so a brace in a link's address names no variable. Only when the season is or becomes
 * featured: a page's values come from the featured season. `cost` and `cost.note` take the reader's region,
 * so each resolves only when every region gives it a value; `contact` names resolve to nothing on a page.
 */
async function variablesOfPages(
  client: Queryable,
  season: Season,
  _target: SeasonState,
  featuredAfter: boolean,
): Promise<Found[]> {
  if (!featuredAfter) return [];
  const pages = await currentPages(client);
  if (pages.length === 0) return [];
  const regions = (await listRegions(client)).map((region) => region.key);
  const facts = await factsOf(client, season);
  const values = seasonValues(facts, 'en');
  const byRegion = regions.map((region) => seasonValues(facts, 'en', { region }));
  const resolves = (name: string): boolean =>
    REGION_NAMES.has(name)
      ? byRegion.length > 0 && byRegion.every((own) => own.has(name))
      : values.has(name);

  const found: Found[] = [];
  for (const revision of pages) {
    for (const block of revision.blocks) {
      for (const variable of blockVariables(block)) {
        const place = { page: revision.pageKey, block: block.key, variable };
        if (!isKnownVariable(variable, regions)) found.push({ code: 'variable_unknown', ...place });
        else if (!resolves(variable)) found.push({ code: 'variable_unresolved', ...place });
      }
    }
  }
  return found;
}

/**
 * `resource_untagged` for each resource, published or not, that carries no season tag, named by its id, by
 * kind and then position (docs/slices/P1-08.md, decision 15): it appears under no season's filter.
 */
async function untaggedOf(client: Queryable): Promise<Found[]> {
  return (await untaggedResources(client)).map((resource) => ({
    code: 'resource_untagged',
    resource: resource.id,
  }));
}

/** The checks of decision 12's table, in its order. */
export const READINESS_CHECKS: readonly ReadinessCheck[] = [
  check(
    'public_dates',
    'blocking',
    from('announced'),
    missingDates([
      ['registration_opens_on', 'registrationOpensOn'],
      ['starts_on', 'startsOn'],
      ['ends_on', 'endsOn'],
    ]),
  ),
  check(
    'registration_close',
    'blocking',
    from('registration_open'),
    missingDates([['registration_closes_on', 'registrationClosesOn']]),
  ),
  check(
    'application_form',
    'blocking',
    (target) => target === 'registration_open',
    formUnpublished,
  ),
  check(
    'form_sensitive_file',
    'blocking',
    (target) => target === 'registration_open',
    formSensitiveFile,
  ),
  check(
    'privacy_unpublished',
    'blocking',
    (target) => target === 'registration_open',
    privacyUnpublished,
  ),
  check('name_translations', 'warning', everyChange, nameUntranslated),
  check('state_words', 'warning', everyChange, wordsOfTarget),
  check('costs', 'warning', everyChange, costMissing),
  check('contacts', 'warning', everyChange, contactMissing),
  check('training_and_hours', 'warning', from('registration_open'), trainingAndHours),
  check('hero', 'warning', everyChange, heroOf),
  check('form_translations', 'warning', from('registration_open'), formUntranslated),
  check('block_translations', 'warning', everyChange, blockUntranslated),
  check('page_variables', 'warning', everyChange, variablesOfPages),
  check('resources', 'warning', everyChange, untaggedOf),
];

/**
 * Whether announcing `season` moves the feature to it (decision 10): no other season is featured, or the
 * featured one is in `thanks`.
 */
async function featureMovesTo(client: Queryable, season: string): Promise<boolean> {
  const [row] = rowsOf<{ moves: boolean }>(
    await client.query(
      `select not exists (
         select from season where featured and id <> $1::uuid and state <> 'thanks'
       ) as moves`,
      [season],
    ),
  );
  return row?.moves === true;
}

/**
 * The items that stand before a change of `season` into `target`, blocking first, each check's in the
 * order it gives them. `only` runs the checks of one weight: the worker runs the blocking ones alone.
 */
export async function readiness(
  client: Queryable,
  season: Season,
  target: SeasonState,
  options: { only?: Weight } = {},
): Promise<ReadinessItem[]> {
  const featuredAfter =
    season.featured || (target === 'announced' && (await featureMovesTo(client, season.id)));
  const blocking: ReadinessItem[] = [];
  const warnings: ReadinessItem[] = [];
  for (const check of READINESS_CHECKS) {
    if (options.only !== undefined && check.weight !== options.only) continue;
    const items = await check.run(client, season, target, featuredAfter);
    (check.weight === 'blocking' ? blocking : warnings).push(...items);
  }
  return [...blocking, ...warnings];
}
