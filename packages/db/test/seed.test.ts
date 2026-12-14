import { textRef } from '@platform/apply/consents';
import { isRoleKey, ROLES } from '@platform/core/access/catalogue';
import { isLocale, translate } from '@platform/i18n';
import { getTableColumns } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';

import {
  application,
  applicationEvent,
  consent,
  contactRoute,
  emailOutbox,
  formDefinition,
  person,
  resource,
  resourceItem,
  resourceSeason,
  roleAssignment,
  season,
} from '../src/schema.ts';
import {
  SEED_APPLICANT_ROLES,
  SEED_APPLICATION_EVENTS,
  SEED_APPLICATIONS,
  SEED_ASSIGNMENTS,
  SEED_CHURCH_ALIASES,
  SEED_CHURCHES,
  SEED_CONSENTS,
  SEED_CONTACT_MESSAGES,
  SEED_CONTACT_REPLIES,
  SEED_CONTACT_ROUTES,
  SEED_LOCATION_PROPOSALS,
  SEED_REDIRECTS,
  SEED_CONTACTS,
  SEED_DATA,
  SEED_DATA_REQUESTS,
  SEED_EMAILS,
  SEED_FORM_DEFINITIONS,
  SEED_PAGE_REVISIONS,
  SEED_PAGES,
  SEED_PARTICIPATIONS,
  SEED_PEOPLE,
  SEED_RESOURCE_ITEMS,
  SEED_RESOURCE_SEASONS,
  SEED_RESOURCES,
  SEED_SETLISTS,
  SEED_SONG_LYRICS,
  SEED_SONGS,
  SEED_SEASONS,
  type SeedData,
} from '../src/seed/data.ts';
import { NO_ALUMNI, SEED_ALUMNI } from '../src/seed/alumni.ts';
import { NO_CAMPAIGNS, SEED_CAMPAIGN_ROWS } from '../src/seed/campaigns.ts';
import { NO_DELEGATIONS, SEED_DELEGATIONS } from '../src/seed/delegations.ts';
import { NO_NOTIFICATIONS, SEED_NOTIFICATIONS } from '../src/seed/notifications.ts';
import { NO_CHAT, SEED_CHAT } from '../src/seed/chat.ts';
import { NO_LIFECYCLE, SEED_LIFECYCLE } from '../src/seed/lifecycle.ts';
import { NO_REPORTS, SEED_REPORT_ROWS } from '../src/seed/reports.ts';
import { NO_SCHEDULE, SEED_SCHEDULE } from '../src/seed/schedule.ts';
import { SEED_CHECKLIST_STATES, SEED_RULES_ACKS } from '../src/seed/checklists.ts';
import { SEED_EVENTS } from '../src/seed/events.ts';
import { seedIds } from '../src/seed/seed.ts';
import { SEED_TESTIMONIALS } from '../src/seed/showcase.ts';
import { SEED_SAVED_VIEWS } from '../src/seed/views.ts';
import { NO_TASKS, SEED_TASKS } from '../src/seed/tasks.ts';
import { NO_FINANCE, SEED_FINANCE } from '../src/seed/finance.ts';
import { NO_TEAMS, SEED_TEAMS } from '../src/seed/teams.ts';
import { NO_TRAVEL, SEED_TRAVEL } from '../src/seed/travel.ts';
import { NO_SURVEYS, SEED_SURVEYS } from '../src/seed/surveys.ts';
import { SEED_SYNC_WRITES } from '../src/seed/sync.ts';

// docs/slices/P0-03b.md, acceptance tests 1 to 5. Nothing here connects to a database. Tests 6 to 9, which
// read the tool and the workflow of CI, are in tools/db/seed-local.test.ts.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCALES = ['en', 'ro', 'es'];
const SOURCES = ['self', 'imported', 'staff'];
const KINDS = ['mission', 'event', 'training'];
const STATES = [
  'draft',
  'announced',
  'registration_open',
  'preparation',
  'in_mission',
  'thanks',
  'archived',
];

/** Whether an optional column of a row holds a value. */
function present<T>(value: T | null | undefined): value is T {
  return value !== undefined && value !== null;
}

function first<T>(list: readonly T[]): T {
  const [item] = list;
  if (item === undefined) throw new Error('The list is empty.');
  return item;
}

/** The `is_translation` function of 0004_base_tables.sql, in TypeScript. */
function isTranslation(value: unknown, longest: number): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  if (!entries.some(([language]) => language === 'en')) return false;
  return entries.every(
    ([language, words]) =>
      LOCALES.includes(language) &&
      typeof words === 'string' &&
      words !== '' &&
      words.length <= longest,
  );
}

const allIds = (data: SeedData): string[] => [
  ...data.people.map((row) => row.id),
  ...data.seasons.map((row) => row.id),
  ...data.assignments.map((row) => row.id),
  ...data.pages.map((row) => row.id),
  ...data.pageRevisions.map((row) => row.id),
  ...data.resources.map((row) => row.id),
  ...data.applicantRoles.map((row) => row.id),
  ...data.formDefinitions.map((row) => row.id),
  ...data.applications.map((row) => row.id),
  ...data.consents.map((row) => row.id),
  ...data.applicationEvents.map((row) => row.id),
  ...data.emails.map((row) => row.id),
  ...data.contactMessages.flatMap((row) => [row.id, row.submissionId]),
  ...data.contactReplies.map((row) => row.id),
  ...data.dataRequests.map((row) => row.id),
  ...data.churches.map((row) => row.id),
  ...data.churchAliases.map((row) => row.id),
  ...data.participations.map((row) => row.id),
  ...data.teams.people.map((row) => row.id),
  ...data.teams.seasonRoles.map((row) => row.id),
  ...data.teams.applications.map((row) => row.id),
  ...data.teams.consents.map((row) => row.id),
  ...data.teams.locations.map((row) => row.id),
  ...data.teams.teams.map((row) => row.id),
  ...data.teams.members.map((row) => row.id),
  ...data.teams.teamRoles.map((row) => row.id),
  ...data.events.map((row) => row.id),
  ...data.tasks.tasks.map((row) => row.id),
  ...data.tasks.items.map((row) => row.id),
  ...data.rulesAcks.map((row) => row.id),
  ...data.travel.dependents.map((row) => row.id),
  ...data.campaigns.subscriptions.map((row) => row.id),
  ...data.campaigns.campaigns.map((row) => row.id),
  ...data.campaigns.recipients.map((row) => row.id),
  ...data.campaigns.announcements.map((row) => row.id),
  ...data.notifications.notifications.map((row) => row.id),
  ...data.notifications.devices.map((row) => row.id),
  ...data.delegations.assignments.map((row) => row.id),
  ...data.schedule.drafts.map((row) => row.id),
  ...data.reports.probes.map((row) => row.id),
  ...data.testimonials.map((row) => row.id),
  ...data.savedViews.map((row) => row.id),
  ...data.finance.allocations.map((row) => row.id),
  ...data.finance.advances.map((row) => row.id),
  ...data.finance.expenses.map((row) => row.id),
  ...data.finance.events.map((row) => row.id),
  ...data.finance.extractions.map((row) => row.id),
  ...data.finance.rates.map((row) => row.id),
  ...data.alumni.roles.map((row) => row.id),
  ...data.surveys.forms.map((row) => row.id),
  ...data.surveys.surveys.map((row) => row.id),
  ...data.surveys.assignments.map((row) => row.id),
  ...data.surveys.responses.map((row) => row.id),
  ...data.lifecycle.people.map((row) => row.id),
  ...data.lifecycle.exports.map((row) => row.id),
  ...data.lifecycle.erasures.map((row) => row.id),
];

