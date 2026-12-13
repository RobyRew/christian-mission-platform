/**
 * The words the template editor draws for what the catalogue names by code (docs/slices/P1-14.md,
 * decision 26): a key, a part of its words, a hole, a level, a fault. Each comes from the messages
 * `templates.editor.*` of packages/i18n; the sample values of the preview are invented.
 */
import type { TemplateKey } from '@platform/email/templates/catalogue';
import type { Locale, MessageKey, Translate } from '@platform/i18n';

import { isMessageKey } from '../staff/words.ts';

/** Which level's words a key's emails use now. */
export type LevelName = 'default' | 'organisation' | 'season';

/** The name of an editable key. */
export function keyName(t: Translate, key: TemplateKey): string {
  const name = `templates.editor.key.${key}.name`;
  return isMessageKey(name) ? t(name) : key;
}

/** What an editable key is for, in one sentence; nothing for a key the messages do not describe. */
export function keyPurpose(t: Translate, key: TemplateKey): string | undefined {
  const purpose = `templates.editor.key.${key}.purpose`;
  return isMessageKey(purpose) ? t(purpose) : undefined;
}

const LEVEL_NAMES: Readonly<Record<LevelName, MessageKey>> = {
  default: 'templates.editor.level.default',
  organisation: 'templates.editor.level.organisation',
  season: 'templates.editor.level.season',
};

export function levelName(t: Translate, level: LevelName): string {
  return t(LEVEL_NAMES[level]);
}

/** The name of a language, as the editor labels its fields. */
export function languageName(t: Translate, locale: Locale): string {
  return t(`templates.editor.language.${locale}`);
}

/**
 * The name of a part as the store names it (store.ts of packages/email): `subject`, `preheader`,
 * `heading`, `action`, `paragraphs` (the list) and `paragraphs.<index>` counted from 0.
 */
export function partName(t: Translate, part: string): string {
  const paragraph = /^paragraphs\.([0-9])$/.exec(part);
  if (paragraph !== null) {
    return t('templates.editor.part.paragraph', { number: String(Number(paragraph[1]) + 1) });
  }
  const key = `templates.editor.part.${part}`;
  return isMessageKey(key) ? t(key) : part;
}

/** What a hole stands for. */
export function holeText(t: Translate, hole: string): string {
  const key = `templates.editor.hole.${hole}`;
  return isMessageKey(key) ? t(key) : hole;
}

/**
 * The sentence of a fault beside a field. A list of paragraphs that is too long is the email laid out past
 * its budget, or more than eight paragraphs: `too_large`.
 */
export function faultText(t: Translate, field: string, code: string): string {
  const named = field === 'paragraphs' && code === 'too_long' ? 'too_large' : code;
  const key = `templates.editor.fault.${named}`;
  return isMessageKey(key) ? t(key) : t('templates.editor.fault.invalid');
}

/** The line of `?done=<action>`, or nothing for an action the messages do not name. */
export function doneLine(t: Translate, done: string | null): string | undefined {
  if (done === null) return undefined;
  const key = `templates.editor.done.${done}`;
  return isMessageKey(key) ? t(key) : undefined;
}

/**
 * The invented values of the preview, by hole: names are not translated. The season's name is the
 * season's own at a season's level, and a sample's at the organisation's (`sampleSeason`); the
 * organisation's is the deployment's.
 */
export const SAMPLE_NAMES: Readonly<Record<string, string>> = {
  givenName: 'Sam',
  applicantName: 'Sam Example',
  guardianName: 'Robin Example',
};

/** The sample season's name in `locale`. */
export function sampleSeason(t: Translate): string {
  return t('templates.editor.sample.season');
}
