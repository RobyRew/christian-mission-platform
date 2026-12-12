/**
 * The words of the review and of the status page that depend on what an application holds
 * (docs/slices/P1-12.md, part 3, rulings 45 to 47): the sentence of a refusal, what happens next in each
 * status, and the state of the guardian's part.
 */
import type { ApplicationStatus, GuardianLimit, OwnView } from '@platform/apply/application';
import type { StepKey } from '@platform/apply/steps';
import type { MessageKey, Translate } from '@platform/i18n';

import type { OwnRefusal } from '../apply/contract.ts';

import type { DrawnAgain, RefusalCause } from './actions.ts';

/** The sentence of each refusal of an action on the whole application. */
const REFUSED: Readonly<Record<OwnRefusal['code'], MessageKey>> = {
  token: 'applicationPage.refused.token',
  fast: 'applicationPage.refused.fast',
  old: 'applicationPage.refused.old',
  limit: 'applicationPage.refused.limit',
  incomplete: 'applicationPage.refused.incomplete',
  'form-changed': 'applicationPage.refused.formChanged',
  closed: 'applicationPage.refused.closed',
  stale: 'applicationPage.refused.stale',
  'not-editable': 'applicationPage.refused.notEditable',
  failed: 'applicationPage.refused.failed',
};

/** The sentence of a refusal whose code does not say what it is of. */
const REFUSED_FOR: Readonly<Record<RefusalCause, MessageKey>> = {
  held: 'applicationPage.refused.held',
  guardian: 'applicationPage.refused.asked',
};

/** The sentence a view is drawn again with, or `undefined` when its post was not refused. */
export function refusedText(drawn: DrawnAgain | undefined): MessageKey | undefined {
  if (drawn?.refusal === undefined) return undefined;
  return drawn.cause === undefined ? REFUSED[drawn.refusal.code] : REFUSED_FOR[drawn.cause];
}

/** The status in words (`apply.status.*`, part 1). */
export const STATUS: Readonly<Record<ApplicationStatus, MessageKey>> = {
  draft: 'apply.status.draft',
  submitted: 'apply.status.submitted',
  in_review: 'apply.status.in_review',
  accepted: 'apply.status.accepted',
  waitlisted: 'apply.status.waitlisted',
  declined: 'apply.status.declined',
  withdrawn: 'apply.status.withdrawn',
};

/** What happens next, under each status. */
export const NEXT: Readonly<Record<ApplicationStatus, MessageKey>> = {
  draft: 'applicationPage.next.draft',
  submitted: 'applicationPage.next.submitted',
  in_review: 'applicationPage.next.in_review',
  accepted: 'applicationPage.next.accepted',
  waitlisted: 'applicationPage.next.waitlisted',
  declined: 'applicationPage.next.declined',
  withdrawn: 'applicationPage.next.withdrawn',
};

/**
 * The state of the guardian's part of a minor's application (ruling 47):
 *
 * - `not-asked`: the application is not sent, and nobody has been asked.
 * - `details`: the application is sent and the guardian's details are missing or not whole, which a save
 *   that makes the applicant a minor leaves behind.
 * - `no-email`: sent, and no request was made: the details hold no email address, or the request was
 *   refused when the application was sent. `OwnView` does not tell the two apart, so the words say both.
 * - `waiting`, `asked`: a request stands, its email still to go out or handed to a mail server.
 * - `undelivered`, `unsent`: the email was refused or came back, or was never queued.
 * - `expired`: the link of the latest request can no longer be used, and no answer came.
 * - `given`, `declined`: the consent as it stands.
 */
export type GuardianState =
  | 'not-asked'
  | 'details'
  | 'no-email'
  | 'waiting'
  | 'asked'
  | 'undelivered'
  | 'unsent'
  | 'expired'
  | 'given'
  | 'declined';

/** The state of the guardian's part at `now` (milliseconds), or `undefined` for an adult's application. */
export function guardianState(own: OwnView, now: number = Date.now()): GuardianState | undefined {
  if (!own.minor) return undefined;
  if (own.guardian.consentGiven) return 'given';
  if (own.status === 'draft') return 'not-asked';
  if (own.guardian.refused) return 'declined';
  const { request } = own.guardian;
  if (own.parts.guardian?.complete !== true) return 'details';
  if (request === null) return 'no-email';
  if (request.mail === 'undelivered') return 'undelivered';
  if (request.mail === 'lost') return 'unsent';
  if (Date.parse(request.expiresAt) <= now) return 'expired';
  return request.mail === 'waiting' ? 'waiting' : 'asked';
}

/** The sentence of each state; `{asked}` and `{until}` are the days of the latest request. */
export const GUARDIAN: Readonly<Record<GuardianState, MessageKey>> = {
  'not-asked': 'applicationPage.guardian.notAsked',
  details: 'applicationPage.guardian.details',
  'no-email': 'applicationPage.guardian.noEmail',
  waiting: 'applicationPage.guardian.waiting',
  asked: 'applicationPage.guardian.asked',
  undelivered: 'applicationPage.guardian.undelivered',
  unsent: 'applicationPage.guardian.unsent',
  expired: 'applicationPage.guardian.expired',
  given: 'applicationPage.guardian.given',
  declined: 'applicationPage.guardian.declined',
};

/** Why the guardian cannot be asked again for now, or at all (ruling 75). */
export const GUARDIAN_LIMIT: Readonly<Record<GuardianLimit, MessageKey>> = {
  day: 'applicationPage.guardian.limit',
  all: 'applicationPage.guardian.limitAll',
};

/** The name of a step, as the form's own heading writes it. */
export function stepName(step: StepKey, t: Translate): string {
  return t(`apply.step.${step}`);
}
