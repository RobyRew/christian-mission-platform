import { randomUUID } from 'node:crypto';

import pg from 'pg';
import { describe, expect, test } from 'vitest';

import { passwordOf } from '../src/address.ts';
import { withContext } from '../src/context.ts';
import {
  SEED_APPLICANT_ROLES,
  SEED_APPLICATIONS,
  SEED_ASSIGNMENTS,
  SEED_DATA,
  SEED_PAGE_REVISIONS,
  SEED_PAGES,
  SEED_PEOPLE,
  SEED_SEASONS,
  type SeedData,
} from '../src/seed/data.ts';
import { environmentOf, seed, SeedError } from '../src/seed/seed.ts';
import { NO_ALUMNI, SEED_ALUMNI } from '../src/seed/alumni.ts';
import { NO_LIFECYCLE, SEED_LIFECYCLE } from '../src/seed/lifecycle.ts';
import { NO_SURVEYS } from '../src/seed/surveys.ts';
import { NO_FINANCE } from '../src/seed/finance.ts';
import { NO_CAMPAIGNS } from '../src/seed/campaigns.ts';
import { NO_DELEGATIONS, SEED_DELEGATIONS } from '../src/seed/delegations.ts';
import { NO_NOTIFICATIONS } from '../src/seed/notifications.ts';
import { NO_CHAT } from '../src/seed/chat.ts';
import { NO_REPORTS } from '../src/seed/reports.ts';
import { NO_SCHEDULE, SEED_SCHEDULE } from '../src/seed/schedule.ts';
import { NO_TASKS } from '../src/seed/tasks.ts';
import { NO_TEAMS, SEED_TEAMS } from '../src/seed/teams.ts';
import { NO_TRAVEL, SEED_TRAVEL } from '../src/seed/travel.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/slices/P0-03b.md, acceptance tests 10 to 19, and docs/slices/P1-04.md, acceptance test 28 (the
// pages of the seed), with the pages of P1-07 and P1-09, the tables of P1-08 and P1-09 the seed writes, and
// the applications of P1-12 (decision 31). Each test works in a database of its own. The seed's resources are read in seed-resources.integration.test.ts.

const LONG_TIMEOUT = 60_000;
const COUNTS = {
  // Eight, and the six of P2-01's seed (the five applicants of P1-13 and an imported duplicate), and the
  // twelve accepted people of P2-03's teams.
  // docs/slices/P4-02.md: and the person an erasure left.
  // docs/slices/P4-06.md: and the Treasurer.
  // docs/slices/P4-08.md: and Samuel, an imported record to merge.
  person: 29,
  season: 2,
  // The four of A-09, the automatic Applicant role of the seven applicants and the Missionary role of the
  // accepted one; the Applicant and Missionary roles of P2-03's twelve and the three roles of its teams.
  // docs/slices/P2-11.md: and the delegation of Sam to Dan; docs/slices/P4-01.md: and Nadia's Alumni role.
  // docs/slices/P4-06.md: and the Treasurer's role.
  role_assignment: 42,
  page: 8,
  // docs/slices/P2-10.md: the eight published revisions and the scheduled draft of the mission page.
  page_revision: 9,
  // docs/slices/P4-06.md: and the Treasurer's address.
  // docs/slices/P4-08.md: and Samuel's address.
  person_contact: 28,
  notification_pref: 1,
  region: 3,
  country_region: 5,
  season_cost: 3,
  season_state_text: 2,
  season_region_contact: 1,
  // The five of P1-08, the support letter of P1-07, and P2-05's song for the missionaries and briefing for
  // the leaders.
  resource: 8,
  resource_season: 7,
  resource_item: 9,
  // docs/slices/P2-05.md: two songs, five texts of their lyrics, and the featured season's set list.
  song: 2,
  song_lyrics: 5,
  season_setlist: 2,
  contact_route: 1,
  redirect: 5,
  contact_message: 4,
  location_proposal: 1,
  contact_reply: 1,
  // The application's questions, and the two versions of the survey questions of P3-07.
  form_definition: 3,
  application: 19,
  // docs/slices/P4-06.md: and the two consents of the guardian of the teams' minor.
  consent: 6,
  application_event: 21,
  email_outbox: 2,
  // docs/slices/P4-02.md: and Mihai's request to erase his data.
  data_request: 3,
  church: 4,
  church_alias: 1,
  // docs/slices/P4-08.md: and Samuel's.
  participation: 3,
  // docs/slices/P2-03.md: five locations, three teams, eight members, one publication.
  location: 5,
  team: 3,
  team_member: 8,
  team_publication: 1,
  // docs/slices/P3-05.md: six tasks, seven assignees, five checklist items.
  task: 6,
  task_assignee: 7,
  task_check_item: 5,
  // docs/slices/P2-07.md: eight events, one of each audience and four public.
  event: 8,
  // docs/slices/P2-06.md: eighteen ticks of six people, five readings of the rules.
  checklist_state: 18,
  rules_ack: 5,
  // docs/slices/P2-04.md: two travelling children, seven travel details, six contributions.
  dependent: 2,
  travel_details: 7,
  contribution: 6,
  // docs/slices/P2-08.md: five subscribers (one left), three campaigns and a newsletter's notice, the
  // twenty-seven recipients of three of them, two announcements; docs/slices/P1-S3.md: one subscriber from the
  // box who has not confirmed; docs/slices/P4-07.md: the notice of an event and its four recipients.
  newsletter_subscription: 6,
  campaign: 5,
  campaign_recipient: 31,
  announcement: 2,
  // docs/slices/P2-12.md: four notifications of Nadia and her push device; docs/slices/P4-07.md: the reminder
  // of an event and the opening of a survey.
  notification: 6,
  push_subscription: 1,
  // docs/slices/P2-14.md: the featured season's roster as sent, two unread totals, two reset requests.
  chat_roster_sync: 1,
  chat_unread: 2,
  chat_reset_request: 2,
  // docs/slices/P2-11.md: Mara's choice of one season's digest.
  notification_season_pref: 1,
  // docs/slices/P2-10.md: the schedule of that draft, and the record that the 2027 season is a clone.
  page_schedule: 1,
  season_clone: 1,
  // docs/slices/P2-13.md: twenty days of donate presses, thirty days of visits from four countries,
  // twenty-eight probes, three choices of the report emails.
  stat_counter: 20,
  visit_day: 120,
  system_probe: 28,
  report_pref: 3,
  // docs/slices/P2-09.md: three published testimonials, one waiting, one declined.
  testimonial: 5,
  // docs/slices/P1-S4.md: Sam's two saved views (one shared) and Ana's shared one.
  saved_view: 3,
  // docs/slices/P3-01.md: the featured season's hidden category, budget, three lines and four allocations;
  // three advances; eight expenses with nine revisions and eleven events.
  expense_category_hidden: 1,
  budget: 1,
  budget_line: 3,
  allocation: 4,
  cash_advance: 3,
  expense: 8,
  expense_revision: 9,
  expense_event: 11,
  // docs/slices/P3-02.md: what was read of two receipts, and the register the market's was confirmed for.
  receipt_extraction: 2,
  register_merchant: 1,
  // docs/slices/P3-03.md: three rates a day from 23 November to 4 December, and one correction.
  fx_rate: 37,
  // docs/slices/P3-04.md: Riverside's reconciliation, confirmed by its leader and reviewed.
  team_reconciliation: 1,
  money_export_pack: 2,
  // docs/slices/P4-01.md: the thank-you of the archived season and the draft of the featured one.
  season_thanks: 2,
  // docs/slices/P4-02.md: the counts of three nightly runs of four rules and of one erasure, Elena's export,
  // the erasure done.
  retention_run: 13,
  data_export: 1,
  erasure: 1,
  // docs/slices/P3-07.md: a closed check-in, the open leader evaluation and a draft; the fourteen people they
  // were sent to; eight answers to the check-in, Radu's sent evaluation and Nadia's draft.
  survey: 3,
  survey_assignment: 14,
  survey_response: 10,
  sync_write: 7,
};
const NONE = {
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
  data_request: 0,
  church: 0,
  church_alias: 0,
  participation: 0,
  location: 0,
  team: 0,
  team_member: 0,
  team_publication: 0,
  task: 0,
  task_assignee: 0,
  task_check_item: 0,
  event: 0,
  checklist_state: 0,
  rules_ack: 0,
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
  season_thanks: 0,
  retention_run: 0,
  data_export: 0,
  erasure: 0,
  survey: 0,
  survey_assignment: 0,
  survey_response: 0,
  sync_write: 0,
};

