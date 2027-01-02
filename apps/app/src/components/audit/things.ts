/**
 * What the history may be narrowed to (docs/slices/P1-22.md, 3.9): the things of the platform by the words of the page
 * they are on, each with how the actions begin that change it and the subjects its reads are recorded by. Every action
 * and every subject the acts know (acts.ts) belongs to a thing (test/history-things.test.ts), so that nothing recorded
 * is out of reach of this menu: the erasures and the exports were, while "Data requests" was one of its words.
 */
import { PRIVATE_SUBJECTS } from '@platform/apply/staff/history';
import type { MessageKey } from '@platform/i18n';

export interface Thing {
  /** What the address holds. */
  key: string;
  label: MessageKey;
  /** How the actions begin: a family with its dot, or a part of one. */
  starts: readonly string[];
  subjects: readonly string[];
}

/** The families an action begins with, each up to its dot. */
const of = (...families: string[]): string[] => families.map((family) => `${family}.`);

export const THINGS: readonly Thing[] = [
  {
    key: 'application',
    label: 'panel.page.applications',
    starts: of('application', 'applicant_code'),
    subjects: ['application', 'guardian_consent_request'],
  },
  {
    key: 'health',
    label: 'applications.group.health',
    starts: [],
    subjects: [PRIVATE_SUBJECTS.medical],
  },
  {
    key: 'sensitive',
    label: 'applications.group.sensitive',
    starts: [],
    subjects: [PRIVATE_SUBJECTS.sensitive_answer],
  },
  {
    key: 'emergency',
    label: 'record.private.emergency',
    starts: [],
    subjects: ['emergency_contact'],
  },
  {
    key: 'guardian',
    label: 'applications.group.guardian',
    starts: [],
    subjects: [PRIVATE_SUBJECTS.guardian],
  },
  {
    key: 'pastor',
    label: 'applications.group.pastor',
    starts: [],
    subjects: [PRIVATE_SUBJECTS.pastor],
  },
  {
    key: 'notes',
    label: 'applications.group.notes',
    starts: ['application.note_'],
    subjects: [PRIVATE_SUBJECTS.note],
  },
  {
    key: 'files',
    label: 'applications.detail.files',
    starts: ['application.document_'],
    subjects: ['document'],
  },
  {
    key: 'reasons',
    label: 'panel.page.reasons',
    starts: of('c3_access_reason'),
    subjects: ['c3_access_reason'],
  },
  {
    key: 'people',
    label: 'panel.place.people',
    starts: of('person', 'person_contact', 'checklist', 'rules', 'report_pref'),
    subjects: ['person', 'checklist_state', 'rules_ack', 'waiting'],
  },
  {
    key: 'roles',
    label: 'roles.title',
    starts: of('role', 'role_assignment', 'role_invitation'),
    subjects: [],
  },
  {
    key: 'data',
    label: 'panel.section.data',
    starts: of(
      'data_request',
      'data_export',
      'erasure',
      'retention_period',
      'season_erasure',
      'season_export',
    ),
    subjects: [
      'data_request',
      'data_export',
      'erasure',
      'lifecycle_holdings',
      'season',
      'season_export',
      'season_holdings',
    ],
  },
  {
    key: 'teams',
    label: 'panel.page.teams',
    starts: of('team', 'team_member', 'team_opening', 'team_publication', 'team_day_note'),
    subjects: ['team_candidate', 'team_day_note', 'team_member', 'team_phones', 'team_roster'],
  },
  {
    key: 'travel',
    label: 'panel.page.travel',
    starts: of('travel_details'),
    subjects: ['travel_details'],
  },
  { key: 'tasks', label: 'panel.page.tasks', starts: of('task'), subjects: ['task_people'] },
  {
    key: 'contributions',
    label: 'panel.page.contributions',
    starts: of('contribution'),
    subjects: ['contribution'],
  },
  {
    key: 'expenses',
    label: 'panel.page.expenses',
    starts: of(
      'expense',
      'expense_category',
      'receipt',
      'receipt_extraction',
      'budget',
      'budget_line',
      'allocation',
      'cash_advance',
      'fx_rate',
      'team_reconciliation',
    ),
    subjects: [
      'expense',
      'receipt_extraction',
      'receipt_file',
      'budget',
      'cash_advance',
      'team_reconciliation',
    ],
  },
  {
    key: 'messages',
    label: 'panel.place.messages',
    starts: of(
      'announcement',
      'campaign',
      'contact_message',
      'contact_reply',
      'contact_route',
      'newsletter',
      'email_template',
      'chat',
    ),
    subjects: [
      'campaign_audience',
      'campaign_people',
      'chat.people',
      'chat.resets',
      'contact_inbox_people',
      'contact_message',
      'contact_message_readers',
      'newsletter_subscription',
    ],
  },
  {
    key: 'surveys',
    label: 'panel.page.surveys',
    starts: of('survey', 'survey_response'),
    subjects: ['survey_audience', 'survey_respondents', 'survey_response'],
  },
  {
    key: 'seasons',
    label: 'panel.page.seasons',
    starts: of(
      'season',
      'season_cost',
      'season_money',
      'season_region_contact',
      'season_state_text',
      'season_thanks',
      'form_definition',
    ),
    subjects: ['season_contact_candidates', 'season_region_contact'],
  },
  {
    key: 'website',
    label: 'panel.place.website',
    starts: of('page', 'content', 'gallery_item', 'testimonial'),
    subjects: [
      'gallery_item',
      'gallery_item_image',
      'season_photo',
      'season_photo_image',
      'testimonial',
      'testimonial_photo',
    ],
  },
  { key: 'materials', label: 'panel.page.resources', starts: of('resource'), subjects: [] },
  {
    key: 'events',
    label: 'panel.page.events',
    starts: of('event', 'calendar_feed'),
    subjects: [],
  },
  { key: 'places', label: 'panel.section.places', starts: of('location'), subjects: [] },
  {
    key: 'churches',
    label: 'panel.section.churches',
    starts: of('church', 'region'),
    subjects: [],
  },
  {
    key: 'history',
    label: 'panel.section.history',
    starts: [],
    subjects: ['audit_event', 'audit_people', 'data_access_event'],
  },
  {
    key: 'server',
    label: 'panel.section.server',
    starts: of('sync_write', 'job'),
    subjects: ['storage_by_person'],
  },
];

export function thingOf(key: string | undefined): Thing | undefined {
  return key === undefined ? undefined : THINGS.find((thing) => thing.key === key);
}

/** What the filters of the addresses before named by an action's beginning or a subject, as a thing of now. */
export function thingBefore(value: string): string | undefined {
  const family = `${value}.`;
  const thing =
    THINGS.find(({ subjects }) => subjects.includes(value)) ??
    THINGS.find(({ starts }) =>
      starts.some((start) => start === family || family.startsWith(start)),
    ) ??
    // The menus before gave a beginning of several families, such as `contact` or `data`.
    THINGS.find(({ starts }) => starts.some((start) => start.startsWith(value)));
  return thing?.key;
}
