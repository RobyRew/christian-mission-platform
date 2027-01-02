/**
 * What each record of the history says (docs/slices/P1-22.md, section 3.9 and repair 11): for every action a change is
 * recorded by, and every subject a read or an export is, a verb (`history.did.*`) and a thing (`history.what.*`), and
 * what its identifier is, so that the person behind it may be named. A record of an act that is not here is told by the
 * general words, and a test fails: test/history-acts.test.ts reads the keys out of the code that records them.
 *
 * A thing has a form of its own with a name (`history.what.application.of`, "{whom}'s application") and one for the
 * person's own (`.own`), where the languages need them.
 *
 * What a page opens together with the one thing it is of (`WITH`) is told with it: whoever opens an application opens
 * their travel details with it, and presses once.
 */
import { PRIVATE_SUBJECTS, type RowKind } from '@platform/apply/staff/history';
import type { AccessKind } from '@platform/db/reports/audit';
import type { MessageKey } from '@platform/i18n';

type DidOf<K> = K extends `history.did.${infer D}` ? D : never;
type WhatOf<K> = K extends `history.what.${infer W}`
  ? W extends `${string}.${string}`
    ? never
    : W
  : never;
type PartOf<K> = K extends `history.part.${infer P}` ? P : never;
export type Did = DidOf<MessageKey>;
export type What = WhatOf<MessageKey>;
/** A thing that may be told as a part of another (`history.part.*`). */
export type Part = PartOf<MessageKey> & What;

/** The names a line gives at the most; the others are counted. */
export const NAMES_SHOWN = 3;

/** What an identifier names, and so which permission opens the person behind it (load.ts). */
export type Behind =
  | 'application'
  | 'file'
  | 'consent'
  | 'person'
  | 'member'
  | 'role'
  | 'request'
  | 'copy'
  | 'erasure'
  | 'subject'
  | 'reason'
  | 'season'
  | RowKind;

export interface Act {
  did: Did;
  what: What;
  /** What the record's identifier is, when a person or a season stands behind it. */
  behind?: Behind;
  /** Only ever done by a person to what is their own. */
  own?: boolean;
}

function act(did: Did, what: What, more: Omit<Act, 'did' | 'what'> = {}): Act {
  return { did, what, ...more };
}

const APPLICATION = { behind: 'application' } as const;
const OWN_APPLICATION = { behind: 'application', own: true } as const;
const PERSON = { behind: 'person' } as const;
const ROLE = { behind: 'role' } as const;
const SEASON = { behind: 'season' } as const;
const MEMBER = { behind: 'member' } as const;

