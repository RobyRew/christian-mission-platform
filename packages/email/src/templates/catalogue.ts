/**
 * The catalogue of templates (docs/slices/P1-14.md, decisions 2, 5, 7, 10, 11 and 27): one entry for each
 * email the platform sends other than campaigns and newsletters. A sender names a key; the values it must
 * give follow from the key's holes. The default words of each key are the message keys
 * `email.<key>.subject`, `.preheader`, `.heading`, `.p1` to `.pN` and `.action` of `@platform/i18n`, in
 * English, Romanian and Spanish (decision 3).
 *
 * The slices that send a team's assignment, a task, a survey or a newsletter's confirmation add their own
 * entries and words when they are built.
 */
import { MESSAGES, type MessageKey } from '@platform/i18n';

import { type Priority } from '../message.ts';

/**
 * The holes of each key: the values a sender gives, each filled into the body as plain text. A subject uses
 * only `{organisation}` and `{season}` of them (decision 4). The two notices are built from counts by
 * `notices/`, not from holes, so they declare none. `contact.reply`'s `body` is the staff reply; its
 * paragraphs follow the key's default paragraphs.
 */
const HOLES = {
  'application.received': ['givenName', 'season', 'organisation'],
  'application.in_review': ['givenName', 'season', 'organisation'],
  'application.accepted': ['givenName', 'season', 'organisation'],
  'application.waitlisted': ['givenName', 'season', 'organisation'],
  'application.declined': ['givenName', 'season', 'organisation'],
  'application.withdrawn': ['givenName', 'season', 'organisation'],
  // The code that proves an applicant's address (docs/slices/P1-19.md): `code` is its six digits, in the body
  // alone. Who the address belongs to, or whether it is anyone's, is not said.
  'applicant.code': ['code', 'organisation'],
  'guardian.consent_request': ['guardianName', 'applicantName', 'season', 'organisation'],
  'contact.reply': ['body', 'organisation'],
  // To an address without an account (0061_role_invitation.sql): `inviter` is the given name of who invites.
  'role.invitation': ['inviter', 'organisation', 'role', 'scope'],
  'role.waiting': ['givenName', 'role', 'scope'],
  'role.active': ['givenName', 'role', 'scope'],
  // `givenName` is the granter's, to whom the notice goes; `personName` is the person whose role it is.
  'role.activated': ['givenName', 'personName', 'role', 'scope'],
  // `givenName` is the reader's; `personName` is who the server's own command made a System Admin
  // (docs/slices/P1-20.md).
  'role.instance': ['givenName', 'personName', 'organisation'],
  'notice.application_digest': [],
  'notice.contact_alert': [],
  // `givenName` is the reader's; `personName` is who gave the reason. No applicant and no reason is a hole.
  'notice.c3_reason': ['givenName', 'personName', 'organisation'],
  // A person whose team is ready to be opened (docs/slices/P1-24.md, section 5). It has no hole for the team, its
  // village, the function or a leader: the email leaves the platform, and the team is a secret until its button is
  // pressed.
  'team.ready': ['givenName', 'season', 'organisation'],
  // A member told of their team and function, in a season without a secret alone (docs/slices/P1-24.md, 2.1): the
  // database refuses it for any other. `team` is the team's name, `function` its word in the reader's language.
  'team.assignment_published': ['givenName', 'team', 'function', 'season', 'organisation'],
  // An announcement of a season emailed to everyone in it (docs/slices/P2-08.md, COM-05): `title` is its
  // heading, `body` its paragraphs after the key's own.
  'season.announcement': ['givenName', 'title', 'body', 'season', 'organisation'],
  // The health email and the weekly statistics email (docs/slices/P2-13.md): built from counts by
  // `reports/`, so, as the two notices, they declare no hole.
  'notice.health_report': [],
  'notice.statistics_report': [],
  // A survey sent to a person, and the reminder of one they have not answered (docs/slices/P3-07.md, choice
  // 6): `survey` is its title in the reader's language, `due` its closing day as their language writes it.
  'survey.invitation': ['givenName', 'survey', 'due', 'season', 'organisation'],
  'survey.reminder': ['givenName', 'survey', 'due', 'season', 'organisation'],
  // What an accepted person still has to do for a season, sent when staff press Remind (docs/slices/P1-22.md, section
  // 6, item 2): `missing` is the list of it as one phrase in the reader's language (packages/apply/src/staff/remind.ts).
  'trip.reminder': ['givenName', 'missing', 'season'],
  // What happened to a delegation, told to each of its two people (docs/slices/P4-07.md, choice 7):
  // `givenName` is the reader's, `personName` the other person's, `role` what is delegated, `scope` where.
  'delegation.received': ['givenName', 'personName', 'role', 'scope'],
  'delegation.waiting': ['givenName', 'personName', 'role', 'scope'],
  'delegation.made': ['givenName', 'personName', 'role', 'scope'],
  'delegation.pending': ['givenName', 'personName', 'role', 'scope'],
  'delegation.ended': ['givenName', 'personName', 'role', 'scope'],
} as const satisfies Record<string, readonly string[]>;

export type TemplateKey = keyof typeof HOLES;

