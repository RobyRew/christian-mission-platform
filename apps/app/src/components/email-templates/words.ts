/**
 * The words the automatic emails are drawn with for what the catalogue names by code (docs/slices/P1-14.md,
 * decision 26): a key, a part of its words, a hole, a level, a fault. Each comes from the messages
 * `templates.editor.*` of packages/i18n; the sample values of a letter are invented.
 */
import type { TemplateKey } from '@platform/email/templates/catalogue';
import type { MissingText } from '@platform/email/templates/store';
import { type Locale, LOCALES, type MessageKey, plural, type Translate } from '@platform/i18n';

import { isMessageKey, languageInText } from '../staff/words.ts';

/** Which level's words a key's emails use now. */
export type LevelName = 'default' | 'organisation' | 'season';

/** The name of an email. */
export function keyName(t: Translate, key: TemplateKey): string {
  const name = `templates.editor.key.${key}.name`;
  return isMessageKey(name) ? t(name) : key;
}

/**
 * Whose words an email uses, in one word of its row: fixed, the standard ones, or somebody's own. In a season's list
 * an email that has none of its own uses the organisation's, whichever those are.
 */
export function wordsOf(
  t: Translate,
  row: { editable: boolean; applies: LevelName },
  ofSeason: boolean,
): string {
  const whose: MessageKey = !row.editable
    ? 'templates.editor.level.fixed'
    : ofSeason
      ? row.applies === 'season'
        ? 'templates.editor.level.season'
        : 'templates.editor.level.organisation'
      : row.applies === 'default'
        ? 'templates.editor.level.default'
        : 'templates.editor.level.yours';
  return t(whose);
}

/** The most parts a row names; more of them are counted. */
const NAMED = 2;

/** What each language lacks, a line each: "Missing in Romanian: Paragraph 2", "Missing in Spanish: 4 texts". */
export function missingLines(
  t: Translate,
  locale: Locale,
  missing: readonly MissingText[],
): string[] {
  return LOCALES.flatMap((language) => {
    const parts = missing.filter((each) => each.locale === language).map(({ part }) => part);
    if (parts.length === 0) return [];
    return t('templates.editor.missing', {
      language: languageInText(locale, language),
      what:
        parts.length > NAMED
          ? t(plural(locale, 'templates.editor.missing.texts', parts.length), {
              count: String(parts.length),
            })
          : new Intl.ListFormat(locale, { type: 'unit' }).format(
              parts.map((part) => partName(t, part)),
            ),
    });
  });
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

/** What a hole stands for, on the chip that puts it in. */
export function holeName(t: Translate, hole: string): string {
  const key = `templates.editor.put.${hole}`;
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

/** The line of `?done=<action>`, or nothing for an action that is none of these. */
export function doneLine(t: Translate, done: string | null, ofSeason: boolean): string | undefined {
  if (done === 'save') return t('templates.editor.done.save');
  if (done !== 'reset') return undefined;
  return t(ofSeason ? 'templates.editor.done.reset.season' : 'templates.editor.done.reset');
}

/**
 * The invented names of a letter, by hole: they are not translated. The season's name is the season's own, or the one
 * in the frame at the organisation's level; the organisation's is the deployment's.
 */
export const SAMPLE_NAMES: Readonly<Record<string, string>> = {
  givenName: 'Sam',
  applicantName: 'Sam Example',
  guardianName: 'Robin Example',
  personName: 'Robin Example',
  inviter: 'Robin',
  team: 'Riverside',
};

/** What the season is called while there is none. */
export function sampleSeason(t: Translate): string {
  return t('templates.editor.sample.season');
}