/** Every action a change is recorded by. */
export const CHANGES: Readonly<Record<string, Act>> = {
  'allocation.set': act('changed', 'teamBudget'),
  'announcement.remove': act('removed', 'announcement'),
  'announcement.write': act('wrote', 'announcement'),
  'applicant_code.retention': act('erased', 'codes'),
  'application.create': act('started', 'application', OWN_APPLICATION),
  'application.document_add': act('added', 'file', { behind: 'file' }),
  'application.document_remove': act('removed', 'file', { behind: 'file' }),
  'application.edit': act('changed', 'application', OWN_APPLICATION),
  'application.guardian_consent': act('recorded', 'consent', APPLICATION),
  'application.guardian_request': act('asked', 'consent', APPLICATION),
  'application.note_add': act('added', 'note'),
  'application.note_remove': act('removed', 'note'),
  'application.remind': act('sent', 'tripReminder', APPLICATION),
  'application.retention': act('erased', 'private', APPLICATION),
  'application.status': act('changed', 'applicationState', APPLICATION),
  'application.submit': act('sent', 'application', OWN_APPLICATION),
  'application.withdraw': act('withdrew', 'application', OWN_APPLICATION),
  'budget.set': act('changed', 'budget', SEASON),
  'budget_line.set': act('changed', 'budget'),
  'c3_access_reason.create': act('gave', 'reason', { behind: 'reason' }),
  'calendar_feed.issue': act('added', 'calendarLink'),
  'calendar_feed.revoke': act('removed', 'calendarLink'),
  'campaign.create': act('added', 'campaign'),
  'campaign.remove': act('removed', 'campaign'),
  'campaign.save': act('changed', 'campaign'),
  'campaign.schedule': act('scheduled', 'campaign'),
  'campaign.test': act('tested', 'campaign'),
  'campaign.unschedule': act('unscheduled', 'campaign'),
  'cash_advance.confirm': act('confirmed', 'advance'),
  'cash_advance.record': act('added', 'advance'),
  'cash_advance.void': act('cancelled', 'advance'),
  'chat.reset_request': act('asked', 'chatReset', PERSON),
  'checklist.clear': act('unticked', 'checklistItem'),
  'checklist.tick': act('ticked', 'checklistItem'),
  'church.add': act('added', 'church'),
  'church.merge': act('merged', 'churches'),
  'church.rename': act('renamed', 'church'),
  'church.unmerge': act('restored', 'church'),
  'contact_message.assign': act('assigned', 'message'),
  'contact_message.spam': act('markedSpam', 'message'),
  'contact_message.status': act('changed', 'messageState'),
  'contact_reply.create': act('answered', 'message'),
  'contact_route.create': act('added', 'contactRoute'),
  'contact_route.remove': act('removed', 'contactRoute'),
  'contact_route.update': act('changed', 'contactRoute'),
  'content.load': act('loaded', 'content'),
  'contribution.set': act('changed', 'contribution', APPLICATION),
  'data_export.make': act('prepared', 'dataCopy', { behind: 'copy' }),
  'data_export.retention': act('erased', 'dataCopies'),
  'data_request.ask': act('sent', 'dataRequest', { behind: 'request', own: true }),
  'data_request.close': act('closed', 'dataRequest', { behind: 'request' }),
  'data_request.withdraw': act('withdrew', 'dataRequest', { behind: 'request', own: true }),
  'email_template.reset': act('restored', 'emailText'),
  'email_template.save': act('changed', 'emailText'),
  'email_template.test': act('tested', 'emailText'),
  'erasure.carry_out': act('erased', 'personData'),
  'erasure.decide': act('decided', 'erasure', { behind: 'erasure' }),
  'event.add': act('added', 'event'),
  'event.cancel': act('cancelled', 'event'),
  'event.change': act('changed', 'event'),
  'event.move': act('moved', 'event'),
  'event.remove': act('removed', 'event'),
  'event.restore': act('restored', 'event'),
  'expense.accepted': act('accepted', 'expense'),
  'expense.answered': act('answered', 'expenseQuestion'),
  'expense.correct': act('changed', 'expense'),
  'expense.enter': act('added', 'expense'),
  'expense.queried': act('queried', 'expense'),
  'expense.rejected': act('declined', 'expense'),
  'expense.revise': act('changed', 'expense'),
  'expense.submitted': act('sent', 'expense'),
  'expense_category.add': act('added', 'expenseCategory'),
  'expense_category.change': act('changed', 'expenseCategory'),
  'expense_category.hide': act('hid', 'expenseCategory'),
  'expense_category.show': act('showed', 'expenseCategory'),
  'form_definition.publish': act('published', 'form'),
  'fx_rate.correct': act('changed', 'rate'),
  'fx_rate.enter': act('added', 'rate'),
  'fx_rate.fetch': act('changed', 'rates'),
  'gallery_item.create': act('added', 'picture'),
  'gallery_item.delete': act('removed', 'picture'),
  'gallery_item.publish': act('published', 'picture'),
  'gallery_item.unpublish': act('unpublished', 'picture'),
  'gallery_item.update': act('changed', 'picture'),
  'job.retry': act('started', 'failedWork'),
  'location.add': act('added', 'place'),
  'location.change': act('changed', 'place'),
  'newsletter.confirm': act('confirmed', 'subscription'),
  'newsletter.confirmation': act('sent', 'subscriptionMail'),
  'newsletter.notice': act('sent', 'newsletter'),
  'newsletter.remove': act('removed', 'subscription'),
  'newsletter.request': act('asked', 'subscription'),
  'page.publish': act('published', 'page'),
  'page.schedule': act('scheduled', 'page'),
  'page.schedule.drop': act('unscheduled', 'page'),
  'person.create': act('added', 'person', PERSON),
  'person.import': act('imported', 'peopleList', SEASON),
  'person.language': act('changed', 'language'),
  'person.level': act('changed', 'experience', PERSON),
  'person.merge': act('merged', 'records', PERSON),
  'person.reinstate': act('restored', 'account', PERSON),
  'person.release_account': act('removed', 'accountLink', PERSON),
  'person.retention': act('erased', 'emptyRecord'),
  'person.suspend': act('suspended', 'account', PERSON),
  'person.tie_account': act('added', 'accountLink', PERSON),
  'person_contact.unverify': act('unconfirmed', 'address', PERSON),
  'receipt.add': act('added', 'receipt'),
  'receipt.capture': act('added', 'receipt'),
  'receipt.confirm': act('confirmed', 'receipt'),
  'receipt.read': act('read', 'receipt'),
  'receipt_extraction.retention': act('erased', 'receipts'),
  'region.save': act('changed', 'region'),
  'report_pref.set': act('changed', 'reportPref'),
  'resource.create': act('added', 'resource'),
  'resource.delete': act('removed', 'resource'),
  'resource.move': act('moved', 'resource'),
  'resource.publish': act('published', 'resource'),
  'resource.remove_item': act('changed', 'resource'),
  'resource.remove_lyrics': act('changed', 'resource'),
  'resource.set_access': act('changed', 'resource'),
  'resource.set_audio': act('changed', 'resource'),
  'resource.set_item': act('changed', 'resource'),
  'resource.set_lyrics': act('changed', 'resource'),
  'resource.set_seasons': act('changed', 'resource'),
  'resource.set_video': act('changed', 'resource'),
  'resource.unpublish': act('unpublished', 'resource'),
  'resource.update': act('changed', 'resource'),
  'retention_period.set': act('changed', 'retention'),
  'role.add': act('added', 'role'),
  'role.permissions': act('changed', 'rolePowers'),
  'role_assignment.activate': act('activated', 'role', ROLE),
  'role_assignment.change_end': act('changed', 'roleEnd', ROLE),
  'role_assignment.delegate': act('delegated', 'roleTo', ROLE),
  'role_assignment.grant': act('gave', 'roleTo', ROLE),
  'role_assignment.grant.admin_left': act('gave', 'roleTo', ROLE),
  'role_assignment.grant.admin_lost_access': act('gave', 'roleTo', ROLE),
  'role_assignment.grant.admin_unreachable': act('gave', 'roleTo', ROLE),
  'role_assignment.grant.admin_wrong_account': act('gave', 'roleTo', ROLE),
  'role_assignment.grant.first_admin': act('gave', 'roleTo', ROLE),
  'role_assignment.revoke': act('tookBack', 'roleFrom', ROLE),
  'role_invitation.accept': act('accepted', 'invitation'),
  'role_invitation.create': act('sent', 'invitation'),
  'role_invitation.resend': act('sentAgain', 'invitation'),
  'role_invitation.retention': act('erased', 'invitations'),
  'role_invitation.revoke': act('withdrew', 'invitation'),
  'rules.acknowledge': act('confirmed', 'rules'),
  'season.change_state': act('changed', 'seasonState', SEASON),
  'season.clone': act('copied', 'season', SEASON),
  'season.create': act('added', 'season', SEASON),
  'season.invite': act('sent', 'seasonInvitation', PERSON),
  'season.photo_add': act('added', 'seasonPhoto', SEASON),
  'season.photo_remove': act('removed', 'seasonPhoto', SEASON),
  'season.set_ages': act('changed', 'seasonAges', SEASON),
  'season.set_auto_advance': act('changed', 'seasonSteps', SEASON),
  'season.set_featured': act('changed', 'seasonFirst', SEASON),
  'season.set_hero': act('changed', 'seasonPicture', SEASON),
  'season.setlist': act('changed', 'setlist', SEASON),
  'season.update': act('changed', 'season', SEASON),
  'season_cost.remove': act('removed', 'seasonCost'),
  'season_cost.set': act('changed', 'seasonCost'),
  'season_erasure.carry_out': act('erased', 'seasonData'),
  'season_erasure.decide': act('decided', 'seasonErasure'),
  'season_export.make': act('prepared', 'seasonCopy'),
  'season_money.close': act('closed', 'seasonMoney', SEASON),
  'season_region_contact.remove': act('removed', 'regionContact'),
  'season_region_contact.set': act('changed', 'regionContact'),
  'season_state_text.set': act('changed', 'seasonText'),
  'season_thanks.remove': act('removed', 'seasonThanks', SEASON),
  'season_thanks.write': act('wrote', 'seasonThanks', SEASON),
  'survey.close': act('closed', 'survey'),
  'survey.create': act('added', 'survey'),
  'survey.extend': act('changed', 'surveyEnd'),
  'survey.open': act('started', 'survey'),
  'survey.remind': act('sent', 'surveyReminder'),
  'survey.remove': act('removed', 'survey'),
  'survey.save': act('changed', 'survey'),
  'survey_response.send': act('sent', 'surveyOwn'),
  'sync_write.retention': act('erased', 'offline'),
  'task.add': act('added', 'task'),
  'task.assign': act('changed', 'taskPeople'),
  'task.attach': act('changed', 'task'),
  'task.detach': act('changed', 'task'),
  'task.item.add': act('added', 'taskStep'),
  'task.item.remove': act('removed', 'taskStep'),
  'task.item.tick': act('ticked', 'taskStep'),
  'task.remove': act('removed', 'task'),
  'task.save': act('changed', 'task'),
  'task.state': act('changed', 'taskState'),
  'task.unassign': act('changed', 'taskPeople'),
  'team.add': act('added', 'team'),
  'team.change': act('changed', 'team'),
  'team.open': act('opened', 'team'),
  'team.remove': act('removed', 'team'),
  // docs/slices/P1-22.md, 3.13: what a leader wrote of a day of the mission.
  'team_day_note.save': act('wrote', 'teamDay'),
  'team_member.function': act('changed', 'teamPart', MEMBER),
  'team_member.move': act('changed', 'teamOf', MEMBER),
  'team_member.open': act('opened', 'teamOwn', { ...MEMBER, own: true }),
  'team_member.place': act('gave', 'teamTo', MEMBER),
  'team_member.remove': act('removed', 'teamPlace', MEMBER),
  'team_opening.choose': act('changed', 'teamsOpening', SEASON),
  'team_opening.close': act('tookBack', 'teamsOpening', SEASON),
  'team_opening.end': act('closed', 'teamsEvening', SEASON),
  'team_opening.open': act('opened', 'teams', SEASON),
  'team_opening.plan': act('changed', 'teamsOpening', SEASON),
  // Of the seasons before 0089_team_opening.sql, whose teams were published.
  'team_publication.announce': act('sent', 'teamNews', SEASON),
  'team_publication.publish': act('published', 'teams', SEASON),
  'team_reconciliation.close': act('closed', 'teamAccounts'),
  'team_reconciliation.confirm': act('confirmed', 'teamAccounts'),
  'team_reconciliation.return': act('returned', 'teamAccounts'),
  'team_reconciliation.review': act('reviewed', 'teamAccounts'),
  'testimonial.create': act('added', 'testimonial'),
  'testimonial.decline': act('declined', 'testimonial'),
  'testimonial.delete': act('removed', 'testimonial'),
  'testimonial.publish': act('published', 'testimonial'),
  'testimonial.record_consent': act('recorded', 'testimonialConsent'),
  'testimonial.reopen': act('reopened', 'testimonial'),
  'testimonial.set_photo': act('changed', 'testimonialPhoto'),
  'testimonial.submit': act('sent', 'testimonial'),
  'testimonial.unpublish': act('unpublished', 'testimonial'),
  'testimonial.update': act('changed', 'testimonial'),
  'testimonial.withdraw': act('withdrew', 'testimonial'),
  'travel_details.fetch': act('changed', 'travel', APPLICATION),
  'travel_details.save': act('changed', 'travel', APPLICATION),
};

