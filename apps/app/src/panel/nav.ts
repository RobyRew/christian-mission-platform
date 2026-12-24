/**
 * The navigation of the control panel as data (docs/slices/P1-22.md, sections 2, 3.0 and 3.1; docs/panel.md):
 * one manifest, `PANEL_PAGES`, keyed by the route pattern of src/routes.ts, and the readers that draw from it
 * the side bar, the phone's bar, the tabs of a place, the row "Also here", the sections of Settings, the trail,
 * the link back on a phone and the tabs of a record. Nothing else names a navigation link of the panel.
 *
 * The panel has seven places. Four are a season's and follow the one in the frame (src/panel/season.ts); three are
 * the organisation's. A place has tabs; a page not yet merged into one stands in the row "Also here" under them;
 * every other page is opened from one of these.
 *
 * Who sees an item is asked of the guard of the item's route (`sees`), never decided by a page: an item whose
 * route the person cannot open is not drawn, and a place left with no item is not drawn either.
 */
import { type Actor, authorize, authorizeAnywhere } from '@platform/core/access/authorize';
import type { MessageKey, Translate } from '@platform/i18n';
import type { IconName } from '@robyrew/ui/icons';

import { withQuery } from '../components/staff/paths.ts';
import { type Params, routeOf } from '../routes.ts';

/** The places of the panel, in their order; what each is called; which of them are the season's. */
export const PANEL_PLACES = [
  'today',
  'people',
  'teams',
  'money',
  'messages',
  'website',
  'settings',
] as const;
export type PanelPlace = (typeof PANEL_PLACES)[number];

export const PLACE_LABELS: Readonly<Record<PanelPlace, MessageKey>> = {
  today: 'panel.place.today',
  people: 'panel.place.people',
  teams: 'panel.place.teams',
  money: 'panel.place.money',
  messages: 'panel.place.messages',
  website: 'panel.place.website',
  settings: 'panel.place.settings',
};

/** The places over the thin line: the season's. Those under it are the organisation's. */
export const SEASON_PLACES: ReadonlySet<PanelPlace> = new Set([
  'today',
  'people',
  'teams',
  'money',
]);

