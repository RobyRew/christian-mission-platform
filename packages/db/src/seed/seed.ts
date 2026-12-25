/**
 * Writes the invented organisation of data.ts into a database (docs/slices/P0-03b.md).
 *
 * The rows go in through the superuser's address (P-55): the superuser is the only role that writes past
 * forced row security without a policy, and a policy or a right made for the seed would exist in production
 * too. So the seed sets no context and writes no record.
 *
 * Two guards stand before any write. The database has to carry the mark of a database without real people
 * (`platform.environment`, written by a bootstrap: P-56), and it may hold no row of the seeded tables that the
 * seed did not write, nor a record of something a person outside the seed did (P-57). Where the address leads is the caller's to check: `npm run db:seed` acts only on
 * this machine (tools/db/local.ts), and a server's provisioning calls this function with its own address.
 *
 * The tables of applications (docs/slices/P1-12.md, decision 31) are among them. The four tables of sealed
 * answers are not named here: only the helper modules of `../c3` name them (P-158), and the seed writes
 * no row of theirs. A sealed row names an application, so a database that holds one for an application
 * outside the seed holds that application and its person too, and the guards of those tables find them.
 */
import { and, count, DrizzleQueryError, eq, inArray, isNotNull, notInArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

import { databaseOf, passwordOf } from '../address.ts';
import { type Client } from '../client.ts';
import {
  application,
  applicationEvent,
  auditEvent,
  checklistState,
  church,
  churchAlias,
  consent,
  contribution,
  contactMessage,
  contactReply,
  contactRoute,
  contentLoad,
  countryRegion,
  dataAccessEvent,
  dataExport,
  dataRequest,
  erasure,
  retentionRun,
  dependent,
  document,
  emailOutbox,
  event,
  formDefinition,
  guardianConsentRequest,
  location,
  locationProposal,
  notificationPref,
  notificationSeasonPref,
  page,
  participation,
  pageRevision,
  person,
  personContact,
  redirect,
  region,
  reminder,
  resource,
  resourceItem,
  resourceSeason,
  seasonSetlist,
  song,
  songLyrics,
  roleAssignment,
  rulesAck,
  season,
  seasonCost,
  seasonRegionContact,
  seasonStateText,
  team,
  teamMember,
  teamPublication,
  task,
  taskAssignee,
  taskCheckItem,
  travelDetails,
  announcement,
  campaign,
  campaignRecipient,
  newsletterSubscription,
  notification,
  pushSubscription,
  chatResetRequest,
  chatRosterSync,
  chatUnread,
  pageSchedule,
  seasonClone,
  seasonThanks,
  reportPref,
  savedView,
  statCounter,
  systemProbe,
  visitDay,
  testimonial,
  allocation,
  budget,
  budgetLine,
  cashAdvance,
  expense,
  expenseCategoryHidden,
  expenseEvent,
  expenseRevision,
  fxRate,
  receiptExtraction,
  registerMerchant,
  teamReconciliation,
  moneyExportPack,
  survey,
  surveyAssignment,
  surveyResponse,
  syncWrite,
} from '../schema.ts';
import { SEED_DATA, type SeedData } from './data.ts';

/** The marks of a database the seed writes to. */
export const SEED_ENVIRONMENTS = ['development', 'ci', 'staging'] as const;

export type SeedEnvironment = (typeof SEED_ENVIRONMENTS)[number];

/** The tables the seed writes, by their names in the database. */
export type SeedTable =
  | 'person'
  | 'season'
  | 'role_assignment'
  | 'page'
  | 'page_revision'
  | 'person_contact'
  | 'notification_pref'
  | 'region'
  | 'country_region'
  | 'season_cost'
  | 'season_state_text'
  | 'season_region_contact'
  | 'resource'
  | 'resource_season'
  | 'resource_item'
  | 'song'
  | 'song_lyrics'
  | 'season_setlist'
  | 'contact_route'
  | 'redirect'
  | 'contact_message'
  | 'location_proposal'
  | 'contact_reply'
  | 'form_definition'
  | 'application'
  | 'consent'
  | 'application_event'
  | 'email_outbox'
  | 'location'
  | 'team'
  | 'team_member'
  | 'team_publication'
  | 'task'
  | 'task_assignee'
  | 'task_check_item'
  | 'data_request'
  | 'church'
  | 'church_alias'
  | 'participation'
  | 'checklist_state'
  | 'rules_ack'
  | 'event'
  | 'dependent'
  | 'travel_details'
  | 'contribution'
  | 'newsletter_subscription'
  | 'campaign'
  | 'campaign_recipient'
  | 'announcement'
  | 'notification'
  | 'push_subscription'
  | 'chat_roster_sync'
  | 'chat_unread'
  | 'chat_reset_request'
  | 'notification_season_pref'
  | 'page_schedule'
  | 'season_clone'
  | 'stat_counter'
  | 'visit_day'
  | 'system_probe'
  | 'report_pref'
  | 'testimonial'
  | 'saved_view'
  | 'expense_category_hidden'
  | 'budget'
  | 'budget_line'
  | 'allocation'
  | 'cash_advance'
  | 'expense'
  | 'expense_revision'
  | 'expense_event'
  | 'receipt_extraction'
  | 'register_merchant'
  | 'fx_rate'
  | 'team_reconciliation'
  | 'money_export_pack'
  | 'survey'
  | 'survey_assignment'
  | 'survey_response'
  | 'sync_write'
  | 'season_thanks'
  | 'retention_run'
  | 'data_export'
  | 'erasure';

/**
 * The tables the seed looks at before it writes: the ones it writes, the three tables of an application it
 * writes no row of, the content tool's ledger, and the two record tables.
 */
export type GuardedTable =
  | SeedTable
  | 'document'
  | 'guardian_consent_request'
  | 'reminder'
  | 'content_load'
  | 'audit_event'
  | 'data_access_event';

export type SeedErrorCode = 'environment' | 'foreign-rows' | 'failed';

export class SeedError extends Error {
  readonly code: SeedErrorCode;
  /** The table that holds rows the seed did not write; set for `foreign-rows` only. */
  readonly table: GuardedTable | undefined;

  constructor(code: SeedErrorCode, message: string, table?: GuardedTable) {
    super(message);
    this.name = 'SeedError';
    this.code = code;
    this.table = table;
  }
}

export interface SeedOptions {
  /** The superuser's address of the database to seed: its database name is the one written to. */
  adminUrl: string;
  /** The rows to write; `SEED_DATA` when left out. */
  data?: SeedData | undefined;
}

export interface SeedResult {
  database: string;
  environment: SeedEnvironment;
  /** The rows written in this run, per table; a row that was there already is not counted. */
  inserted: Record<SeedTable, number>;
}

/** The setting a bootstrap writes on a database to say which environment it is. */
const MARK = 'platform.environment';

/**
 * The key of the advisory lock a run holds for the length of its transaction, so that two runs on one
 * database take turns: the second then finds the first one's rows and writes none. The number has no
 * meaning; it only has to be the same in every run.
 */
const LOCK_KEY = '5733120417';

/**
 * The mark stored for the whole database the client is connected to: the entry of `platform.environment` in
 * the row of `pg_db_role_setting` for that database and for no particular role. A value a session sees can
 * come from a connection option or from a setting given to a role, and neither says what the database is.
 */
export async function environmentOf(client: Client): Promise<string | undefined> {
  const result = await client.query<{ setconfig: string[] | null }>(
    `select setconfig
       from pg_db_role_setting
      where setrole = 0
        and setdatabase = (select oid from pg_database where datname = current_database())`,
  );
  const prefix = `${MARK}=`;
  const entry = result.rows[0]?.setconfig?.find((each) => each.startsWith(prefix));
  if (entry === undefined) return undefined;
  const value = entry.slice(prefix.length);
  return value === '' ? undefined : value;
}

/** The ids of the rows of `data`, per table, in the order of `data`. */
export function seedIds(data: SeedData): Record<SeedTable, string[]> {
  return {
    // The people of the teams (docs/slices/P2-03.md) are the seed's too, with their rows.
    person: [...data.people, ...data.teams.people, ...data.lifecycle.people].map((row) => row.id),
    season: data.seasons.map((row) => row.id),
    // The applicant's automatic roles are assignments too, and so are those of the teams' people.
    role_assignment: [
      ...data.assignments,
      ...data.applicantRoles,
      ...data.teams.seasonRoles,
      ...data.teams.teamRoles,
      ...data.delegations.assignments,
      ...data.alumni.roles,
    ].map((row) => row.id),
    page: data.pages.map((row) => row.id),
    // docs/slices/P2-10.md: the scheduled draft is a revision of the seed's too.
    page_revision: [...data.pageRevisions, ...data.schedule.drafts].map((row) => row.id),
    // Rows of a person: named by the person they belong to.
    person_contact: [...data.contacts, ...data.teams.contacts].map((row) => row.personId),
    notification_pref: [...new Set(data.notificationPrefs.map((row) => row.personId))],
    region: data.regions.map((row) => row.id),
    // Rows of a region or a season: named by the region or the season they belong to.
    country_region: [...new Set(data.countryRegions.map((row) => row.regionId))],
    season_cost: [...new Set(data.seasonCosts.map((row) => row.seasonId))],
    season_state_text: [...new Set(data.seasonStateTexts.map((row) => row.seasonId))],
    season_region_contact: [...new Set(data.seasonContacts.map((row) => row.seasonId))],
    resource: data.resources.map((row) => row.id),
    // Rows of a resource: named by the resource they belong to.
    resource_season: [...new Set(data.resourceSeasons.map((row) => row.resourceId))],
    resource_item: [...new Set(data.resourceItems.map((row) => row.resourceId))],
    // docs/slices/P2-05.md: a song and its lyrics named by their resource, a set list by its season.
    song: data.songs.map((row) => row.resourceId),
    song_lyrics: [...new Set(data.songLyrics.map((row) => row.resourceId))],
    season_setlist: [...new Set(data.setlists.map((row) => row.seasonId))],
    // A route has no id: it is named by its key.
    contact_route: data.contactRoutes.map((row) => row.key),
    // A redirect has no id: it is named by its old address.
    redirect: data.redirects.map((row) => row.source),
    contact_message: data.contactMessages.map((row) => row.id),
    // Rows of a message: named by the message they belong to.
    location_proposal: data.locationProposals.map((row) => row.messageId),
    contact_reply: [...new Set(data.contactReplies.map((row) => row.messageId))],
    form_definition: data.formDefinitions.map((row) => row.id),
    application: [...data.applications, ...data.teams.applications].map((row) => row.id),
    // docs/slices/P4-06.md: and the guardian's consents of the teams' minor.
    consent: [...data.consents, ...data.teams.consents].map((row) => row.id),
    application_event: data.applicationEvents.map((row) => row.id),
    email_outbox: data.emails.map((row) => row.id),
    location: data.teams.locations.map((row) => row.id),
    team: data.teams.teams.map((row) => row.id),
    team_member: data.teams.members.map((row) => row.id),
    // A season's publication is named by its season.
    team_publication: data.teams.publications.map((row) => row.seasonId),
    // docs/slices/P3-05.md: tasks and their items by their ids, an assignee named by the task.
    task: data.tasks.tasks.map((row) => row.id),
    task_assignee: [...new Set(data.tasks.assignees.map((row) => row.taskId))],
    task_check_item: data.tasks.items.map((row) => row.id),
    data_request: data.dataRequests.map((row) => row.id),
    church: data.churches.map((row) => row.id),
    church_alias: data.churchAliases.map((row) => row.id),
    participation: data.participations.map((row) => row.id),
    // Ticks of a person: named by the person they belong to.
    checklist_state: [...new Set(data.checklistStates.map((row) => row.personId))],
    rules_ack: data.rulesAcks.map((row) => row.id),
    event: data.events.map((row) => row.id),
    // docs/slices/P2-04.md: the travelling children by their ids; travel and contributions, one an
    // application, named by the application.
    dependent: data.travel.dependents.map((row) => row.id),
    travel_details: data.travel.travelDetails.map((row) => row.applicationId),
    contribution: data.travel.contributions.map((row) => row.applicationId),
    // docs/slices/P2-08.md: subscribers, campaigns and announcements by their ids; a campaign's recipients
    // named by the campaign they belong to.
    newsletter_subscription: data.campaigns.subscriptions.map((row) => row.id),
    campaign: data.campaigns.campaigns.map((row) => row.id),
    campaign_recipient: [...new Set(data.campaigns.recipients.map((row) => row.campaignId))],
    announcement: data.campaigns.announcements.map((row) => row.id),
    // docs/slices/P2-09.md: the testimonials by their ids.
    testimonial: data.testimonials.map((row) => row.id),
    // docs/slices/P3-01.md: a season's hidden categories, budget and lines named by the season; allocations,
    // advances, expenses and events by their ids; revisions named by their expense.
    expense_category_hidden: [...new Set(data.finance.hidden.map((row) => row.seasonId))],
    budget: data.finance.budgets.map((row) => row.seasonId),
    budget_line: [...new Set(data.finance.lines.map((row) => row.seasonId))],
    allocation: data.finance.allocations.map((row) => row.id),
    cash_advance: data.finance.advances.map((row) => row.id),
    expense: data.finance.expenses.map((row) => row.id),
    expense_revision: [...new Set(data.finance.revisions.map((row) => row.expenseId))],
    expense_event: data.finance.events.map((row) => row.id),
    // docs/slices/P3-02.md: what was read of receipts by its ids; a register's merchant by its register.
    receipt_extraction: data.finance.extractions.map((row) => row.id),
    register_merchant: data.finance.registers.map((row) => row.register),
    // docs/slices/P3-03.md: the daily rates by their ids.
    fx_rate: data.finance.rates.map((row) => row.id),
    // docs/slices/P3-04.md: a team's reconciliation, named by its team.
    team_reconciliation: data.finance.reconciliations.map((row) => row.teamId),
    // docs/slices/P4-09.md: a pack of receipt photographs by its id.
    money_export_pack: data.finance.packs.map((row) => row.id),
    // docs/slices/P4-01.md: a season's thank-you, named by its season.
    season_thanks: data.alumni.thanks.map((row) => row.seasonId),
    // docs/slices/P4-02.md: a count of a run named by its rule and instant, an export and an erasure by id.
    retention_run: data.lifecycle.runs.map(
      (row) => `${row.rule}:${row.ranAt instanceof Date ? row.ranAt.toISOString() : ''}`,
    ),
    data_export: data.lifecycle.exports.map((row) => row.id),
    erasure: data.lifecycle.erasures.map((row) => row.id),
    // docs/slices/P2-12.md: notifications and push devices, rows of a person, named by the person.
    notification: [...new Set(data.notifications.notifications.map((row) => row.personId))],
    push_subscription: [...new Set(data.notifications.devices.map((row) => row.personId))],
    // docs/slices/P2-14.md: a roster's state named by its season, an unread total by its person, a reset
    // request by its id.
    chat_roster_sync: data.chat.syncs.map((row) => row.seasonId),
    chat_unread: data.chat.unread.map((row) => row.personId),
    chat_reset_request: data.chat.resets.map((row) => row.id),
    // docs/slices/P2-11.md: a choice of one season's digest, a row of a person, named by the person.
    notification_season_pref: [...new Set(data.delegations.seasonPrefs.map((row) => row.personId))],
    // docs/slices/P2-10.md: a schedule named by its page, a clone by the season it made.
    page_schedule: data.schedule.schedules.map((row) => row.pageId),
    season_clone: data.schedule.clones.map((row) => row.seasonId),
    // docs/slices/P2-13.md: counts named by their key (day, kind or country and host), probes by their ids,
    // a choice of a report by its person.
    stat_counter: data.reports.donate.map(
      (row) => `${row.day}:${row.kind}:${row.country}:${row.referrer}`,
    ),
    visit_day: data.reports.visits.map((row) => `${row.day}:${row.country}`),
    system_probe: data.reports.probes.map((row) => row.id),
    report_pref: [...new Set(data.reports.prefs.map((row) => row.personId))],
    // docs/slices/P1-S4.md: the saved views by their ids.
    saved_view: data.savedViews.map((row) => row.id),
    // docs/slices/P3-07.md: surveys, the people they were sent to and their responses, by their ids.
    survey: data.surveys.surveys.map((row) => row.id),
    survey_assignment: data.surveys.assignments.map((row) => row.id),
    survey_response: data.surveys.responses.map((row) => row.id),
    // docs/slices/P3-06.md: the writes sent from devices, named by the person they belong to.
    sync_write: [...new Set(data.syncWrites.map((row) => row.personId))],
  };
}

function isSeedEnvironment(value: string): value is SeedEnvironment {
  return (SEED_ENVIRONMENTS as readonly string[]).includes(value);
}

/**
 * What a thrown value says, without the password of the address. A failed query of the query builder
 * carries the statement and its values in its own message; the server's message is its cause, and only that
 * is kept, so that no row's content is repeated.
 */
function messageOf(error: unknown, adminUrl: string): string {
  const source =
    error instanceof DrizzleQueryError && error.cause !== undefined ? error.cause : error;
  const message = source instanceof Error ? source.message : String(source);
  const password = passwordOf(adminUrl);
  if (password === undefined) return message;
  return message.replaceAll(password, '***').replaceAll(encodeURIComponent(password), '***');
}

export async function seed(options: SeedOptions): Promise<SeedResult> {
  const { adminUrl } = options;
  const data = options.data ?? SEED_DATA;
  const ids = seedIds(data);

  let client: pg.Client;
  let database: string;
  try {
    database = databaseOf(adminUrl);
    client = new pg.Client({ connectionString: adminUrl });
    await client.connect();
  } catch (error) {
    // A new error without the driver's as its cause: the error that says an address cannot be read carries
    // the address whole, password included.
    throw new SeedError('failed', `The seed could not connect: ${messageOf(error, adminUrl)}`);
  }

  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock($1)', [LOCK_KEY]);

    const mark = await environmentOf(client);
    if (mark === undefined || !isSeedEnvironment(mark)) {
      throw new SeedError(
        'environment',
        `The database ${database} ${
          mark === undefined ? 'carries no environment mark' : `is marked ${mark}`
        }: the seed writes only to a database marked development, ci or staging, which the bootstrap marks`,
      );
    }

    const db = drizzle({ client });

    // Every table is looked at before anything is written.
    const tables = [
      ['person', person],
      ['season', season],
      ['role_assignment', roleAssignment],
      ['page', page],
      ['page_revision', pageRevision],
      ['resource', resource],
      // A location, a team or a member someone added later says the teams have been worked on.
      ['location', location],
      ['team', team],
      ['team_member', teamMember],
      // A task or an item someone added later says the tasks have been used (docs/slices/P3-05.md).
      ['task', task],
      ['task_check_item', taskCheckItem],
      // A church or a spelling someone added or merged later says the list has been kept.
      ['church', church],
      ['church_alias', churchAlias],
      // An event someone added later says the calendar has been used.
      ['event', event],
      // A subscriber, a campaign, a newsletter's notice or an announcement someone added later says the
      // messages have been used (docs/slices/P2-08.md).
      ['newsletter_subscription', newsletterSubscription],
      ['campaign', campaign],
      ['announcement', announcement],
      // A testimonial someone sent or added later says the testimonials have been used (P2-09).
      ['testimonial', testimonial],
      // An allocation, an advance, an expense or its event someone added later says the money has been used
      // (docs/slices/P3-01.md).
      ['allocation', allocation],
      ['cash_advance', cashAdvance],
      ['expense', expense],
      ['expense_event', expenseEvent],
      // A capture of a receipt someone made later says the same (docs/slices/P3-02.md).
      ['receipt_extraction', receiptExtraction],
      // A survey someone added later says the surveys have been used (docs/slices/P3-07.md).
      ['survey', survey],
    ] as const;
    // The rows of a person are the seed's when the person is: a choice a person of the seed made later is
    // the demo's own, as their records are.
    const personal = [
      ['person_contact', personContact],
      ['notification_pref', notificationPref],
      ['application', application],
      ['consent', consent],
      ['data_request', dataRequest],
      ['participation', participation],
      ['checklist_state', checklistState],
      ['rules_ack', rulesAck],
      // A notification or a device of a person of the seed is the demo's own, however it came.
      ['notification', notification],
      ['push_subscription', pushSubscription],
      ['notification_season_pref', notificationSeasonPref],
      // An unread total or a reset request about a person of the seed is the demo's own (P2-14).
      ['chat_unread', chatUnread],
      ['chat_reset_request', chatResetRequest],
      // A choice of a report email a person of the seed made later is the demo's own (docs/slices/P2-13.md).
      ['report_pref', reportPref],
      // A survey sent to a person of the seed, or their answers, is the demo's own (docs/slices/P3-07.md).
      ['survey_assignment', surveyAssignment],
      ['survey_response', surveyResponse],
      // A write a person of the seed sent from a device is the demo's own (docs/slices/P3-06.md).
      ['sync_write', syncWrite],
      // An export of a person of the seed, or their erasure, is the demo's own (docs/slices/P4-02.md).
      ['data_export', dataExport],
      ['erasure', erasure],
    ] as const;
    // The rows of a region or of a season are the seed's when the region or the season is.
    const owned = [
      ['region', region, region.id, ids.region],
      ['country_region', countryRegion, countryRegion.regionId, ids.region],
      ['season_cost', seasonCost, seasonCost.seasonId, ids.season],
      ['season_state_text', seasonStateText, seasonStateText.seasonId, ids.season],
      ['season_region_contact', seasonRegionContact, seasonRegionContact.seasonId, ids.season],
      ['resource_season', resourceSeason, resourceSeason.resourceId, ids.resource],
      ['resource_item', resourceItem, resourceItem.resourceId, ids.resource],
      ['song', song, song.resourceId, ids.resource],
      ['song_lyrics', songLyrics, songLyrics.resourceId, ids.resource],
      ['season_setlist', seasonSetlist, seasonSetlist.seasonId, ids.season],
      // A version of a season's questions, a draft a Coordinator of the seed opened later included.
      ['form_definition', formDefinition, formDefinition.seasonId, ids.season],
      ['team_publication', teamPublication, teamPublication.seasonId, ids.season],
      // An assignee of a task of the seed, one a leader of the seed gave later included.
      ['task_assignee', taskAssignee, taskAssignee.taskId, ids.task],
      // The recipients of a campaign of the seed, those a later schedule of its draft fixed included.
      ['campaign_recipient', campaignRecipient, campaignRecipient.campaignId, ids.campaign],
      // A schedule of a page of the seed, or the record of a clone that made a season of the seed.
      ['page_schedule', pageSchedule, pageSchedule.pageId, ids.page],
      ['season_clone', seasonClone, seasonClone.seasonId, ids.season],
      // A saved view of a person of the seed is the demo's own, however it came (docs/slices/P1-S4.md).
      ['saved_view', savedView, savedView.ownerId, ids.person],
      // A season's budget, its lines and the categories it hides; a revision of an expense of the seed
      // (docs/slices/P3-01.md).
      ['budget', budget, budget.seasonId, ids.season],
      ['budget_line', budgetLine, budgetLine.seasonId, ids.season],
      [
        'expense_category_hidden',
        expenseCategoryHidden,
        expenseCategoryHidden.seasonId,
        ids.season,
      ],
      ['expense_revision', expenseRevision, expenseRevision.expenseId, ids.expense],
      // A register's merchant: one a person confirmed later says the money has been used (P3-02).
      ['register_merchant', registerMerchant, registerMerchant.register, ids.register_merchant],
      // A reconciliation of a team: one a leader confirmed later says the money has been used (P3-04).
      [
        'team_reconciliation',
        teamReconciliation,
        teamReconciliation.teamId,
        ids.team_reconciliation,
      ],
      // A pack of a season of the seed's photographs, one a person asked later included (docs/slices/P4-09.md).
      ['money_export_pack', moneyExportPack, moneyExportPack.seasonId, ids.season],
      // What was sent of a season of the seed to the chat, however it came (docs/slices/P2-14.md).
      ['chat_roster_sync', chatRosterSync, chatRosterSync.seasonId, ids.season],
      // A season's thank-you, one a Coordinator of the seed wrote later included (docs/slices/P4-01.md).
      ['season_thanks', seasonThanks, seasonThanks.seasonId, ids.season],
    ] as const;
    // The rows of an application are the seed's when the application is a person's of the seed: its
    // history, its dependents, its files and its guardian's requests.
    const ownApplications = db
      .select({ id: application.id })
      .from(application)
      .where(inArray(application.personId, ids.person));
    const ofApplications = [
      ['application_event', applicationEvent, applicationEvent.applicationId],
      ['dependent', dependent, dependent.applicationId],
      ['document', document, document.applicationId],
      ['guardian_consent_request', guardianConsentRequest, guardianConsentRequest.applicationId],
      ['travel_details', travelDetails, travelDetails.applicationId],
      ['contribution', contribution, contribution.applicationId],
      ['reminder', reminder, reminder.applicationId],
    ] as const;
    const checks = [
      ...tables.map(([name, table]) => [name, table, notInArray(table.id, ids[name])] as const),
      ...personal.map(
        ([name, table]) => [name, table, notInArray(table.personId, ids.person)] as const,
      ),
      ...owned.map(
        ([name, table, column, kept]) => [name, table, notInArray(column, kept)] as const,
      ),
      ...ofApplications.map(
        ([name, table, column]) => [name, table, notInArray(column, ownApplications)] as const,
      ),
      // A message is the seed's, or the demo's own, when no person caused it or a person of the seed did,
      // as the records below are: a message a person outside the seed caused says the database has held
      // other people.
      [
        'email_outbox',
        emailOutbox,
        and(
          isNotNull(emailOutbox.queuedByPerson),
          notInArray(emailOutbox.queuedByPerson, ids.person),
        ),
      ] as const,
      // The two built-in routes are the migration's (0018_contact.sql), in every database; any other route
      // is the seed's or someone else's.
      [
        'contact_route',
        contactRoute,
        and(notInArray(contactRoute.key, ids.contact_route), eq(contactRoute.builtIn, false)),
      ] as const,
      ['redirect', redirect, notInArray(redirect.source, ids.redirect)] as const,
      // A message holds what a visitor wrote: one the seed did not write says the site has been used.
      [
        'contact_message',
        contactMessage,
        notInArray(contactMessage.id, ids.contact_message),
      ] as const,
      // The seed loads nothing through the content tool: any row of its ledger is someone else's load.
      ['content_load', contentLoad, isNotNull(contentLoad.item)] as const,
    ];
    for (const [name, table, foreignRows] of checks) {
      const [row] = await db.select({ rows: count() }).from(table).where(foreignRows);
      const foreign = row?.rows ?? 0;
      if (foreign > 0) {
        throw new SeedError(
          'foreign-rows',
          `The table ${name} holds ${String(foreign)} ${
            foreign === 1 ? 'row' : 'rows'
          } the seed did not write: the seed writes only to a database that holds its own rows or none`,
          name,
        );
      }
    }

    // The record tables keep what was done after the rows it was done to are gone, and no row of theirs is
    // ever removed. What a person of the seed did, or a job with no person behind it, is the demo's own
    // history; a record of anyone else's doing says the database has held other people.
    const records = [
      ['audit_event', auditEvent],
      ['data_access_event', dataAccessEvent],
    ] as const;
    for (const [name, table] of records) {
      const [row] = await db
        .select({ rows: count() })
        .from(table)
        .where(and(isNotNull(table.actorPerson), notInArray(table.actorPerson, ids.person)));
      const foreign = row?.rows ?? 0;
      if (foreign > 0) {
        throw new SeedError(
          'foreign-rows',
          `The table ${name} holds ${String(foreign)} ${
            foreign === 1 ? 'record' : 'records'
          } of what people outside the seed did: the seed writes only to a database that holds its own rows or none`,
          name,
        );
      }
    }

    // In the order the foreign keys need: a person names a region, an assignment a person and a season, a
    // revision a page and the person who wrote it, an application a version of its season's questions.
    const inserted: Record<SeedTable, number> = {
      testimonial: 0,
      saved_view: 0,
      expense_category_hidden: 0,
      budget: 0,
      budget_line: 0,
      allocation: 0,
      cash_advance: 0,
      expense: 0,
      expense_revision: 0,
      expense_event: 0,
      receipt_extraction: 0,
      register_merchant: 0,
      fx_rate: 0,
      team_reconciliation: 0,
      money_export_pack: 0,
      person: 0,
      season: 0,
      role_assignment: 0,
      page: 0,
      page_revision: 0,
      person_contact: 0,
      notification_pref: 0,
      region: 0,
      country_region: 0,
      season_cost: 0,
      season_state_text: 0,
      season_region_contact: 0,
      resource: 0,
      resource_season: 0,
      resource_item: 0,
      song: 0,
      song_lyrics: 0,
      season_setlist: 0,
      contact_route: 0,
      redirect: 0,
      contact_message: 0,
      location_proposal: 0,
      contact_reply: 0,
      form_definition: 0,
      application: 0,
      consent: 0,
      application_event: 0,
      email_outbox: 0,
      location: 0,
      team: 0,
      team_member: 0,
      team_publication: 0,
      task: 0,
      task_assignee: 0,
      task_check_item: 0,
      data_request: 0,
      church: 0,
      church_alias: 0,
      participation: 0,
      checklist_state: 0,
      rules_ack: 0,
      event: 0,
      dependent: 0,
      travel_details: 0,
      contribution: 0,
      newsletter_subscription: 0,
      campaign: 0,
      campaign_recipient: 0,
      announcement: 0,
      notification: 0,
      push_subscription: 0,
      chat_roster_sync: 0,
      chat_unread: 0,
      chat_reset_request: 0,
      notification_season_pref: 0,
      page_schedule: 0,
      season_clone: 0,
      stat_counter: 0,
      visit_day: 0,
      system_probe: 0,
      report_pref: 0,
      survey: 0,
      survey_assignment: 0,
      survey_response: 0,
      sync_write: 0,
      season_thanks: 0,
      retention_run: 0,
      data_export: 0,
      erasure: 0,
    };
    // Regions first: the person whose application was sent holds the region of their country.
    if (data.regions.length > 0) {
      const written = await db
        .insert(region)
        .values([...data.regions])
        .onConflictDoNothing({ target: region.id })
        .returning({ id: region.id });
      inserted.region = written.length;
    }
    if (data.countryRegions.length > 0) {
      const written = await db
        .insert(countryRegion)
        .values([...data.countryRegions])
        .onConflictDoNothing({ target: countryRegion.country })
        .returning({ id: countryRegion.country });
      inserted.country_region = written.length;
    }
    if (data.people.length > 0) {
      const written = await db
        .insert(person)
        .values([...data.people])
        .onConflictDoNothing({ target: person.id })
        .returning({ id: person.id });
      inserted.person = written.length;
    }
    if (data.seasons.length > 0) {
      const written = await db
        .insert(season)
        .values([...data.seasons])
        .onConflictDoNothing({ target: season.id })
        .returning({ id: season.id });
      inserted.season = written.length;
    }
    // The applicant's automatic roles go in with the others, before the applications: the database writes
    // one of its own for an application whose person holds none.
    const assignments = [...data.assignments, ...data.applicantRoles];
    if (assignments.length > 0) {
      const written = await db
        .insert(roleAssignment)
        .values(assignments)
        .onConflictDoNothing({ target: roleAssignment.id })
        .returning({ id: roleAssignment.id });
      inserted.role_assignment = written.length;
    }
    if (data.pages.length > 0) {
      const written = await db
        .insert(page)
        .values([...data.pages])
        .onConflictDoNothing({ target: page.id })
        .returning({ id: page.id });
      inserted.page = written.length;
    }
    // A revision goes in as published: the seed writes the row a publication would leave, and a published
    // row is never changed afterwards, by the seed or by anything else.
    if (data.pageRevisions.length > 0) {
      const written = await db
        .insert(pageRevision)
        .values([...data.pageRevisions])
        .onConflictDoNothing({ target: pageRevision.id })
        .returning({ id: pageRevision.id });
      inserted.page_revision = written.length;
    }
    if (data.contacts.length > 0) {
      const written = await db
        .insert(personContact)
        .values([...data.contacts])
        .onConflictDoNothing({ target: personContact.personId })
        .returning({ id: personContact.personId });
      inserted.person_contact = written.length;
    }
    if (data.notificationPrefs.length > 0) {
      const written = await db
        .insert(notificationPref)
        .values([...data.notificationPrefs])
        .onConflictDoNothing({ target: [notificationPref.personId, notificationPref.kind] })
        .returning({ id: notificationPref.personId });
      inserted.notification_pref = written.length;
    }
    // The rows of a season name a region and the season, both written above.
    if (data.seasonCosts.length > 0) {
      const written = await db
        .insert(seasonCost)
        .values([...data.seasonCosts])
        .onConflictDoNothing({ target: [seasonCost.seasonId, seasonCost.regionId] })
        .returning({ id: seasonCost.seasonId });
      inserted.season_cost = written.length;
    }
    if (data.seasonStateTexts.length > 0) {
      const written = await db
        .insert(seasonStateText)
        .values([...data.seasonStateTexts])
        .onConflictDoNothing({ target: [seasonStateText.seasonId, seasonStateText.state] })
        .returning({ id: seasonStateText.seasonId });
      inserted.season_state_text = written.length;
    }
    if (data.seasonContacts.length > 0) {
      const written = await db
        .insert(seasonRegionContact)
        .values([...data.seasonContacts])
        .onConflictDoNothing({
          target: [seasonRegionContact.seasonId, seasonRegionContact.regionId],
        })
        .returning({ id: seasonRegionContact.seasonId });
      inserted.season_region_contact = written.length;
    }
    // Resources after the seasons they are tagged with. A published resource is checked for an item and a
    // tag out of draft at the end of the transaction (0017_resources.sql), so the order inside it is free.
    if (data.resources.length > 0) {
      const written = await db
        .insert(resource)
        .values([...data.resources])
        .onConflictDoNothing({ target: resource.id })
        .returning({ id: resource.id });
      inserted.resource = written.length;
    }
    if (data.resourceSeasons.length > 0) {
      const written = await db
        .insert(resourceSeason)
        .values([...data.resourceSeasons])
        .onConflictDoNothing({ target: [resourceSeason.resourceId, resourceSeason.seasonId] })
        .returning({ id: resourceSeason.resourceId });
      inserted.resource_season = written.length;
    }
    if (data.resourceItems.length > 0) {
      const written = await db
        .insert(resourceItem)
        .values([...data.resourceItems])
        .onConflictDoNothing({ target: [resourceItem.resourceId, resourceItem.locale] })
        .returning({ id: resourceItem.resourceId });
      inserted.resource_item = written.length;
    }
    // docs/slices/P2-05.md: the songs after their resources, their lyrics, and the set lists.
    if (data.songs.length > 0) {
      const written = await db
        .insert(song)
        .values([...data.songs])
        .onConflictDoNothing({ target: song.resourceId })
        .returning({ id: song.resourceId });
      inserted.song = written.length;
    }
    if (data.songLyrics.length > 0) {
      const written = await db
        .insert(songLyrics)
        .values([...data.songLyrics])
        .onConflictDoNothing({ target: [songLyrics.resourceId, songLyrics.locale] })
        .returning({ id: songLyrics.resourceId });
      inserted.song_lyrics = written.length;
    }
    if (data.setlists.length > 0) {
      const written = await db
        .insert(seasonSetlist)
        .values([...data.setlists])
        .onConflictDoNothing({ target: [seasonSetlist.seasonId, seasonSetlist.resourceId] })
        .returning({ id: seasonSetlist.resourceId });
      inserted.season_setlist = written.length;
    }
    // A route names a role of the catalogue, which the migrations write.
    if (data.contactRoutes.length > 0) {
      const written = await db
        .insert(contactRoute)
        .values([...data.contactRoutes])
        .onConflictDoNothing({ target: contactRoute.key })
        .returning({ id: contactRoute.key });
      inserted.contact_route = written.length;
    }
    // The map of old addresses names no other row.
    if (data.redirects.length > 0) {
      const written = await db
        .insert(redirect)
        .values([...data.redirects])
        .onConflictDoNothing({ target: redirect.source })
        .returning({ id: redirect.source });
      inserted.redirect = written.length;
    }
    // A message names its route, and a person or none; a proposal and a reply name their message. The
    // insert function of the public site is not used: it writes new messages only.
    if (data.contactMessages.length > 0) {
      const written = await db
        .insert(contactMessage)
        .values([...data.contactMessages])
        .onConflictDoNothing({ target: contactMessage.id })
        .returning({ id: contactMessage.id });
      inserted.contact_message = written.length;
    }
    if (data.locationProposals.length > 0) {
      const written = await db
        .insert(locationProposal)
        .values([...data.locationProposals])
        .onConflictDoNothing({ target: locationProposal.messageId })
        .returning({ id: locationProposal.messageId });
      inserted.location_proposal = written.length;
    }
    if (data.contactReplies.length > 0) {
      const written = await db
        .insert(contactReply)
        .values([...data.contactReplies])
        .onConflictDoNothing({ target: contactReply.id })
        .returning({ id: contactReply.id });
      inserted.contact_reply = written.length;
    }
    // A version of the questions goes in as published, as a publication leaves it; nothing changes it
    // afterwards (0006_form_definition.sql).
    if (data.formDefinitions.length > 0) {
      const written = await db
        .insert(formDefinition)
        .values([...data.formDefinitions])
        .onConflictDoNothing({ target: formDefinition.id })
        .returning({ id: formDefinition.id });
      inserted.form_definition = written.length;
    }
    // With no context, the guard of 0021_application.sql lets an application in at any status and keeps
    // the rest: a published version of its own season's questions. The database derives the minor, the
    // returnee, the country and the region from `core`, which is why the regions and the countries are
    // written first.
    if (data.applications.length > 0) {
      const written = await db
        .insert(application)
        .values([...data.applications])
        .onConflictDoNothing({ target: application.id })
        .returning({ id: application.id });
      inserted.application = written.length;
    }
    // A consent and an event are records: inserted once, never changed by a second run.
    if (data.consents.length > 0) {
      const written = await db
        .insert(consent)
        .values([...data.consents])
        .onConflictDoNothing({ target: consent.id })
        .returning({ id: consent.id });
      inserted.consent = written.length;
    }
    if (data.applicationEvents.length > 0) {
      const written = await db
        .insert(applicationEvent)
        .values([...data.applicationEvents])
        .onConflictDoNothing({ target: applicationEvent.id })
        .returning({ id: applicationEvent.id });
      inserted.application_event = written.length;
    }
    if (data.emails.length > 0) {
      const written = await db
        .insert(emailOutbox)
        .values([...data.emails])
        .onConflictDoNothing({ target: emailOutbox.id })
        .returning({ id: emailOutbox.id });
      inserted.email_outbox = written.length;
    }

    // A request names its person and whoever closed it; the guard of 0034_portal.sql watches changes only.
    if (data.dataRequests.length > 0) {
      const written = await db
        .insert(dataRequest)
        .values([...data.dataRequests])
        .onConflictDoNothing({ target: dataRequest.id })
        .returning({ id: dataRequest.id });
      inserted.data_request = written.length;
    }

    // The list of churches, then the seasons people took part in before the platform (docs/slices/P2-01.md).
    // The guard of 0032_people.sql writes the folded names.
    if (data.churches.length > 0) {
      const written = await db
        .insert(church)
        .values([...data.churches])
        .onConflictDoNothing({ target: church.id })
        .returning({ id: church.id });
      inserted.church = written.length;
    }
    if (data.churchAliases.length > 0) {
      const written = await db
        .insert(churchAlias)
        .values([...data.churchAliases])
        .onConflictDoNothing({ target: churchAlias.id })
        .returning({ id: churchAlias.id });
      inserted.church_alias = written.length;
    }
    if (data.participations.length > 0) {
      const written = await db
        .insert(participation)
        .values([...data.participations])
        .onConflictDoNothing({ target: participation.id })
        .returning({ id: participation.id });
      inserted.participation = written.length;
    }

    // The teams of the featured season (docs/slices/P2-03.md), after everything they name. The people and
    // their roles go in before their applications, as above; the members before the roles their functions
    // give, and those before the publication, so that the database's triggers find each role already held
    // and write none of their own.
    const teams = data.teams;
    if (teams.people.length > 0) {
      const written = await db
        .insert(person)
        .values([...teams.people])
        .onConflictDoNothing({ target: person.id })
        .returning({ id: person.id });
      inserted.person += written.length;
    }
    if (teams.contacts.length > 0) {
      const written = await db
        .insert(personContact)
        .values([...teams.contacts])
        .onConflictDoNothing({ target: personContact.personId })
        .returning({ id: personContact.personId });
      inserted.person_contact += written.length;
    }
    if (teams.seasonRoles.length > 0) {
      const written = await db
        .insert(roleAssignment)
        .values([...teams.seasonRoles])
        .onConflictDoNothing({ target: roleAssignment.id })
        .returning({ id: roleAssignment.id });
      inserted.role_assignment += written.length;
    }
    // docs/slices/P4-06.md: a minor's application is accepted only once a guardian's consents name it, so an
    // application the teams' consents name goes in under review a version earlier, and is accepted after them
    // (below), a write that raises its version to the data's.
    const consented = new Set(teams.consents.map((row) => row.applicationId));
    if (teams.applications.length > 0) {
      const written = await db
        .insert(application)
        .values(
          teams.applications.map((row) =>
            consented.has(row.id)
              ? { ...row, status: 'in_review', version: (row.version ?? 2) - 1 }
              : row,
          ),
        )
        .onConflictDoNothing({ target: application.id })
        .returning({ id: application.id });
      inserted.application += written.length;
    }
    if (teams.consents.length > 0) {
      const written = await db
        .insert(consent)
        .values([...teams.consents])
        .onConflictDoNothing({ target: consent.id })
        .returning({ id: consent.id });
      inserted.consent += written.length;
      // The decision the consents allow, as the data gives it. In the replica role for this statement alone,
      // the notice a decision sends (a trigger of origin changes only) tells no one: the seed decides nothing
      // a person did. The guards, enabled always, still ask for the consents.
      await client.query(`set local session_replication_role = replica`);
      for (const row of teams.applications) {
        if (!consented.has(row.id) || row.status === undefined) continue;
        await db
          .update(application)
          .set({ status: row.status, version: row.version ?? 2 })
          .where(and(eq(application.id, row.id), eq(application.status, 'in_review')));
      }
      await client.query(`set local session_replication_role = origin`);
    }
    if (teams.locations.length > 0) {
      const written = await db
        .insert(location)
        .values([...teams.locations])
        .onConflictDoNothing({ target: location.id })
        .returning({ id: location.id });
      inserted.location = written.length;
    }
    if (teams.teams.length > 0) {
      const written = await db
        .insert(team)
        .values([...teams.teams])
        .onConflictDoNothing({ target: team.id })
        .returning({ id: team.id });
      inserted.team = written.length;
    }
    if (teams.members.length > 0) {
      const written = await db
        .insert(teamMember)
        .values([...teams.members])
        .onConflictDoNothing({ target: teamMember.id })
        .returning({ id: teamMember.id });
      inserted.team_member = written.length;
    }
    if (teams.teamRoles.length > 0) {
      const written = await db
        .insert(roleAssignment)
        .values([...teams.teamRoles])
        .onConflictDoNothing({ target: roleAssignment.id })
        .returning({ id: roleAssignment.id });
      inserted.role_assignment += written.length;
    }
    if (teams.publications.length > 0) {
      const written = await db
        .insert(teamPublication)
        .values([...teams.publications])
        .onConflictDoNothing({ target: teamPublication.seasonId })
        .returning({ id: teamPublication.seasonId });
      inserted.team_publication = written.length;
    }

    // The tasks (docs/slices/P3-05.md), after the teams and the members they name: the guard of 0045_tasks.sql
    // gives a task to a member of its team only.
    const tasks = data.tasks;
    if (tasks.tasks.length > 0) {
      const written = await db
        .insert(task)
        .values([...tasks.tasks])
        .onConflictDoNothing({ target: task.id })
        .returning({ id: task.id });
      inserted.task = written.length;
    }
    if (tasks.assignees.length > 0) {
      const written = await db
        .insert(taskAssignee)
        .values([...tasks.assignees])
        .onConflictDoNothing({ target: [taskAssignee.taskId, taskAssignee.personId] })
        .returning({ id: taskAssignee.taskId });
      inserted.task_assignee = written.length;
    }
    if (tasks.items.length > 0) {
      const written = await db
        .insert(taskCheckItem)
        .values([...tasks.items])
        .onConflictDoNothing({ target: taskCheckItem.id })
        .returning({ id: taskCheckItem.id });
      inserted.task_check_item = written.length;
    }

    // The events (docs/slices/P2-07.md), after the season, the regions and the team they name.
    if (data.events.length > 0) {
      const written = await db
        .insert(event)
        .values([...data.events])
        .onConflictDoNothing({ target: event.id })
        .returning({ id: event.id });
      inserted.event = written.length;
    }

    // The ticks and the readings of the rules (docs/slices/P2-06.md), after the people of the teams and the
    // Rules page's revision they name: the guards of 0037_checklists.sql take only items and a revision of
    // the current rules.
    if (data.checklistStates.length > 0) {
      const written = await db
        .insert(checklistState)
        .values([...data.checklistStates])
        .onConflictDoNothing({
          target: [checklistState.personId, checklistState.seasonId, checklistState.itemKey],
        })
        .returning({ id: checklistState.personId });
      inserted.checklist_state = written.length;
    }
    if (data.rulesAcks.length > 0) {
      const written = await db
        .insert(rulesAck)
        .values([...data.rulesAcks])
        .onConflictDoNothing({ target: rulesAck.id })
        .returning({ id: rulesAck.id });
      inserted.rules_ack = written.length;
    }

    // The travelling children, travel details and contributions (docs/slices/P2-04.md), after the
    // applications of the teams they belong to: the guards of 0035_travel_contributions.sql take only an
    // accepted application of a season not yet in mission.
    const travel = data.travel;
    if (travel.dependents.length > 0) {
      const written = await db
        .insert(dependent)
        .values([...travel.dependents])
        .onConflictDoNothing({ target: dependent.id })
        .returning({ id: dependent.id });
      inserted.dependent = written.length;
    }
    if (travel.travelDetails.length > 0) {
      const written = await db
        .insert(travelDetails)
        .values([...travel.travelDetails])
        .onConflictDoNothing({ target: travelDetails.applicationId })
        .returning({ id: travelDetails.applicationId });
      inserted.travel_details = written.length;
    }
    if (travel.contributions.length > 0) {
      const written = await db
        .insert(contribution)
        .values([...travel.contributions])
        .onConflictDoNothing({ target: contribution.applicationId })
        .returning({ id: contribution.applicationId });
      inserted.contribution = written.length;
    }

    // The newsletter's subscribers, the campaigns with their recipients and the announcements
    // (docs/slices/P2-08.md), after the season, the region and the teams' people they name.
    const messages = data.campaigns;
    if (messages.subscriptions.length > 0) {
      const written = await db
        .insert(newsletterSubscription)
        .values([...messages.subscriptions])
        .onConflictDoNothing({ target: newsletterSubscription.id })
        .returning({ id: newsletterSubscription.id });
      inserted.newsletter_subscription = written.length;
    }
    if (messages.campaigns.length > 0) {
      const written = await db
        .insert(campaign)
        .values([...messages.campaigns])
        .onConflictDoNothing({ target: campaign.id })
        .returning({ id: campaign.id });
      inserted.campaign = written.length;
    }
    if (messages.recipients.length > 0) {
      const written = await db
        .insert(campaignRecipient)
        .values([...messages.recipients])
        .onConflictDoNothing({ target: campaignRecipient.id })
        .returning({ id: campaignRecipient.id });
      inserted.campaign_recipient = written.length;
    }
    if (messages.announcements.length > 0) {
      const written = await db
        .insert(announcement)
        .values([...messages.announcements])
        .onConflictDoNothing({ target: announcement.id })
        .returning({ id: announcement.id });
      inserted.announcement = written.length;
    }

    // A person's notifications and push devices (docs/slices/P2-12.md), after the people, the season, the
    // teams and the announcements they name.
    if (data.notifications.notifications.length > 0) {
      const written = await db
        .insert(notification)
        .values([...data.notifications.notifications])
        .onConflictDoNothing({ target: notification.id })
        .returning({ id: notification.id });
      inserted.notification = written.length;
    }
    if (data.notifications.devices.length > 0) {
      const written = await db
        .insert(pushSubscription)
        .values([...data.notifications.devices])
        .onConflictDoNothing({ target: pushSubscription.id })
        .returning({ id: pushSubscription.id });
      inserted.push_subscription = written.length;
    }

    // The chat's roster as sent, two unread totals and two reset requests (docs/slices/P2-14.md), after the
    // seasons and the people they name.
    if (data.chat.syncs.length > 0) {
      const written = await db
        .insert(chatRosterSync)
        .values([...data.chat.syncs])
        .onConflictDoNothing({ target: chatRosterSync.seasonId })
        .returning({ id: chatRosterSync.seasonId });
      inserted.chat_roster_sync = written.length;
    }
    if (data.chat.unread.length > 0) {
      const written = await db
        .insert(chatUnread)
        .values([...data.chat.unread])
        .onConflictDoNothing({ target: chatUnread.personId })
        .returning({ id: chatUnread.personId });
      inserted.chat_unread = written.length;
    }
    if (data.chat.resets.length > 0) {
      const written = await db
        .insert(chatResetRequest)
        .values([...data.chat.resets])
        .onConflictDoNothing({ target: chatResetRequest.id })
        .returning({ id: chatResetRequest.id });
      inserted.chat_reset_request = written.length;
    }

    // A delegation and one season's digest switched off (docs/slices/P2-11.md), after the assignment the
    // delegation comes from and the people and seasons they name.
    if (data.delegations.assignments.length > 0) {
      const written = await db
        .insert(roleAssignment)
        .values([...data.delegations.assignments])
        .onConflictDoNothing({ target: roleAssignment.id })
        .returning({ id: roleAssignment.id });
      inserted.role_assignment += written.length;
    }
    if (data.delegations.seasonPrefs.length > 0) {
      const written = await db
        .insert(notificationSeasonPref)
        .values([...data.delegations.seasonPrefs])
        .onConflictDoNothing()
        .returning({ id: notificationSeasonPref.personId });
      inserted.notification_season_pref = written.length;
    }

    // The scheduled draft of a page, then its schedule, and the record of a clone (docs/slices/P2-10.md),
    // after the pages, the seasons and the people they name.
    if (data.schedule.drafts.length > 0) {
      const written = await db
        .insert(pageRevision)
        .values([...data.schedule.drafts])
        .onConflictDoNothing({ target: pageRevision.id })
        .returning({ id: pageRevision.id });
      inserted.page_revision += written.length;
    }
    if (data.schedule.schedules.length > 0) {
      const written = await db
        .insert(pageSchedule)
        .values([...data.schedule.schedules])
        .onConflictDoNothing({ target: pageSchedule.pageId })
        .returning({ id: pageSchedule.pageId });
      inserted.page_schedule = written.length;
    }
    if (data.schedule.clones.length > 0) {
      const written = await db
        .insert(seasonClone)
        .values([...data.schedule.clones])
        .onConflictDoNothing({ target: seasonClone.seasonId })
        .returning({ id: seasonClone.seasonId });
      inserted.season_clone = written.length;
    }

    // The figures of the statistics and the system panels and the choices of the report emails
    // (docs/slices/P2-13.md), after the people the choices name. A count or a probe already there is kept.
    const reports = data.reports;
    if (reports.donate.length > 0) {
      const written = await db
        .insert(statCounter)
        .values([...reports.donate])
        .onConflictDoNothing()
        .returning({ day: statCounter.day });
      inserted.stat_counter = written.length;
    }
    if (reports.visits.length > 0) {
      const written = await db
        .insert(visitDay)
        .values([...reports.visits])
        .onConflictDoNothing()
        .returning({ day: visitDay.day });
      inserted.visit_day = written.length;
    }
    if (reports.probes.length > 0) {
      const written = await db
        .insert(systemProbe)
        .values([...reports.probes])
        .onConflictDoNothing({ target: systemProbe.id })
        .returning({ id: systemProbe.id });
      inserted.system_probe = written.length;
    }
    if (reports.prefs.length > 0) {
      const written = await db
        .insert(reportPref)
        .values([...reports.prefs])
        .onConflictDoNothing()
        .returning({ id: reportPref.personId });
      inserted.report_pref = written.length;
    }

    // The saved views of the table of applications (docs/slices/P1-S4.md), after the people who own them.
    if (data.savedViews.length > 0) {
      const written = await db
        .insert(savedView)
        .values([...data.savedViews])
        .onConflictDoNothing({ target: savedView.id })
        .returning({ id: savedView.id });
      inserted.saved_view = written.length;
    }

    // The testimonials (docs/slices/P2-09.md), after the seasons and the people they name: the guard of
    // 0040_showcase.sql lets a superuser with no context write who recorded the consent and who published.
    if (data.testimonials.length > 0) {
      const written = await db
        .insert(testimonial)
        .values([...data.testimonials])
        .onConflictDoNothing({ target: testimonial.id })
        .returning({ id: testimonial.id });
      inserted.testimonial = written.length;
    }

    // The money of the featured season (docs/slices/P3-01.md), after the teams and their members: an advance
    // goes to a leader of its team. With no context the guards of 0048_finance.sql keep who set, handed and
    // wrote each row, and the states as given. Expenses and their revisions go in one by one, an original
    // before the entry that corrects it; the revisions and events of an expense written before are not
    // written again, since a revision's number follows the last one.
    const money = data.finance;
    // The daily rates (docs/slices/P3-03.md) before the revisions, which the database rates as they go in;
    // a correction after the rate it replaces, and only when that one is the seed's. A rate there already is
    // not written again: the guard of 0052_exchange_rates.sql refuses a second correction of a rate before
    // any conflict is looked at. A rate the job stored for the same day and currency keeps its place.
    const rateIds = money.rates.map((row) => row.id);
    const seededRates = new Set(
      rateIds.length === 0
        ? []
        : (await db.select({ id: fxRate.id }).from(fxRate).where(inArray(fxRate.id, rateIds))).map(
            (row) => row.id,
          ),
    );
    const firstRates = money.rates.filter(
      (row) => !seededRates.has(row.id) && (row.replaces ?? null) === null,
    );
    if (firstRates.length > 0) {
      const written = await db
        .insert(fxRate)
        .values(firstRates)
        .onConflictDoNothing()
        .returning({ id: fxRate.id });
      inserted.fx_rate += written.length;
      for (const row of written) seededRates.add(row.id);
    }
    for (const row of money.rates) {
      const replaced = row.replaces ?? null;
      if (replaced === null || seededRates.has(row.id) || !seededRates.has(replaced)) continue;
      const written = await db
        .insert(fxRate)
        .values(row)
        .onConflictDoNothing()
        .returning({ id: fxRate.id });
      inserted.fx_rate += written.length;
    }
    if (money.hidden.length > 0) {
      const written = await db
        .insert(expenseCategoryHidden)
        .values([...money.hidden])
        .onConflictDoNothing()
        .returning({ id: expenseCategoryHidden.seasonId });
      inserted.expense_category_hidden = written.length;
    }
    if (money.budgets.length > 0) {
      const written = await db
        .insert(budget)
        .values([...money.budgets])
        .onConflictDoNothing({ target: budget.seasonId })
        .returning({ id: budget.seasonId });
      inserted.budget = written.length;
    }
    if (money.lines.length > 0) {
      const written = await db
        .insert(budgetLine)
        .values([...money.lines])
        .onConflictDoNothing()
        .returning({ id: budgetLine.seasonId });
      inserted.budget_line = written.length;
    }
    for (const row of money.allocations) {
      const written = await db
        .insert(allocation)
        .values(row)
        .onConflictDoNothing({ target: allocation.id })
        .returning({ id: allocation.id });
      inserted.allocation += written.length;
    }
    if (money.advances.length > 0) {
      const written = await db
        .insert(cashAdvance)
        .values([...money.advances])
        .onConflictDoNothing({ target: cashAdvance.id })
        .returning({ id: cashAdvance.id });
      inserted.cash_advance = written.length;
    }
    const newExpenses = new Set<string>();
    for (const row of money.expenses) {
      const written = await db
        .insert(expense)
        .values(row)
        .onConflictDoNothing({ target: expense.id })
        .returning({ id: expense.id });
      for (const each of written) newExpenses.add(each.id);
    }
    inserted.expense = newExpenses.size;
    for (const row of money.revisions) {
      if (!newExpenses.has(row.expenseId)) continue;
      await db.insert(expenseRevision).values(row);
      inserted.expense_revision += 1;
    }
    const events = money.events.filter((row) => newExpenses.has(row.expenseId));
    if (events.length > 0) {
      const written = await db
        .insert(expenseEvent)
        .values(events)
        .onConflictDoNothing({ target: expenseEvent.id })
        .returning({ id: expenseEvent.id });
      inserted.expense_event = written.length;
    }
    // What was read of receipts, joined to expenses of the seed written above, and the merchant a register
    // was confirmed for (docs/slices/P3-02.md). With no context the guards of 0051_receipts.sql keep who
    // captured each and when it was joined.
    const extractions = money.extractions.filter(
      (row) =>
        row.expenseId === null || row.expenseId === undefined || newExpenses.has(row.expenseId),
    );
    if (extractions.length > 0) {
      const written = await db
        .insert(receiptExtraction)
        .values(extractions)
        .onConflictDoNothing({ target: receiptExtraction.id })
        .returning({ id: receiptExtraction.id });
      inserted.receipt_extraction = written.length;
    }
    if (money.registers.length > 0) {
      const written = await db
        .insert(registerMerchant)
        .values([...money.registers])
        .onConflictDoNothing({ target: registerMerchant.register })
        .returning({ id: registerMerchant.register });
      inserted.register_merchant = written.length;
    }
    // The reconciliations of teams (docs/slices/P3-04.md), after every row of their money: with no context
    // the guards of 0053_money_closing.sql keep them as they stand.
    if (money.reconciliations.length > 0) {
      const written = await db
        .insert(teamReconciliation)
        .values([...money.reconciliations])
        .onConflictDoNothing({ target: teamReconciliation.teamId })
        .returning({ id: teamReconciliation.teamId });
      inserted.team_reconciliation = written.length;
    }
    // The packs of receipt photographs (docs/slices/P4-09.md): with no context the guard of
    // 0060_money_export_pack.sql keeps the state and the moments they are given.
    if (money.packs.length > 0) {
      const written = await db
        .insert(moneyExportPack)
        .values([...money.packs])
        .onConflictDoNothing({ target: moneyExportPack.id })
        .returning({ id: moneyExportPack.id });
      inserted.money_export_pack = written.length;
    }

    // The thank-you of two seasons and Nadia's Alumni role of the archived one (docs/slices/P4-01.md), after
    // the seasons and the people of the teams they name.
    if (data.alumni.roles.length > 0) {
      const written = await db
        .insert(roleAssignment)
        .values([...data.alumni.roles])
        .onConflictDoNothing({ target: roleAssignment.id })
        .returning({ id: roleAssignment.id });
      inserted.role_assignment += written.length;
    }
    if (data.alumni.thanks.length > 0) {
      const written = await db
        .insert(seasonThanks)
        .values([...data.alumni.thanks])
        .onConflictDoNothing({ target: seasonThanks.seasonId })
        .returning({ id: seasonThanks.seasonId });
      inserted.season_thanks = written.length;
    }

    // The data lifecycle (docs/slices/P4-02.md), after the people and the requests it names: the guards of
    // 0055_data_lifecycle.sql let a write with no context keep the moments and the state it was given.
    const lifecycle = data.lifecycle;
    if (lifecycle.people.length > 0) {
      const written = await db
        .insert(person)
        .values([...lifecycle.people])
        .onConflictDoNothing({ target: person.id })
        .returning({ id: person.id });
      inserted.person += written.length;
    }
    if (lifecycle.runs.length > 0) {
      const written = await db
        .insert(retentionRun)
        .values([...lifecycle.runs])
        .onConflictDoNothing({ target: [retentionRun.rule, retentionRun.ranAt] })
        .returning({ id: retentionRun.id });
      inserted.retention_run = written.length;
    }
    if (lifecycle.exports.length > 0) {
      const written = await db
        .insert(dataExport)
        .values([...lifecycle.exports])
        .onConflictDoNothing({ target: dataExport.id })
        .returning({ id: dataExport.id });
      inserted.data_export = written.length;
    }
    if (lifecycle.erasures.length > 0) {
      const written = await db
        .insert(erasure)
        .values([...lifecycle.erasures])
        .onConflictDoNothing({ target: erasure.id })
        .returning({ id: erasure.id });
      inserted.erasure = written.length;
    }

    // The surveys (docs/slices/P3-07.md), after the teams and the people they name and the questions they
    // ask: the guards of 0049_surveys.sql let a superuser with no context write a survey that is open or
    // closed, its people and their sent answers as they stand.
    const surveys = data.surveys;
    if (surveys.forms.length > 0) {
      const written = await db
        .insert(formDefinition)
        .values([...surveys.forms])
        .onConflictDoNothing({ target: formDefinition.id })
        .returning({ id: formDefinition.id });
      inserted.form_definition += written.length;
    }
    if (surveys.surveys.length > 0) {
      const written = await db
        .insert(survey)
        .values([...surveys.surveys])
        .onConflictDoNothing({ target: survey.id })
        .returning({ id: survey.id });
      inserted.survey = written.length;
    }
    if (surveys.assignments.length > 0) {
      const written = await db
        .insert(surveyAssignment)
        .values([...surveys.assignments])
        .onConflictDoNothing({ target: surveyAssignment.id })
        .returning({ id: surveyAssignment.id });
      inserted.survey_assignment = written.length;
    }
    if (surveys.responses.length > 0) {
      const written = await db
        .insert(surveyResponse)
        .values([...surveys.responses])
        .onConflictDoNothing({ target: surveyResponse.id })
        .returning({ id: surveyResponse.id });
      inserted.survey_response = written.length;
    }
    // The writes sent from devices (docs/slices/P3-06.md), after the people, the tasks and the expenses
    // their links name.
    if (data.syncWrites.length > 0) {
      const written = await db
        .insert(syncWrite)
        .values([...data.syncWrites])
        .onConflictDoNothing({ target: [syncWrite.personId, syncWrite.key] })
        .returning({ id: syncWrite.personId });
      inserted.sync_write = written.length;
    }

    await client.query('commit');
    return { database, environment: mark, inserted };
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    if (error instanceof SeedError) throw error;
    // As above, the driver's error is not kept as the cause: it could carry the address.
    throw new SeedError('failed', `The seed failed: ${messageOf(error, adminUrl)}`);
  } finally {
    await client.end().catch(() => undefined);
  }
}