/**
 * A subject of a read: the thing as a whole, and, by the name a filter gives its identifier, the one thing it was
 * narrowed to.
 */
interface Subject {
  whole: What;
  /** What a search of it looked for (docs/slices/P1-22.md, 3.2): that one was made is told, and never for what. */
  sought?: What;
  one?: Readonly<Record<string, { what: What; behind?: Behind }>>;
}

const ONE_APPLICATION = { what: 'application', behind: 'application' } as const;
const ONE_RECORD = { what: 'record', behind: 'person' } as const;
/** The records of a season name it by either word. */
const OF_SEASON = (what: What) => ({
  season_id: { what, behind: 'season' as const },
  season: { what, behind: 'season' as const },
});

/** Every subject a read or an export is recorded by. */
export const SUBJECTS: Readonly<Record<string, Subject>> = {
  application: {
    whole: 'applications',
    sought: 'soughtPeople',
    one: {
      id: ONE_APPLICATION,
      application_id: ONE_APPLICATION,
      person_id: { what: 'application', behind: 'person' },
    },
  },
  // The emergency contact is a part of the application with a line of its own (docs/slices/P1-22.md, 3.4, "Private").
  emergency_contact: {
    whole: 'emergency',
    one: { id: { what: 'emergency', behind: 'application' } },
  },
  [PRIVATE_SUBJECTS.guardian]: {
    whole: 'guardian',
    one: {
      id: { what: 'guardian', behind: 'guardian' },
      application_id: { what: 'guardian', behind: 'application' },
    },
  },
  [PRIVATE_SUBJECTS.medical]: {
    whole: 'health',
    one: {
      id: { what: 'health', behind: 'medical' },
      application_id: { what: 'health', behind: 'application' },
    },
  },
  [PRIVATE_SUBJECTS.note]: {
    whole: 'notes',
    one: { application_id: { what: 'notes', behind: 'application' } },
  },
  [PRIVATE_SUBJECTS.pastor]: {
    whole: 'pastor',
    one: {
      id: { what: 'pastor', behind: 'pastor' },
      application_id: { what: 'pastor', behind: 'application' },
    },
  },
  [PRIVATE_SUBJECTS.sensitive_answer]: {
    whole: 'private',
    one: { application_id: { what: 'private', behind: 'application' } },
  },
  // Every reading the history makes is one act: it was opened.
  audit_event: { whole: 'history' },
  audit_people: { whole: 'history' },
  data_access_event: { whole: 'history' },
  budget: { whole: 'budget', one: OF_SEASON('budget') },
  c3_access_reason: { whole: 'reasons', one: { id: { what: 'history' } } },
  campaign_audience: { whole: 'campaignPeople' },
  campaign_people: { whole: 'campaignPeople' },
  cash_advance: { whole: 'advances', one: OF_SEASON('advances') },
  'chat.people': { whole: 'chatPeople' },
  'chat.resets': { whole: 'chatResets' },
  checklist_state: {
    whole: 'checklists',
    one: { person_id: { what: 'checklists', behind: 'person' }, ...OF_SEASON('checklists') },
  },
  contact_inbox_people: { whole: 'messagePeople' },
  contact_message: {
    whole: 'messages',
    sought: 'soughtPeople',
    one: { id: { what: 'message' } },
  },
  contact_message_readers: { whole: 'messagePeople' },
  contribution: {
    whole: 'contributions',
    sought: 'soughtPeople',
    one: {
      application_id: { what: 'contribution', behind: 'application' },
      ...OF_SEASON('contributions'),
    },
  },
  data_export: {
    whole: 'dataCopy',
    one: {
      id: { what: 'dataCopy', behind: 'copy' },
      person_id: { what: 'dataCopy', behind: 'subject' },
    },
  },
  data_request: {
    whole: 'dataRequests',
    one: {
      id: { what: 'dataRequest', behind: 'request' },
      person_id: { what: 'dataRequest', behind: 'subject' },
    },
  },
  document: {
    whole: 'file',
    one: {
      id: { what: 'file', behind: 'file' },
      application_id: { what: 'file', behind: 'application' },
    },
  },
  erasure: { whole: 'erasures' },
  expense: {
    whole: 'expenses',
    sought: 'soughtExpenses',
    one: { id: { what: 'expense' }, ...OF_SEASON('expenses') },
  },
  gallery_item: { whole: 'gallery', one: { id: { what: 'picture' } } },
  gallery_item_image: { whole: 'picture' },
  guardian_consent_request: {
    whole: 'consentRequest',
    one: { request: { what: 'consentRequest', behind: 'consent' } },
  },
  lifecycle_holdings: {
    whole: 'holdings',
    one: { person_id: { what: 'holdings', behind: 'subject' } },
  },
  newsletter_subscription: { whole: 'subscribers' },
  person: {
    whole: 'people',
    sought: 'soughtPeople',
    one: { id: ONE_RECORD, person_id: ONE_RECORD },
  },
  receipt_extraction: { whole: 'receipt' },
  receipt_file: { whole: 'receipt' },
  rules_ack: { whole: 'rules' },
  season: { whole: 'seasonCopy', one: OF_SEASON('seasonCopy') },
  season_contact_candidates: { whole: 'regionContacts', one: OF_SEASON('regionContacts') },
  season_export: { whole: 'seasonCopy', one: OF_SEASON('seasonCopy') },
  season_holdings: { whole: 'seasonHoldings', one: OF_SEASON('seasonHoldings') },
  season_photo: { whole: 'seasonPhotos', one: OF_SEASON('seasonPhotos') },
  season_photo_image: { whole: 'seasonPhotos', one: OF_SEASON('seasonPhotos') },
  season_region_contact: { whole: 'regionContacts', one: OF_SEASON('regionContacts') },
  storage_by_person: { whole: 'storage' },
  survey_audience: { whole: 'surveyPeople' },
  survey_respondents: { whole: 'surveyAnswered' },
  survey_response: { whole: 'surveyAnswers' },
  task_people: { whole: 'taskChoices' },
  team_candidate: { whole: 'teamless', one: OF_SEASON('teamless') },
  team_day_note: { whole: 'teamDays' },
  // The place of one person is recorded with its season: the person is looked for first, so that it is not told as the
  // list of everybody.
  team_member: {
    whole: 'teamPeople',
    sought: 'soughtPeople',
    one: { person_id: { what: 'teamPlace', behind: 'person' }, ...OF_SEASON('teamPeople') },
  },
  team_phones: { whole: 'teamPhones' },
  team_reconciliation: { whole: 'teamAccounts', one: OF_SEASON('teamAccounts') },
  team_roster: { whole: 'teamList' },
  testimonial: { whole: 'testimonials', one: { id: { what: 'testimonial' } } },
  testimonial_photo: { whole: 'testimonialPhoto' },
  travel_details: {
    whole: 'travels',
    one: {
      application_id: { what: 'travel', behind: 'application' },
      person_id: { what: 'travel', behind: 'person' },
      ...OF_SEASON('travels'),
    },
  },
  // Everybody named on one opening of Today, whatever waits for them (src/panel/queue/today.ts).
  waiting: { whole: 'waiting', one: OF_SEASON('waiting') },
};

