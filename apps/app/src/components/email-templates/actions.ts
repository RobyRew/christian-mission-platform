/**
 * What the template editor does (docs/slices/P1-14.md, decisions 6, 8 and 26), inside the page's
 * transaction under `seasons.manage`: `save` writes the level's own words of a key, `reset` deletes them so
 * that the level below applies. A save is checked against the key's parts and holes before it is written
 * (`checkOverride`), and each fault is named by its field (`<part>.<locale>`, or `paragraphs` for the list
 * as a whole); a reset is asked first. Each save and each reset writes one audit entry that names the key
 * and the season and holds no text (`recordChange`): the action `email_template.save` or
 * `email_template.reset`, the entity `email_template.<key>`, the season's id as the entity's id (none at the
 * organisation's level) and, for a save, the parts that hold words.
 *
 * The version the editor read travels as `expected`, the time the level's words were saved; a form drawn
 * without them carries none, and a save then refuses to write over words saved meanwhile.
 */
import { EmailError } from '@platform/email/errors';
import {
  TEMPLATES,
  type TemplateEntry,
  type TemplateKey,
} from '@platform/email/templates/catalogue';
import {
  checkOverride,
  type OverrideTexts,
  resetOverride,
  saveOverride,
} from '@platform/email/templates/store';
import { recordChange } from '@platform/db/records';
import type { Translated } from '@platform/forms/definition';
import type pg from 'pg';

import { FieldFaults, oneLine, UnknownAction } from '../staff/form.ts';

import { MOST_PARAGRAPHS, seasonOfLevel } from './load.ts';
import type { Level } from './paths.ts';

/**
 * The largest form the editor reads, in bytes: 24 texts of up to 1,000 code points, each written escaped
 * in the body (a letter of two bytes in UTF-8 takes six).
 */
export const TEMPLATE_FORM_MAX_BYTES = 196_608;

/** What a post did: an action done, or the question asked before a reset. */
export type Outcome = { done: 'save' | 'reset' } | { confirm: 'reset' };

export interface PostInput {
  level: Level;
  key: TemplateKey;
  form: URLSearchParams;
  /** The person who acts, recorded as the words' last writer. */
  personId: string;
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
 * a field is kept.
 */
export function faultsOfTexts(key: TemplateKey, posted: PostedTexts): Map<string, string> {
  const faults = new Map<string, string>();
  for (const error of checkOverride(key, posted.texts).errors) {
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
function entityOf(key: TemplateKey): string {
  return `email_template.${key}`;
}

async function save(
  client: pg.PoolClient,
  input: PostInput,
  season: string | null,
): Promise<Outcome> {
  const entry = TEMPLATES[input.key];
  const posted = postedTexts(entry, input.form);
  const faults = faultsOfTexts(input.key, posted);
  if (faults.size > 0) throw new FieldFaults(faults);
  const expected = expectedOf(input.form);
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
  if (input.form.get('confirm') !== 'yes') return { confirm: 'reset' };
  await resetOverride(client, { key: input.key, seasonId: season, expected });
  await recordChange(client, {
    action: 'email_template.reset',
    entity: entityOf(input.key),
    entityId: season ?? undefined,
  });
  return { done: 'reset' };
}

/** Runs the action a form posts on `key` at `level`, inside the page's transaction. */
export async function performPost(client: pg.PoolClient, input: PostInput): Promise<Outcome> {
  const season = (await seasonOfLevel(client, input.level))?.id ?? null;
  switch (input.form.get('action')) {
    case 'save':
      return save(client, input, season);
    case 'reset':
      return reset(client, input, season);
    default:
      throw new UnknownAction();
  }
}