/** The sections of Settings, in their order. */
export const SETTINGS_SECTIONS = [
  'season',
  'access',
  'lists',
  'emails',
  'contact',
  'data',
  'history',
  'health',
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

interface SectionEntry {
  label: MessageKey;
  /** What it holds, in a few words; the list says the names of its pages where there are none. */
  about?: MessageKey;
  /**
   * Its words speak of pages under different permissions, so only whoever opens them all reads them: the names of
   * the others' pages stand in their stead.
   */
  whole?: true;
  /** The place it is reached from by someone for whom it is the only section, who has no Settings. */
  usedBy: PanelPlace;
}

export const SECTIONS: Readonly<Record<SettingsSection, SectionEntry>> = {
  // The list of the sections says the season's name under it (pages/admin/settings/index.astro).
  season: { label: 'panel.section.season', usedBy: 'today' },
  access: {
    label: 'panel.section.access',
    about: 'panel.section.access.about',
    usedBy: 'people',
  },
  lists: { label: 'panel.section.lists', usedBy: 'people' },
  emails: {
    label: 'panel.section.emails',
    about: 'panel.section.emails.about',
    usedBy: 'messages',
  },
  contact: {
    label: 'panel.section.contact',
    about: 'panel.section.contact.about',
    usedBy: 'messages',
  },
  data: {
    label: 'panel.section.data',
    about: 'panel.section.data.about',
    whole: true,
    usedBy: 'people',
  },
  history: {
    label: 'panel.section.history',
    about: 'panel.section.history.about',
    usedBy: 'today',
  },
  health: {
    label: 'panel.section.health',
    about: 'panel.section.health.about',
    whole: true,
    usedBy: 'today',
  },
};

/** The sets of sibling pages drawn as tabs under a record's title. */
export type PanelSet = 'page' | 'application' | 'campaign' | 'survey';

/** One page of the panel in the manifest. */
export interface PanelPage {
  /** Its name: on the trail, among the tabs, in the link back. */
  label: MessageKey;
  /** The pattern of the page above it; only Today has none. */
  parent?: string;
  /** The place it is a tab of (`tab`), or stands under in the row "Also here". */
  place?: PanelPlace;
  /** The section of Settings it is a page of. */
  section?: SettingsSection;
  /**
   * It is a tab of its place, by this name: a tab says what is seen there ("List"), a page's own name what it is.
   * In a section of Settings, where every page is a tab, the name of the tab when it is not the page's.
   */
  tab?: MessageKey;
  /** The title the page gives, when it is not `label`: `headingOf` writes the place's name in its stead. */
  title?: MessageKey;
  /** The heading of a tab whose place's name would say too little of it: the calendar under Today. */
  heading?: MessageKey;
  /**
   * It is opened from a button of its parent, the export from the list it exports, so the row "Also here" does not say
   * it again. Whoever may open it and not its parent finds it in that row.
   */
  button?: true;
  /** The place it is reached from without Settings, when it is not its section's. */
  usedBy?: PanelPlace;
  /** It shows one season, which its address names as `?season=`; every link to it carries the one in the frame. */
  follows?: true;
  /** It is opened from the menu of the person's picture and belongs to no place. */
  menu?: true;
  /** An address of before that leads on to its new home; no link goes to it. */
  leadsOn?: true;
  /** Its drawing, where a page of the panel shows one beside its name. A place's is PlaceIcon's. */
  icon?: IconName;
  /** The set of a record's pages it is a tab of, in the order of this manifest. */
  set?: PanelSet;
  /**
   * In a long set of tabs it stands behind "More", after the ones opened every week (components/panel/Tabs.astro).
   */
  later?: true;
}

/** Today, under which every other page stands. */
export const PANEL_HOME = '/admin';
/** The list of the sections of Settings. */
export const PANEL_SETTINGS = '/admin/settings';
/** The page a season's own settings begin at, its name, its dates and its places. */
export const SEASON_SETTINGS = '/admin/seasons/[season]';
/** Every season, and a new one. */
export const PANEL_SEASONS = '/admin/seasons';
export const NEW_SEASON = '/admin/seasons/new';
/** Where a person lets another stand in for them. */
export const STAND_IN = '/admin/delegations';

/**
 * Every page route under `/admin` of src/routes.ts, by its pattern. The order is the order of a place's tabs, of
 * the row "Also here", of a section's tabs and of a record's.
 */
export const PANEL_PAGES: Readonly<Record<string, PanelPage>> = {
  // ---- Today ----
  '/admin': {
    label: 'panel.page.overview',
    place: 'today',
    tab: 'panel.place.today',
    icon: 'sun',
  },
  '/admin/more': { label: 'panel.page.more', parent: '/admin', leadsOn: true },
  // docs/slices/P2-07.md: the events, a new event and one event.
  '/admin/events': {
    label: 'panel.page.events',
    parent: '/admin',
    place: 'today',
    tab: 'panel.tab.calendar',
    title: 'events.title',
    heading: 'panel.tab.calendar',
    icon: 'calendar',
  },
  '/admin/events/new': { label: 'panel.page.newEvent', parent: '/admin/events' },
  '/admin/events/[event]': { label: 'panel.page.event', parent: '/admin/events' },

  // ---- People ----
  // docs/slices/P1-13.md: the applications and one of them; the travel of docs/slices/P2-04.md; the statistics of
  // docs/slices/P2-13.md.
  '/admin/applications': {
    label: 'panel.page.applications',
    parent: '/admin',
    place: 'people',
    tab: 'panel.tab.list',
    follows: true,
    icon: 'fileText',
  },
  '/admin/applications/[application]': {
    label: 'panel.page.application',
    parent: '/admin/applications',
    set: 'application',
  },
  '/admin/travel': {
    label: 'panel.page.travel',
    parent: '/admin',
    place: 'people',
    tab: 'panel.tab.arrivals',
    follows: true,
    icon: 'logIn',
  },
  '/admin/statistics': {
    label: 'panel.page.statistics',
    parent: '/admin',
    place: 'people',
    tab: 'panel.tab.figures',
    follows: true,
    icon: 'activity',
  },
  // docs/slices/P2-01.md: the people directory and one person; docs/slices/P4-02.md: a person's erasure.
  '/admin/people': {
    label: 'panel.page.people',
    parent: '/admin',
    place: 'people',
    title: 'people.title',
    icon: 'userCircle',
  },
  '/admin/people/[person]': { label: 'panel.page.person', parent: '/admin/people' },
  '/admin/people/[person]/erase': { label: 'panel.page.erase', parent: '/admin/people/[person]' },
  // docs/slices/P2-06.md: where the people of a season stand with the rules and the checklists.
  '/admin/seasons/[season]/checklists': {
    label: 'checklists.title',
    parent: '/admin',
    place: 'people',
    icon: 'checklist',
  },
  '/admin/statistics/seasons': {
    label: 'panel.page.statisticsSeasons',
    parent: '/admin',
    place: 'people',
    icon: 'activity',
  },
  // docs/slices/P1-S4.md: the saved views of the table, and the export of what it shows.
  '/admin/applications/views': {
    label: 'panel.page.views',
    parent: '/admin/applications',
    place: 'people',
    button: true,
    icon: 'copy',
  },
  '/admin/applications/export': {
    label: 'panel.page.export',
    parent: '/admin/applications',
    place: 'people',
    button: true,
    follows: true,
    icon: 'download',
  },

  // ---- Teams ----
  // docs/slices/P2-03.md: a season's teams, one team, the board; docs/slices/P3-05.md: its tasks and one task.
  '/admin/seasons/[season]/teams': {
    label: 'panel.page.teams',
    parent: '/admin',
    place: 'teams',
    tab: 'panel.page.teams',
    icon: 'flag',
  },
  '/admin/seasons/[season]/teams/[team]': {
    label: 'panel.page.team',
    parent: '/admin/seasons/[season]/teams',
  },
  '/admin/seasons/[season]/tasks': {
    label: 'panel.page.tasks',
    parent: '/admin',
    place: 'teams',
    tab: 'panel.page.tasks',
    title: 'tasks.season.title',
    icon: 'checklist',
  },
  '/admin/seasons/[season]/tasks/[task]': {
    label: 'tasks.task.page',
    parent: '/admin/seasons/[season]/tasks',
  },
  '/admin/seasons/[season]/teams/board': {
    label: 'panel.page.board',
    parent: '/admin',
    place: 'teams',
    icon: 'layers',
  },
  // docs/slices/P2-04.md: a season's T-shirt order.
  '/admin/seasons/[season]/tshirts': {
    label: 'panel.page.tshirts',
    parent: '/admin',
    place: 'teams',
    icon: 'package',
  },

  // ---- Money ----
  // docs/slices/P3-01.md: budget against spending, the expenses, a new one and one expense; the contributions of
  // docs/slices/P2-04.md.
  '/admin/money': {
    label: 'panel.page.money',
    parent: '/admin',
    place: 'money',
    tab: 'panel.tab.season',
    follows: true,
    icon: 'tag',
  },
  '/admin/money/expenses': {
    label: 'panel.page.expenses',
    parent: '/admin',
    place: 'money',
    tab: 'panel.page.expenses',
    follows: true,
    icon: 'list',
  },
  '/admin/money/expenses/new': {
    label: 'panel.page.newExpense',
    parent: '/admin/money/expenses',
    place: 'money',
    button: true,
    icon: 'plus',
  },
  '/admin/money/expenses/[expense]': {
    label: 'panel.page.expense',
    parent: '/admin/money/expenses',
  },
  '/admin/contributions': {
    label: 'panel.page.contributions',
    parent: '/admin',
    place: 'money',
    tab: 'panel.page.contributions',
    follows: true,
    icon: 'heart',
  },
  // docs/slices/P3-04.md: the review queue and one decision, the reconciliations and one team's, the season's
  // summary, the export pack; docs/slices/P4-09.md: the packs of receipt photographs.
  '/admin/money/review': {
    label: 'panel.page.review',
    parent: '/admin',
    place: 'money',
    follows: true,
    icon: 'checklist',
  },
  '/admin/money/review/[expense]': {
    label: 'panel.page.reviewExpense',
    parent: '/admin/money/review',
  },
  '/admin/money/budget': {
    label: 'panel.page.budget',
    parent: '/admin',
    place: 'money',
    follows: true,
    icon: 'sliders',
  },
  '/admin/money/advances': {
    label: 'panel.page.advances',
    parent: '/admin',
    place: 'money',
    follows: true,
    icon: 'swap',
  },
  '/admin/money/reconciliation': {
    label: 'panel.page.reconciliation',
    parent: '/admin',
    place: 'money',
    follows: true,
    icon: 'checkCircle',
  },
  '/admin/money/reconciliation/[team]': {
    label: 'panel.page.teamReconciliation',
    parent: '/admin/money/reconciliation',
  },
  '/admin/money/summary': {
    label: 'panel.page.moneySummary',
    parent: '/admin',
    place: 'money',
    follows: true,
    icon: 'hash',
  },
  '/admin/money/export': {
    label: 'panel.page.moneyExport',
    parent: '/admin/money/expenses',
    place: 'money',
    button: true,
    follows: true,
    icon: 'external',
  },
  '/admin/money/export/packs': {
    label: 'panel.page.moneyPacks',
    parent: '/admin',
    place: 'money',
    follows: true,
    icon: 'package',
  },

  // ---- Messages ----
  // docs/slices/P1-09.md: the inbox and one message; docs/slices/P2-08.md: the campaigns, one of them as a record
  // of two tabs, the newsletter, a season's announcements.
  '/admin/inbox': {
    label: 'panel.page.inbox',
    parent: '/admin',
    place: 'messages',
    tab: 'panel.tab.inbox',
    title: 'inbox.title',
    icon: 'message',
  },
  '/admin/inbox/[id]': { label: 'panel.page.message', parent: '/admin/inbox' },
  '/admin/campaigns': {
    label: 'panel.page.campaigns',
    parent: '/admin',
    place: 'messages',
    tab: 'panel.tab.sent',
    title: 'campaign.list.title',
    icon: 'zap',
  },
  '/admin/campaigns/[campaign]': {
    label: 'panel.page.campaign',
    parent: '/admin/campaigns',
    set: 'campaign',
  },
  '/admin/campaigns/[campaign]/preview': {
    label: 'panel.page.campaignPreview',
    parent: '/admin/campaigns/[campaign]',
    set: 'campaign',
  },
  // docs/slices/P3-07.md: the surveys, one survey as a record of four tabs, one respondent's answers.
  '/admin/surveys': {
    label: 'panel.page.surveys',
    parent: '/admin',
    place: 'messages',
    tab: 'panel.page.surveys',
    title: 'survey.list.title',
    icon: 'poll',
  },
  '/admin/surveys/[survey]': {
    label: 'panel.page.survey',
    parent: '/admin/surveys',
    set: 'survey',
  },
  '/admin/surveys/[survey]/questions': {
    label: 'panel.page.surveyQuestions',
    parent: '/admin/surveys/[survey]',
    set: 'survey',
  },
  '/admin/surveys/[survey]/results': {
    label: 'panel.page.surveyResults',
    parent: '/admin/surveys/[survey]',
    set: 'survey',
  },
  '/admin/surveys/[survey]/responses': {
    label: 'panel.page.surveyResponses',
    parent: '/admin/surveys/[survey]',
    set: 'survey',
  },
  '/admin/surveys/[survey]/responses/[assignment]': {
    label: 'panel.page.surveyResponse',
    parent: '/admin/surveys/[survey]/responses',
  },
  '/admin/newsletter': {
    label: 'panel.page.newsletter',
    parent: '/admin',
    place: 'messages',
    tab: 'panel.tab.subscribers',
    title: 'newsletter.page.title',
    icon: 'file',
  },
  '/admin/seasons/[season]/announcements': {
    label: 'panel.page.announcements',
    parent: '/admin',
    place: 'messages',
    icon: 'bell',
  },

  // ---- Website ----
  // docs/slices/P1-04.md, P1-08.md: the pages of the public site, one of them as a record of three tabs, and its
  // resources; docs/slices/P2-05.md: a song's lyrics and audio, and the set lists of the seasons.
  '/admin/pages': {
    label: 'panel.page.pages',
    parent: '/admin',
    place: 'website',
    tab: 'panel.page.pages',
    title: 'content.list.title',
    icon: 'monitor',
  },
  '/admin/pages/[key]': { label: 'panel.page.pageEdit', parent: '/admin/pages', set: 'page' },
  '/admin/pages/[key]/preview': {
    label: 'panel.page.preview',
    parent: '/admin/pages/[key]',
    set: 'page',
  },
  '/admin/pages/[key]/history': {
    label: 'panel.page.history',
    parent: '/admin/pages/[key]',
    set: 'page',
  },
  '/admin/resources': {
    label: 'panel.page.resources',
    parent: '/admin',
    place: 'website',
    tab: 'panel.tab.materials',
    title: 'resources.admin.list.title',
    icon: 'book',
  },
  '/admin/resources/new': { label: 'panel.page.newResource', parent: '/admin/resources' },
  '/admin/resources/[resource]': { label: 'panel.page.resource', parent: '/admin/resources' },
  '/admin/resources/[resource]/song': {
    label: 'panel.page.song',
    parent: '/admin/resources/[resource]',
  },
  // docs/slices/P2-09.md: testimonials, a new one and one testimonial; the gallery and one picture.
  '/admin/testimonials': {
    label: 'panel.page.testimonials',
    parent: '/admin',
    place: 'website',
    tab: 'panel.page.testimonials',
    title: 'showcase.testimonials.title',
    icon: 'heart',
  },
  '/admin/testimonials/new': { label: 'panel.page.newTestimonial', parent: '/admin/testimonials' },
  '/admin/testimonials/[testimonial]': {
    label: 'panel.page.testimonial',
    parent: '/admin/testimonials',
  },
  '/admin/gallery': {
    label: 'panel.page.gallery',
    parent: '/admin',
    place: 'website',
    tab: 'panel.tab.pictures',
    title: 'showcase.gallery.title',
    icon: 'image',
  },
  '/admin/gallery/[item]': { label: 'panel.page.galleryItem', parent: '/admin/gallery' },
  '/admin/resources/setlists': {
    label: 'panel.page.setlists',
    parent: '/admin',
    place: 'website',
    follows: true,
    icon: 'music',
  },
  '/admin/statistics/visits': {
    label: 'panel.page.visits',
    parent: '/admin',
    place: 'website',
    icon: 'eye',
  },

  // ---- Settings ----
  '/admin/settings': { label: 'panel.place.settings', parent: '/admin', place: 'settings' },

  // This season: docs/slices/P1-01.md, P1-11.md, P1-02.md; its thank-you (P4-01) and its clone (P2-10).
  '/admin/seasons/[season]': {
    label: 'panel.page.season',
    parent: '/admin/settings',
    section: 'season',
  },
  '/admin/seasons/[season]/questions': {
    label: 'panel.page.questions',
    parent: '/admin/settings',
    section: 'season',
  },
  '/admin/seasons/[season]/questions/[version]': {
    label: 'panel.page.questionsVersion',
    parent: '/admin/seasons/[season]/questions',
  },
  '/admin/seasons/[season]/questions/[version]/preview': {
    label: 'panel.page.preview',
    parent: '/admin/seasons/[season]/questions/[version]',
  },
  '/admin/seasons/[season]/state': {
    label: 'panel.page.seasonState',
    parent: '/admin/settings',
    section: 'season',
  },
  '/admin/seasons/[season]/thanks': {
    label: 'panel.page.thanks',
    parent: '/admin/settings',
    section: 'season',
  },
  '/admin/seasons/[season]/clone': {
    label: 'panel.page.cloneSeason',
    parent: '/admin/settings',
    section: 'season',
    later: true,
  },
  '/admin/seasons': {
    label: 'panel.page.seasons',
    parent: '/admin/settings',
    section: 'season',
    later: true,
    icon: 'layers',
  },
  '/admin/seasons/new': { label: 'panel.page.newSeason', parent: '/admin/seasons' },

  // Access: docs/slices/P1-02.md; the role editor of docs/slices/P2-11.md.
  '/admin/roles': {
    label: 'roles.title',
    parent: '/admin/settings',
    section: 'access',
    tab: 'panel.tab.everySeason',
    icon: 'users',
  },
  '/admin/seasons/[season]/roles': {
    label: 'roles.title',
    parent: '/admin/settings',
    section: 'access',
    tab: 'panel.tab.onlySeason',
  },
  '/admin/roles/definitions': {
    label: 'panel.page.roleDefinitions',
    parent: '/admin/settings',
    section: 'access',
    tab: 'panel.tab.roles',
    icon: 'shield',
  },
  '/admin/roles/definitions/[role]': {
    label: 'panel.page.roleDefinition',
    parent: '/admin/roles/definitions',
  },

  // Lists: the places and the regions of docs/slices/P2-03.md and P1-01.md, the churches of docs/slices/P2-01.md,
  // the categories and the rates of docs/slices/P3-01.md and P3-03.md.
  '/admin/locations': {
    label: 'panel.page.locations',
    parent: '/admin/settings',
    section: 'lists',
    usedBy: 'teams',
    icon: 'pin',
  },
  '/admin/regions': {
    label: 'panel.page.regions',
    parent: '/admin/settings',
    section: 'lists',
    icon: 'pin',
  },
  '/admin/churches': {
    label: 'panel.page.churches',
    parent: '/admin/settings',
    section: 'lists',
    icon: 'list',
  },
  '/admin/money/categories': {
    label: 'panel.page.categories',
    parent: '/admin/settings',
    section: 'lists',
    usedBy: 'money',
    follows: true,
    icon: 'folder',
  },
  '/admin/money/rates': {
    label: 'panel.page.rates',
    parent: '/admin/settings',
    section: 'lists',
    usedBy: 'money',
    icon: 'refresh',
  },

  // Automatic emails: docs/slices/P1-14.md, part 2c (ruling 21), the organisation's words and a season's own.
  '/admin/email-templates': {
    label: 'templates.editor.nav.list',
    parent: '/admin/settings',
    section: 'emails',
    tab: 'panel.tab.everySeason',
    icon: 'pencil',
  },
  '/admin/email-templates/[key]': {
    label: 'templates.editor.nav.key',
    parent: '/admin/email-templates',
  },
  '/admin/seasons/[season]/email-templates': {
    label: 'templates.editor.nav.list',
    parent: '/admin/settings',
    section: 'emails',
    tab: 'panel.tab.onlySeason',
  },
  '/admin/seasons/[season]/email-templates/[key]': {
    label: 'templates.editor.nav.key',
    parent: '/admin/seasons/[season]/email-templates',
  },

  // The contact form: the routes a visitor chooses among (docs/slices/P1-09.md).
  '/admin/inbox/routes': {
    label: 'panel.page.inboxRoutes',
    parent: '/admin/settings',
    section: 'contact',
    icon: 'forward',
  },

  // Personal data: docs/slices/P2-02.md (decision 8), P4-02.md and P4-06.md.
  '/admin/requests': {
    label: 'panel.page.requests',
    parent: '/admin/settings',
    section: 'data',
    icon: 'archive',
  },
  '/admin/requests/[request]': { label: 'panel.page.request', parent: '/admin/requests' },
  '/admin/lifecycle': {
    label: 'panel.page.lifecycle',
    parent: '/admin/settings',
    section: 'data',
    icon: 'clock',
  },
  '/admin/lifecycle/seasons/[season]': {
    label: 'panel.page.seasonErase',
    parent: '/admin/lifecycle',
  },

  // History: the audit explorer's two lists (docs/slices/P2-13.md) and the reasons of the reads (P1-13).
  '/admin/audit': {
    label: 'panel.page.audit',
    parent: '/admin/settings',
    section: 'history',
    icon: 'history',
  },
  '/admin/audit/access': {
    label: 'panel.page.auditAccess',
    parent: '/admin/settings',
    section: 'history',
    icon: 'eye',
  },
  '/admin/applications/reasons': {
    label: 'panel.page.reasons',
    parent: '/admin/settings',
    section: 'history',
    icon: 'shield',
  },

  // Health: the system panels (docs/slices/P2-13.md) and the chat's rosters and requests (docs/slices/P2-14.md).
  '/admin/system': {
    label: 'panel.page.system',
    parent: '/admin/settings',
    section: 'health',
    icon: 'server',
  },
  '/admin/chat': {
    label: 'panel.page.chat',
    parent: '/admin/settings',
    section: 'health',
    icon: 'message',
  },

  // ---- The menu of the person's picture ----
  // docs/slices/P2-11.md: a holder's delegations.
  '/admin/delegations': {
    label: 'panel.page.delegations',
    parent: '/admin',
    menu: true,
    icon: 'swap',
  },
};

/** The entry of a pattern, when the manifest has one of its own. */
export function panelPageOf(pattern: string): PanelPage | undefined {
  return Object.hasOwn(PANEL_PAGES, pattern) ? PANEL_PAGES[pattern] : undefined;
}

/** Where a page stands: its pattern in the manifest and the parameters of its address. */
export interface Place {
  pattern: string;
  params: Params;
}

/** The segments of a pattern or a path, without the empty ones. */
function segmentsOf(text: string): string[] {
  return text.split('/').filter((segment) => segment !== '');
}

/** The name of a segment of a pattern that is one parameter (`[season]`), or nothing. */
function parameterOf(segment: string): string | undefined {
  return /^\[(\w+)\]$/.exec(segment)?.[1];
}

/**
 * The page of the manifest an address names, with its parameters, for a page drawn without the router's
 * pattern (a page drawn alone, as the rendering tests draw one). A pattern whose segments are written out
 * wins over one that takes a parameter in their place: `/admin/seasons/new` is not a season.
 */
export function placeOfPath(pathname: string): Place | undefined {
  const path = segmentsOf(pathname);
  let best: { place: Place; fixed: number } | undefined;
  for (const pattern of Object.keys(PANEL_PAGES)) {
    const segments = segmentsOf(pattern);
    if (segments.length !== path.length) continue;
    const params: Record<string, string> = {};
    let fixed = 0;
    const matches = segments.every((segment, index) => {
      const value = path[index] ?? '';
      const name = parameterOf(segment);
      if (name === undefined) {
        fixed += 1;
        return segment === value;
      }
      params[name] = decodeURIComponent(value);
      return true;
    });
    if (matches && (best === undefined || fixed > best.fixed)) {
      best = { place: { pattern, params }, fixed };
    }
  }
  return best?.place;
}

/**
 * The place a page of the panel stands at: the router's pattern when the manifest has it, the address's
 * otherwise.
 */
export function placeOf(routePattern: string | undefined, pathname: string, params: Params): Place {
  if (routePattern !== undefined && panelPageOf(routePattern) !== undefined) {
    return { pattern: routePattern, params };
  }
  return placeOfPath(pathname) ?? { pattern: PANEL_HOME, params: {} };
}

/** The path of a pattern with `params` in its parameters, or nothing when one of them is missing. */
export function pathOf(pattern: string, params: Params): string | undefined {
  const parts: string[] = [];
  for (const segment of segmentsOf(pattern)) {
    const name = parameterOf(segment);
    if (name === undefined) {
      parts.push(segment);
      continue;
    }
    const value = params[name];
    if (value === undefined || value === '') return undefined;
    parts.push(encodeURIComponent(value));
  }
  return `/${parts.join('/')}`;
}

/**
 * Whether `actor` may open the page of `pattern` (decision 4), by the guard of its `GET` in src/routes.ts:
 * `authorize` for the target `params` name, `authorizeAnywhere` when the page's target needs a parameter
 * `params` do not give or the guard asks for the permission in any place. As the guard itself does, a way
 * held under a condition the route does not hold counts as closed. A pattern that is no route is seen by
 * no one.
 */
export function sees(actor: Actor, pattern: string, params: Params): boolean {
  const guard = routeOf(pattern)?.methods.GET;
  if (guard === undefined) return false;
  switch (guard.kind) {
    case 'public':
    case 'session':
    case 'applicant':
      return true;
    case 'webhook':
      return false;
    case 'staff':
      return actor.secondFactor && actor.assignments.some((assignment) => assignment.staff);
    case 'permission': {
      const target = guard.anywhere === true ? undefined : guard.target(params);
      const decision =
        target === undefined
          ? authorizeAnywhere(actor, guard.permission)
          : authorize(actor, guard.permission, target);
      if (!decision.allowed) return false;
      const holds: readonly string[] = guard.holds ?? [];
      return decision.alternatives.some((way) =>
        way.conditions.every((condition) => holds.includes(condition)),
      );
    }
  }
}

/** The chain of patterns from Today to `pattern`, both included; a loop or a gap ends it. */
export function chainOf(pattern: string): string[] {
  const chain: string[] = [];
  let current: string | undefined = pattern;
  while (current !== undefined && !chain.includes(current)) {
    const page = panelPageOf(current);
    if (page === undefined) break;
    chain.unshift(current);
    current = page.parent;
  }
  return chain;
}

/** The season in the frame, as the links need it (src/panel/season.ts reads it). */
export interface NavSeason {
  id: string;
  /**
   * It is another than the one the panel shows unasked. Every link then says it, those to pages of the
   * organisation too, so that the season holds from one place to the next.
   */
  carried: boolean;
}

/** What the readers below need to draw a link: the words, the page's address and where it stands. */
export interface NavContext {
  actor: Actor;
  place: Place;
  t: Translate;
  /** The page's own address, whose `?lang=` every link keeps. */
  url: URL;
  /** The season in the frame; none when there is none, or none was read. */
  season?: NavSeason | undefined;
}

/** One link of the panel's navigation. */
export interface NavLink {
  pattern: string;
  href: string;
  label: string;
  icon: IconName | undefined;
  /** Whether it leads to the page drawn, or to the item that holds it. */
  current: boolean;
  /** A tab that a long set keeps behind "More". */
  later?: true;
}

/** A place of the side bar or of a phone's bar, and the first of its pages the person sees. */
export interface PlaceLink {
  place: PanelPlace;
  label: string;
  href: string;
  current: boolean;
}

/** A section of Settings: the first of its pages the person sees, and the names of them all. */
export interface SectionLink {
  section: SettingsSection;
  label: string;
  about: string;
  href: string;
  current: boolean;
}

/** The parameters of an address of the frame: those of the page drawn, with the season in the frame. */
function paramsOf(context: NavContext): Params {
  return context.season === undefined
    ? context.place.params
    : { ...context.place.params, season: context.season.id };
}

/** What a link to `pattern` says of the season: nothing when the path says it, or no season is in the frame. */
function seasonIn(context: NavContext, pattern: string): Record<string, string> {
  const { season } = context;
  if (season === undefined || pattern.includes('[season]')) return {};
  return panelPageOf(pattern)?.follows === true || season.carried ? { season: season.id } : {};
}

function linkOf(
  context: NavContext,
  pattern: string,
  current: boolean,
  params: Params = paramsOf(context),
): NavLink | undefined {
  const page = panelPageOf(pattern);
  const path = pathOf(pattern, params);
  if (page === undefined || path === undefined) return undefined;
  return {
    pattern,
    href: withQuery(path, context.url, seasonIn(context, pattern)),
    label: context.t(page.tab ?? page.label),
    icon: page.icon,
    current,
  };
}

/** The link to the page of `pattern`, when the person sees it, marked when it is the page drawn. */
export function linkTo(context: NavContext, pattern: string): NavLink | undefined {
  if (!sees(context.actor, pattern, paramsOf(context))) return undefined;
  return linkOf(context, pattern, context.place.pattern === pattern);
}

/**
 * Whether a page is reached from the frame itself: a tab, one of "Also here", a page of a section. One that a button
 * of its parent opens (`button`) is, for whoever does not see that parent.
 */
function isFirst(context: NavContext, pattern: string): boolean {
  const page = panelPageOf(pattern);
  if (page === undefined || (page.place === undefined && page.section === undefined)) return false;
  return (
    page.button !== true ||
    page.parent === undefined ||
    !sees(context.actor, page.parent, paramsOf(context))
  );
}

/** The first page of the frame at or above the one drawn, which every reader marks as the current one. */
function holderOf(context: NavContext): string | undefined {
  return chainOf(context.place.pattern)
    .reverse()
    .find((pattern) => isFirst(context, pattern));
}

/** The pages the person sees among those `belongs` holds for, in the manifest's order. */
function pagesWhere(context: NavContext, belongs: (page: PanelPage) => boolean): NavLink[] {
  const holder = holderOf(context);
  const links: NavLink[] = [];
  for (const [pattern, page] of Object.entries(PANEL_PAGES)) {
    if (!belongs(page) || !isFirst(context, pattern)) continue;
    if (!sees(context.actor, pattern, paramsOf(context))) continue;
    const link = linkOf(context, pattern, pattern === holder);
    if (link !== undefined) links.push(page.later === true ? { ...link, later: true } : link);
  }
  return links;
}

/** The pages of a section the person sees, in the season of the frame. */
function sectionPages(context: NavContext, section: SettingsSection): NavLink[] {
  return pagesWhere(context, (page) => page.section === section);
}

/** The sections of Settings that open for the person. */
function openSections(context: NavContext): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((section) => sectionPages(context, section).length > 0);
}

