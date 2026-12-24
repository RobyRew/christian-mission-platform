/**
 * The words and the addresses of the portal's pages (docs/slices/P2-02.md): the message of each next step of
 * the dashboard, of each date of a season, of each kind and state of a request, and of each refusal.
 */
import type { DashboardDate, DashboardSeason, NextStep } from '@platform/apply/portal/dashboard';
import type { PortalErrorCode } from '@platform/apply/portal/errors';
import type { RequestKind, RequestState } from '@platform/apply/portal/requests';
import { siteDateLocale } from '@platform/content/dates';
import type { Locale, MessageKey } from '@platform/i18n';

export const ACCOUNT_PATH = '/account';
/** The place of the languages on the account's page. */
export const LANGUAGE_ANCHOR = 'language';
export const SESSIONS_PATH = '/account/sessions';
export const DATA_PATH = '/account/data';
export const REQUESTS_PATH = '/admin/requests';

/**
 * The heading and the sentence of each next step of the dashboard. The sentences are those the application's
 * own page writes under its status; a draft of a season that no longer takes applications has its own.
 */
export const NEXT_STEP: Readonly<Record<NextStep, { title: MessageKey; text: MessageKey }>> = {
  send: { title: 'portal.next.send', text: 'applicationPage.next.draft' },
  closed: { title: 'portal.next.closed', text: 'portal.next.closed.text' },
  sent: { title: 'portal.next.sent', text: 'applicationPage.next.submitted' },
  review: { title: 'portal.next.review', text: 'applicationPage.next.in_review' },
  accepted: { title: 'portal.next.accepted', text: 'applicationPage.next.accepted' },
  waitlisted: { title: 'portal.next.waitlisted', text: 'applicationPage.next.waitlisted' },
  declined: { title: 'portal.next.declined', text: 'applicationPage.next.declined' },
  withdrawn: { title: 'portal.next.withdrawn', text: 'applicationPage.next.withdrawn' },
};

/** The tone of the status's badge on the dashboard, by the next step. */
export const NEXT_TONE: Readonly<Record<NextStep, 'neutral' | 'ok' | 'warn' | 'danger' | 'info'>> =
  {
    send: 'warn',
    closed: 'neutral',
    sent: 'info',
    review: 'info',
    accepted: 'ok',
    waitlisted: 'warn',
    declined: 'neutral',
    withdrawn: 'neutral',
  };

/** The name of each date of a season, as the public site's mission page names it. */
export const DATE_WORDS: Readonly<Record<DashboardDate, MessageKey>> = {
  registrationCloses: 'mission.date.registrationCloses',
  trainingDay: 'mission.date.trainingDay',
  start: 'mission.date.start',
  end: 'mission.date.end',
  evaluationDay: 'mission.date.evaluationDay',
};

export const KIND_WORDS: Readonly<Record<RequestKind, { name: MessageKey; text: MessageKey }>> = {
  export: { name: 'portal.data.kind.export', text: 'portal.data.kind.export.text' },
  erasure: { name: 'portal.data.kind.erasure', text: 'portal.data.kind.erasure.text' },
};

export const STATE_WORDS: Readonly<Record<RequestState, MessageKey>> = {
  open: 'portal.data.state.open',
  done: 'portal.data.state.done',
  withdrawn: 'portal.data.state.withdrawn',
};

export const STATE_TONE: Readonly<Record<RequestState, 'neutral' | 'ok' | 'warn'>> = {
  open: 'warn',
  done: 'ok',
  withdrawn: 'neutral',
};

/** The sentence of each refusal of a request, on the person's page and on the staff page. */
export const REFUSAL_WORDS: Readonly<Record<PortalErrorCode, MessageKey>> = {
  invalid: 'portal.data.error.invalid',
  not_found: 'portal.data.error.not_found',
  exists: 'portal.data.error.exists',
  closed: 'portal.data.error.closed',
  own: 'portal.data.error.own',
  no_person: 'portal.data.noPerson',
};

/** The status a refusal answers with. */
export const REFUSAL_STATUS: Readonly<Record<PortalErrorCode, 400 | 404 | 409>> = {
  invalid: 400,
  not_found: 404,
  exists: 409,
  closed: 409,
  own: 409,
  no_person: 409,
};

/** A day `YYYY-MM-DD` as the reader's language writes a date, read as a day of no zone. */
export function dayText(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** A day `YYYY-MM-DD` without its year, where the season's name or the page says which: "2 August". */
export function shortDay(day: string, locale: Locale, month: 'long' | 'short' = 'long'): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month,
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** The day of an instant in `timeZone`, written as `shortDay` writes one. */
export function instantDay(iso: string, timeZone: string, locale: Locale): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'long',
    timeZone,
  }).format(new Date(iso));
}

/** The hour a season starts, in the season's own zone. */
export function startHour(iso: string, timeZone: string, locale: Locale): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(new Date(iso));
}

/**
 * The dates of a season's card: the day applications close is for whoever still has a draft, and says nothing to a
 * person whose application is sent.
 */
export function cardDates(
  season: Pick<DashboardSeason, 'dates' | 'next'>,
): DashboardSeason['dates'] {
  return season.next === 'send'
    ? season.dates
    : season.dates.filter((date) => date.date !== 'registrationCloses');
}
