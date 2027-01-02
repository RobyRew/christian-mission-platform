/**
 * What a post does to the words of an email (docs/slices/P1-14.md, decisions 6, 8 and 26), inside the page's
 * transaction under `seasons.manage`: `save` writes the level's own words of a key, `reset` deletes them so
 * that the level below applies. A save is checked against the key's parts and holes before it is written
 * (`checkOverride`), and each fault is named by its field (`<part>.<locale>`, or `paragraphs` for the list
 * as a whole); a reset is asked first. Each save and each reset writes one audit entry that names the key
 * and the season and holds no text (`recordChange`): the action `email_template.save` or
 * `email_template.reset`, the entity `email_template.<key>`, the season's id as the entity's id (none at the
 * organisation's level) and, for a save, the parts that hold words.
 *
 * The version the editor read travels as `expected`, the time the level's words were saved; a form drawn
 * without them carries none, and a save then refuses to write over words saved meanwhile. A reset compares
 * it with the stored version before it asks, and its question carries the version that was posted
 * (hardening review H6, P1-14.1): the question used to be asked without the comparison and to carry the
 * version read afresh, so a confirmed reset removed words saved meanwhile, which the person never saw.
 *
 * Whoever gets one of these emails may not know their team yet. A save whose words name a village, a team or a leader
 * that is still a secret asks first (docs/slices/P1-24.md, rule 6), of the season or, for the organisation's words, of
 * every season within reach; a name that stands in the stored words already was asked about when it was written. The
 * words of an archived season are refused, whatever the form says.
 */
import { EmailError } from '@platform/email/errors';
import {
  TEMPLATES,
  type TemplateEntry,
  type TemplateKey,
} from '@platform/email/templates/catalogue';
import {
  checkOverride,
  type Override,
  type OverrideTexts,
  readOverrides,
  resetOverride,
  saveOverride,
} from '@platform/email/templates/store';
import { recordChange } from '@platform/db/records';
import type { Translated } from '@platform/forms/definition';
import { secretNames, secretsIn } from '@platform/season/teams/secret';
import type pg from 'pg';

import { answerOf } from '../panel/question.ts';
import type { SecretWords } from '../panel/secret-words.ts';
import { FieldFaults, oneLine, UnknownAction } from '../staff/form.ts';

import { MOST_PARAGRAPHS, seasonOfLevel } from './load.ts';
import { isEditable, type Level } from './paths.ts';
import { ArchivedSeason, TemplateNotFound } from './refusal.ts';

/**
 * The largest form the editor reads, in bytes: 24 texts of up to 1,000 code points, each written escaped
 * in the body (a letter of two bytes in UTF-8 takes six).
 */
export const TEMPLATE_FORM_MAX_BYTES = 196_608;

/**
 * What a post did: an action done; the question asked before a reset, with the version the reset was
 * posted with (`expected` as the form wrote it), which the question's form carries; or the one before a save, of the
 * secret names its words hold.
 */
export type Outcome =
  | { done: 'save' | 'reset' }
  | { confirm: 'reset'; expected: string }
  | { confirm: 'save'; secrets: SecretWords };

export interface PostInput {
  level: Level;
  key: TemplateKey;
  form: URLSearchParams;
  /** The person who acts, recorded as the words' last writer. */
  personId: string;
  /**
   * The origins an address in the words may lead to: those a button's address is checked against
   * (`TemplateSettings.allowedOrigins`).
   */
  allowedOrigins: readonly string[];
}

/** An instant as `Date.toISOString` writes it, the form `expected` is drawn in. */
const INSTANT = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/;

/** The version a form carries: absent when it was drawn without the level's own words. */
export function expectedOf(form: URLSearchParams): Date | undefined {
  const text = form.get('expected') ?? '';
  if (text === '') return undefined;
  const at = new Date(text);
  if (!INSTANT.test(text) || Number.isNaN(at.getTime())) throw new UnknownAction();
  return at;
}

/**
 * A text of the form in three languages, `<name>.en`, `.ro` and `.es`, each on one line; absent when all
 * three are blank. A blank Romanian or Spanish text is left out, so the English one is sent there.
 */
function translatedOf(form: URLSearchParams, name: string): Translated | undefined {
  const read = (locale: 'en' | 'ro' | 'es'): string => oneLine(form.get(`${name}.${locale}`) ?? '');
  const en = read('en');
  const ro = read('ro');
  const es = read('es');
  if (en.trim() === '' && ro.trim() === '' && es.trim() === '') return undefined;
  return {
    en,
    ...(ro.trim() === '' ? {} : { ro }),
    ...(es.trim() === '' ? {} : { es }),
  };
}

/** The words a save posts, and the field each kept paragraph came from. */
export interface PostedTexts {
  texts: OverrideTexts;
  /** The index of each kept paragraph's fields in the form: a paragraph left empty is dropped. */
  paragraphFields: number[];
}

/**
 * The words of a save as the store takes them. A key whose subject and preview line are shared takes
 * neither; a key without a button takes no label. A paragraph empty in all three languages is dropped.
 */