/**
 * Whether the person has Settings (docs/slices/P1-22.md, section 2): when two of its sections open for them. The
 * pages of a single one stand in the place that uses them (`usedBy`), in the row "Also here": the exchange rates of
 * a Treasurer under Money.
 */
export function hasSettings(context: NavContext): boolean {
  return openSections(context).length > 1;
}

/** Whether a page stands in `place`: its own, or the one that uses a section the person has no Settings for. */
function standsIn(page: PanelPage, place: PanelPlace, settings: boolean): boolean {
  if (page.place !== undefined) return page.place === place && place !== 'settings';
  if (page.section === undefined || settings) return false;
  return (page.usedBy ?? SECTIONS[page.section].usedBy) === place;
}

/** The place the page drawn stands in; none for a page of the picture's menu. */
export function currentPlace(context: NavContext): PanelPlace | undefined {
  const holder = holderOf(context);
  const page = holder === undefined ? undefined : panelPageOf(holder);
  // Today is above every page: one that reaches it alone, and is not it, is of the picture's menu.
  if (holder === PANEL_HOME && context.place.pattern !== PANEL_HOME) return undefined;
  if (page?.section === undefined) return page?.place;
  return hasSettings(context) ? 'settings' : (page.usedBy ?? SECTIONS[page.section].usedBy);
}