/** The keys of the catalogue, in the order of decision 2. */
export const TEMPLATE_KEYS = Object.keys(HOLES) as readonly TemplateKey[];

/** One string for each hole of the key. */
export type TemplateValues<K extends TemplateKey> = Readonly<
  Record<(typeof HOLES)[K][number], string>
>;

export interface TemplateEntry {
  key: TemplateKey;
  /** The outbox's priority (decision 11): every key `transactional` but the digest. */
  priority: Priority;
  /** The holes a body may name; a subject only `{organisation}` and `{season}` of them. */
  holes: readonly string[];
  /** The number of default paragraphs, `p1` to `pN`: 1 to 8. */
  paragraphs: number;
  /** Whether a sender must, may or may not give the message a button. */
  action: 'required' | 'optional' | 'none';
  /** Whether the message carries `MAIL_REPLY_TO` when it is set (decision 10). */
  replyTo: boolean;
  /** Whether staff may override its words (decision 7). */
  editable: boolean;
  /** Whether a season may have its own override; such a key takes `{season}`. */
  seasonBound: boolean;
  /**
   * Whether the key's subject and preheader are the code's shared ones, which an override does not hold
   * (docs/slices/P1-14.md, the review's ruling 3): true for the six `application.*` keys, so that an
   * override of one status cannot name its outcome on a lock screen.
   */
  sharedSubject: boolean;
  /**
   * The class of the recipient's address (decision 27). `C3`, a guardian's: the outbox keeps a keyed digest
   * of the address beside it and empties the address when the message reaches a final state, and a hard
   * bounce of such a message adds nothing to the suppression list (docs/slices/P1-12.md, decision 21 and
   * migration 0022).
   */
  recipient: 'C2' | 'C3';
}

type Shape = Omit<TemplateEntry, 'key' | 'holes'>;

/** An email to an applicant about their application: editable, per season, with the reply-to. */
const APPLICATION: Shape = {
  priority: 'transactional',
  paragraphs: 2,
  action: 'optional',
  replyTo: true,
  editable: true,
  seasonBound: true,
  sharedSubject: true,
  recipient: 'C2',
};

/** A notice of the platform about a person's role: as the code writes it, without the reply-to. */
const ROLE: Shape = {
  priority: 'transactional',
  paragraphs: 2,
  action: 'optional',
  replyTo: false,
  editable: false,
  seasonBound: false,
  sharedSubject: false,
  recipient: 'C2',
};

/** An entry: its key, the key's holes and the rest of its shape, frozen. */
function entry(key: TemplateKey, shape: Shape): TemplateEntry {
  return Object.freeze({ key, holes: HOLES[key], ...shape });
}