/**
 * What the page of one thing opens with it, each in a reading of its own: the page of an application, the travel
 * details, the contribution and the place in a team; the page of a request about data, the list of what is held. The
 * private answers are never among them: each opening of those is a line of its own (docs/slices/P1-22.md, section 3.4).
 */
export const WITH: Partial<Readonly<Record<What, readonly Part[]>>> = {
  application: ['travel', 'contribution', 'teamPlace'],
  dataRequest: ['holdings'],
};

/** What a record says, and the identifiers a person or a season stands behind. */
export interface Told extends Act {
  ids: readonly string[];
}

/**
 * What the record of a change says. Two keys are told apart by more than themselves: a consent a parent or guardian
 * gave through their link is their answer, not a record made of it, and its identifier is that of the asking and not of
 * the application (packages/apply/src/guardian.ts); and an application never sent is not one whose private answers were
 * erased.
 */
export function changeTold(row: {
  system: string | null;
  action: string;
  entityId: string | null;
  fields: readonly string[];
}): Told {
  const known = Object.hasOwn(CHANGES, row.action) ? CHANGES[row.action] : undefined;
  const ids = row.entityId === null || known?.behind === undefined ? [] : [row.entityId];
  if (known === undefined) return { did: 'changed', what: 'other', ids };
  if (row.action === 'application.retention' && row.fields.includes('unsent_draft')) {
    return { did: 'erased', what: 'draft', ids: [] };
  }
  if (row.action === 'application.guardian_consent' && row.system === 'guardian-consent') {
    return { did: 'answered', what: 'consentRequest', behind: 'consent', ids };
  }
  return { ...known, ids };
}

