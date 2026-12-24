/**
 * The words of the thanks and the past seasons (docs/slices/P4-01.md): what has closed, the sentence of a
 * refusal and the line after an action, each a message key of `@platform/i18n`, and the dates of a season.
 */
import type { Closed } from '@platform/season/thanks/past';
import type { ThanksErrorCode } from '@platform/season/thanks/errors';
import type { Locale, MessageKey, Translate } from '@platform/i18n';

import { dayText } from '../portal/words.ts';

/** What has closed, one line each. */
export const CLOSED_WORDS: Readonly<Record<Closed, MessageKey>> = {
  applying: 'thanks.closed.applying',
  travel: 'thanks.closed.travel',
  checklists: 'thanks.closed.checklists',
  teams: 'thanks.closed.teams',
  announcements: 'thanks.closed.announcements',
};

/** The sentence of each refusal; `form` is a post the page did not read, `failed` anything else. */
const REFUSALS: Readonly<Record<ThanksErrorCode | 'form' | 'failed', MessageKey>> = {
  not_found: 'season.refused.missing',
  invalid: 'thanks.refused.invalid',
  stale: 'thanks.refused.stale',
  archived: 'thanks.refused.archived',
  form: 'thanks.refused.form',
  failed: 'error.server.text',
};

export function refusalText(t: Translate, code: ThanksErrorCode | 'form' | 'failed'): string {
  return t(REFUSALS[code]);
}

/** The line after each action, by the value of `?done=`. */
const DONE: Readonly<Record<string, MessageKey>> = {
  save: 'thanks.done.save',
  remove: 'thanks.done.remove',
};

export function doneText(t: Translate, value: string | null): string | undefined {
  if (value === null || !Object.hasOwn(DONE, value)) return undefined;
  const key = DONE[value];
  return key === undefined ? undefined : t(key);
}

/** The fields at fault, by their names in the form (`title.en`), as one line of words. */
export function fieldsText(t: Translate, fields: readonly string[]): string {
  return fields
    .map((field) => {
      const [name, language] = field.split('.');
      const label = name === 'title' ? t('announcement.field.title') : t('announcement.field.body');
      return language === undefined ? label : `${label} (${language})`;
    })
    .join(', ');
}

/** A season's first and last day as one line, or what it has of them; null with neither. */
export function periodText(
  t: Translate,
  startsOn: string | null,
  endsOn: string | null,
  locale: Locale,
): string | null {
  if (startsOn !== null && endsOn !== null) {
    return t('thanks.period', { start: dayText(startsOn, locale), end: dayText(endsOn, locale) });
  }
  const day = startsOn ?? endsOn;
  return day === null ? null : dayText(day, locale);
}