/** The tabs of a place the person sees. */
function tabsOf(context: NavContext, place: PanelPlace): NavLink[] {
  return pagesWhere(context, (page) => page.place === place && page.tab !== undefined);
}

/** The pages of a place that are no tab of it yet. */
function othersOf(context: NavContext, place: PanelPlace): NavLink[] {
  const settings = hasSettings(context);
  return pagesWhere(
    context,
    (page) =>
      (page.place === undefined || page.tab === undefined) && standsIn(page, place, settings),
  );
}

/**
 * The places of the side bar: each with a page the person sees, in their order, leading to the first of them; the
 * one that holds the page drawn marked. Settings leads to the list of its sections.
 */
export function placesOf(context: NavContext): PlaceLink[] {
  const marked = currentPlace(context);
  const places: PlaceLink[] = [];
  for (const place of PANEL_PLACES) {
    const first =
      place === 'settings'
        ? hasSettings(context)
          ? linkTo(context, PANEL_SETTINGS)
          : undefined
        : (tabsOf(context, place)[0] ?? othersOf(context, place)[0]);
    if (first === undefined) continue;
    places.push({
      place,
      label: context.t(PLACE_LABELS[place]),
      href: first.href,
      current: place === marked,
    });
  }
  return places;
}

/** The most places a phone's bar holds. */
const BAR = 5;
/** The places that give way to the others: they stand first in the sheet of the picture. */
const IN_THE_SHEET: ReadonlySet<PanelPlace> = new Set(['website', 'settings']);