/** The texts a filter holds under a name: one, or a list of them. */
function textsOf(value: unknown): string[] {
  const values: unknown[] = Array.isArray(value) ? value : [value];
  return values.filter((each): each is string => typeof each === 'string');
}

/**
 * What the record of a read or of an export says: that something was looked for, else the one thing its filter names,
 * else the whole. The names of the things opened last, which the search shows before anything is typed (`recent`), are
 * a reading of the search too. A file of what a search found is a file.
 */
export function readTold(row: {
  kind: AccessKind;
  subject: string;
  filter: Readonly<Record<string, unknown>>;
}): Told {
  const did = row.kind === 'export' ? 'exported' : 'opened';
  const known = Object.hasOwn(SUBJECTS, row.subject) ? SUBJECTS[row.subject] : undefined;
  if (known === undefined) return { did, what: 'other', ids: [] };
  const searched = row.filter['search'] === true || row.filter['recent'] === true;
  if (searched && row.kind === 'read' && known.sought !== undefined) {
    return { did: 'searched', what: known.sought, ids: [] };
  }
  for (const [name, one] of Object.entries(known.one ?? {})) {
    const ids = textsOf(row.filter[name]);
    if (ids.length === 0) continue;
    // A file of everything held about one person is a copy of their data, not their record; a filter that names several
    // things is of the whole, with the names under it.
    const copy = row.subject === 'person' && row.kind === 'export';
    const what = copy ? 'dataCopy' : ids.length > 1 ? known.whole : one.what;
    return one.behind === undefined
      ? { did, what, ids: [] }
      : { did, what, behind: one.behind, ids };
  }
  return { did, what: known.whole, ids: [] };
}