async function on<T>(url: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** A migrated database marked as given, dropped when the work is done. */
async function marked(
  environment: string | undefined,
  work: (database: MigratedDatabase) => Promise<void>,
): Promise<void> {
  const database = await migratedDatabase(environment === undefined ? {} : { environment });
  try {
    await work(database);
  } finally {
    await database.drop();
  }
}

async function counts(database: MigratedDatabase): Promise<Record<string, number>> {
  return on(database.urls.admin, async (client) => {
    const found = await client.query<Record<keyof typeof COUNTS, string>>(
      `select (select count(*) from person) as person,
              (select count(*) from season) as season,
              (select count(*) from role_assignment) as role_assignment,
              (select count(*) from page) as page,
              (select count(*) from page_revision) as page_revision,
              (select count(*) from person_contact) as person_contact,
              (select count(*) from notification_pref) as notification_pref,
              (select count(*) from region) as region,
              (select count(*) from country_region) as country_region,
              (select count(*) from season_cost) as season_cost,
              (select count(*) from season_state_text) as season_state_text,
              (select count(*) from season_region_contact) as season_region_contact,
              (select count(*) from resource) as resource,
              (select count(*) from resource_season) as resource_season,
              (select count(*) from resource_item) as resource_item,
              (select count(*) from song) as song,
              (select count(*) from song_lyrics) as song_lyrics,
              (select count(*) from season_setlist) as season_setlist,
              -- The two built-in routes are the migration's, in every database.
              (select count(*) from contact_route where not built_in) as contact_route,
              (select count(*) from redirect) as redirect,
              (select count(*) from contact_message) as contact_message,
              (select count(*) from location_proposal) as location_proposal,
              (select count(*) from contact_reply) as contact_reply,
              (select count(*) from form_definition) as form_definition,
              (select count(*) from application) as application,
              (select count(*) from consent) as consent,
              (select count(*) from application_event) as application_event,
              (select count(*) from email_outbox) as email_outbox,
              (select count(*) from data_request) as data_request,
              (select count(*) from church) as church,
              (select count(*) from church_alias) as church_alias,
              (select count(*) from participation) as participation,
              (select count(*) from location) as location,
              (select count(*) from team) as team,
              (select count(*) from team_member) as team_member,
              (select count(*) from team_publication) as team_publication,
              (select count(*) from task) as task,
              (select count(*) from task_assignee) as task_assignee,
              (select count(*) from task_check_item) as task_check_item,
              (select count(*) from event) as event,
              (select count(*) from checklist_state) as checklist_state,
              (select count(*) from rules_ack) as rules_ack,
              (select count(*) from dependent) as dependent,
              (select count(*) from travel_details) as travel_details,
              (select count(*) from contribution) as contribution,
              (select count(*) from newsletter_subscription) as newsletter_subscription,
              (select count(*) from campaign) as campaign,
              (select count(*) from campaign_recipient) as campaign_recipient,
              (select count(*) from announcement) as announcement,
              (select count(*) from notification) as notification,
              (select count(*) from push_subscription) as push_subscription,
              (select count(*) from chat_roster_sync) as chat_roster_sync,
              (select count(*) from chat_unread) as chat_unread,
              (select count(*) from chat_reset_request) as chat_reset_request,
              (select count(*) from notification_season_pref) as notification_season_pref,
              (select count(*) from page_schedule) as page_schedule,
              (select count(*) from season_clone) as season_clone,
              (select count(*) from stat_counter) as stat_counter,
              (select count(*) from visit_day) as visit_day,
              (select count(*) from system_probe) as system_probe,
              (select count(*) from report_pref) as report_pref,
              (select count(*) from testimonial) as testimonial,
              (select count(*) from saved_view) as saved_view,
              (select count(*) from expense_category_hidden) as expense_category_hidden,
              (select count(*) from budget) as budget,
              (select count(*) from budget_line) as budget_line,
              (select count(*) from allocation) as allocation,
              (select count(*) from cash_advance) as cash_advance,
              (select count(*) from expense) as expense,
              (select count(*) from expense_revision) as expense_revision,
              (select count(*) from expense_event) as expense_event,
              (select count(*) from receipt_extraction) as receipt_extraction,
              (select count(*) from register_merchant) as register_merchant,
              (select count(*) from fx_rate) as fx_rate,
              (select count(*) from team_reconciliation) as team_reconciliation,
              (select count(*) from money_export_pack) as money_export_pack,
              (select count(*) from season_thanks) as season_thanks,
              (select count(*) from retention_run) as retention_run,
              (select count(*) from data_export) as data_export,
              (select count(*) from erasure) as erasure,
              (select count(*) from survey) as survey,
              (select count(*) from survey_assignment) as survey_assignment,
              (select count(*) from survey_response) as survey_response,
              (select count(*) from sync_write) as sync_write`,
    );
    const row = found.rows[0];
    return {
      person: Number(row?.person),
      season: Number(row?.season),
      role_assignment: Number(row?.role_assignment),
      page: Number(row?.page),
      page_revision: Number(row?.page_revision),
      person_contact: Number(row?.person_contact),
      notification_pref: Number(row?.notification_pref),
      region: Number(row?.region),
      country_region: Number(row?.country_region),
      season_cost: Number(row?.season_cost),
      season_state_text: Number(row?.season_state_text),
      season_region_contact: Number(row?.season_region_contact),
      resource: Number(row?.resource),
      resource_season: Number(row?.resource_season),
      resource_item: Number(row?.resource_item),
      song: Number(row?.song),
      song_lyrics: Number(row?.song_lyrics),
      season_setlist: Number(row?.season_setlist),
      contact_route: Number(row?.contact_route),
      redirect: Number(row?.redirect),
      contact_message: Number(row?.contact_message),
      location_proposal: Number(row?.location_proposal),
      contact_reply: Number(row?.contact_reply),
      form_definition: Number(row?.form_definition),
      application: Number(row?.application),
      consent: Number(row?.consent),
      application_event: Number(row?.application_event),
      email_outbox: Number(row?.email_outbox),
      data_request: Number(row?.data_request),
      church: Number(row?.church),
      church_alias: Number(row?.church_alias),
      participation: Number(row?.participation),
      location: Number(row?.location),
      team: Number(row?.team),
      team_member: Number(row?.team_member),
      team_publication: Number(row?.team_publication),
      task: Number(row?.task),
      task_assignee: Number(row?.task_assignee),
      task_check_item: Number(row?.task_check_item),
      event: Number(row?.event),
      checklist_state: Number(row?.checklist_state),
      rules_ack: Number(row?.rules_ack),
      dependent: Number(row?.dependent),
      travel_details: Number(row?.travel_details),
      contribution: Number(row?.contribution),
      newsletter_subscription: Number(row?.newsletter_subscription),
      campaign: Number(row?.campaign),
      campaign_recipient: Number(row?.campaign_recipient),
      announcement: Number(row?.announcement),
      notification: Number(row?.notification),
      push_subscription: Number(row?.push_subscription),
      chat_roster_sync: Number(row?.chat_roster_sync),
      chat_unread: Number(row?.chat_unread),
      chat_reset_request: Number(row?.chat_reset_request),
      notification_season_pref: Number(row?.notification_season_pref),
      page_schedule: Number(row?.page_schedule),
      season_clone: Number(row?.season_clone),
      stat_counter: Number(row?.stat_counter),
      visit_day: Number(row?.visit_day),
      system_probe: Number(row?.system_probe),
      report_pref: Number(row?.report_pref),
      testimonial: Number(row?.testimonial),
      saved_view: Number(row?.saved_view),
      expense_category_hidden: Number(row?.expense_category_hidden),
      budget: Number(row?.budget),
      budget_line: Number(row?.budget_line),
      allocation: Number(row?.allocation),
      cash_advance: Number(row?.cash_advance),
      expense: Number(row?.expense),
      expense_revision: Number(row?.expense_revision),
      expense_event: Number(row?.expense_event),
      receipt_extraction: Number(row?.receipt_extraction),
      register_merchant: Number(row?.register_merchant),
      fx_rate: Number(row?.fx_rate),
      team_reconciliation: Number(row?.team_reconciliation),
      money_export_pack: Number(row?.money_export_pack),
      season_thanks: Number(row?.season_thanks),
      retention_run: Number(row?.retention_run),
      data_export: Number(row?.data_export),
      erasure: Number(row?.erasure),
      survey: Number(row?.survey),
      survey_assignment: Number(row?.survey_assignment),
      survey_response: Number(row?.survey_response),
      sync_write: Number(row?.sync_write),
    };
  });
}

async function failureOf(work: Promise<unknown>): Promise<unknown> {
  return work.then(
    () => undefined,
    (error: unknown) => error,
  );
}

const PERSON_COLUMNS = `id, given_name, family_name, birth_date::text as birth_date, country, city, locale,
  source, account_sub`;
const SEASON_COLUMNS = `id, slug, name, kind, time_zone, featured, state,
  registration_opens_on::text as registration_opens_on, registration_closes_on::text as registration_closes_on,
  training_day::text as training_day, starts_on::text as starts_on, ends_on::text as ends_on,
  evaluation_day::text as evaluation_day, training_venue, training_address, training_hour::text as training_hour`;
const ASSIGNMENT_COLUMNS = `id, person_id, role, scope_type, season_id, ends_at, granted_by, delegated_from,
  reason, revoked_at, active`;
const PAGE_COLUMNS = `id, key`;
const REVISION_COLUMNS = `id, page_id, number, status, blocks, created_by, version, published_at, published_by`;

interface Rows {
  people: Record<string, unknown>[];
  seasons: Record<string, unknown>[];
  assignments: Record<string, unknown>[];
  pages: Record<string, unknown>[];
  revisions: Record<string, unknown>[];
}

/** The rows of the five tables with the columns the seed writes, in order of id. */
async function rowsOf(database: MigratedDatabase): Promise<Rows> {
  return on(database.urls.admin, async (client) => ({
    people: (await client.query(`select ${PERSON_COLUMNS} from person order by id`)).rows,
    seasons: (await client.query(`select ${SEASON_COLUMNS} from season order by id`)).rows,
    assignments: (
      await client.query(`select ${ASSIGNMENT_COLUMNS} from role_assignment order by id`)
    ).rows,
    pages: (await client.query(`select ${PAGE_COLUMNS} from page order by id`)).rows,
    revisions: (await client.query(`select ${REVISION_COLUMNS} from page_revision order by id`))
      .rows,
  }));
}

/** Every column of the tables the seed writes, timestamps included, as text. */
async function everything(database: MigratedDatabase): Promise<string[]> {
  return on(database.urls.admin, async (client) => {
    const out: string[] = [];
    for (const table of [
      'person',
      'season',
      'role_assignment',
      'page',
      'page_revision',
      'person_contact',
      'notification_pref',
      'region',
      'country_region',
      'season_cost',
      'season_state_text',
      'season_region_contact',
      'resource',
      'resource_season',
      'resource_item',
      'song',
      'song_lyrics',
      'season_setlist',
      'contact_route',
      'redirect',
      'contact_message',
      'location_proposal',
      'contact_reply',
      'form_definition',
      'application',
      'consent',
      'application_event',
      'email_outbox',
      'data_request',
      'church',
      'church_alias',
      'participation',
      'location',
      'team',
      'team_member',
      'team_publication',
      'task',
      'task_assignee',
      'task_check_item',
      'event',
      'checklist_state',
      'rules_ack',
      'dependent',
      'travel_details',
      'contribution',
      'newsletter_subscription',
      'campaign',
      'campaign_recipient',
      'announcement',
      'notification',
      'push_subscription',
      'chat_roster_sync',
      'chat_unread',
      'chat_reset_request',
      'notification_season_pref',
      'page_schedule',
      'season_clone',
      'stat_counter',
      'visit_day',
      'system_probe',
      'report_pref',
      'testimonial',
      'saved_view',
      'expense_category_hidden',
      'budget',
      'budget_line',
      'allocation',
      'cash_advance',
      'expense',
      'expense_revision',
      'expense_event',
      'receipt_extraction',
      'register_merchant',
      'fx_rate',
      'team_reconciliation',
      'money_export_pack',
      'season_thanks',
      'retention_run',
      'data_export',
      'erasure',
      'survey',
      'survey_assignment',
      'survey_response',
      'sync_write',
    ]) {
      const found = await client.query<{ row: string }>(
        // In the order of the whole row: the rows of a person have no id of their own.
        `select t::text as row from ${table} t order by t::text`,
      );
      out.push(...found.rows.map((each) => each.row));
    }
    return out;
  });
}

const orNull = (value: unknown): unknown => (value === undefined ? null : value);

// With the person an erasure left (docs/slices/P4-02.md), who has no contact.
const expectedPeople = [...SEED_PEOPLE, ...SEED_TEAMS.people, ...SEED_LIFECYCLE.people]
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((row) => ({
    id: row.id,
    given_name: row.givenName,
    family_name: row.familyName,
    birth_date: orNull(row.birthDate),
    country: orNull(row.country),
    city: orNull(row.city),
    locale: row.locale,
    source: row.source,
    account_sub: orNull(row.accountSub),
  }));

const expectedSeasons = [...SEED_SEASONS]
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    kind: row.kind,
    time_zone: row.timeZone,
    featured: row.featured,
    state: row.state,
    registration_opens_on: orNull(row.registrationOpensOn),
    registration_closes_on: orNull(row.registrationClosesOn),
    training_day: orNull(row.trainingDay),
    starts_on: orNull(row.startsOn),
    ends_on: orNull(row.endsOn),
    evaluation_day: orNull(row.evaluationDay),
    training_venue: orNull(row.trainingVenue),
    training_address: orNull(row.trainingAddress),
    training_hour: orNull(row.trainingHour),
  }));

