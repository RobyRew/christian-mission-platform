/**
 * What the template editor reads (docs/slices/P1-14.md, decisions 6, 7 and 26), inside the page's
 * transaction under `seasons.manage`: the editable keys of a level with the level whose words apply and the
 * translations those words lack, and for one key the words of the level, the words that apply below it, and
 * a preview of each language with sample values, rendered as the email is (`renderPreview` of
 * packages/email). A season the address names that does not exist is `TemplateNotFound`.
 */
import {
  TEMPLATES,
  type TemplateEntry,
  type TemplateKey,
  type TemplateValues,
  wordsOf,
} from '@platform/email/templates/catalogue';
import {
  type Preview,
  renderPreview,
  type TemplateSettings,
} from '@platform/email/templates/render';
import {
  listOverrides,
  type MissingText,
  type Override,
  readOverrides,
} from '@platform/email/templates/store';
import type { Translated } from '@platform/forms/definition';
import { type Locale, LOCALES, MESSAGES, type MessageKey, translator } from '@platform/i18n';
import { getSeason } from '@platform/season/store';
import type pg from 'pg';

import type { Values } from '../staff/form.ts';
import { textIn } from '../staff/words.ts';

import type { Level } from './paths.ts';
import { TemplateNotFound } from './refusal.ts';
import { type LevelName, SAMPLE_NAMES, sampleSeason } from './words.ts';

/** The most paragraphs a key's words hold (`email_template`'s check). */
export const MOST_PARAGRAPHS = 8;

/** The season a level names, as the pages show it. */
export interface LevelSeason {
  id: string;
  name: Translated;
}

/** The season of a season's level; nothing for the organisation's. A season that does not exist is 404. */
export async function seasonOfLevel(
  client: pg.PoolClient,
  level: Level,
): Promise<LevelSeason | undefined> {
  if (level.kind === 'organisation') return undefined;
  const season = await getSeason(client, level.season);
  if (season === null) throw new TemplateNotFound();
  return { id: season.id, name: season.name };
}

/** The other languages, whose texts may be missing. */
const OTHER_LOCALES = ['ro', 'es'] as const;

/** The message keys of a key's default words, by the part each is. */
function defaultParts(key: TemplateKey): [string, MessageKey][] {
  const words = wordsOf(key);
  return [
    ['subject', words.subject],
    ['preheader', words.preheader],
    ['heading', words.heading],
    ...words.paragraphs.map((word, index): [string, MessageKey] => [
      `paragraphs.${String(index)}`,
      word,
    ]),
    ...(words.action === undefined ? [] : [['action', words.action] as [string, MessageKey]]),
  ];
}

/** The parts of a key's default words that lack a Romanian or Spanish text. */
export function defaultMissing(key: TemplateKey): MissingText[] {
  const missing: MissingText[] = [];
  for (const [part, word] of defaultParts(key)) {
    for (const locale of OTHER_LOCALES) {
      if (MESSAGES[locale][word] === undefined) missing.push({ part, locale });
    }
  }
  return missing;
}

/** One key of a level's list. */
export interface ListRow {
  key: TemplateKey;
  /** The level whose words the key's emails use now. */
  applies: LevelName;
  /** The parts of those words that lack a translation. */
  missing: MissingText[];
  /** At the organisation's level, the seasons with words of their own for the key; 0 at a season's. */
  seasons: number;
}

export interface ListPage {
  season: LevelSeason | undefined;
  rows: ListRow[];
}

/**
 * The editable keys of a level, in the catalogue's order, each with the level that applies: the season's
 * words (at a season's level), else the organisation's, else the defaults in code.
 */
export async function loadList(
  client: pg.PoolClient,
  level: Level,
  keys: readonly TemplateKey[],
): Promise<ListPage> {
  const season = await seasonOfLevel(client, level);
  const overrides = await listOverrides(client);
  const rows = keys.map((key): ListRow => {
    const ofKey = overrides.filter((override) => override.key === key);
    const organisation = ofKey.find((override) => override.seasonId === null);
    const own =
      season === undefined ? undefined : ofKey.find((override) => override.seasonId === season.id);
    const seasons =
      season === undefined ? ofKey.filter((override) => override.seasonId !== null).length : 0;
    if (own !== undefined) return { key, applies: 'season', missing: own.missing, seasons };
    if (organisation !== undefined) {
      return { key, applies: 'organisation', missing: organisation.missing, seasons };
    }
    return { key, applies: 'default', missing: defaultMissing(key), seasons };
  });
  return { season, rows };
}

