/**
 * The words of the data lifecycle's pages (docs/slices/P4-02.md): each rule of retention, each group of
 * what the platform holds of a person, each state of an erasure and each refusal, as message keys; the text
 * of the export's README in a language of the platform; and a size in words.
 */
import type { LifecycleErrorCode } from '@platform/db/lifecycle/errors';
import type { RunRule } from '@platform/db/lifecycle/periods';
import type { ErasureState, HoldingGroup } from '@platform/db/lifecycle/subject';
import { isLocale, type Locale, type MessageKey, translate } from '@platform/i18n';

export const RULE_WORDS: Readonly<Record<RunRule, { name: MessageKey; text: MessageKey }>> = {
  unsent_draft: { name: 'lifecycle.rule.unsent_draft', text: 'lifecycle.rule.unsent_draft.text' },
  sensitive_not_taken: {
    name: 'lifecycle.rule.sensitive_not_taken',
    text: 'lifecycle.rule.sensitive_not_taken.text',
  },
  sensitive_participant: {
    name: 'lifecycle.rule.sensitive_participant',
    text: 'lifecycle.rule.sensitive_participant.text',
  },
  export_file: { name: 'lifecycle.rule.export_file', text: 'lifecycle.rule.export_file.text' },
  erasure: { name: 'lifecycle.rule.erasure', text: 'lifecycle.rule.erasure.text' },
};

export const GROUP_WORDS: Readonly<Record<HoldingGroup, MessageKey>> = {
  person: 'lifecycle.group.person',
  contact: 'lifecycle.group.contact',
  applications: 'lifecycle.group.applications',
  sensitive: 'lifecycle.group.sensitive',
  teams: 'lifecycle.group.teams',
  portal: 'lifecycle.group.portal',
  surveys: 'lifecycle.group.surveys',
  notices: 'lifecycle.group.notices',
  chat: 'lifecycle.group.chat',
  mail: 'lifecycle.group.mail',
  messages: 'lifecycle.group.messages',
  exports: 'lifecycle.group.exports',
  roles: 'lifecycle.group.roles',
  requests: 'lifecycle.group.requests',
};

/** Why a group stays after an erasure (choice 3). */
export const KEPT_WORDS: Partial<Readonly<Record<HoldingGroup, MessageKey>>> = {
  person: 'lifecycle.kept.person',
  roles: 'lifecycle.kept.roles',
  requests: 'lifecycle.kept.requests',
};

export const ERASURE_WORDS: Readonly<Record<ErasureState, MessageKey>> = {
  scheduled: 'lifecycle.erasure.scheduled',
  done: 'lifecycle.erasure.done',
};

export const ERASURE_TONE: Readonly<Record<ErasureState, 'warn' | 'ok'>> = {
  scheduled: 'warn',
  done: 'ok',
};

export const LIFECYCLE_REFUSALS: Readonly<Record<LifecycleErrorCode, MessageKey>> = {
  invalid: 'lifecycle.error.invalid',
  not_found: 'lifecycle.error.not_found',
  own: 'lifecycle.error.own',
  exists: 'lifecycle.error.exists',
  erased: 'lifecycle.error.erased',
  mismatch: 'lifecycle.error.mismatch',
  too_large: 'lifecycle.error.too_large',
  bounds: 'lifecycle.error.bounds',
  unconfirmed: 'lifecycle.error.unconfirmed',
};

export const LIFECYCLE_STATUS: Readonly<Record<LifecycleErrorCode, 400 | 404 | 409 | 413>> = {
  invalid: 400,
  not_found: 404,
  own: 409,
  exists: 409,
  erased: 409,
  mismatch: 409,
  too_large: 413,
  bounds: 400,
  unconfirmed: 400,
};

/** The text of the export's `README.txt` in the person's language: what the file holds, and for how long. */
export function readmeText(locale: string, organisation: string): string {
  const language: Locale = isLocale(locale) ? locale : 'en';
  return [
    translate(language, 'lifecycle.readme.title', { organisation }),
    translate(language, 'lifecycle.readme.data'),
    translate(language, 'lifecycle.readme.files'),
    translate(language, 'lifecycle.readme.sealed'),
    '',
  ].join('\n\n');
}

/** A size as kilobytes or megabytes, rounded to one decimal, in the units the reader's language writes. */
export function sizeText(bytes: number, locale: Locale): string {
  const mega = bytes >= 1_048_576;
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: mega ? 'megabyte' : 'kilobyte',
    maximumFractionDigits: 1,
  }).format(mega ? bytes / 1_048_576 : Math.max(bytes / 1024, 0.1));
}