describe('the ids of the seed', () => {
  test('are UUIDs, each one once across every table', () => {
    const ids = allIds(SEED_DATA);

    // The rows of P1-12 (decision 31): two applicant roles, the questions, two applications, four
    // consents and three events; two emails; those of P1-09 (decision 20): four messages, each with the
    // id of its submission, and a reply. The eight resources are the five of P1-08, the support letter and
    // the two of P2-05 for the portal (a song for the missionaries, a briefing for the leaders).
    // The two requests about one's data of P2-02. Those of P2-01 ("The seed"): six more people, five
    // applicant roles and a Missionary role, five applications and their eighteen events, four churches, a
    // spelling and two participations.
    // Those of P2-03 (./src/seed/teams.ts): twelve people, their applicant and missionary roles, their
    // applications, five locations, three teams, eight members and three roles of a team. The eight events of
    // P2-07 (./src/seed/events.ts). The five readings of the rules of P2-06 (./src/seed/checklists.ts). The
    // two travelling children of P2-04 (./src/seed/travel.ts). Those of P2-08 (./src/seed/campaigns.ts): five
    // subscribers, three campaigns and a newsletter's notice, twenty-seven recipients and two announcements,
    // and P4-07's notice of an event with its four recipients. Those of P2-12 (./src/seed/notifications.ts):
    // four notifications and a push device, and P4-07's reminder of an event and opening of a survey. The scheduled draft
    // of P2-10 (./src/seed/schedule.ts). The delegation of P2-11 (./src/seed/delegations.ts). The five
    // testimonials of P2-09 (./src/seed/showcase.ts).
    // The twenty-eight probes of P2-13 (./src/seed/reports.ts). The subscriber of P1-S3 who has not
    // confirmed (./src/seed/campaigns.ts) and the three saved views of P1-S4 (./src/seed/views.ts). The six
    // tasks and five checklist items of P3-05 (./src/seed/tasks.ts).
    // The twenty-eight probes of P2-13 (./src/seed/reports.ts). The Alumni role of P4-01
    // (./src/seed/alumni.ts). Those of P3-07 (./src/seed/surveys.ts): two versions of survey questions,
    // three surveys, fourteen people they were sent to and ten responses. Those of P3-01
    // (./src/seed/finance.ts): four allocations, three advances, eight expenses and eleven events, and the two
    // captures of receipts of P3-02. The thirty-seven daily rates of P3-03. Those of P4-02
    // (./src/seed/lifecycle.ts): Mihai's request to erase, the person an erasure left, an export and the
    // erasure. Those of P4-06: the Treasurer and the role, and the two consents of the minor's guardian.
    // Those of P4-08: Samuel, an imported record to merge into Sam, and his participation.
    expect(ids).toHaveLength(
      6 +
        5 +
        8 +
        2 +
        4 +
        8 +
        8 +
        8 +
        2 +
        1 +
        2 +
        4 +
        3 +
        2 +
        4 * 2 +
        1 +
        2 +
        (6 + 6 + 5 + 18) +
        (4 + 1 + 2) +
        (12 + 24 + 12 + 5 + 3 + 8 + 3) +
        8 +
        5 +
        2 +
        (6 + 5 + 31 + 2) +
        (6 + 1) +
        1 +
        1 +
        5 +
        28 +
        3 +
        1 +
        (2 + 3 + 14 + 10) +
        (4 + 3 + 8 + 11 + 2) +
        37 +
        (1 + 1 + 1 + 1) +
        (1 + 1 + 2) +
        (1 + 1),
    );
    for (const id of ids) expect(id).toMatch(UUID);
    expect(new Set(ids.map((id) => id.toLowerCase())).size).toBe(ids.length);
  });

  test('are the ones seedIds gives, per table and in the order of the data', () => {
    expect(seedIds(SEED_DATA)).toEqual({
      person: [...SEED_PEOPLE, ...SEED_TEAMS.people, ...SEED_LIFECYCLE.people].map((row) => row.id),
      season: SEED_SEASONS.map((row) => row.id),
      role_assignment: [
        ...SEED_ASSIGNMENTS,
        ...SEED_APPLICANT_ROLES,
        ...SEED_TEAMS.seasonRoles,
        ...SEED_TEAMS.teamRoles,
        ...SEED_DELEGATIONS.assignments,
        ...SEED_ALUMNI.roles,
      ].map((row) => row.id),
      page: SEED_PAGES.map((row) => row.id),
      page_revision: [...SEED_PAGE_REVISIONS, ...SEED_SCHEDULE.drafts].map((row) => row.id),
      person_contact: [...SEED_PEOPLE, ...SEED_TEAMS.people].map((row) => row.id),
      notification_pref: [first(SEED_PEOPLE.filter((row) => row.givenName === 'Mara')).id],
      region: SEED_DATA.regions.map((row) => row.id),
      country_region: [...new Set(SEED_DATA.countryRegions.map((row) => row.regionId))],
      season_cost: [first(SEED_SEASONS).id],
      season_state_text: [first(SEED_SEASONS).id],
      season_region_contact: [first(SEED_SEASONS).id],
      resource: SEED_RESOURCES.map((row) => row.id),
      resource_season: [...new Set(SEED_RESOURCE_SEASONS.map((row) => row.resourceId))],
      resource_item: [...new Set(SEED_RESOURCE_ITEMS.map((row) => row.resourceId))],
      song: SEED_SONGS.map((row) => row.resourceId),
      song_lyrics: [...new Set(SEED_SONG_LYRICS.map((row) => row.resourceId))],
      season_setlist: [first(SEED_SEASONS).id],
      contact_route: ['director'],
      redirect: SEED_REDIRECTS.map((row) => row.source),
      contact_message: SEED_CONTACT_MESSAGES.map((row) => row.id),
      location_proposal: SEED_LOCATION_PROPOSALS.map((row) => row.messageId),
      contact_reply: SEED_CONTACT_REPLIES.map((row) => row.messageId),
      form_definition: SEED_FORM_DEFINITIONS.map((row) => row.id),
      application: [...SEED_APPLICATIONS, ...SEED_TEAMS.applications].map((row) => row.id),
      consent: [...SEED_CONSENTS, ...SEED_TEAMS.consents].map((row) => row.id),
      application_event: SEED_APPLICATION_EVENTS.map((row) => row.id),
      email_outbox: SEED_EMAILS.map((row) => row.id),
      location: SEED_TEAMS.locations.map((row) => row.id),
      team: SEED_TEAMS.teams.map((row) => row.id),
      team_member: SEED_TEAMS.members.map((row) => row.id),
      team_publication: [first(SEED_SEASONS).id],
      task: SEED_TASKS.tasks.map((row) => row.id),
      task_assignee: [...new Set(SEED_TASKS.assignees.map((row) => row.taskId))],
      task_check_item: SEED_TASKS.items.map((row) => row.id),
      data_request: SEED_DATA_REQUESTS.map((row) => row.id),
      church: SEED_CHURCHES.map((row) => row.id),
      church_alias: SEED_CHURCH_ALIASES.map((row) => row.id),
      participation: SEED_PARTICIPATIONS.map((row) => row.id),
      checklist_state: [...new Set(SEED_CHECKLIST_STATES.map((row) => row.personId))],
      rules_ack: SEED_RULES_ACKS.map((row) => row.id),
      event: SEED_EVENTS.map((row) => row.id),
      dependent: SEED_TRAVEL.dependents.map((row) => row.id),
      travel_details: SEED_TRAVEL.travelDetails.map((row) => row.applicationId),
      contribution: SEED_TRAVEL.contributions.map((row) => row.applicationId),
      newsletter_subscription: SEED_CAMPAIGN_ROWS.subscriptions.map((row) => row.id),
      campaign: SEED_CAMPAIGN_ROWS.campaigns.map((row) => row.id),
      campaign_recipient: [...new Set(SEED_CAMPAIGN_ROWS.recipients.map((row) => row.campaignId))],
      announcement: SEED_CAMPAIGN_ROWS.announcements.map((row) => row.id),
      notification: [...new Set(SEED_NOTIFICATIONS.notifications.map((row) => row.personId))],
      push_subscription: [...new Set(SEED_NOTIFICATIONS.devices.map((row) => row.personId))],
      chat_roster_sync: SEED_CHAT.syncs.map((row) => row.seasonId),
      chat_unread: SEED_CHAT.unread.map((row) => row.personId),
      chat_reset_request: SEED_CHAT.resets.map((row) => row.id),
      notification_season_pref: [
        ...new Set(SEED_DELEGATIONS.seasonPrefs.map((row) => row.personId)),
      ],
      page_schedule: SEED_SCHEDULE.schedules.map((row) => row.pageId),
      season_clone: SEED_SCHEDULE.clones.map((row) => row.seasonId),
      stat_counter: SEED_REPORT_ROWS.donate.map(
        (row) => `${row.day}:${row.kind}:${row.country}:${row.referrer}`,
      ),
      visit_day: SEED_REPORT_ROWS.visits.map((row) => `${row.day}:${row.country}`),
      system_probe: SEED_REPORT_ROWS.probes.map((row) => row.id),
      report_pref: [...new Set(SEED_REPORT_ROWS.prefs.map((row) => row.personId))],
      testimonial: SEED_TESTIMONIALS.map((row) => row.id),
      saved_view: SEED_SAVED_VIEWS.map((row) => row.id),
      expense_category_hidden: [...new Set(SEED_FINANCE.hidden.map((row) => row.seasonId))],
      budget: SEED_FINANCE.budgets.map((row) => row.seasonId),
      budget_line: [...new Set(SEED_FINANCE.lines.map((row) => row.seasonId))],
      allocation: SEED_FINANCE.allocations.map((row) => row.id),
      cash_advance: SEED_FINANCE.advances.map((row) => row.id),
      expense: SEED_FINANCE.expenses.map((row) => row.id),
      expense_revision: [...new Set(SEED_FINANCE.revisions.map((row) => row.expenseId))],
      expense_event: SEED_FINANCE.events.map((row) => row.id),
      receipt_extraction: SEED_FINANCE.extractions.map((row) => row.id),
      register_merchant: SEED_FINANCE.registers.map((row) => row.register),
      fx_rate: SEED_FINANCE.rates.map((row) => row.id),
      team_reconciliation: SEED_FINANCE.reconciliations.map((row) => row.teamId),
      money_export_pack: SEED_FINANCE.packs.map((row) => row.id),
      season_thanks: SEED_ALUMNI.thanks.map((row) => row.seasonId),
      retention_run: SEED_LIFECYCLE.runs.map(
        (row) => `${row.rule}:${row.ranAt instanceof Date ? row.ranAt.toISOString() : ''}`,
      ),
      data_export: SEED_LIFECYCLE.exports.map((row) => row.id),
      erasure: SEED_LIFECYCLE.erasures.map((row) => row.id),
      survey: SEED_SURVEYS.surveys.map((row) => row.id),
      survey_assignment: SEED_SURVEYS.assignments.map((row) => row.id),
      survey_response: SEED_SURVEYS.responses.map((row) => row.id),
      sync_write: [...new Set(SEED_SYNC_WRITES.map((row) => row.personId))],
    });
    expect(SEED_DATA.people).toBe(SEED_PEOPLE);
    expect(SEED_DATA.seasons).toBe(SEED_SEASONS);
    expect(SEED_DATA.assignments).toBe(SEED_ASSIGNMENTS);
    expect(SEED_DATA.pages).toBe(SEED_PAGES);
    expect(SEED_DATA.pageRevisions).toBe(SEED_PAGE_REVISIONS);
    expect(SEED_DATA.resources).toBe(SEED_RESOURCES);
    expect(SEED_DATA.resourceSeasons).toBe(SEED_RESOURCE_SEASONS);
    expect(SEED_DATA.resourceItems).toBe(SEED_RESOURCE_ITEMS);
    expect(SEED_DATA.songs).toBe(SEED_SONGS);
    expect(SEED_DATA.songLyrics).toBe(SEED_SONG_LYRICS);
    expect(SEED_DATA.setlists).toBe(SEED_SETLISTS);
    expect(SEED_DATA.contactRoutes).toBe(SEED_CONTACT_ROUTES);
    expect(SEED_DATA.applicantRoles).toBe(SEED_APPLICANT_ROLES);
    expect(SEED_DATA.formDefinitions).toBe(SEED_FORM_DEFINITIONS);
    expect(SEED_DATA.applications).toBe(SEED_APPLICATIONS);
    expect(SEED_DATA.consents).toBe(SEED_CONSENTS);
    expect(SEED_DATA.applicationEvents).toBe(SEED_APPLICATION_EVENTS);
    expect(SEED_DATA.emails).toBe(SEED_EMAILS);
    expect(SEED_DATA.teams).toBe(SEED_TEAMS);
    expect(SEED_DATA.dataRequests).toBe(SEED_DATA_REQUESTS);
    expect(SEED_DATA.churches).toBe(SEED_CHURCHES);
    expect(SEED_DATA.churchAliases).toBe(SEED_CHURCH_ALIASES);
    expect(SEED_DATA.participations).toBe(SEED_PARTICIPATIONS);
    expect(SEED_DATA.checklistStates).toBe(SEED_CHECKLIST_STATES);
    expect(SEED_DATA.rulesAcks).toBe(SEED_RULES_ACKS);
    expect(SEED_DATA.events).toBe(SEED_EVENTS);
    expect(SEED_DATA.tasks).toBe(SEED_TASKS);
    expect(SEED_DATA.travel).toBe(SEED_TRAVEL);
    expect(SEED_DATA.campaigns).toBe(SEED_CAMPAIGN_ROWS);
    expect(SEED_DATA.notifications).toBe(SEED_NOTIFICATIONS);
    expect(SEED_DATA.chat).toBe(SEED_CHAT);
    expect(SEED_DATA.delegations).toBe(SEED_DELEGATIONS);
    expect(SEED_DATA.schedule).toBe(SEED_SCHEDULE);
    expect(SEED_DATA.reports).toBe(SEED_REPORT_ROWS);
    expect(SEED_DATA.testimonials).toBe(SEED_TESTIMONIALS);
    expect(SEED_DATA.savedViews).toBe(SEED_SAVED_VIEWS);
    expect(SEED_DATA.finance).toBe(SEED_FINANCE);
    expect(SEED_DATA.alumni).toBe(SEED_ALUMNI);
    expect(SEED_DATA.lifecycle).toBe(SEED_LIFECYCLE);
    expect(SEED_DATA.surveys).toBe(SEED_SURVEYS);
    expect(SEED_DATA.syncWrites).toBe(SEED_SYNC_WRITES);
  });

  test('are listed in the order of the data for any data, and a table without rows has none', () => {
    const data: SeedData = {
      people: [{ ...first(SEED_PEOPLE) }],
      seasons: [],
      assignments: [],
      pages: [],
      pageRevisions: [{ ...first(SEED_PAGE_REVISIONS) }],
      contacts: [],
      notificationPrefs: [],
      regions: [],
      countryRegions: [],
      seasonCosts: [],
      seasonStateTexts: [],
      seasonContacts: [],
      resources: [],
      resourceSeasons: [],
      resourceItems: [{ ...first(SEED_RESOURCE_ITEMS) }],
      songs: [],
      songLyrics: [],
      setlists: [],
      contactRoutes: [],
      redirects: [],
      contactMessages: [],
      locationProposals: [],
      contactReplies: [],
      applicantRoles: [{ ...first(SEED_APPLICANT_ROLES) }],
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

    expect(seedIds(data)).toEqual({
      person: [first(SEED_PEOPLE).id],
      season: [],
      role_assignment: [first(SEED_APPLICANT_ROLES).id],
      page: [],
      page_revision: [first(SEED_PAGE_REVISIONS).id],
      person_contact: [],
      notification_pref: [],
      region: [],
      country_region: [],
      season_cost: [],
      season_state_text: [],
      season_region_contact: [],
      resource: [],
      resource_season: [],
      resource_item: [first(SEED_RESOURCE_ITEMS).resourceId],
      song: [],
      song_lyrics: [],
      season_setlist: [],
      contact_route: [],
      redirect: [],
      contact_message: [],
      location_proposal: [],
      contact_reply: [],
      form_definition: [],
      application: [],
      consent: [],
      application_event: [],
      email_outbox: [],
      location: [],
      team: [],
      team_member: [],
      team_publication: [],
      task: [],
      task_assignee: [],
      task_check_item: [],
      data_request: [],
      church: [],
      church_alias: [],
      participation: [],
      checklist_state: [],
      rules_ack: [],
      event: [],
      dependent: [],
      travel_details: [],
      contribution: [],
      newsletter_subscription: [],
      campaign: [],
      campaign_recipient: [],
      announcement: [],
      notification: [],
      push_subscription: [],
      chat_roster_sync: [],
      chat_unread: [],
      chat_reset_request: [],
      notification_season_pref: [],
      page_schedule: [],
      season_clone: [],
      stat_counter: [],
      visit_day: [],
      system_probe: [],
      report_pref: [],
      testimonial: [],
      saved_view: [],
      expense_category_hidden: [],
      budget: [],
      budget_line: [],
      allocation: [],
      cash_advance: [],
      expense: [],
      expense_revision: [],
      expense_event: [],
      receipt_extraction: [],
      register_merchant: [],
      fx_rate: [],
      team_reconciliation: [],
      money_export_pack: [],
      season_thanks: [],
      retention_run: [],
      data_export: [],
      erasure: [],
      survey: [],
      survey_assignment: [],
      survey_response: [],
      sync_write: [],
    });
  });
});

describe('the rows of the seed against the checks of 0004_base_tables.sql', () => {
  test.each(SEED_PEOPLE.map((row) => [row.givenName, row] as const))('the person %s', (_, row) => {
    expect(row.givenName.length).toBeGreaterThanOrEqual(1);
    expect(row.givenName.length).toBeLessThanOrEqual(100);
    expect(row.familyName.length).toBeGreaterThanOrEqual(1);
    expect(row.familyName.length).toBeLessThanOrEqual(100);
    if (row.country !== undefined && row.country !== null) {
      expect(row.country).toMatch(/^[A-Z]{2}$/);
    }
    if (row.city !== undefined && row.city !== null) {
      expect(row.city.length).toBeLessThanOrEqual(100);
    }
    expect(LOCALES).toContain(row.locale);
    expect(SOURCES).toContain(row.source);
    if (row.accountSub !== undefined && row.accountSub !== null) {
      expect(row.accountSub).not.toBe('');
      expect(row.accountSub.length).toBeLessThanOrEqual(200);
    }
  });

  test('the account ids are unique', () => {
    const subs = SEED_PEOPLE.flatMap((row) => (!present(row.accountSub) ? [] : [row.accountSub]));

    expect(new Set(subs).size).toBe(subs.length);
  });

  test.each(SEED_SEASONS.map((row) => [row.slug, row] as const))('the season %s', (_, row) => {
    expect(row.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(row.slug.length).toBeLessThanOrEqual(60);
    expect(isTranslation(row.name, 200)).toBe(true);
    expect(KINDS).toContain(row.kind);
    expect(STATES).toContain(row.state);
    expect(row.timeZone).not.toBe('');
    expect(row.timeZone.length).toBeLessThanOrEqual(64);
    // ISO dates compare as text.
    if (present(row.registrationOpensOn) && present(row.registrationClosesOn)) {
      expect(row.registrationClosesOn >= row.registrationOpensOn).toBe(true);
    }
    if (present(row.startsOn) && present(row.endsOn)) {
      expect(row.endsOn >= row.startsOn).toBe(true);
    }
    if (present(row.trainingVenue)) expect(row.trainingVenue.length).toBeLessThanOrEqual(200);
    if (present(row.trainingAddress)) expect(row.trainingAddress.length).toBeLessThanOrEqual(300);
  });

  test.each(SEED_ASSIGNMENTS.map((row) => [row.id, row] as const))(
    'the role assignment %s',
    (_, row) => {
      expect(row.role).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(row.role.length).toBeLessThanOrEqual(60);
      expect(['org', 'season']).toContain(row.scopeType);
      expect(row.scopeType === 'season').toBe(present(row.seasonId));
      if (present(row.reason)) expect(row.reason.length).toBeLessThanOrEqual(500);
      if (present(row.endsAt) && present(row.startsAt)) {
        expect(new Date(row.endsAt).getTime()).toBeGreaterThan(new Date(row.startsAt).getTime());
      }
    },
  );

  test('the check function itself refuses what the database refuses', () => {
    expect(isTranslation({ ro: 'x' }, 200)).toBe(false);
    expect(isTranslation({ en: 'x', fr: 'y' }, 200)).toBe(false);
    expect(isTranslation({ en: '' }, 200)).toBe(false);
    expect(isTranslation({ en: 'x'.repeat(201) }, 200)).toBe(false);
    expect(isTranslation({ en: 'x', ro: 'y', es: 'z' }, 200)).toBe(true);
  });
});

describe('the people of the seed', () => {
  test('all have the family name Example', () => {
    // Eight, the six of P2-01's seed with them (the five applicants of P1-13 and an imported duplicate), and
    // the Treasurer of P4-06, and Samuel of P4-08, an imported record to merge.
    expect(SEED_PEOPLE).toHaveLength(16);
    for (const row of SEED_PEOPLE) expect(row.familyName).toBe('Example');
  });

  test('set no field that is not a column of their table', () => {
    const columns = {
      person: Object.keys(getTableColumns(person)),
      season: Object.keys(getTableColumns(season)),
      assignment: Object.keys(getTableColumns(roleAssignment)),
    };

    for (const row of SEED_PEOPLE) {
      for (const key of Object.keys(row)) expect(columns.person).toContain(key);
    }
    for (const row of SEED_SEASONS) {
      for (const key of Object.keys(row)) expect(columns.season).toContain(key);
    }
    for (const row of SEED_ASSIGNMENTS) {
      for (const key of Object.keys(row)) expect(columns.assignment).toContain(key);
    }
  });

  test('leave the timestamps to the defaults of the table', () => {
    for (const row of [...SEED_PEOPLE, ...SEED_SEASONS]) {
      expect(row).not.toHaveProperty('createdAt');
      expect(row).not.toHaveProperty('updatedAt');
    }
    for (const row of SEED_SEASONS) expect(row).not.toHaveProperty('startsAt');
    for (const row of SEED_ASSIGNMENTS) expect(row).not.toHaveProperty('createdAt');
  });

  test('are each at least 18 years old on the day the seeded season starts, but the one minor of P1-13', () => {
    const startsOn = first(SEED_SEASONS).startsOn;
    if (!present(startsOn)) throw new Error('The seeded season has no start.');

    const minors: string[] = [];
    for (const row of SEED_PEOPLE) {
      if (!present(row.birthDate)) throw new Error(`${row.givenName} has no birth date.`);
      const [year, rest] = [row.birthDate.slice(0, 4), row.birthDate.slice(4)];
      const eighteenth = `${String(Number(year) + 18)}${rest}`;
      if (eighteenth > startsOn) minors.push(row.givenName);
    }
    // docs/slices/P1-13.md, "The seed": one in review who is a minor without a consent.
    expect(minors).toEqual(['Mihai']);
  });
});

describe('the season of the seed', () => {
  const row = first(SEED_SEASONS);

  test('has its name in English, Romanian and Spanish', () => {
    expect(Object.keys(row.name).sort()).toEqual(['en', 'es', 'ro']);
    for (const text of Object.values(row.name)) expect(text).not.toBe('');
  });

  test('has a training venue, address and hour', () => {
    for (const value of [row.trainingVenue, row.trainingAddress, row.trainingHour]) {
      expect(value).toEqual(expect.any(String));
      expect(value).not.toBe('');
    }
  });

  test('has its training day before the start and its evaluation day after the end', () => {
    if (!present(row.trainingDay) || !present(row.startsOn)) throw new Error('Dates are missing.');
    if (!present(row.endsOn) || !present(row.evaluationDay)) throw new Error('Dates are missing.');

    expect(row.trainingDay < row.startsOn).toBe(true);
    expect(row.evaluationDay > row.endsOn).toBe(true);
  });
});

describe('the role assignments of the seed', () => {
  const seasonId = first(SEED_SEASONS).id;

  test('are the four the decision A-09 names, and the Treasurer of P4-06', () => {
    const summary = SEED_ASSIGNMENTS.map((row) => ({
      role: row.role,
      scopeType: row.scopeType,
      seasonId: row.seasonId ?? null,
    })).sort((a, b) => a.role.localeCompare(b.role));

    expect(summary).toEqual([
      { role: 'coordinator', scopeType: 'season', seasonId },
      { role: 'director', scopeType: 'org', seasonId: null },
      { role: 'system_admin', scopeType: 'org', seasonId: null },
      { role: 'system_admin', scopeType: 'org', seasonId: null },
      { role: 'treasurer', scopeType: 'org', seasonId: null },
    ]);
  });

  test('each name a person of the seed, no person holds two, and four people hold none', () => {
    const people = new Set(SEED_PEOPLE.map((row) => row.id));
    const holders = SEED_ASSIGNMENTS.map((row) => row.personId);

    for (const holder of holders) expect(people.has(holder)).toBe(true);
    expect(new Set(holders).size).toBe(holders.length);
    // docs/slices/P4-08.md: and Samuel, an imported record, holds none.
    expect(SEED_PEOPLE.filter((row) => !holders.includes(row.id))).toHaveLength(11);
  });

  test('are of roles of the catalogue, each in a kind of scope its role is held in', () => {
    for (const row of SEED_ASSIGNMENTS) {
      expect(isRoleKey(row.role), row.role).toBe(true);
      if (!isRoleKey(row.role)) continue;
      expect(ROLES[row.role].scopes as readonly string[], row.role).toContain(row.scopeType);
    }
  });

  test('carry the reason of the demo and no grantor, delegation, end or revocation', () => {
    for (const row of SEED_ASSIGNMENTS) {
      expect(row.reason).toBe('Seeded demo organisation');
      expect(row.active).toBe(true);
      expect(row.grantedBy ?? null).toBeNull();
      expect(row.delegatedFrom ?? null).toBeNull();
      expect(row.endsAt ?? null).toBeNull();
      expect(row.revokedAt ?? null).toBeNull();
    }
  });
});

describe('the seasons of the seed', () => {
  test('are the featured season first and the archived summer before it, not featured', () => {
    expect(SEED_SEASONS.map((row) => [row.slug, row.state, row.featured])).toEqual([
      ['summer-camps-2027', 'registration_open', true],
      ['summer-camps-2025', 'archived', false],
    ]);
    const past = SEED_SEASONS[1];
    expect(Object.keys(past?.name ?? {}).sort()).toEqual(['en', 'ro']);
  });
});

describe('the resources of the seed (docs/slices/P1-08.md, "The seed"; docs/slices/P1-07.md, part 3)', () => {
  const KIND_ORDER = ['lesson', 'song', 'planning', 'game', 'support_letter'];
  const seasonIds = new Set(SEED_SEASONS.map((row) => row.id));
  const resourceIds = new Set(SEED_RESOURCES.map((row) => row.id));

  test('are eight, with the kinds and the places the migration allows, one place each in its kind', () => {
    expect(SEED_RESOURCES.map((row) => row.kind)).toEqual([
      'lesson',
      'song',
      'planning',
      'game',
      'game',
      'support_letter',
      // docs/slices/P2-05.md: the song for the missionaries and the briefing for the leaders.
      'song',
      'lesson',
    ]);
    for (const row of SEED_RESOURCES) {
      expect(KIND_ORDER).toContain(row.kind);
      expect(row.position).toBeGreaterThanOrEqual(1);
      expect(isTranslation(row.title, 120)).toBe(true);
      if (present(row.description)) expect(isTranslation(row.description, 600)).toBe(true);
    }
    const places = SEED_RESOURCES.map((row) => `${row.kind}:${String(row.position)}`);
    expect(new Set(places).size).toBe(places.length);
  });

  test('have Romanian or Spanish in some titles and not in others', () => {
    const translated = SEED_RESOURCES.filter((row) => Object.keys(row.title).length > 1);
    expect(translated.length).toBeGreaterThan(0);
    expect(translated.length).toBeLessThan(SEED_RESOURCES.length);
  });

  test('are tagged with seasons of the seed and have items that are links to example.org only', () => {
    for (const row of SEED_RESOURCE_SEASONS) {
      expect(resourceIds.has(row.resourceId)).toBe(true);
      expect(seasonIds.has(row.seasonId)).toBe(true);
    }
    const keys = SEED_RESOURCE_ITEMS.map((row) => `${row.resourceId}:${row.locale}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of SEED_RESOURCE_ITEMS) {
      expect(resourceIds.has(row.resourceId)).toBe(true);
      expect(LOCALES).toContain(row.locale);
      expect(row.assetId ?? null).toBeNull();
      expect(row.url).toMatch(/^https:\/\/example\.org\/[a-z0-9/-]+$/);
    }
  });

  // docs/slices/P1-07.md, ruling 20: Get involved draws the letter tagged with the featured season.
  test('hold one support letter, published, of the featured season, with an address in English and Romanian', () => {
    const letters = SEED_RESOURCES.filter((row) => row.kind === 'support_letter');
    expect(letters).toHaveLength(1);
    const letter = first(letters);
    expect(present(letter.publishedAt)).toBe(true);
    const featured = SEED_SEASONS.filter((row) => row.featured === true).map((row) => row.id);
    expect(featured).toHaveLength(1);
    expect(
      SEED_RESOURCE_SEASONS.filter((row) => row.resourceId === letter.id).map(
        (row) => row.seasonId,
      ),
    ).toEqual(featured);
    expect(
      SEED_RESOURCE_ITEMS.filter((row) => row.resourceId === letter.id).map((row) => row.locale),
    ).toEqual(['en', 'ro']);
  });

  test('when published, each have an item or the lyrics of a song, as the visibility rule of 0036_portal_resources.sql asks', () => {
    for (const row of SEED_RESOURCES.filter((each) => present(each.publishedAt))) {
      expect(
        SEED_RESOURCE_ITEMS.some((item) => item.resourceId === row.id) ||
          SEED_SONG_LYRICS.some((lyrics) => lyrics.resourceId === row.id),
      ).toBe(true);
    }
  });

  test('set no field that is not a column of their table, and leave the timestamps to the table', () => {
    const tables = [
      [SEED_RESOURCES, Object.keys(getTableColumns(resource))],
      [SEED_RESOURCE_SEASONS, Object.keys(getTableColumns(resourceSeason))],
      [SEED_RESOURCE_ITEMS, Object.keys(getTableColumns(resourceItem))],
      [SEED_CONTACT_ROUTES, Object.keys(getTableColumns(contactRoute))],
    ] as const;
    for (const [rows, columns] of tables) {
      for (const row of rows) {
        for (const key of Object.keys(row)) expect(columns).toContain(key);
        expect(row).not.toHaveProperty('createdAt');
        expect(row).not.toHaveProperty('updatedAt');
      }
    }
  });
});

describe('the route of the contact form the seed adds (docs/slices/P1-09.md, decision 20)', () => {
  test('is director, listed, addressed to the role director, with words in the three languages', () => {
    expect(SEED_CONTACT_ROUTES).toHaveLength(1);
    const [route] = SEED_CONTACT_ROUTES;
    expect(route).toMatchObject({
      key: 'director',
      addressedRole: 'director',
      listed: true,
      position: 1,
    });
    expect(route?.addressedPerson ?? null).toBeNull();
    expect(Object.keys(route?.label ?? {}).sort()).toEqual(['en', 'es', 'ro']);
    expect(route?.key).toMatch(/^[a-z][a-z0-9_]{0,39}$/);
    expect(isTranslation(route?.label, 60)).toBe(true);
    expect(isRoleKey(String(route?.addressedRole))).toBe(true);
  });
});

describe('the applications of the seed (docs/slices/P1-12.md, decision 31)', () => {
  const featured = first(SEED_SEASONS);
  const form = first(SEED_FORM_DEFINITIONS);
  const QUESTION_KEY = /^q[a-z0-9]{10}$/;
  const TEXT_REF = /^(page:[a-z0-9-]{1,60}@[0-9a-f-]{36}|text:[A-Za-z0-9_.]{1,120}@[0-9a-f]{16})$/;
  const STEPS = [
    'about',
    'contact',
    'church',
    'help',
    'health',
    'guardian',
    'dependents',
    'season',
    'consents',
    'review',
  ];

  function personOf(id: string): (typeof SEED_PEOPLE)[number] {
    return first(SEED_PEOPLE.filter((row) => row.id === id));
  }

  function byStatus(status: string): (typeof SEED_APPLICATIONS)[number] {
    return first(SEED_APPLICATIONS.filter((row) => row.status === status));
  }

  /** The questions of the seeded version, read as the form engine stores them. */
  function questions(): { key: string; type: string; class: string; required: boolean }[] {
    return form.schema.questions as {
      key: string;
      type: string;
      class: string;
      required: boolean;
    }[];
  }

  test('a published version 1 of the featured season, by a person of the seed, with three questions', () => {
    expect(SEED_FORM_DEFINITIONS).toHaveLength(1);
    expect(form).toMatchObject({
      seasonId: featured.id,
      kind: 'application',
      version: 1,
      status: 'published',
    });
    const people = new Set(SEED_PEOPLE.map((row) => row.id));
    expect(people.has(form.createdBy)).toBe(true);
    expect(people.has(String(form.publishedBy))).toBe(true);
    expect(form.publishedAt).toBeInstanceOf(Date);
    // A short text, a single choice and a long text marked sensitive, each with a key of its own.
    expect(questions().map((question) => [question.type, question.class])).toEqual([
      ['short_text', 'C2'],
      ['single_choice', 'C2'],
      ['long_text', 'C3'],
    ]);
    const keys = questions().map((question) => question.key);
    for (const key of keys) expect(key).toMatch(QUESTION_KEY);
    expect(new Set(keys).size).toBe(keys.length);
    expect(Buffer.byteLength(JSON.stringify(form.schema))).toBeLessThanOrEqual(262144);
  });

  test('seven, by people of the seed named Example who hold no role, in the featured season, answering its version', () => {
    // P1-12's draft and sent one, then the five of P1-13's seed, one in each later status.
    expect(SEED_APPLICATIONS.map((row) => row.status)).toEqual([
      'draft',
      'submitted',
      'in_review',
      'accepted',
      'waitlisted',
      'declined',
      'withdrawn',
    ]);
    const staff = new Set(SEED_ASSIGNMENTS.map((row) => row.personId));
    for (const row of SEED_APPLICATIONS) {
      expect(personOf(row.personId).familyName).toBe('Example');
      expect(staff.has(row.personId)).toBe(false);
      expect(row.seasonId).toBe(featured.id);
      expect(row.formDefinitionId).toBe(form.id);
      expect(Buffer.byteLength(JSON.stringify(row.core))).toBeLessThanOrEqual(65536);
      // What the database derives is left to it.
      for (const derived of ['minor', 'returnee', 'country', 'regionId']) {
        expect(row).not.toHaveProperty(derived);
      }
      // The moment of a withdrawal is written with it, as the table's check asks.
      expect(row.withdrawnAt !== undefined).toBe(row.status === 'withdrawn');
      // The core holds no group that is sealed, and the season's answers no answer of class C3.
      for (const sealed of ['medical', 'pastor', 'guardian'])
        expect(row.core).not.toHaveProperty(sealed);
      const open = questions()
        .filter((question) => question.class === 'C2')
        .map((question) => question.key);
      for (const key of Object.keys(row.extra ?? {})) expect(open).toContain(key);
    }
    expect(new Set(SEED_APPLICATIONS.map((row) => row.personId)).size).toBe(
      SEED_APPLICATIONS.length,
    );
  });

  test('the draft has reached the step church and is not sent', () => {
    const draft = byStatus('draft');

    expect(draft.step).toBe('church');
    expect(draft.submittedAt ?? null).toBeNull();
    expect(draft.idempotencyKey ?? null).toBeNull();
    expect(Object.keys(draft.core ?? {}).sort()).toEqual([
      'birthDate',
      'city',
      'country',
      'familyName',
      'givenName',
      'languages',
      'tshirtFit',
      'tshirtSize',
    ]);
  });

  test('the sent one carries its moment and its key, answers the required question, and its person holds the copy', () => {
    const sent = byStatus('submitted');
    const core = sent.core ?? {};
    const owner = personOf(sent.personId);

    expect(STEPS).toContain(sent.step);
    expect(sent.submittedAt).toBeInstanceOf(Date);
    expect(sent.idempotencyKey).toMatch(UUID);
    expect(new Date(String(sent.createdAt)).getTime()).toBeLessThan(
      new Date(String(sent.submittedAt)).getTime(),
    );
    for (const question of questions().filter((each) => each.required)) {
      expect(sent.extra).toHaveProperty(question.key);
    }
    expect(core['hasDependents']).toBe(false);
    expect(core['phone']).toMatch(/^\+[1-9][0-9]{7,14}$/);
    // An adult on the season's first day.
    const born = String(core['birthDate']);
    expect(
      `${String(Number(born.slice(0, 4)) + 18)}${born.slice(4)}` <= String(featured.startsOn),
    ).toBe(true);
    // The copy to the person (decision 26): the same names, day, country and city, and the region of the
    // country.
    expect(owner).toMatchObject({
      givenName: core['givenName'],
      familyName: core['familyName'],
      birthDate: core['birthDate'],
      country: core['country'],
      city: core['city'],
      tshirtSize: core['tshirtSize'],
      tshirtFit: core['tshirtFit'],
    });
    const region = first(SEED_DATA.countryRegions.filter((row) => row.country === core['country']));
    expect(owner.regionId).toBe(region.regionId);
    const contact = first(SEED_CONTACTS.filter((row) => row.personId === owner.id));
    expect(contact.phone).toBe(core['phone']);
  });

  test('each applicant holds the automatic Applicant role in the season, from nobody, and the accepted one the Missionary role', () => {
    const applicants = SEED_APPLICANT_ROLES.filter((row) => row.role === 'applicant');
    expect(applicants.map((row) => row.personId).sort()).toEqual(
      SEED_APPLICATIONS.map((row) => row.personId).sort(),
    );
    expect(
      SEED_APPLICANT_ROLES.filter((row) => row.role !== 'applicant').map((row) => [
        row.role,
        row.personId,
      ]),
    ).toEqual([['missionary', byStatus('accepted').personId]]);
    for (const row of SEED_APPLICANT_ROLES) {
      expect(row).toMatchObject({
        role: row.role === 'missionary' ? 'missionary' : 'applicant',
        scopeType: 'season',
        seasonId: featured.id,
        active: true,
      });
      expect(row.reason ?? null).toBeNull();
      expect(row.grantedBy ?? null).toBeNull();
      expect(isRoleKey(row.role)).toBe(true);
      if (isRoleKey(row.role))
        expect(ROLES[row.role].scopes as readonly string[]).toContain('season');
    }
  });

  test('the sent one has a consent of each of the four kinds of the applicant, given by them to a text the check takes', () => {
    const sent = byStatus('submitted');
    const owner = personOf(sent.personId);
    const revisions = new Map(SEED_PAGE_REVISIONS.map((row) => [row.id, row.pageId]));
    const pages = new Map(SEED_PAGES.map((row) => [row.id, row.key]));

    expect(SEED_CONSENTS.map((row) => row.kind)).toEqual([
      'privacy',
      'conduct',
      'photo',
      'newsletter',
    ]);
    for (const row of SEED_CONSENTS) {
      expect(row.applicationId).toBe(sent.id);
      expect(row.personId).toBe(sent.personId);
      expect(row.givenBy).toBe('self');
      expect(row.recordedBy ?? null).toBeNull();
      expect(row.locale).toBe(owner.locale);
      expect(row.textRef).toMatch(TEXT_REF);
      const page = /^page:([a-z0-9-]+)@(.+)$/.exec(row.textRef);
      // A page reference names a published revision of that page.
      if (page !== null) expect(pages.get(String(revisions.get(String(page[2]))))).toBe(page[1]);
    }
    const given = Object.fromEntries(SEED_CONSENTS.map((row) => [row.kind, row.given]));
    expect(given).toEqual({ privacy: true, conduct: true, photo: true, newsletter: false });
    expect(SEED_CONSENTS.find((row) => row.kind === 'privacy')?.textRef).toMatch(/^page:privacy@/);
    expect(SEED_CONSENTS.find((row) => row.kind === 'conduct')?.textRef).toMatch(/^page:rules@/);
  });

  test('the photo and newsletter consents name their texts in the applicant language, as a sending writes them (ruling 24)', () => {
    const owner = personOf(byStatus('submitted').personId);
    const locale = owner.locale;
    if (locale === undefined || !isLocale(locale)) throw new Error('the applicant has no language');
    const texts = { photo: 'consent.photo.text', newsletter: 'consent.newsletter.text' } as const;

    for (const [kind, key] of Object.entries(texts)) {
      const row = SEED_CONSENTS.find((candidate) => candidate.kind === kind);
      expect(row?.textRef).toBe(textRef(key, translate(locale, key)));
      expect(row?.textRef.startsWith(`text:${key}@`)).toBe(true);
    }
  });

  test('the history: each was begun, the sent one was sent, and every event names its applicant', () => {
    const draft = byStatus('draft');
    const sent = byStatus('submitted');

    expect(
      SEED_APPLICATION_EVENTS.slice(0, 3).map((row) => [
        row.applicationId,
        row.kind,
        row.fromStatus ?? null,
        row.toStatus,
      ]),
    ).toEqual([
      [draft.id, 'created', null, 'draft'],
      [sent.id, 'created', null, 'draft'],
      [sent.id, 'submitted', 'draft', 'submitted'],
    ]);
    const owners = new Map(SEED_APPLICATIONS.map((row) => [row.id, row.personId]));
    const staff = new Set(SEED_ASSIGNMENTS.map((row) => row.personId));
    for (const row of SEED_APPLICATION_EVENTS) {
      // A change of status is staff's, its email held back (docs/slices/P1-13.md, "The seed"); every other
      // event is the applicant's.
      if (row.kind === 'status') {
        expect(staff.has(String(row.actorPerson))).toBe(true);
        expect(row.mailHeld).toBe(true);
      } else {
        expect(row.actorPerson).toBe(owners.get(row.applicationId));
      }
      expect(row.actorSystem ?? null).toBeNull();
      expect(row.fields ?? []).toEqual([]);
    }
    // Each of the five later ones was begun and sent, and its history ends at its status.
    for (const row of SEED_APPLICATIONS.slice(2)) {
      const kinds = SEED_APPLICATION_EVENTS.filter((event) => event.applicationId === row.id);
      expect(kinds.slice(0, 2).map((event) => event.kind)).toEqual(['created', 'submitted']);
      expect(kinds.at(-1)?.toStatus).toBe(row.status);
    }
  });

  test('the message application.received is at a final state, without content, to the verified address of the applicant', () => {
    const sent = byStatus('submitted');
    const contact = first(SEED_CONTACTS.filter((row) => row.personId === sent.personId));

    const ofApplicants = SEED_EMAILS.filter((row) => row.kind.startsWith('application.'));
    expect(ofApplicants).toHaveLength(1);
    const [email] = ofApplicants;
    expect(email).toMatchObject({
      kind: 'application.received',
      state: 'sent',
      priority: 0,
      recipient: contact.email,
      locale: personOf(sent.personId).locale,
      queuedByPerson: sent.personId,
    });
    for (const content of ['subject', 'bodyText', 'bodyHtml', 'recipientKey']) {
      expect(email).not.toHaveProperty(content);
    }
    expect(email?.recipientClass ?? 'C2').toBe('C2');
    expect(email?.sentAt).toBeInstanceOf(Date);
    expect(email?.providerId).toEqual(expect.any(String));
    expect(String(email?.recipient)).toMatch(/@example\.org$/);
  });

  test('set no field that is not a column of their table', () => {
    const tables = [
      [SEED_FORM_DEFINITIONS, Object.keys(getTableColumns(formDefinition))],
      [SEED_APPLICATIONS, Object.keys(getTableColumns(application))],
      [SEED_CONSENTS, Object.keys(getTableColumns(consent))],
      [SEED_APPLICATION_EVENTS, Object.keys(getTableColumns(applicationEvent))],
      [SEED_EMAILS, Object.keys(getTableColumns(emailOutbox))],
      [SEED_APPLICANT_ROLES, Object.keys(getTableColumns(roleAssignment))],
    ] as const;
    for (const [rows, columns] of tables) {
      for (const row of rows) {
        for (const key of Object.keys(row)) expect(columns).toContain(key);
      }
    }
  });

  test('hold no sealed row and no request to a guardian: the data has no list for either', () => {
    expect(Object.keys(SEED_DATA).sort()).toEqual([
      'alumni',
      'applicantRoles',
      'applicationEvents',
      'applications',
      'assignments',
      'campaigns',
      'chat',
      'checklistStates',
      'churchAliases',
      'churches',
      'consents',
      'contactMessages',
      'contactReplies',
      'contactRoutes',
      'contacts',
      'countryRegions',
      'dataRequests',
      'delegations',
      'emails',
      'events',
      'finance',
      'formDefinitions',
      'lifecycle',
      'locationProposals',
      'notificationPrefs',
      'notifications',
      'pageRevisions',
      'pages',
      'participations',
      'people',
      'redirects',
      'regions',
      'reports',
      'resourceItems',
      'resourceSeasons',
      'resources',
      'rulesAcks',
      'savedViews',
      'schedule',
      'seasonContacts',
      'seasonCosts',
      'seasonStateTexts',
      'seasons',
      'setlists',
      'songLyrics',
      'songs',
      'surveys',
      'syncWrites',
      'tasks',
      'teams',
      'testimonials',
      'travel',
    ]);
  });
});

describe('the messages of the seed (docs/slices/P1-09.md, decision 20)', () => {
  const routeOf = (key: string) =>
    ({ general: 'coordinator', location: 'coordinator' })[key] ??
    SEED_CONTACT_ROUTES.find((row) => row.key === key)?.addressedRole;

  test('are one new, one open with a reply, one marked spam and one proposal', () => {
    const states = SEED_CONTACT_MESSAGES.map((row) => [
      row.kind,
      row.status,
      row.spamAt instanceof Date,
    ]);
    expect(states).toEqual([
      ['message', 'new', false],
      ['message', 'open', false],
      ['message', 'closed', true],
      ['location', 'new', false],
    ]);
    expect(SEED_LOCATION_PROPOSALS.map((row) => row.messageId)).toEqual(
      SEED_CONTACT_MESSAGES.filter((row) => row.kind === 'location').map((row) => row.id),
    );
  });

  test('carry the addressee of their route and invented senders', () => {
    for (const message of SEED_CONTACT_MESSAGES) {
      expect(message.addressedRole).toBe(routeOf(message.route));
      expect(message.addressedPerson).toBeUndefined();
      expect(message.name).toMatch(/ Example$/);
      expect(message.email).toMatch(/@example\.org$/);
      expect(message.body === undefined).toBe(message.kind === 'location');
    }
  });

  test('name a reply, its author and the delivered email that carried it, without its text', () => {
    const [reply, ...others] = SEED_CONTACT_REPLIES;
    if (reply === undefined) throw new Error('The seed holds no reply.');
    expect(others).toEqual([]);
    const message = SEED_CONTACT_MESSAGES.find((row) => row.id === reply.messageId);
    const email = SEED_EMAILS.find((row) => row.id === reply.outboxId);
    expect(message).toMatchObject({ status: 'open', assignee: reply.author });
    expect(email).toMatchObject({
      kind: 'contact.reply',
      state: 'sent',
      recipient: message?.email,
      locale: message?.locale,
      queuedByPerson: reply.author,
    });
    for (const content of ['subject', 'bodyText', 'bodyHtml']) {
      expect(email).not.toHaveProperty(content);
    }
  });
});
