/**
 * The words of the data lifecycle's pages (docs/slices/P4-02.md): each rule of retention, each group of
 * what the platform holds of a person, each state of an erasure and each refusal, as message keys; the text
 * of the export's README in a language of the platform; and a size in words.
 */
import type { RequestWork } from '@platform/apply/portal/errors';
import type { RequestKind, RequestState } from '@platform/apply/portal/requests';
import type { LifecycleErrorCode } from '@platform/db/lifecycle/errors';
import type { RunRule } from '@platform/db/lifecycle/periods';
import type { SeasonErasureState } from '@platform/db/lifecycle/season';
import type { ErasureState, HoldingGroup } from '@platform/db/lifecycle/subject';
import {
  isLocale,
  type Locale,
  type MessageKey,
  plural,
  type Translate,
  translate,
} from '@platform/i18n';

import { dayOf } from '../audit/words.ts';
import { dayText, shortDay } from '../portal/words.ts';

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

/** What a person asked for, told to staff: the portal's own words of a kind are the person's ("my data"). */
export const ASKED_WORDS: Readonly<Record<RequestKind, MessageKey>> = {
  export: 'requests.asked.export',
  erasure: 'requests.asked.erasure',
  correction: 'requests.asked.correction',
};

/** What is still to do of a request before it can be marked done (docs/slices/P1-22.md, repair 5). */
export const WORK_WORDS: Readonly<Record<RequestWork, MessageKey>> = {
  copy: 'requests.work.copy',
  erase: 'requests.work.erase',
  erasing: 'requests.work.erasing',
};

/**
 * How far an open request is: what is still to do, or that it was done and only waits to be marked so. The data of a
 * person erased since they asked for a copy is erased, and no copy is ready.
 */
export function standsText(
  t: Translate,
  request: { kind: RequestKind; work: RequestWork | null; erased: boolean },
): string {
  if (request.work !== null) return t(WORK_WORDS[request.work]);
  if (request.kind === 'correction' && !request.erased) return t('requests.ready.correction');
  return t(
    request.kind === 'erasure' || request.erased
      ? 'requests.ready.erasure'
      : 'requests.ready.export',
  );
}

/**
 * What was asked and when, and for a closed request who closed it and when. The days are the organisation's. An open
 * one is weeks old at the most, so its day is written without the year.
 */
export function askedText(
  t: Translate,
  locale: Locale,
  request: {
    kind: RequestKind;
    state: RequestState;
    createdAt: string;
    closedAt: string | null;
    closedByName: string | null;
  },
): string {
  const day = dayOf(new Date(request.createdAt));
  const asked = t(ASKED_WORDS[request.kind], {
    date: request.state === 'open' ? shortDay(day, locale) : dayText(day, locale),
  });
  if (request.state === 'open' || request.closedAt === null || request.closedByName === null) {
    return asked;
  }
  const date = dayText(dayOf(new Date(request.closedAt)), locale);
  return request.state === 'withdrawn'
    ? `${asked} ${t('requests.withdrawn', { date })}`
    : `${asked} ${t('requests.closedBy', { name: request.closedByName, date })}`;
}

/** How many days lie from the day `from` to the day `to`, both `YYYY-MM-DD`. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** When an open request is due, in words, and whether the day is over. */
export function dueText(
  t: Translate,
  locale: Locale,
  dueAt: string,
  now: Date,
): { text: string; late: boolean } {
  const day = dayOf(new Date(dueAt));
  const left = daysBetween(dayOf(now), day);
  const days = new Intl.NumberFormat(locale).format(Math.abs(left));
  if (left < 0) return { text: t(plural(locale, 'data.late', -left), { days }), late: true };
  if (left === 0) return { text: t('data.dueToday'), late: false };
  return {
    text: t(plural(locale, 'data.due', left), { date: shortDay(day, locale), days }),
    late: false,
  };
}

/** The sentence of a refusal to mark a request done: it stays open, and what is still to do. */
export function undoneText(t: Translate, work: RequestWork): string {
  return `${t('requests.undone')} ${t(WORK_WORDS[work])}`;
}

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
    // The same line for everybody: it does not say whether something was left out (docs/slices/P1-24.md, section 2).
    translate(language, 'lifecycle.readme.team'),
    translate(language, 'lifecycle.readme.sealed'),
    translate(language, 'lifecycle.readme.notes'),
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