/** The fields of a form drawn from a text in three languages, named `<part>.<locale>`. */
function fieldsOf(part: string, text: Translated | undefined): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const locale of LOCALES) fields[`${part}.${locale}`] = text?.[locale] ?? '';
  return fields;
}

/** The form's values drawn from an override. */
export function overrideValues(override: Override): Values {
  const values: Record<string, string> = {
    ...fieldsOf('subject', override.subject),
    ...fieldsOf('preheader', override.preheader),
    ...fieldsOf('heading', override.heading),
    ...fieldsOf('action', override.action),
  };
  override.paragraphs.forEach((text, index) => {
    Object.assign(values, fieldsOf(`paragraphs.${String(index)}`, text));
  });
  return values;
}

/** The form's values drawn from a key's default words; a language without a text is left empty. */
export function defaultValues(key: TemplateKey): Values {
  const values: Record<string, string> = {};
  for (const [part, word] of defaultParts(key)) {
    for (const locale of LOCALES) values[`${part}.${locale}`] = MESSAGES[locale][word] ?? '';
  }
  return values;
}

/** The number of paragraph fields a form draws: those that hold a text, and one empty while there is room. */
export function paragraphSlots(values: Values): number {
  let last = -1;
  for (let index = 0; index < MOST_PARAGRAPHS; index += 1) {
    const given = LOCALES.some(
      (locale) => (values[`paragraphs.${String(index)}.${locale}`] ?? '').trim() !== '',
    );
    if (given) last = index;
  }
  return Math.min(MOST_PARAGRAPHS, last + 2);
}

/** The sample values of a preview in `locale`, one for each hole of the key. */
export function sampleValues(
  entry: TemplateEntry,
  locale: Locale,
  season: LevelSeason | undefined,
  settings: TemplateSettings,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const hole of entry.holes) {
    if (hole === 'season') {
      values[hole] =
        season === undefined ? sampleSeason(translator(locale)) : textIn(season.name, locale);
    } else if (hole === 'organisation') {
      values[hole] = settings.orgName;
    } else {
      values[hole] = SAMPLE_NAMES[hole] ?? hole;
    }
  }
  return values;
}

/** What the editor of one key at one level draws. */
export interface EditorPage {
  key: TemplateKey;
  entry: TemplateEntry;
  season: LevelSeason | undefined;
  /** The level's own words, when it has them. */
  own: Override | undefined;
  /** The level whose words apply now. */
  applies: LevelName;
  /** The level whose words apply once the level's own are removed. */
  below: LevelName;
  /** The time the level's own words were saved, as the form carries it back; empty without them. */
  expected: string;
  /** The form's values: the level's own words, else the words that apply now. */
  values: Values;
  /** The parts of the words that apply now that lack a translation. */
  missing: MissingText[];
  /** The email as it is sent now, in each language, with sample values. */
  previews: { locale: Locale; preview: Preview }[];
}

/** The editor of `key` at `level`, with a preview of the words that apply now. */
export async function loadEditor(
  client: pg.PoolClient,
  level: Level,
  key: TemplateKey,
  settings: TemplateSettings,
): Promise<EditorPage> {
  const entry = TEMPLATES[key];
  const season = await seasonOfLevel(client, level);
  const found = await readOverrides(client, key, season?.id);
  const own = season === undefined ? found.org : found.season;
  const under = season === undefined ? undefined : found.org;
  const below: LevelName = under === undefined ? 'default' : 'organisation';
  const applied = own ?? under;
  const applies: LevelName =
    own === undefined ? below : season === undefined ? 'organisation' : 'season';
  const values = applied === undefined ? defaultValues(key) : overrideValues(applied);
  const missing =
    applied === undefined
      ? defaultMissing(key)
      : ((await listOverrides(client)).find(
          (listed) => listed.key === key && listed.seasonId === applied.seasonId,
        )?.missing ?? []);
  const previews = LOCALES.map((locale) => ({
    locale,
    preview: renderPreview(
      key,
      locale,
      sampleValues(entry, locale, season, settings) as unknown as TemplateValues<typeof key>,
      settings,
      applied,
    ),
  }));
  return {
    key,
    entry,
    season,
    own,
    applies,
    below,
    expected: own === undefined ? '' : own.updatedAt.toISOString(),
    values,
    missing,
    previews,
  };
}