/**
 * The places of a phone, by role: in the bar at the foot all of a person's places when there are five at most, else
 * Today, People, Teams, Money and Messages, and in the sheet of their picture the others, Website and Settings.
 */
export function phonePlaces(places: readonly PlaceLink[]): {
  bar: PlaceLink[];
  sheet: PlaceLink[];
} {
  if (places.length <= BAR) return { bar: [...places], sheet: [] };
  return {
    bar: places.filter((link) => !IN_THE_SHEET.has(link.place)),
    sheet: places.filter((link) => IN_THE_SHEET.has(link.place)),
  };
}

/** Whether the page drawn is reached from the frame: it has tabs over it and neither trail nor link back. */
export function isFirstLevel(context: NavContext): boolean {
  return isFirst(context, context.place.pattern);
}

/**
 * The tabs under the title: a place's on its own pages, a section's of Settings on a page of one, and on a record
 * the pages of its set. One alone is no row of tabs.
 */
export function tabsUnderTitle(context: NavContext): NavLink[] {
  const page = panelPageOf(context.place.pattern);
  if (!isFirstLevel(context)) return setTabs(context);
  const place = currentPlace(context);
  const tabs =
    page?.section !== undefined && hasSettings(context)
      ? sectionPages(context, page.section)
      : place === undefined || place === 'settings'
        ? []
        : tabsOf(context, place);
  return tabs.length > 1 || (tabs.length === 1 && !tabs[0]?.current) ? tabs : [];
}

