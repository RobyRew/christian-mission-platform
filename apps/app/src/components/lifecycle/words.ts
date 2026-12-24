/**
 * The words of the data lifecycle's pages (docs/slices/P4-02.md): each rule of retention, each group of
 * what the platform holds of a person, each state of an erasure and each refusal, as message keys; the text
 * of the export's README in a language of the platform; and a size in words.
 */
import type { LifecycleErrorCode } from '@platform/db/lifecycle/errors';
import type { RunRule } from '@platform/db/lifecycle/periods';
import type { SeasonErasureState } from '@platform/db/lifecycle/season';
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
  sync_write: { name: 'lifecycle.rule.sync_write', text: 'lifecycle.rule.sync_write.text' },
  unjoined_capture: {
    name: 'lifecycle.rule.unjoined_capture',
    text: 'lifecycle.rule.unjoined_capture.text',
  },
  season_erasure: {
    name: 'lifecycle.rule.season_erasure',
    text: 'lifecycle.rule.season_erasure.text',
  },
  // The removal of invitations that ended without becoming a role (0063), a run of its own since the
  // hardening review H1: without its words `/admin/lifecycle` read RULE_WORDS[run.rule] as undefined.
  role_invitation: {
    name: 'lifecycle.rule.role_invitation',
    text: 'lifecycle.rule.role_invitation.text',
  },
  applicant_code: {
    name: 'lifecycle.rule.applicant_code',
    text: 'lifecycle.rule.applicant_code.text',
  },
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
  early: 'lifecycle.error.early',
  no_export: 'lifecycle.error.no_export',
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
  early: 409,
  no_export: 409,
};

/**
 * What stays after a season's deletion (docs/slices/P4-06.md, choice 3), each with why, in the order the page
 * lists them.
 */
export const SEASON_KEPT: readonly { name: MessageKey; text: MessageKey }[] = [
  { name: 'lifecycle.season.kept.people', text: 'lifecycle.season.kept.people.text' },
  { name: 'lifecycle.group.roles', text: 'lifecycle.season.kept.roles.text' },
  { name: 'lifecycle.season.kept.money', text: 'lifecycle.season.kept.money.text' },
  { name: 'lifecycle.season.kept.audit', text: 'lifecycle.season.kept.audit.text' },
  { name: 'lifecycle.season.kept.content', text: 'lifecycle.season.kept.content.text' },
];

/** The state of a season's deletion as the pages name it, with its tone. */
export const SEASON_ERASURE_WORDS: Readonly<Record<SeasonErasureState, MessageKey>> = {
  scheduled: 'lifecycle.erasure.scheduled',
  done: 'lifecycle.season.deleted',
};

/** The sentence of a refusal on a season's deletion page: the season's words where a person's would mislead. */
export function seasonRefusal(code: LifecycleErrorCode): MessageKey {
  switch (code) {
    case 'exists':
      return 'lifecycle.season.error.exists';
    case 'erased':
      return 'lifecycle.season.error.erased';
    case 'not_found':
      return 'lifecycle.season.error.not_found';
    case 'unconfirmed':
      return 'lifecycle.season.error.unconfirmed';
    default:
      return LIFECYCLE_REFUSALS[code];
  }
}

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

/**
 * The text of a season export's `README.txt` in the language of the person who made it (docs/slices/P4-06.md):
 * what the file holds, and that it is kept seven days.
 */
export function seasonReadmeText(locale: string, organisation: string): string {
  const language: Locale = isLocale(locale) ? locale : 'en';
  return [
    translate(language, 'lifecycle.season.readme.title', { organisation }),
    translate(language, 'lifecycle.season.readme.data'),
    translate(language, 'lifecycle.season.readme.files'),
    translate(language, 'lifecycle.season.readme.sealed'),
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