// With the delegation of docs/slices/P2-11.md, which has a delegator, a source and an end, and the Alumni role
// of docs/slices/P4-01.md.
const expectedAssignments = [
  ...SEED_ASSIGNMENTS,
  ...SEED_APPLICANT_ROLES,
  ...SEED_TEAMS.seasonRoles,
  ...SEED_TEAMS.teamRoles,
  ...SEED_DELEGATIONS.assignments,
  ...SEED_ALUMNI.roles,
]
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((row) => ({
    id: row.id,
    person_id: row.personId,
    role: row.role,
    scope_type: row.scopeType,
    season_id: orNull(row.seasonId),
    ends_at: orNull(row.endsAt),
    granted_by: orNull(row.grantedBy),
    delegated_from: orNull(row.delegatedFrom),
    reason: orNull(row.reason),
    revoked_at: null,
    active: row.active ?? true,
  }));

const expectedPages = [...SEED_PAGES]
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((row) => ({ id: row.id, key: row.key }));

// The published revisions and the scheduled draft of docs/slices/P2-10.md, which has no publication.
const expectedRevisions = [...SEED_PAGE_REVISIONS, ...SEED_SCHEDULE.drafts]
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((row) => ({
    id: row.id,
    page_id: row.pageId,
    number: row.number,
    status: row.status,
    blocks: row.blocks,
    created_by: row.createdBy,
    version: 1,
    published_at: row.publishedAt ?? null,
    published_by: row.publishedBy ?? null,
  }));