/** The name of the row of tabs, for a reader who moves by regions: the place's, the section's or the record's. */
export function tabsName(context: NavContext): string {
  const page = panelPageOf(context.place.pattern);
  const place = currentPlace(context);
  if (!isFirstLevel(context) || place === undefined) return context.t('panel.views');
  return context.t(
    page?.section !== undefined && place === 'settings'
      ? SECTIONS[page.section].label
      : PLACE_LABELS[place],
  );
}

/** The quiet row under a place's tabs: its pages that are no tab of it yet. */
export function alsoHere(context: NavContext): NavLink[] {
  const place = currentPlace(context);
  if (!isFirstLevel(context) || place === undefined || place === 'settings') return [];
  return othersOf(context, place);
}

/**
 * The sections of Settings the person may open (docs/slices/P1-22.md, 3.9), each leading to the first of its pages
 * they see, with what it holds: in words, or by the names of those pages.
 */
export function settingsSections(context: NavContext): SectionLink[] {
  const holder = holderOf(context);
  const current = holder === undefined ? undefined : panelPageOf(holder)?.section;
  const sections: SectionLink[] = [];
  for (const section of SETTINGS_SECTIONS) {
    const pages = sectionPages(context, section);
    const [first] = pages;
    if (first === undefined) continue;
    const { label, about, whole } = SECTIONS[section];
    const all = Object.values(PANEL_PAGES).filter((page) => page.section === section).length;
    sections.push({
      section,
      label: context.t(label),
      about:
        about === undefined || (whole === true && pages.length < all)
          ? pages.map((page) => page.label).join(', ')
          : context.t(about),
      href: first.href,
      current: section === current,
    });
  }
  return sections;
}

