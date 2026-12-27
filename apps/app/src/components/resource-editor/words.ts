/**
 * The words the administration of the resources draws for what the store names by code (docs/slices/
 * P1-08.md, rulings 18, 21 and 25): a field at fault and its control. Each comes from the messages `resources.admin.*`.
 */
import type { Translate } from '@platform/i18n';

import { isMessageKey, languageLabel, LANGUAGES } from '../staff/words.ts';

/** The name of a field at fault: `Title (Romanian)` for a language of a text. */
export function fieldName(t: Translate, name: string): string {
  const [field = name, language] = name.split('.');
  const key = `resources.admin.field.${field}`;
  const label = isMessageKey(key) ? t(key) : t('resources.admin.field.form');
  const locale = LANGUAGES.find((candidate) => candidate === language);
  return locale === undefined ? label : `${label} (${languageLabel(t, 'resources.admin', locale)})`;
}

/** The routes whose refusals come back to a material's page as `?error=<route>.<code>`: the two uploads. */
export const ERROR_SOURCES: ReadonlySet<string> = new Set(['upload', 'audio']);

/** The id of the control of a field of the texts form; the English text for a text as a whole. */
export function textFieldId(name: string): string | undefined {
  if (name === 'kind') return 'resource-kind';
  const [field, language = 'en'] = name.split('.');
  return field === 'title' || field === 'description' ? `resource-${field}-${language}` : undefined;
}