function first<T>(list: readonly T[]): T {
  const [item] = list;
  if (item === undefined) throw new Error('The list is empty.');
  return item;
}

function anaId(): string {
  const found = SEED_PEOPLE.find((row) => row.givenName === 'Ana');
  if (found === undefined) throw new Error('Ana is not in the seed.');
  return found.id;
}

describe('the seed of a database marked development', () => {
  test(
    'writes exactly the rows of the data, and says which database, which environment and how many',
    async () => {
      await marked('development', async (database) => {
        const result = await seed({ adminUrl: database.urls.admin });

        expect(result).toEqual({
          database: database.name,
          environment: 'development',
          inserted: COUNTS,
        });
        const rows = await rowsOf(database);
        expect(rows.people).toEqual(expectedPeople);
        expect(rows.seasons).toEqual(expectedSeasons);
        expect(rows.assignments).toEqual(expectedAssignments);
        expect(rows.pages).toEqual(expectedPages);
        expect(rows.revisions).toEqual(expectedRevisions);
        expect(await counts(database)).toEqual(COUNTS);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'given the same data explicitly writes the same rows',
    async () => {
      await marked('development', async (database) => {
        const result = await seed({ adminUrl: database.urls.admin, data: SEED_DATA });

        expect(result.inserted).toEqual(COUNTS);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'run a second time writes nothing and leaves every row, created_at included, as it was',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        const before = await everything(database);

        const again = await seed({ adminUrl: database.urls.admin });

        expect(again.inserted).toEqual(NONE);
        expect(again.environment).toBe('development');
        expect(await everything(database)).toEqual(before);
        // The rows the seed writes, and the two built-in routes of the migration.
        expect(before).toHaveLength(Object.values(COUNTS).reduce((sum, rows) => sum + rows, 0) + 2);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'leaves a row that is there as it is, even when the data says something else',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        const changed: SeedData = {
          ...SEED_DATA,
          people: SEED_PEOPLE.map((row) => ({ ...row, city: 'Changed Town' })),
        };

        const result = await seed({ adminUrl: database.urls.admin, data: changed });

        expect(result.inserted).toEqual(NONE);
        expect((await rowsOf(database)).people).toEqual(expectedPeople);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'leaves a published revision as it is, even when the data holds other blocks for it',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        const changed: SeedData = {
          ...SEED_DATA,
          pages: SEED_PAGES.map((row) => ({ ...row, key: `${row.key}-renamed` })),
          pageRevisions: SEED_PAGE_REVISIONS.map((row) => ({ ...row, blocks: [], number: 2 })),
        };

        const result = await seed({ adminUrl: database.urls.admin, data: changed });

        expect(result.inserted).toEqual(NONE);
        const rows = await rowsOf(database);
        expect(rows.pages).toEqual(expectedPages);
        expect(rows.revisions).toEqual(expectedRevisions);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'writes only the assignment that was deleted, when one seeded assignment is gone',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        const gone = first(SEED_ASSIGNMENTS.filter((row) => row.role === 'director'));
        // An assignment is never deleted (docs/slices/P1-02.md): for a row to be gone, the guard of the
        // table is taken off for the one statement, as only its owner or a superuser can.
        await on(database.urls.admin, async (client) => {
          await client.query('alter table role_assignment disable trigger role_assignment_guard');
          await client.query('delete from role_assignment where id = $1', [gone.id]);
          await client.query(
            'alter table role_assignment enable always trigger role_assignment_guard',
          );
        });
        expect((await counts(database))['role_assignment']).toBe(COUNTS.role_assignment - 1);

        const result = await seed({ adminUrl: database.urls.admin });

        expect(result.inserted).toEqual({ ...NONE, role_assignment: 1 });
        const rows = await rowsOf(database);
        expect(rows.assignments).toEqual(expectedAssignments);
        expect(rows.people).toEqual(expectedPeople);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('the pages of the seed', () => {
  test(
    'are published: the view the public site reads gives each to web_ro, with its blocks',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });

        const found = await on(database.urls.web, (client) =>
          client.query<{ key: string; blocks: unknown; published_at: Date }>(
            'select key, blocks, published_at from page_public order by key',
          ),
        );

        const byKey = new Map(SEED_PAGES.map((row) => [row.id, row.key]));
        const expected = SEED_PAGE_REVISIONS.map((row) => ({
          key: byKey.get(row.pageId),
          blocks: row.blocks,
          published_at: row.publishedAt,
        })).sort((a, b) => String(a.key).localeCompare(String(b.key)));
        expect(found.rows).toEqual(expected);
        expect(found.rows.map((row) => row.key)).toEqual([
          'about',
          'contact',
          'get-involved',
          'home',
          'mission',
          'privacy',
          'rules',
          'terms',
        ]);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'are each one page with one published revision, numbered 1, written and published by a person of the seed',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });

        const rows = await rowsOf(database);
        const people = new Set(SEED_PEOPLE.map((row) => row.id));
        // Beside them, the one scheduled draft of docs/slices/P2-10.md.
        const published = rows.revisions.filter((row) => row['status'] === 'published');
        expect(
          rows.revisions.filter((row) => row['status'] === 'draft').map((row) => row['id']),
        ).toEqual(SEED_SCHEDULE.drafts.map((row) => row.id));
        expect(published).toHaveLength(rows.pages.length);
        expect(new Set(published.map((row) => row['page_id']))).toEqual(
          new Set(rows.pages.map((row) => row['id'])),
        );
        for (const row of published) {
          expect(row['number']).toBe(1);
          expect(row['status']).toBe('published');
          expect(people.has(String(row['created_by']))).toBe(true);
          expect(people.has(String(row['published_by']))).toBe(true);
        }
        // No picture: the seed holds no file, so no revision names an asset.
        const media = await on(database.urls.admin, (client) =>
          client.query('select 1 from page_revision_media'),
        );
        expect(media.rows).toEqual([]);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('the addresses and the choices of the seed', () => {
  test(
    'are one verified address on example.org for each person, unique, and one choice of notices',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });

        const found = await on(database.urls.admin, async (client) => ({
          contacts: (
            await client.query<{ person_id: string; email: string; verified: boolean }>(
              'select person_id, email, verified_at is not null as verified from person_contact order by person_id',
            )
          ).rows,
          prefs: (
            await client.query<{ person_id: string; kind: string; enabled: boolean }>(
              'select person_id, kind, enabled from notification_pref',
            )
          ).rows,
        }));

        expect(found.contacts.map((row) => row.person_id)).toEqual(
          [...SEED_PEOPLE, ...SEED_TEAMS.people].map((row) => row.id).sort(),
        );
        // Every address is verified but those of Ioan and Samuel, whom imported lists name
        // (docs/slices/P2-01.md, P4-08.md).
        const imported = SEED_PEOPLE.filter((row) =>
          ['Ioan', 'Samuel'].includes(row.givenName),
        ).map((row) => row.id);
        expect(imported).toHaveLength(2);
        for (const row of found.contacts) {
          expect(row.verified).toBe(!imported.includes(row.person_id));
          expect(row.email).toMatch(/^[a-z]+(\.example)?@example\.org$/);
        }
        expect(new Set(found.contacts.map((row) => row.email)).size).toBe(found.contacts.length);
        const ana = SEED_PEOPLE.find((row) => row.givenName === 'Ana');
        expect(found.contacts.find((row) => row.person_id === ana?.id)?.email).toBe(
          'ana@example.org',
        );
        const mara = SEED_PEOPLE.find((row) => row.givenName === 'Mara');
        expect(found.prefs).toEqual([
          { person_id: mara?.id, kind: 'contact_alert', enabled: false },
        ]);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stop it when an address belongs to a person outside the seed, before anything is written',
    async () => {
      await marked('development', async (database) => {
        const stranger = randomUUID();
        await on(database.urls.admin, async (client) => {
          await client.query(
            `insert into person (id, given_name, family_name, source) values ($1, 'Zephyrine', 'Quillfeather', 'self')`,
            [stranger],
          );
          await client.query(
            `insert into person_contact (person_id, email) values ($1, 'zq@example.org')`,
            [stranger],
          );
        });

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        // The person is found first: the seed looks at the people before their rows.
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'person' });
        expect((error as SeedError).message).not.toContain('zq@example.org');
        expect(await counts(database)).toEqual({ ...NONE, person: 1, person_contact: 1 });
      });
    },
    LONG_TIMEOUT,
  );
});

describe('the mark of a database', () => {
  test.each([undefined, 'production', 'Development', ''])(
    'refuses a database marked %j, names the mark or says there is none, and leaves the tables empty',
    async (environment) => {
      await marked(environment, async (database) => {
        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ name: 'SeedError', code: 'environment' });
        expect((error as SeedError).table).toBeUndefined();
        const message = (error as SeedError).message;
        expect(message).toContain(database.name);
        if (environment === undefined || environment === '') {
          expect(message).toMatch(/no mark|none|not marked|carries no/i);
        } else {
          expect(message).toContain(environment);
        }
        expect(message).toContain('development');
        expect(message).toContain('ci');
        expect(message).toContain('staging');
        expect(await counts(database)).toEqual(NONE);
      });
    },
    LONG_TIMEOUT,
  );

  test.each(['ci', 'staging'])(
    'accepts a database marked %s, writes the rows and returns that environment',
    async (environment) => {
      await marked(environment, async (database) => {
        const result = await seed({ adminUrl: database.urls.admin });

        expect(result).toEqual({ database: database.name, environment, inserted: COUNTS });
        expect(await counts(database)).toEqual(COUNTS);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'is read from the database as a whole: environmentOf gives the stored mark, and nothing for a database without one',
    async () => {
      await marked('ci', async (database) => {
        expect(await on(database.urls.admin, environmentOf)).toBe('ci');
      });
      await marked(undefined, async (database) => {
        expect(await on(database.urls.admin, environmentOf)).toBeUndefined();
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'is not read from a setting given to a role in that database, nor from the session',
    async () => {
      await marked(undefined, async (database) => {
        await on(database.urls.admin, async (client) => {
          const who = await client.query<{ name: string }>('select current_user as name');
          const role = client.escapeIdentifier(first(who.rows).name);
          await client.query(
            `alter role ${role} in database ${client.escapeIdentifier(database.name)} set platform.environment = 'development'`,
          );
        });

        await on(database.urls.admin, async (client) => {
          // The session sees the value the role was given; the stored mark of the database is not it.
          const seen = await client.query<{ value: string }>(
            `select current_setting('platform.environment', true) as value`,
          );
          expect(first(seen.rows).value).toBe('development');
          expect(await environmentOf(client)).toBeUndefined();
          await client.query(`set platform.environment = 'development'`);
          expect(await environmentOf(client)).toBeUndefined();
        });
        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'environment' });
        expect(await counts(database)).toEqual(NONE);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('the mark of a database, for migrator who owns it', () => {
  test(
    'can be neither written nor removed: only a superuser sets a parameter the server does not know',
    async () => {
      await marked('ci', async (database) => {
        await on(database.urls.migrator, async (client) => {
          const name = client.escapeIdentifier(database.name);
          for (const statement of [
            `alter database ${name} set platform.environment = 'development'`,
            `alter database ${name} reset platform.environment`,
          ]) {
            const error = await failureOf(client.query(statement));
            expect(error).toMatchObject({ code: '42501' });
          }
          // Resetting everything removes what the role may set, and the mark is not that.
          await client.query(`alter database ${name} reset all`);
        });

        expect(await on(database.urls.admin, environmentOf)).toBe('ci');
      });
      await marked(undefined, async (database) => {
        await on(database.urls.migrator, async (client) => {
          const error = await failureOf(
            client.query(
              `alter database ${client.escapeIdentifier(database.name)} set platform.environment = 'development'`,
            ),
          );
          expect(error).toMatchObject({ code: '42501' });
        });

        expect(await on(database.urls.admin, environmentOf)).toBeUndefined();
        expect(await failureOf(seed({ adminUrl: database.urls.admin }))).toMatchObject({
          code: 'environment',
        });
      });
    },
    LONG_TIMEOUT,
  );
});

describe('a database of a test', () => {
  test(
    "is created as the platform's is: UTF-8, compared by the built-in locale C.UTF-8",
    async () => {
      await marked(undefined, async (database) => {
        const found = await on(database.urls.admin, (client) =>
          client.query<{ provider: string; locale: string | null; encoding: string }>(
            `select datlocprovider as provider, datlocale as locale,
                    pg_encoding_to_char(encoding) as encoding
               from pg_database where datname = current_database()`,
          ),
        );

        expect(found.rows).toEqual([{ provider: 'b', locale: 'C.UTF-8', encoding: 'UTF8' }]);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('rows the seed did not write', () => {
  test(
    'stop it on a person, before anything is written, without a name of that person in the message',
    async () => {
      await marked('development', async (database) => {
        await on(database.urls.admin, (client) =>
          client.query(
            `insert into person (id, given_name, family_name, source) values ($1, 'Zephyrine', 'Quillfeather', 'self')`,
            [randomUUID()],
          ),
        );

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'person' });
        const message = (error as SeedError).message;
        expect(message).toContain('person');
        expect(message).not.toContain('Zephyrine');
        expect(message).not.toContain('Quillfeather');
        expect(await counts(database)).toEqual({ ...NONE, person: 1 });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stop it on a season, before anything is written',
    async () => {
      await marked('development', async (database) => {
        await on(database.urls.admin, (client) =>
          client.query(
            `insert into season (id, slug, name, time_zone) values ($1, 'someone-elses-season', '{"en": "Elsewhere"}', 'UTC')`,
            [randomUUID()],
          ),
        );

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'season' });
        const message = (error as SeedError).message;
        expect(message).toContain('season');
        expect(message).not.toContain('someone-elses-season');
        expect(message).not.toContain('Elsewhere');
        expect(await counts(database)).toEqual({ ...NONE, season: 1 });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stop it on a role assignment, naming that table',
    async () => {
      await marked('development', async (database) => {
        await on(database.urls.admin, async (client) => {
          // A person of the seed, so that only the assignment is foreign.
          const ana = first(SEED_PEOPLE);
          await client.query(
            `insert into person (id, given_name, family_name, source) values ($1, $2, $3, $4)`,
            [ana.id, ana.givenName, ana.familyName, ana.source],
          );
          await client.query(
            `insert into role_assignment (person_id, role, scope_type) values ($1, 'editor', 'org')`,
            [ana.id],
          );
        });

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'role_assignment' });
        expect(await counts(database)).toEqual({ ...NONE, person: 1, role_assignment: 1 });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stop it on a page, before anything is written, without its key in the message',
    async () => {
      await marked('development', async (database) => {
        await on(database.urls.admin, (client) =>
          client.query(`insert into page (key) values ('someone-elses-page')`),
        );

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'page' });
        const message = (error as SeedError).message;
        expect(message).toContain('page');
        expect(message).not.toContain('someone-elses-page');
        expect(await counts(database)).toEqual({ ...NONE, page: 1 });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stop it on a revision of a seeded page that the seed did not write, and leave every row as it was',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        // A draft opened on a page of the seed by a person of the seed: only the revision is foreign.
        await on(database.urls.admin, (client) =>
          client.query(
            `insert into page_revision (page_id, number, blocks, created_by) values ($1, 2, '[]', $2)`,
            [first(SEED_PAGES).id, anaId()],
          ),
        );
        const before = await everything(database);

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'page_revision' });
        expect((error as SeedError).message).toContain('page_revision');
        expect(await everything(database)).toEqual(before);
        expect(await counts(database)).toEqual({
          ...COUNTS,
          page_revision: COUNTS.page_revision + 1,
        });
      });
    },
    LONG_TIMEOUT,
  );
});

describe('a message of the contact form the seed did not write', () => {
  test(
    'stops it, before anything is written, without its sender or its text in the message',
    async () => {
      // docs/slices/P1-09.md, ruling 31: a message holds what a visitor wrote, as the public site stores it.
      await marked('development', async (database) => {
        await on(database.urls.web, (client) =>
          client.query(
            `select submit_contact_message($1::uuid, 'message', 'general', 'en', 'Vera Example',
                                           'vera@example.org', 'An example question.', null)`,
            [randomUUID()],
          ),
        );

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'contact_message' });
        for (const words of ['Vera', 'vera@example.org', 'An example question']) {
          expect((error as SeedError).message).not.toContain(words);
        }
        expect(await counts(database)).toEqual({ ...NONE, contact_message: 1 });
      });
    },
    LONG_TIMEOUT,
  );
});

describe('rows of the tables of resources and routes the seed did not write', () => {
  test(
    'stop it on a resource, before anything is written, without its title in the message',
    async () => {
      await marked('development', async (database) => {
        await on(database.urls.admin, (client) =>
          client.query(
            `insert into resource (kind, title, position) values ('game', '{"en": "Elsewhere game"}', 1)`,
          ),
        );

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'resource' });
        expect((error as SeedError).message).not.toContain('Elsewhere game');
        expect(await counts(database)).toEqual({ ...NONE, resource: 1 });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stop it on a route of the contact form, before anything is written, without its key in the message',
    async () => {
      await marked('development', async (database) => {
        await on(database.urls.admin, (client) =>
          client.query(
            `insert into contact_route (key, label, addressed_role, position)
             values ('someone_elses_route', '{"en": "Elsewhere"}', 'director', 5)`,
          ),
        );

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'contact_route' });
        expect((error as SeedError).message).not.toContain('someone_elses_route');
        expect(await counts(database)).toEqual({ ...NONE, contact_route: 1 });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stop it on an old address of someone else, before anything is written, without the address in the message',
    async () => {
      await marked('development', async (database) => {
        await on(database.urls.admin, (client) =>
          client.query(
            `insert into redirect (source, target) values ('/someone-elses-page', '/about')`,
          ),
        );

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'redirect' });
        expect((error as SeedError).message).not.toContain('someone-elses-page');
        expect(await counts(database)).toEqual({ ...NONE, redirect: 1 });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    "stop it on a row of the content tool's ledger, before anything is written",
    async () => {
      await marked('development', async (database) => {
        await on(database.urls.admin, (client) =>
          client.query(
            `insert into content_load (item, entity, entity_id, digest)
             values ('redirects:someone-elses', 'redirect', '/someone-elses-page', repeat('a', 64))`,
          ),
        );

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'content_load' });
        expect(await counts(database)).toEqual(NONE);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('the route of the contact form the seed adds', () => {
  test(
    'is offered by the public view after general, beside the hidden location route, and leaves the built-in routes as they were',
    async () => {
      await marked('development', async (database) => {
        const builtIn = async (): Promise<unknown[]> =>
          on(database.urls.admin, async (client) => {
            const found = await client.query<Record<string, unknown>>(
              `select key, label, addressed_person, addressed_role, listed, position, version
                 from contact_route where built_in order by key`,
            );
            return found.rows;
          });
        const before = await builtIn();

        await seed({ adminUrl: database.urls.admin });

        const offered = await on(database.urls.web, (client) =>
          client.query<{ key: string; label: unknown }>(
            'select key, label from contact_route_public order by position, key',
          ),
        );
        expect(offered.rows.map((row) => row.key)).toEqual(['general', 'director']);
        const route = await on(database.urls.admin, (client) =>
          client.query<{ addressed_role: string; addressed_person: string | null }>(
            `select addressed_role, addressed_person from contact_route where key = 'director'`,
          ),
        );
        expect(route.rows).toEqual([{ addressed_role: 'director', addressed_person: null }]);
        expect(await builtIn()).toEqual(before);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('records of what was done', () => {
  const STRANGER = '0b5e7a11-0000-4000-8000-00000000beef';

  test.each([
    [
      'audit_event',
      `insert into audit_event (actor_person, action, entity) values ($1, 'person.update', 'person')`,
    ],
    [
      'data_access_event',
      `insert into data_access_event (actor_person, kind, subject, row_count) values ($1, 'read', 'person', 1)`,
    ],
  ] as const)(
    'stop it when %s holds one by a person outside the seed, before anything is written',
    async (table, statement) => {
      await marked('development', async (database) => {
        await on(database.urls.admin, (client) => client.query(statement, [STRANGER]));

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table });
        expect((error as SeedError).message).toContain(table);
        expect((error as SeedError).message).not.toContain(STRANGER);
        expect(await counts(database)).toEqual(NONE);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'do not stop it when a person of the seed or a job did them, and a second run still writes nothing',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        await on(database.urls.admin, async (client) => {
          await client.query(
            `insert into audit_event (actor_person, action, entity) values ($1, 'session.start', 'session')`,
            [anaId()],
          );
          await client.query(
            `insert into audit_event (actor_system, action, entity) values ('digest', 'digest.send', 'digest')`,
          );
          await client.query(
            `insert into data_access_event (actor_person, kind, subject, row_count) values ($1, 'read', 'person', 3)`,
            [anaId()],
          );
        });

        const again = await seed({ adminUrl: database.urls.admin });

        expect(again.inserted).toEqual(NONE);
        expect(await counts(database)).toEqual(COUNTS);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('a seed that fails', () => {
  test(
    'with an assignment that names a person who does not exist leaves none of the people and seasons of that data',
    async () => {
      await marked('development', async (database) => {
        const data: SeedData = {
          people: SEED_PEOPLE,
          seasons: SEED_SEASONS,
          assignments: [
            ...SEED_ASSIGNMENTS.slice(0, 1),
            { ...first(SEED_ASSIGNMENTS), id: randomUUID(), personId: randomUUID() },
          ],
          pages: [],
          pageRevisions: [],
          contacts: [],
          notificationPrefs: [],
          regions: [],
          countryRegions: [],
          seasonCosts: [],
          seasonStateTexts: [],
          seasonContacts: [],
          resources: [],
          resourceSeasons: [],
          resourceItems: [],
          songs: [],
          songLyrics: [],
          setlists: [],
          contactRoutes: [],
          redirects: [],
          contactMessages: [],
          locationProposals: [],
          contactReplies: [],
          applicantRoles: [],
          formDefinitions: [],
          applications: [],
          consents: [],
          applicationEvents: [],
          emails: [],
          dataRequests: [],
          churches: [],
          churchAliases: [],
          participations: [],
          checklistStates: [],
          rulesAcks: [],
          teams: NO_TEAMS,
          events: [],
          tasks: NO_TASKS,
          travel: NO_TRAVEL,
          campaigns: NO_CAMPAIGNS,
          notifications: NO_NOTIFICATIONS,
          chat: NO_CHAT,
          delegations: NO_DELEGATIONS,
          schedule: NO_SCHEDULE,
          reports: NO_REPORTS,
          testimonials: [],
          savedViews: [],
          finance: NO_FINANCE,
          alumni: NO_ALUMNI,
          lifecycle: NO_LIFECYCLE,
          surveys: NO_SURVEYS,
          syncWrites: [],
        };

        const error = await failureOf(seed({ adminUrl: database.urls.admin, data }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'failed' });
        expect(await counts(database)).toEqual(NONE);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'does not hold the password of the address, in its plain or its percent-encoded form',
    async () => {
      await marked('development', async (database) => {
        // The password is the id of a row: the server's message for an id that is not a UUID holds it.
        let address = database.urls.admin;
        let password = passwordOf(address);
        if (password === undefined) {
          // A socket's `trust` method does not read the password, so one is added.
          password = 'pw/with@odd:chars%41';
          // A host address has a user before `@`; a socket address (`postgres:///db?host=…&user=…`) has
          // none, and is given the superuser's name with the password.
          const secret = encodeURIComponent(password);
          address = /^postgres(?:ql)?:\/\/[^:@/]+@/.test(address)
            ? address.replace(/^(postgres(?:ql)?:\/\/[^:@/]+)@/, `$1:${secret}@`)
            : address.replace(/^(postgres(?:ql)?:\/\/)\//, `$1postgres:${secret}@/`);
          expect(passwordOf(address)).toBe(password);
          expect(address).not.toBe(database.urls.admin);
        }
        const data: SeedData = {
          people: [{ ...first(SEED_PEOPLE), id: password }],
          seasons: [],
          assignments: [],
          pages: [],
          pageRevisions: [],
          contacts: [],
          notificationPrefs: [],
          regions: [],
          countryRegions: [],
          seasonCosts: [],
          seasonStateTexts: [],
          seasonContacts: [],
          resources: [],
          resourceSeasons: [],
          resourceItems: [],
          songs: [],
          songLyrics: [],
          setlists: [],
          contactRoutes: [],
          redirects: [],
          contactMessages: [],
          locationProposals: [],
          contactReplies: [],
          applicantRoles: [],
          formDefinitions: [],
          applications: [],
          consents: [],
          applicationEvents: [],
          emails: [],
          dataRequests: [],
          churches: [],
          churchAliases: [],
          participations: [],
          checklistStates: [],
          rulesAcks: [],
          teams: NO_TEAMS,
          events: [],
          tasks: NO_TASKS,
          travel: NO_TRAVEL,
          campaigns: NO_CAMPAIGNS,
          notifications: NO_NOTIFICATIONS,
          chat: NO_CHAT,
          delegations: NO_DELEGATIONS,
          schedule: NO_SCHEDULE,
          reports: NO_REPORTS,
          testimonials: [],
          savedViews: [],
          finance: NO_FINANCE,
          alumni: NO_ALUMNI,
          lifecycle: NO_LIFECYCLE,
          surveys: NO_SURVEYS,
          syncWrites: [],
        };

        const error = await failureOf(seed({ adminUrl: address, data }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'failed' });
        const message = (error as SeedError).message;
        expect(message).not.toBe('');
        expect(message).not.toContain(password);
        expect(message).not.toContain(encodeURIComponent(password));
        expect(await counts(database)).toEqual(NONE);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'with an address that leads nowhere is a failure of the seed',
    async () => {
      const error = await failureOf(
        seed({ adminUrl: 'postgres://postgres:pw@127.0.0.1:1/nothing' }),
      );

      expect(error).toBeInstanceOf(SeedError);
      expect(error).toMatchObject({ code: 'failed' });
      expect((error as SeedError).message).not.toContain(':pw@');
    },
    LONG_TIMEOUT,
  );
});

describe('two seeds at the same moment', () => {
  test(
    'both end without error, together write each row once, and leave each row there once',
    async () => {
      await marked('development', async (database) => {
        const [one, two] = await Promise.all([
          seed({ adminUrl: database.urls.admin }),
          seed({ adminUrl: database.urls.admin }),
        ]);

        for (const table of Object.keys(COUNTS) as (keyof typeof COUNTS)[]) {
          expect(one.inserted[table] + two.inserted[table], table).toBe(COUNTS[table]);
        }
        expect(await counts(database)).toEqual(COUNTS);
        const rows = await rowsOf(database);
        expect(rows.people).toEqual(expectedPeople);
        expect(rows.seasons).toEqual(expectedSeasons);
        expect(rows.assignments).toEqual(expectedAssignments);
        expect(rows.pages).toEqual(expectedPages);
        expect(rows.revisions).toEqual(expectedRevisions);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('the seeded rows under row security', () => {
  test(
    'are read by app_rw with no context as nothing, and with Ana as the actor as her row and her assignment only',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        const ana = anaId();
        const anaAssignment = first(SEED_ASSIGNMENTS.filter((row) => row.personId === ana));

        await on(database.urls.app, async (client) => {
          const people = await client.query('select id from person');
          const assignments = await client.query('select id from role_assignment');
          expect(people.rows).toEqual([]);
          expect(assignments.rows).toEqual([]);

          await withContext(
            client,
            { actor: { person: ana, permissions: [], regions: [], seasons: [], teams: [] } },
            async (inside) => {
              const seenPeople = await inside.query<{ id: string }>('select id from person');
              const seenAssignments = await inside.query<{ id: string }>(
                'select id from role_assignment',
              );
              expect(seenPeople.rows.map((row) => row.id)).toEqual([ana]);
              expect(seenAssignments.rows.map((row) => row.id)).toEqual([anaAssignment.id]);
            },
          );
        });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'write no audit or data access record',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });

        await on(database.urls.admin, async (client) => {
          const found = await client.query<{ audit: string; access: string }>(
            `select (select count(*) from audit_event) as audit,
                    (select count(*) from data_access_event) as access`,
          );
          expect(found.rows).toEqual([{ audit: '0', access: '0' }]);
        });
      });
    },
    LONG_TIMEOUT,
  );
});

describe('the applications of the seed (docs/slices/P1-12.md, decision 31)', () => {
  function applicationOf(status: string): (typeof SEED_APPLICATIONS)[number] {
    return first(SEED_APPLICATIONS.filter((row) => row.status === status));
  }

  test(
    'are written past the guard with what the database derives, and the database adds no Applicant role of its own',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });

        const found = await on(database.urls.admin, async (client) => ({
          applications: (
            await client.query<Record<string, unknown>>(
              `select a.id, a.status, a.step, a.minor, a.returnee, a.country, r.key as region, a.version,
                      a.submitted_at is not null as sent, a.idempotency_key is not null as keyed
                 from application a left join region r on r.id = a.region_id
                order by a.id`,
            )
          ).rows,
          applicants: (
            await client.query<{ id: string }>(
              `select id from role_assignment where role = 'applicant' order by id`,
            )
          ).rows,
          email: (
            await client.query<Record<string, unknown>>(
              `select kind, state, recipient, recipient_class, subject, body_text, body_html,
                      sent_at is not null as sent
                 from email_outbox where kind = 'application.received'`,
            )
          ).rows,
          form: (
            await client.query<{ status: string; questions: number }>(
              `select status, jsonb_array_length(schema -> 'questions') as questions from form_definition
                where kind = 'application'`,
            )
          ).rows,
        }));

        const draft = applicationOf('draft');
        const sent = applicationOf('submitted');
        expect(found.applications).toEqual(
          [
            {
              id: draft.id,
              status: 'draft',
              step: 'church',
              minor: false,
              returnee: false,
              country: 'ES',
              region: 'west',
              version: 2,
              sent: false,
              keyed: false,
            },
            {
              id: sent.id,
              status: 'submitted',
              step: 'review',
              minor: false,
              returnee: false,
              country: 'MD',
              region: 'east',
              version: 9,
              sent: true,
              keyed: true,
            },
            // The five of P1-13's seed: Mihai a minor, Claire of a country of no region.
            ...[
              ['in_review', true, 'RO', 'east', 10],
              ['accepted', false, 'ES', 'west', 11],
              ['waitlisted', false, 'US', 'americas', 11],
              ['declined', false, 'FR', null, 11],
              ['withdrawn', false, 'MD', 'east', 10],
            ].map(([status, minor, country, region, version]) => ({
              id: applicationOf(String(status)).id,
              status,
              step: 'review',
              minor,
              returnee: false,
              country,
              region,
              version,
              sent: true,
              keyed: true,
            })),
            // The twelve accepted people of P2-03's teams, each of a country of a region; all adults but
            // Petru, 17 on the season's first day (docs/slices/P4-06.md).
            ...SEED_TEAMS.applications.map((row) => {
              const country = String((row.core as { country?: unknown }).country);
              return {
                id: row.id,
                status: 'accepted',
                step: 'review',
                minor: (row.core as { givenName?: unknown }).givenName === 'Petru',
                returnee: false,
                country,
                region: { RO: 'east', MD: 'east', ES: 'west', US: 'americas', CA: 'americas' }[
                  country
                ],
                version: 3,
                sent: true,
                keyed: true,
              };
            }),
          ].sort((a, b) => a.id.localeCompare(b.id)),
        );
        expect(found.applicants.map((row) => row.id)).toEqual(
          [...SEED_APPLICANT_ROLES, ...SEED_TEAMS.seasonRoles]
            .filter((row) => row.role === 'applicant')
            .map((row) => row.id)
            .sort(),
        );
        expect(found.email).toEqual([
          {
            kind: 'application.received',
            state: 'sent',
            recipient: 'elena.example@example.org',
            recipient_class: 'C2',
            subject: null,
            body_text: null,
            body_html: null,
            sent: true,
          },
        ]);
        expect(found.form).toEqual([{ status: 'published', questions: 3 }]);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'hold no sealed row, no request to a guardian and no file, and as dependents only the travelling children of P2-04',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });

        const found = await on(database.urls.admin, (client) =>
          client.query<Record<string, string>>(
            `select (select count(*) from application_medical) as medical,
                    (select count(*) from application_pastor) as pastor,
                    (select count(*) from application_guardian) as guardian,
                    (select count(*) from application_sensitive_answer) as sensitive,
                    (select count(*) from guardian_consent_request) as requests,
                    (select count(*) from dependent) as dependents,
                    (select count(*) from document) as documents`,
          ),
        );

        expect(found.rows).toEqual([
          {
            medical: '0',
            pastor: '0',
            guardian: '0',
            sensitive: '0',
            requests: '0',
            dependents: String(SEED_TRAVEL.dependents.length),
            documents: '0',
          },
        ]);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'are read by each applicant in a context of their own as their own only, and by app_rw with no context as nothing',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        const draft = applicationOf('draft');
        const sent = applicationOf('submitted');

        await on(database.urls.app, async (client) => {
          const none = await client.query(
            `select (select count(*) from application) as applications,
                    (select count(*) from consent) as consents,
                    (select count(*) from application_event) as events`,
          );
          expect(none.rows).toEqual([{ applications: '0', consents: '0', events: '0' }]);

          for (const [own, consents, events] of [
            [sent, 4, 2],
            [draft, 0, 1],
          ] as const) {
            await withContext(
              client,
              {
                actor: {
                  person: own.personId,
                  permissions: [],
                  regions: [],
                  seasons: [],
                  teams: [],
                },
              },
              async (inside) => {
                const seen = await inside.query<{ id: string }>('select id from application');
                const counted = await inside.query<{ consents: string; events: string }>(
                  `select (select count(*) from consent) as consents,
                          (select count(*) from application_event) as events`,
                );
                expect(seen.rows.map((row) => row.id)).toEqual([own.id]);
                expect(counted.rows).toEqual([
                  { consents: String(consents), events: String(events) },
                ]);
              },
            );
          }
        });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'with what the demo did later by people of the seed and by jobs, do not stop a second run, which writes nothing',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        const sam = first(SEED_PEOPLE.filter((row) => row.givenName === 'Sam')).id;
        await on(database.urls.admin, async (client) => {
          // A draft of the next version of the season's questions, opened by its Coordinator.
          await client.query(
            `insert into form_definition (season_id, kind, version, schema, created_by)
             values ($1, 'application', 2, '{"questions": []}', $2)`,
            [first(SEED_SEASONS).id, sam],
          );
          // A dependent added to the draft by its applicant, and a message a job queued.
          await client.query(
            `insert into dependent (application_id, position, name, age, tshirt_size)
             values ($1, 0, 'Pip Example', 7, '7-8')`,
            [applicationOf('draft').id],
          );
          await client.query(
            `insert into email_outbox (id, priority, kind, state, recipient, locale, queued_by_system,
                                       subject, body_text, body_html)
             values ($1, 1, 'digest', 'queued', 'sam@example.org', 'en', 'digest', 'Digest', 'x', 'x')`,
            [randomUUID()],
          );
        });

        const again = await seed({ adminUrl: database.urls.admin });

        expect(again.inserted).toEqual(NONE);
        expect(await counts(database)).toEqual({
          ...COUNTS,
          form_definition: COUNTS.form_definition + 1,
          email_outbox: COUNTS.email_outbox + 1,
          dependent: COUNTS.dependent + 1,
        });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stop it when a person outside the seed has applied, before anything is written, naming no value',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        const stranger = randomUUID();
        await on(database.urls.admin, async (client) => {
          await client.query(
            `insert into person (id, given_name, family_name, source) values ($1, 'Zephyrine', 'Example', 'self')`,
            [stranger],
          );
          await client.query(
            `insert into application (season_id, person_id, form_definition_id, core)
             values ($1, $2, $3, '{"city": "Elsewhere Example"}')`,
            [first(SEED_SEASONS).id, stranger, applicationOf('draft').formDefinitionId],
          );
        });
        const before = await everything(database);

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        // The person is found first: the seed looks at the people before their rows.
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'person' });
        expect((error as SeedError).message).not.toContain('Zephyrine');
        expect((error as SeedError).message).not.toContain('Elsewhere');
        expect(await everything(database)).toEqual(before);
      });
    },
    LONG_TIMEOUT,
  );
});