/**
 * The heading of the page drawn. A tab of a place is headed by the place's name, its tab says the rest; a page that
 * gives its season's name, which the frame says already, is headed by its own. A title that is neither the page's
 * name nor its season's says something else, that the page was not found or could not be read, and stands.
 */
export function headingOf(context: NavContext, title: string, season: string | undefined): string {
  const page = panelPageOf(context.place.pattern);
  if (page === undefined || !isFirstLevel(context) || page.section === 'season') return title;
  const own = title === context.t(page.title ?? page.label) || title === context.t(page.label);
  if (!own && title !== season) return title;
  if (page.tab !== undefined && page.place !== undefined) {
    return context.t(page.heading ?? PLACE_LABELS[page.place]);
  }
  return context.t(page.label);
}

/** One step of the trail: a name, and the address of a page above the one drawn. */
export interface Crumb {
  label: string;
  /** Nothing for the page drawn, the last step. */
  href: string | undefined;
}

/**
 * The name of a page on the trail and in the link back: the record's name the page gave, a place's for the first of
 * its tabs, a tab's for another, or the manifest's.
 */
function nameOf(context: NavContext, pattern: string, names: Readonly<Record<string, string>>) {
  const given = Object.hasOwn(names, pattern) ? names[pattern] : undefined;
  if (given !== undefined) return given;
  const page = panelPageOf(pattern);
  if (page === undefined) return '';
  if (page.place !== undefined && page.tab !== undefined) {
    const [first] = Object.entries(PANEL_PAGES).find(([, each]) => each.place === page.place) ?? [];
    return context.t(first === pattern ? PLACE_LABELS[page.place] : page.tab);
  }
  return context.t(page.label);
}