export function postedTexts(entry: TemplateEntry, form: URLSearchParams): PostedTexts {
  const paragraphs: Translated[] = [];
  const paragraphFields: number[] = [];
  for (let index = 0; index < MOST_PARAGRAPHS; index += 1) {
    const text = translatedOf(form, `paragraphs.${String(index)}`);
    if (text === undefined) continue;
    paragraphs.push(text);
    paragraphFields.push(index);
  }
  const subject = entry.sharedSubject ? undefined : translatedOf(form, 'subject');
  const preheader = entry.sharedSubject ? undefined : translatedOf(form, 'preheader');
  const action = entry.action === 'none' ? undefined : translatedOf(form, 'action');
  return {
    texts: {
      ...(subject === undefined ? {} : { subject }),
      ...(preheader === undefined ? {} : { preheader }),
      heading: translatedOf(form, 'heading') ?? { en: '' },
      paragraphs,
      ...(action === undefined ? {} : { action }),
    },
    paragraphFields,
  };
}

/**
 * The faults of a save's words by the name of the field in the form: `<part>.<locale>` for a text, the
 * paragraph named by the field it came from, and `paragraphs` for the list as a whole. The first fault of
 * a field is kept. An address off `allowedOrigins` is the fault `address` (P1-14.2).
 */
export function faultsOfTexts(
  key: TemplateKey,
  posted: PostedTexts,
  allowedOrigins: readonly string[],
): Map<string, string> {
  const faults = new Map<string, string>();
  for (const error of checkOverride(key, posted.texts, allowedOrigins).errors) {
    let part = error.part;
    const paragraph = /^paragraphs\.([0-9]+)$/.exec(part);
    if (paragraph !== null) {
      const field = posted.paragraphFields[Number(paragraph[1])];
      part = `paragraphs.${String(field ?? 0)}`;
    }
    const name = part === 'paragraphs' ? part : `${part}.${error.locale}`;
    if (!faults.has(name)) faults.set(name, error.code);
  }
  return faults;
}

/** The entity of an audit entry: the key, as the catalogue names it. */
export function entityOf(key: TemplateKey): string {
  return `email_template.${key}`;
}

/** Every text of the words of an email, in every language. */
function textsOf(words: OverrideTexts | undefined): (string | undefined)[] {
  if (words === undefined) return [];
  return [words.subject, words.preheader, words.heading, ...words.paragraphs, words.action].flatMap(
    (text) => [text?.en, text?.ro, text?.es],
  );
}

/** The level's own words as they are stored, when they are the version the form was drawn with; else `stale`. */
async function storedWords(
  client: pg.PoolClient,
  key: TemplateKey,
  season: string | null,
  expected: Date | undefined,
): Promise<Override | undefined> {
  const stored = await readOverrides(client, key, season ?? undefined);
  const own = season === null ? stored.org : stored.season;
  if (own?.updatedAt.getTime() !== expected?.getTime()) throw new EmailError('invalid', 'stale');
  return own;
}

async function save(
  client: pg.PoolClient,
  input: PostInput,
  season: string | null,
): Promise<Outcome> {
  const entry = TEMPLATES[input.key];
  const posted = postedTexts(entry, input.form);
  const faults = faultsOfTexts(input.key, posted, input.allowedOrigins);
  if (faults.size > 0) throw new FieldFaults(faults);
  const expected = expectedOf(input.form);
  if (answerOf(input.form) !== 'yes') {
    const own = await storedWords(client, input.key, season, expected);
    const secret = await secretNames(client, season);
    const known = secretsIn(secret, textsOf(own));
    const names = secretsIn(secret, textsOf(posted.texts)).filter((name) => !known.includes(name));
    if (names.length > 0) return { confirm: 'save', secrets: { names, readers: 'people' } };
  }
  const saved = await saveOverride(client, {
    key: input.key,
    seasonId: season,
    ...posted.texts,
    ...(expected === undefined ? {} : { expected }),
    personId: input.personId,
  });
  await recordChange(client, {
    action: 'email_template.save',
    entity: entityOf(input.key),
    entityId: season ?? undefined,
    fields: [
      ...(saved.subject === undefined ? [] : ['subject']),
      ...(saved.preheader === undefined ? [] : ['preheader']),
      'heading',
      'paragraphs',
      ...(saved.action === undefined ? [] : ['action']),
    ],
  });
  return { done: 'save' };
}

async function reset(
  client: pg.PoolClient,
  input: PostInput,
  season: string | null,
): Promise<Outcome> {
  const expected = expectedOf(input.form);
  // A form drawn without the level's own words has nothing to remove: someone removed them meanwhile.
  if (expected === undefined) throw new EmailError('invalid', 'stale');
  // The version is compared before the question is asked: words saved or removed since the editor read
  // them are refused as stale, and the question is never asked of words the person did not see.
  await storedWords(client, input.key, season, expected);
  if (input.form.get('confirm') !== 'yes') {
    return { confirm: 'reset', expected: expected.toISOString() };
  }
  await resetOverride(client, { key: input.key, seasonId: season, expected });
  await recordChange(client, {
    action: 'email_template.reset',
    entity: entityOf(input.key),
    entityId: season ?? undefined,
  });
  return { done: 'reset' };
}

/**
 * Runs the action a form posts on `key` at `level`, inside the page's transaction. A key whose words the level may not
 * change is answered as one that does not exist, though its email stands in the list; an archived season keeps its words.
 */
export async function performPost(client: pg.PoolClient, input: PostInput): Promise<Outcome> {
  if (!isEditable(input.level, input.key)) throw new TemplateNotFound();
  const of = await seasonOfLevel(client, input.level);
  if (of?.state === 'archived') throw new ArchivedSeason();
  const season = of?.id ?? null;
  switch (input.form.get('action')) {
    case 'save':
      return save(client, input, season);
    case 'reset':
      return reset(client, input, season);
    default:
      throw new UnknownAction();
  }
}
