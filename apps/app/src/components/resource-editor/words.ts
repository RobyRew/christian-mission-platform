/**
 * The words the administration of the resources draws for what the store names by code (docs/slices/
 * P1-08.md, rulings 18, 21 and 25): a field at fault, a season with its mark while it is a draft. Each comes
 * from the messages `resources.admin.*`.
 */
import type { SeasonState } from '@platform/core/season/states';
import type { Locale, Translate } from '@platform/i18n';
import type { Resource } from '@platform/resources/store';

import { isMessageKey, languageLabel, LANGUAGES, textIn } from '../staff/words.ts';

/** A season's name as a filter's option says it: a draft's with the mark that it is not shown yet. */
export function seasonOption(
  t: Translate,
  locale: Locale,
  season: { name: Resource['title']; state: SeasonState },
): string {
  const name = textIn(season.name, locale);
  return season.state === 'draft' ? `${name} (${t('resources.admin.season.draft')})` : name;
}

/** The name of a field at fault: `Title (Romanian)` for a language of a text. */
export function fieldName(t: Translate, name: string): string {
  const [field = name, language] = name.split('.');
  const key = `resources.admin.field.${field}`;
  const label = isMessageKey(key) ? t(key) : t('resources.admin.field.form');
  const locale = LANGUAGES.find((candidate) => candidate === language);
  return locale === undefined ? label : `${label} (${languageLabel(t, 'resources.admin', locale)})`;
}

/** The routes whose refusals come back to a resource's page as `?error=<route>.<code>`: the upload. */
export const ERROR_SOURCES: ReadonlySet<string> = new Set(['upload']);

/** The id of the control of a field of the texts form; the English text for a text as a whole. */
export function textFieldId(name: string): string | undefined {
  if (name === 'kind') return 'resource-kind';
  const [field, language = 'en'] = name.split('.');
  return field === 'title' || field === 'description' ? `resource-${field}-${language}` : undefined;
}