/** The pages of the trail: those above the one drawn, without Today, and Settings only for who has it. */
function stepsOf(context: NavContext): string[] {
  const settings = hasSettings(context);
  return chainOf(context.place.pattern).filter(
    (pattern) =>
      pattern === context.place.pattern ||
      (pattern !== PANEL_HOME && (pattern !== PANEL_SETTINGS || settings)),
  );
}

/**
 * The trail of a page inside a place: the place, the pages above, and the page itself last, a record's page by the
 * name `names` gives it. A page of the frame has none: the side bar and the tabs say where it stands. A step above
 * links only when the person sees its page for the record the address names; one they do not see is its words alone.
 */
export function trailOf(context: NavContext, names: Readonly<Record<string, string>>): Crumb[] {
  if (isFirstLevel(context) || panelPageOf(context.place.pattern)?.menu === true) return [];
  const steps = stepsOf(context);
  return steps.map((pattern, index) => {
    const path = pathOf(pattern, context.place.params);
    const linked =
      index !== steps.length - 1 &&
      path !== undefined &&
      sees(context.actor, pattern, context.place.params);
    return {
      label: nameOf(context, pattern, names),
      href: linked ? withQuery(path, context.url, seasonIn(context, pattern)) : undefined,
    };
  });
}

/**
 * The link back on a phone: to the nearest page above that the person sees, by its name. A page of the frame has
 * none, but one of Settings, whose list a phone shows on a page of its own; a page of the picture's menu leads to
 * Today. `back`, given by a page that is a step of another page's flow, leads elsewhere, under the plain word.
 */
export function backOf(
  context: NavContext,
  names: Readonly<Record<string, string>>,
  back: string | undefined,
): Crumb | undefined {
  const page = panelPageOf(context.place.pattern);
  if (page?.parent === undefined) return undefined;
  if (back !== undefined) return { label: context.t('panel.back'), href: back };
  if (isFirstLevel(context) && (page.section === undefined || !hasSettings(context)))
    return undefined;
  const above = chainOf(context.place.pattern).slice(0, -1).reverse();
  for (const pattern of above) {
    if (pattern === PANEL_SETTINGS && !hasSettings(context)) continue;
    const path = pathOf(pattern, context.place.params);
    if (path === undefined || !sees(context.actor, pattern, context.place.params)) continue;
    return {
      label: nameOf(context, pattern, names),
      href: withQuery(path, context.url, seasonIn(context, pattern)),
    };
  }
  return undefined;
}

/**
 * The tabs of the record the page drawn belongs to: the pages of the set of the nearest page of its chain that is
 * in one, in the manifest's order, each the person sees for the record its address names; the one that holds the page
 * drawn marked. Nothing for a page in no set, or a set of one tab.
 */
export function setTabs(context: NavContext): NavLink[] {
  const holder = chainOf(context.place.pattern)
    .reverse()
    .find((pattern) => panelPageOf(pattern)?.set !== undefined);
  const set = holder === undefined ? undefined : panelPageOf(holder)?.set;
  if (set === undefined) return [];
  const { params } = context.place;
  const tabs: NavLink[] = [];
  for (const [pattern, page] of Object.entries(PANEL_PAGES)) {
    if (page.set !== set || !sees(context.actor, pattern, params)) continue;
    const link = linkOf(context, pattern, pattern === holder, params);
    if (link !== undefined) tabs.push(link);
  }
  return tabs.length > 1 ? tabs : [];
}

/** A place with every page of the frame the person reaches from it. */
export interface NavGroup {
  place: PanelPlace;
  label: string;
  items: NavLink[];
}

/**
 * What the panel opens for the person beyond Today: every place with its pages, the sections' under Settings. For a
 * person whose roles open none of it, Today says so.
 */
export function directory(context: NavContext): NavGroup[] {
  const settings = hasSettings(context);
  return PANEL_PLACES.flatMap((place) => {
    const items = (
      place === 'settings'
        ? settings
          ? SETTINGS_SECTIONS.flatMap((section) => sectionPages(context, section))
          : []
        : [...tabsOf(context, place), ...othersOf(context, place)]
    ).filter((link) => link.pattern !== PANEL_HOME);
    return items.length === 0 ? [] : [{ place, label: context.t(PLACE_LABELS[place]), items }];
  });
}
