/**
 * What the pages of the automatic emails read (docs/slices/P1-14.md, decisions 6, 7 and 26; docs/slices/P1-23.md,
 * section 5), inside the page's transaction under `seasons.manage`: the emails of a level by the moment they are sent,
 * each with the level whose words apply and the translations those words lack; and for one email the words of the
 * level, the words that apply below it, and what its letter is filled with. A season the address names that does not
 * exist is `TemplateNotFound`.
 */
import { dayIn } from '@platform/core/season/time';
import {
  TEMPLATES,
  type TemplateEntry,
  type TemplateKey,
  wordsOf,
} from '@platform/email/templates/catalogue';
import type { TemplateSettings } from '@platform/email/templates/render';
import {
  defaultTexts,
  listOverrides,
  type MissingText,
  type Override,
  readOverrides,
} from '@platform/email/templates/store';
import type { Translated } from '@platform/forms/definition';
import { formatDate } from '@platform/forms/format';
import {
  type Locale,
  LOCALES,
  MESSAGES,
  type MessageKey,
  translate,
  type Translate,
  translator,
} from '@platform/i18n';
import { getSeason, type Season } from '@platform/season/store';
import type pg from 'pg';

import type { Values } from '../staff/form.ts';
import { textIn } from '../staff/words.ts';

import { type LetterDefaults, type LetterFill, MOST_PARAGRAPHS } from './letter.ts';
import { isEditable, type Level } from './paths.ts';
import { TemplateNotFound } from './refusal.ts';
import { type LevelName, SAMPLE_NAMES, sampleSeason } from './words.ts';

export { MOST_PARAGRAPHS };

/** A season as the pages show it: its name and its state, and the days it promises to whoever applied. */
export type LevelSeason = Pick<
  Season,
  'id' | 'slug' | 'name' | 'state' | 'timeZone' | 'answersOn' | 'contributionDueOn' | 'travelDueOn'
>;

/** The season of a season's level; nothing for the organisation's. A season that does not exist is 404. */
export async function seasonOfLevel(
  client: pg.PoolClient,
  level: Level,
): Promise<LevelSeason | undefined> {
  if (level.kind === 'organisation') return undefined;
  const season = await getSeason(client, level.season);
  if (season === null) throw new TemplateNotFound();
  return season;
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
  /** Whether the words may be changed at this level at all. */
  editable: boolean;
  /** At the organisation's level, the names of the seasons with words of their own for the key; none at a season's. */
  seasons: Translated[];
}

export interface ListPage {
  season: LevelSeason | undefined;
  rows: ListRow[];
}

/** The names of the seasons that have words of their own for some email, by id, the latest first. */
async function namesOf(
  client: pg.PoolClient,
  seasons: readonly string[],
): Promise<ReadonlyMap<string, Translated>> {
  if (seasons.length === 0) return new Map();
  const { rows } = await client.query<{ id: string; name: Translated }>(
    `select id::text as id, name from season where id = any($1::uuid[])
      order by starts_on desc nulls last, id`,
    [seasons],
  );
  return new Map(rows.map(({ id, name }) => [id, name]));
}

/**
 * The emails of a level (`keys`), each with the level that applies: the season's words (at a season's level), else the
 * organisation's, else the defaults in code, which alone a key that is not editable has.
 */
