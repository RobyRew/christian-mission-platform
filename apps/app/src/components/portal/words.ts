/**
 * The words and the addresses of the portal's pages (docs/slices/P2-02.md): the message of each next step of
 * the dashboard, of each date of a season, of each kind and state of a request, and of each refusal.
 */
import type { DashboardDate, NextStep } from '@platform/apply/portal/dashboard';
import type { PortalErrorCode } from '@platform/apply/portal/errors';
import type { RequestKind, RequestState } from '@platform/apply/portal/requests';
import type { MessageKey } from '@platform/i18n';

export const ACCOUNT_PATH = '/account';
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
export function dayText(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );
}

/** An instant as the reader's language writes a date and a time, in `timeZone`. */
export function momentText(iso: string, locale: string, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(iso));
}

/**
 * The start of a season in its own zone, with that zone named: `home.countdown.startsZone`, the line the
 * public site's countdown writes.
 */
export function startText(
  iso: string,
  timeZone: string,
  locale: string,
  write: (date: string, time: string, zone: string) => string,
): string {
  const at = new Date(iso);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone }).format(at);
  const time = new Intl.DateTimeFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  }).format(at);
  const zone =
    new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: 'shortOffset' })
      .formatToParts(at)
      .find((part) => part.type === 'timeZoneName')?.value ?? timeZone;
  return write(date, time, zone);
}
