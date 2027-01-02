/**
 * When each automatic email is sent, which is the order of their list (docs/slices/P1-23.md, section 5;
 * docs/slices/P1-22.md, section 3.9): after an application, before the camp, during it, afterwards, and about the
 * account whatever the season is doing.
 *
 * Six keys of the catalogue stand in no list, for each a reason below: test/email-moments.test.ts compares the two
 * with the catalogue, so that a key added to it is put in one of them.
 */
import type { TemplateKey } from '@platform/email/templates/catalogue';

/** The moments, in their order. */
export const MOMENTS = ['application', 'before', 'during', 'after', 'account'] as const;
export type Moment = (typeof MOMENTS)[number];

export const MOMENT_KEYS: Readonly<Record<Moment, readonly TemplateKey[]>> = {
  application: [
    'application.received',
    'guardian.consent_request',
    'application.accepted',
    'application.waitlisted',
    'application.declined',
    'application.in_review',
    'application.withdrawn',
  ],
  before: ['trip.reminder', 'team.ready', 'team.assignment_published'],
  during: ['season.announcement'],
  after: ['survey.invitation', 'survey.reminder'],
  account: [
    'applicant.code',
    'role.invitation',
    'role.waiting',
    'role.active',
    'role.activated',
    'role.instance',
    'delegation.received',
    'delegation.waiting',
    'delegation.made',
    'delegation.pending',
    'delegation.ended',
  ],
};

/**
 * What the list leaves out. The answer to a message is written by a person each time. The notices to the office are
 * counts and names put together by their own code (packages/email/src/notices and reports), not words with holes, and
 * each person chooses them at `/me`.
 */
export const UNLISTED: readonly TemplateKey[] = [
  'contact.reply',
  'notice.application_digest',
  'notice.contact_alert',
  'notice.c3_reason',
  'notice.health_report',
  'notice.statistics_report',
];