export async function loadList(
  client: pg.PoolClient,
  level: Level,
  keys: readonly TemplateKey[],
): Promise<ListPage> {
  const season = await seasonOfLevel(client, level);
  const overrides = await listOverrides(client);
  const names = await namesOf(
    client,
    season === undefined
      ? overrides.flatMap(({ seasonId }) => (seasonId === null ? [] : [seasonId]))
      : [],
  );
  const rows = keys.map((key): ListRow => {
    const ofKey = overrides.filter((override) => override.key === key);
    const organisation = ofKey.find((override) => override.seasonId === null);
    const own =
      season === undefined ? undefined : ofKey.find((override) => override.seasonId === season.id);
    const seasons = [...names].flatMap(([id, name]) =>
      ofKey.some((override) => override.seasonId === id) ? [name] : [],
    );
    const row = { key, editable: isEditable(level, key), seasons };
    if (own !== undefined) return { ...row, applies: 'season', missing: own.missing };
    if (organisation !== undefined) {
      return { ...row, applies: 'organisation', missing: organisation.missing };
    }
    return { ...row, applies: 'default', missing: defaultMissing(key) };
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

/** The last paragraph of a form that holds a text in some language, counted from 0; 0 when none does. */
export function lastParagraph(values: Values): number {
  for (let index = MOST_PARAGRAPHS - 1; index > 0; index -= 1) {
    const held = LOCALES.some(
      (locale) => (values[`paragraphs.${String(index)}.${locale}`] ?? '').trim() !== '',
    );
    if (held) return index;
  }
  return 0;
}

/** The values of the holes that hold neither a name nor the season, in the language of the letter; all invented. */
const SAMPLES: Readonly<Record<string, (t: Translate, locale: Locale) => string>> = {
  code: () => '482913',
  role: (t) => t('roles.role.coordinator'),
  function: (t) => t('teams.function.helper'),
  missing: (t) => t('reminder.do.travel'),
  title: (t) => t('templates.editor.sample.title'),
  body: (t) => t('templates.editor.sample.body'),
  survey: (t) => t('templates.editor.sample.survey'),
  due: (_t, locale) =>
    formatDate(new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10), locale),
};

/** The sample values of a letter in `locale`, one for each hole of the key. */
export function sampleValues(
  entry: TemplateEntry,
  locale: Locale,
  season: LevelSeason | undefined,
  organisation: string,
): Record<string, string> {
  const t = translator(locale);
  const seasonName = season === undefined ? sampleSeason(t) : textIn(season.name, locale);
  const values: Record<string, string> = {};
  for (const hole of entry.holes) {
    if (hole === 'season' || hole === 'scope') values[hole] = seasonName;
    else if (hole === 'organisation') values[hole] = organisation;
    else values[hole] = SAMPLE_NAMES[hole] ?? SAMPLES[hole]?.(t, locale) ?? hole;
  }
  return values;
}

/** The hole whose value is paragraphs after the key's own, not a value within them (render.ts of packages/email). */
const BODY_HOLE = 'body';

/** The days each email about an application names after its words, and the sentence of each. */
const PROMISES: Readonly<
  Partial<
    Record<TemplateKey, readonly ['answersOn' | 'contributionDueOn' | 'travelDueOn', MessageKey][]>
  >
> = {
  'application.received': [['answersOn', 'email.application.promise.answers']],
  'application.accepted': [
    ['contributionDueOn', 'email.application.promise.contribution'],
    ['travelDueOn', 'email.application.promise.travel'],
  ],
};

/**
 * The sentences that follow the words of `key`, with the days of `season` that are still to come where it takes place.
 * What is sent takes them from `promisesOf` of packages/apply, which reads the season by itself inside the sender's
 * transaction and is no export of that package; test/email-letter.test.ts compares the two.
 */
export function promisedBy(
  season: LevelSeason | undefined,
  key: TemplateKey,
  locale: Locale,
  now: Date = new Date(),
): string[] {
  const today = season === undefined ? null : dayIn(now, season.timeZone);
  if (season === undefined || today === null) return [];
  return (PROMISES[key] ?? []).flatMap(([name, sentence]) => {
    const day = season[name];
    return day === null || day < today
      ? []
      : [translate(locale, sentence, { day: formatDate(day, locale) })];
  });
}

/** What the letter in one language is filled with, and the words that stand whatever the form says. */
export interface LetterOf {
  fill: LetterFill;
  defaults: LetterDefaults;
}

/** What a letter of `entry` is filled with in each language: invented people, and the season by its own name and days. */
export function lettersOf(
  entry: TemplateEntry,
  season: LevelSeason | undefined,
  settings: Pick<TemplateSettings, 'orgName' | 'appOrigin'>,
): Record<Locale, LetterOf> {
  const of = (locale: Locale): LetterOf => {
    const { [BODY_HOLE]: body, ...holes } = sampleValues(entry, locale, season, settings.orgName);
    const texts = defaultTexts(entry.key, locale);
    return {
      fill: {
        organisation: settings.orgName,
        holes,
        after: [...(body === undefined ? [] : [body]), ...promisedBy(season, entry.key, locale)],
        foot: translate(locale, 'email.footer.automatic', { organisation: settings.orgName }),
        href: new URL('/', settings.appOrigin).href,
      },
      defaults: {
        shared: entry.sharedSubject,
        subject: texts.subject,
        preheader: texts.preheader,
        action: entry.action === 'none' ? undefined : texts.action,
      },
    };
  };
  return { en: of('en'), ro: of('ro'), es: of('es') };
}

/** What the page of one email at one level draws. */
export interface EditorPage {
  key: TemplateKey;
  entry: TemplateEntry;
  season: LevelSeason | undefined;
  /** Whether the words may be changed here: those the level may have, unless its season is archived. */
  editable: boolean;
  /** The level's own words, when it has them. */
  own: Override | undefined;
  /** The words that apply now; none when they are the standard ones. */
  applied: Override | undefined;
  /** The level whose words apply now. */
  applies: LevelName;
  /** The level whose words apply once the level's own are removed. */
  below: LevelName;
  /** The time the level's own words were saved, as the form carries it back; empty without them. */
  expected: string;
  /** The form's values: the level's own words, else the words that apply now. */
  values: Values;
  /** The season the letters are filled from: the level's, or the one in the frame. */
  sample: LevelSeason | undefined;
  /** What each letter is filled with. */
  letters: Record<Locale, LetterOf>;
}

/**
 * The page of `key` at `level`. `shown` is the season the letters of the organisation's words name, the one in the
 * frame: they are the same for every season, and one that is real reads as the person will read it.
 */
export async function loadEditor(
  client: pg.PoolClient,
  level: Level,
  key: TemplateKey,
  settings: Pick<TemplateSettings, 'orgName' | 'appOrigin'>,
  shown?: string,
): Promise<EditorPage> {
  const entry = TEMPLATES[key];
  const season = await seasonOfLevel(client, level);
  const sample =
    season ?? (shown === undefined ? undefined : ((await getSeason(client, shown)) ?? undefined));
  const found = entry.editable
    ? await readOverrides(client, key, season?.id)
    : { org: undefined, season: undefined };
  const own = season === undefined ? found.org : found.season;
  const under = season === undefined ? undefined : found.org;
  const below: LevelName = under === undefined ? 'default' : 'organisation';
  const applied = own ?? under;
  const applies: LevelName =
    own === undefined ? below : season === undefined ? 'organisation' : 'season';
  return {
    key,
    entry,
    season,
    editable: isEditable(level, key) && season?.state !== 'archived',
    own,
    applied,
    applies,
    below,
    expected: own === undefined ? '' : own.updatedAt.toISOString(),
    values: applied === undefined ? defaultValues(key) : overrideValues(applied),
    sample,
    letters: lettersOf(entry, sample, settings),
  };
}