export const TEMPLATES: Readonly<Record<TemplateKey, TemplateEntry>> = Object.freeze({
  // A survey's invitation and reminder (docs/slices/P3-07.md, choice 6): as the code writes them, with a
  // button to the survey's page in the portal.
  'survey.invitation': entry('survey.invitation', {
    priority: 'transactional',
    paragraphs: 2,
    action: 'required',
    replyTo: false,
    editable: false,
    seasonBound: false,
    sharedSubject: false,
    recipient: 'C2',
  }),
  'survey.reminder': entry('survey.reminder', {
    priority: 'transactional',
    paragraphs: 2,
    action: 'required',
    replyTo: false,
    editable: false,
    seasonBound: false,
    sharedSubject: false,
    recipient: 'C2',
  }),
  // The reminder of one's own place in a season: transactional, as every email about it is, with a button to the season
  // in My trip, and the reply-to, since the answer may be "I gave it to the team yesterday". As the code writes it: an
  // override could leave `{missing}` out, which is all it says.
  'trip.reminder': entry('trip.reminder', {
    priority: 'transactional',
    paragraphs: 2,
    action: 'required',
    replyTo: true,
    editable: false,
    seasonBound: false,
    sharedSubject: false,
    recipient: 'C2',
  }),
  'application.received': entry('application.received', APPLICATION),
  'application.in_review': entry('application.in_review', APPLICATION),
  'application.accepted': entry('application.accepted', APPLICATION),
  'application.waitlisted': entry('application.waitlisted', APPLICATION),
  'application.declined': entry('application.declined', APPLICATION),
  'application.withdrawn': entry('application.withdrawn', APPLICATION),
  'guardian.consent_request': entry('guardian.consent_request', {
    ...APPLICATION,
    paragraphs: 3,
    action: 'required',
    sharedSubject: false,
    recipient: 'C3',
  }),
  'contact.reply': entry('contact.reply', {
    priority: 'transactional',
    paragraphs: 1,
    action: 'none',
    replyTo: true,
    editable: false,
    seasonBound: false,
    sharedSubject: false,
    recipient: 'C2',
  }),
  // As the code writes it: an override could leave the digits out.
  'applicant.code': entry('applicant.code', { ...ROLE, action: 'none' }),
  'role.invitation': entry('role.invitation', { ...ROLE, action: 'required' }),
  'role.waiting': entry('role.waiting', ROLE),
  'role.active': entry('role.active', ROLE),
  'role.activated': entry('role.activated', { ...ROLE, paragraphs: 1, action: 'none' }),
  'role.instance': entry('role.instance', { ...ROLE, action: 'required' }),
  // The emails of a delegation (docs/slices/P4-07.md): notices of the platform about a role, as the code
  // writes them, with a button to the delegations or, for a waiting one, to the second sign-in step.
  'delegation.received': entry('delegation.received', ROLE),
  'delegation.waiting': entry('delegation.waiting', ROLE),
  'delegation.made': entry('delegation.made', ROLE),
  'delegation.pending': entry('delegation.pending', ROLE),
  'delegation.ended': entry('delegation.ended', ROLE),
  // The digest waits behind transactional mail; the alert does not (decision 11).
  'notice.application_digest': entry('notice.application_digest', {
    priority: 'digest',
    paragraphs: 1,
    action: 'required',
    replyTo: false,
    editable: false,
    seasonBound: false,
    sharedSubject: false,
    recipient: 'C2',
  }),
  'notice.contact_alert': entry('notice.contact_alert', {
    priority: 'transactional',
    paragraphs: 1,
    action: 'required',
    replyTo: false,
    editable: false,
    seasonBound: false,
    sharedSubject: false,
    recipient: 'C2',
  }),
  // Told to the Director when a System Admin gives a reason to open sensitive data (docs/slices/P1-13.md,
  // decision 16).
  'notice.c3_reason': entry('notice.c3_reason', {
    priority: 'transactional',
    paragraphs: 2,
    action: 'required',
    replyTo: false,
    editable: false,
    seasonBound: false,
    sharedSubject: false,
    recipient: 'C2',
  }),
  // Told thirty seconds after an opening (docs/slices/P1-24.md, section 5), with a button to the page that opens it.
  'team.ready': entry('team.ready', {
    priority: 'transactional',
    paragraphs: 1,
    action: 'required',
    replyTo: false,
    editable: false,
    seasonBound: false,
    sharedSubject: false,
    recipient: 'C2',
  }),
  // Told to each member of a team (docs/slices/P2-03.md): as the code writes it, with a button to the
  // member's team page, where the leaders' address is; without the reply-to, which decision 10 of P1-14
  // keeps for the applicant's, the guardian's and the contact reply's messages.
  'team.assignment_published': entry('team.assignment_published', {
    priority: 'transactional',
    paragraphs: 2,
    action: 'required',
    replyTo: false,
    editable: false,
    seasonBound: false,
    sharedSubject: false,
    recipient: 'C2',
  }),
  // An announcement (docs/slices/P2-08.md, choice 9): behind transactional mail and before campaigns, with a
  // button to the portal's home, where the announcement stays.
  'season.announcement': entry('season.announcement', {
    priority: 'digest',
    paragraphs: 1,
    action: 'required',
    replyTo: false,
    editable: false,
    seasonBound: false,
    sharedSubject: false,
    recipient: 'C2',
  }),
  // The two reports to staff (docs/slices/P2-13.md): digests of counts, with a button to the panel.
  'notice.health_report': entry('notice.health_report', {
    priority: 'digest',
    paragraphs: 1,
    action: 'required',
    replyTo: false,
    editable: false,
    seasonBound: false,
    sharedSubject: false,
    recipient: 'C2',
  }),
  'notice.statistics_report': entry('notice.statistics_report', {
    priority: 'digest',
    paragraphs: 1,
    action: 'required',
    replyTo: false,
    editable: false,
    seasonBound: false,
    sharedSubject: false,
    recipient: 'C2',
  }),
});

/** The message keys of a template's default words. */
export interface TemplateWords {
  subject: MessageKey;
  preheader: MessageKey;
  heading: MessageKey;
  paragraphs: readonly MessageKey[];
  /** Absent for a key whose entry takes no action. */
  action?: MessageKey;
}

/** The words every key has in English: its subject, preheader, heading and first paragraph. */
type DefaultWord = `email.${TemplateKey}.${'subject' | 'preheader' | 'heading' | 'p1'}`;

type MessageKeys<T extends MessageKey> = T;

/**
 * The message keys every entry needs. The constraint fails to compile when English lacks one of them, so a
 * key added to the catalogue without its words is caught by the type checker.
 */
export type TemplateWordKey = MessageKeys<DefaultWord>;

function isMessageKey(value: string): value is MessageKey {
  return Object.hasOwn(MESSAGES.en, value);
}

function word(value: string): MessageKey {
  if (!isMessageKey(value)) throw new Error(`No English text for ${value}`);
  return value;
}

/** The message keys of a template's default words; a key without one of them is a fault of the code. */
export function wordsOf(key: TemplateKey): TemplateWords {
  const entry = TEMPLATES[key];
  const paragraphs = Array.from({ length: entry.paragraphs }, (_, index) =>
    word(`email.${key}.p${String(index + 1)}`),
  );
  return {
    subject: word(`email.${key}.subject`),
    preheader: word(`email.${key}.preheader`),
    heading: word(`email.${key}.heading`),
    paragraphs,
    ...(entry.action === 'none' ? {} : { action: word(`email.${key}.action`) }),
  };
}
