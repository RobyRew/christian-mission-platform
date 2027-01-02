/**
 * The pages of the office as data, and the readers of the menu (docs/slices/P1-23.md, sections 3 and 4; docs/panel.md):
 * one manifest, `PANEL_PAGES`, keyed by the route pattern of src/routes.ts, says what a page under `/admin` is called
 * and what stands above it. The places, and the pages under each, are the list of src/shell/places.ts; the readers here
 * draw from the two the places of a person, the views of a place, the row "Also here", the sections of Settings, the
 * way back and the tabs of a record. Nothing else names a link of the menu.
 *
 * The same readers hold for the pages a person has for themselves: src/portal/nav.ts gives them as `own`, and a place
 * then has pages of both kinds, in the one order of the list.
 *
 * Who sees an item is asked of the guard of the item's route (`sees`), never decided by a page: an item whose
 * route the person cannot open is not drawn, and a place left with no item is not drawn either.
 */
import { type Actor, authorize, authorizeAnywhere } from '@platform/core/access/authorize';
import type { MessageKey, Translate } from '@platform/i18n';
import type { IconName } from '@robyrew/ui/icons';

import { withQuery } from '../components/staff/paths.ts';
import { type Params, routeOf } from '../routes.ts';
import {
  HOMES,
  ME_PATH,
  PLACE,
  type PlaceDrawing,
  type PlaceGroup,
  type PlaceName,
  type PlacePage,
  PLACES,
  VIEWS,
} from '../shell/places.ts';

/** The places in their order, and what each is called. */
export const PANEL_PLACES = PLACES;
export type PanelPlace = PlaceName;

export const PLACE_LABELS = Object.fromEntries(
  PLACES.map((place) => [place, PLACE[place].label]),
) as Readonly<Record<PanelPlace, MessageKey>>;

/** The sections of Settings, in their order: the organisation's alone. Those of a season are its place's views. */
export const SETTINGS_SECTIONS = [
  'access',
  'places',
  'churches',
  'emails',
  'contact',
  'data',
  'history',
  'server',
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
  /** Its one page draws a part of what its words name for whoever opens `page` too; the others read `words`. */
  part?: { page: string; words: MessageKey };
  /**
   * The page of a part of it that is no section for whoever opens nothing else there: Settings has no row for them, and
   * the page stands in the place that uses the section, in the row "Also here".
   */
  apart?: string;
  /** The place it is reached from by someone for whom it is the only section, who has no Settings. */
  usedBy: PanelPlace;
}

export const SECTIONS: Readonly<Record<SettingsSection, SectionEntry>> = {
  access: {
    label: 'panel.section.access',
    about: 'panel.section.access.about',
    usedBy: 'season',
  },
  places: { label: 'panel.section.places', usedBy: 'teams' },
  churches: { label: 'panel.section.churches', usedBy: 'people' },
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
    part: { page: '/settings/data/seasons/[season]', words: 'panel.page.requests' },
    usedBy: 'people',
  },
  history: {
    label: 'panel.section.history',
    about: 'panel.section.history.about',
    usedBy: 'people',
  },
  server: {
    label: 'panel.section.server',
    about: 'panel.section.server.about',
    whole: true,
    apart: '/admin/chat',
    usedBy: 'messages',
  },
};

/** The sets of sibling pages drawn as tabs under a record's title. */
export type PanelSet = 'application';

/** One page of the app: what it is called, and what stands above it. */
export interface AppPage {
  /** Its name: among the views, in the row "Also here", in the way back. */
  label: MessageKey;
  /** The pattern of the page above it; only Today has none. */
  parent?: string;
  /**
   * The copy a device keeps of the page above it, which the service worker answers at that page's own address: it
   * has that page's name and no way back, which would lead to itself.
   */
  twin?: true;
}

/** One page of the office in the manifest. */
export interface PanelPage extends AppPage {
  /** The place it stands in, and its name among the views there: as src/shell/places.ts has them. */
  place?: PanelPlace;
  /** The section of Settings it is a page of. */
  section?: SettingsSection;
  /**
   * Its name among the views of its place: a view says what is seen there ("Table"), a page's own name what it is. In
   * a section of Settings, where every page is a tab, the name of the tab when it is not the page's.
   */
  tab?: MessageKey;
  /** The title the page gives, when it is not `label`: `headingOf` writes the place's name in its stead. */
  title?: MessageKey;
  /**
   * It is opened from a button of its parent, the export from the list it exports, so the row "Also here" does not say
   * it again. Whoever may open it and not its parent finds it in that row.
   */
  button?: true;
  /** It shows one season, which its address names as `?season=`; every link to it carries the one in the frame. */
  follows?: true;
  /** It is opened from the person's own page and belongs to no place. */
  menu?: true;
  /** It is opened from the field of the search in the frame and belongs to no place. */
  field?: true;
  /**
   * An address of before that leads on to its new home; no link goes to it, but for somebody let in there and not at the
   * new home, for whom it draws its part still (`stead` in src/shell/places.ts).
   */
  leadsOn?: true;
  /** Its drawing, where a page shows one beside its name. A place's is ShellIcon's. */
  icon?: IconName;
  /** The set of a record's pages it is a tab of, in the order of this manifest. */
  set?: PanelSet;
}

/** Today, under which every other page stands. */
export const PANEL_HOME = '/admin';
/** The list of the sections of Settings. */
export const PANEL_SETTINGS = '/settings';
/** The page a season's own settings begin at, its name, its dates and its places. */
export const SEASON_SETTINGS = '/admin/seasons/[season]';
/** Every season, and a new one. */
export const PANEL_SEASONS = '/admin/seasons';
export const NEW_SEASON = '/admin/seasons/new';
/** Where a person lets another stand in for them. */
export const STAND_IN = '/admin/delegations';

/**
 * Every page route of the office of src/routes.ts, by its pattern: those under `/admin`, and those that have the short
 * address of docs/slices/P1-23.md, section 4. The order is the order of a section's tabs and of a record's.
 */
const PAGES: Readonly<Record<string, PanelPage>> = {
  // ---- Today ----
  '/admin': {
    label: 'panel.page.overview',
    icon: 'sun',
  },
  '/admin/more': { label: 'panel.page.more', parent: '/admin', leadsOn: true },
  // docs/slices/P1-23.md, section 4: Calendar, at `/calendar`. A new event and one event are sheets over it; the
  // addresses they had lead on, and take the posts.
  '/admin/events': {
    label: 'panel.tab.calendar',
    parent: '/admin',
    icon: 'calendar',
  },
  '/admin/events/new': { label: 'panel.page.newEvent', parent: '/admin/events', leadsOn: true },
  '/admin/events/[event]': { label: 'panel.page.event', parent: '/admin/events', leadsOn: true },

  // ---- People ----
  // docs/slices/P1-13.md: the applications and one of them; the travel of docs/slices/P2-04.md; the statistics of
  // docs/slices/P2-13.md.
  '/people': {
    label: 'panel.place.people',
    parent: '/admin',
    follows: true,
    icon: 'users',
  },
  '/admin/applications': { label: 'panel.place.people', parent: '/admin', leadsOn: true },
  '/people/[application]': {
    label: 'panel.page.application',
    parent: '/people',
    set: 'application',
  },
  '/admin/applications/[application]': {
    label: 'panel.page.application',
    parent: '/people',
    leadsOn: true,
  },
  '/people/arrivals': {
    label: 'panel.tab.arrivals',
    parent: '/admin',
    follows: true,
    icon: 'logIn',
  },
  '/people/figures': {
    label: 'panel.tab.figures',
    parent: '/admin',
    follows: true,
    icon: 'activity',
  },
  // docs/slices/P1-23.md, section 4: the addresses these had lead on.
  '/admin/travel': { label: 'panel.tab.arrivals', parent: '/admin', leadsOn: true },
  '/admin/statistics': { label: 'panel.tab.figures', parent: '/admin', leadsOn: true },
  // docs/slices/P1-23.md, section 4: everybody over the years, and one person; docs/slices/P4-02.md: a person's erasure.
  // The addresses these had lead on.
  '/everyone': {
    label: 'panel.page.people',
    parent: '/admin',
    icon: 'userCircle',
  },
  '/everyone/[person]': { label: 'panel.page.person', parent: '/everyone' },
  '/admin/people': { label: 'panel.page.people', parent: '/admin', leadsOn: true },
  '/admin/people/[person]': {
    label: 'panel.page.person',
    parent: '/everyone',
    leadsOn: true,
  },
  '/admin/people/[person]/erase': { label: 'panel.page.erase', parent: '/everyone/[person]' },
  // docs/slices/P2-06.md: who still has to read the rules is a filter of People.
  '/admin/seasons/[season]/checklists': {
    label: 'checklists.title',
    parent: '/admin',
    leadsOn: true,
  },
  '/admin/statistics/seasons': { label: 'panel.tab.figures', parent: '/admin', leadsOn: true },
  // docs/slices/P1-S4.md: the saved lists and the export are sheets over the list. The export is a page of its own for
  // whoever exports and reads no list.
  '/admin/applications/views': { label: 'panel.page.views', parent: '/people', leadsOn: true },
  '/admin/applications/export': {
    label: 'panel.page.export',
    parent: '/people',
    button: true,
    follows: true,
    icon: 'download',
  },

  // ---- Teams ----
  // docs/slices/P2-03.md: a season's teams and one team; docs/slices/P3-05.md: its tasks and one task. The addresses the
  // board and the T-shirt order had lead on to the teams (docs/slices/P1-23.md, section 4).
  '/admin/seasons/[season]/teams': {
    label: 'panel.page.teams',
    parent: '/admin',
    icon: 'flag',
  },
  '/admin/seasons/[season]/teams/[team]': {
    label: 'panel.page.team',
    parent: '/admin/seasons/[season]/teams',
  },
  '/admin/seasons/[season]/tasks': {
    label: 'panel.page.tasks',
    parent: '/admin',
    title: 'tasks.season.title',
    icon: 'checklist',
  },
  '/admin/seasons/[season]/tasks/[task]': {
    label: 'tasks.task.page',
    parent: '/admin/seasons/[season]/tasks',
  },
  '/admin/seasons/[season]/teams/board': {
    label: 'panel.page.board',
    parent: '/admin/seasons/[season]/teams',
    leadsOn: true,
  },
  '/admin/seasons/[season]/tshirts': {
    label: 'panel.page.tshirts',
    parent: '/admin/seasons/[season]/teams',
    leadsOn: true,
  },

  // ---- Money ----
  // docs/slices/P3-01.md: the season's money and a team's, the expenses, a new one and one expense; the contributions of
  // docs/slices/P2-04.md.
  '/money': {
    label: 'panel.page.money',
    parent: '/admin',
    follows: true,
    icon: 'tag',
  },
  '/money/teams/[team]': { label: 'panel.page.teamReconciliation', parent: '/money' },
  // What the overview and a team's money were before, and where their forms are still posted.
  '/admin/money': { label: 'panel.page.money', parent: '/admin', leadsOn: true },
  '/admin/money/budget': {
    label: 'panel.page.budget',
    parent: '/money',
    follows: true,
    leadsOn: true,
  },
  '/admin/money/advances': { label: 'panel.page.advances', parent: '/money', leadsOn: true },
  '/admin/money/reconciliation': {
    label: 'panel.page.reconciliation',
    parent: '/money',
    leadsOn: true,
  },
  '/admin/money/reconciliation/[team]': {
    label: 'panel.page.teamReconciliation',
    parent: '/money',
    leadsOn: true,
  },
  '/admin/money/summary': { label: 'panel.page.moneySummary', parent: '/money', leadsOn: true },
  '/money/expenses': {
    label: 'panel.page.expenses',
    parent: '/admin',
    follows: true,
    icon: 'list',
  },
  '/money/expenses/new': {
    label: 'panel.page.newExpense',
    parent: '/money/expenses',
    button: true,
    icon: 'plus',
  },
  '/money/expenses/[expense]': { label: 'panel.page.expense', parent: '/money/expenses' },
  // The addresses the expenses had, where their forms are still posted.
  '/admin/money/expenses': {
    label: 'panel.page.expenses',
    parent: '/money/expenses',
    leadsOn: true,
  },
  '/admin/money/expenses/new': {
    label: 'panel.page.newExpense',
    parent: '/money/expenses',
    leadsOn: true,
  },
  '/admin/money/expenses/[expense]': {
    label: 'panel.page.expense',
    parent: '/money/expenses',
    leadsOn: true,
  },
  '/money/contributions': {
    label: 'panel.page.contributions',
    parent: '/admin',
    follows: true,
    icon: 'heart',
  },
  // The address it had, where its forms are still posted.
  '/admin/contributions': {
    label: 'panel.page.contributions',
    parent: '/admin',
    leadsOn: true,
  },
  // docs/slices/P3-04.md and P4-09.md: what waits for a reviewer is the first of the expenses, a decision is posted at
  // the address of the review, which draws the expenses for whoever sees no money, and the export with its packs of
  // photographs is one sheet over Money.
  '/admin/money/review': {
    label: 'panel.page.review',
    parent: '/money/expenses',
    follows: true,
    leadsOn: true,
  },
  '/admin/money/review/[expense]': {
    label: 'panel.page.reviewExpense',
    parent: '/money/expenses',
    leadsOn: true,
  },
  '/admin/money/export': { label: 'panel.page.moneyExport', parent: '/money', leadsOn: true },
  '/admin/money/export/packs': { label: 'panel.page.moneyPacks', parent: '/money', leadsOn: true },
  // docs/slices/P3-01.md and P3-03.md: the kinds of expense and the exchange rates, two links of the overview. They are
  // no section of Settings (docs/slices/P1-23.md, section 5).
  '/money/kinds': {
    label: 'finance.money.kindsName',
    parent: '/money',
    button: true,
    follows: true,
    icon: 'folder',
  },
  '/admin/money/categories': { label: 'finance.money.kindsName', parent: '/money', leadsOn: true },
  '/money/rates': {
    label: 'panel.page.rates',
    parent: '/money',
    button: true,
    icon: 'refresh',
  },
  '/admin/money/rates': { label: 'panel.page.rates', parent: '/money', leadsOn: true },

  // ---- Messages ----
  // docs/slices/P1-09.md: the inbox and one message.
  '/admin/inbox': {
    label: 'panel.page.inbox',
    parent: '/admin',
    title: 'inbox.title',
    icon: 'message',
  },
  '/messages/[id]': { label: 'panel.page.message', parent: '/admin/inbox' },
  '/admin/inbox/[id]': { label: 'panel.page.message', parent: '/admin/inbox', leadsOn: true },
  // docs/slices/P2-08.md; docs/slices/P1-23.md, section 4: what was sent to many and one message of it, a new one and a
  // draft, and the subscribers.
  '/messages/sent': {
    label: 'panel.tab.sent',
    parent: '/admin',
    title: 'panel.tab.sent',
    icon: 'send',
  },
  '/messages/sent/[campaign]': { label: 'panel.page.message', parent: '/messages/sent' },
  '/messages/new': {
    label: 'app.make.message',
    parent: '/messages/sent',
    button: true,
  },
  '/messages/new/[campaign]': { label: 'app.make.message', parent: '/messages/sent' },
  '/messages/subscribers': {
    label: 'panel.tab.subscribers',
    parent: '/admin',
    title: 'panel.tab.subscribers',
    icon: 'file',
  },
  // The addresses they had, where their forms are still posted.
  '/admin/campaigns': { label: 'panel.tab.sent', parent: '/messages/sent', leadsOn: true },
  '/admin/campaigns/[campaign]': {
    label: 'app.make.message',
    parent: '/messages/sent',
    leadsOn: true,
  },
  '/admin/campaigns/[campaign]/preview': {
    label: 'app.make.message',
    parent: '/messages/sent',
    leadsOn: true,
  },
  '/admin/newsletter': {
    label: 'panel.tab.subscribers',
    parent: '/messages/subscribers',
    leadsOn: true,
  },
  '/admin/seasons/[season]/announcements': {
    label: 'app.make.message',
    parent: '/admin',
    icon: 'bell',
    leadsOn: true,
  },
  // docs/slices/P3-07.md; docs/slices/P1-23.md, section 4: the surveys and one survey, a page that follows its state.
  '/messages/surveys': {
    label: 'panel.page.surveys',
    parent: '/admin',
    title: 'survey.list.title',
    follows: true,
    icon: 'poll',
  },
  '/messages/surveys/[survey]': { label: 'panel.page.survey', parent: '/messages/surveys' },
  // The addresses they had, where their forms are still posted.
  '/admin/surveys': { label: 'panel.page.surveys', parent: '/messages/surveys', leadsOn: true },
  '/admin/surveys/[survey]': {
    label: 'panel.page.survey',
    parent: '/messages/surveys',
    leadsOn: true,
  },
  '/admin/surveys/[survey]/questions': {
    label: 'panel.page.surveyQuestions',
    parent: '/messages/surveys',
    leadsOn: true,
  },
  '/admin/surveys/[survey]/results': {
    label: 'panel.page.surveyResults',
    parent: '/messages/surveys',
    leadsOn: true,
  },
  '/admin/surveys/[survey]/responses': {
    label: 'panel.page.surveyResponses',
    parent: '/messages/surveys',
    leadsOn: true,
  },
  '/admin/surveys/[survey]/responses/[assignment]': {
    label: 'panel.page.surveyResponse',
    parent: '/messages/surveys',
    leadsOn: true,
  },

  // ---- Website ----
  // docs/slices/P1-04.md, P1-08.md: the pages of the public site and its resources; docs/slices/P2-05.md: a song's lyrics
  // and audio, and the set lists of the seasons.
  // docs/slices/P1-23.md, section 4: the pages with the one that is open, and the visits, a link at the end of the title.
  '/website': { label: 'panel.page.pages', parent: '/admin', icon: 'monitor' },
  '/website/[key]': { label: 'panel.page.pageEdit', parent: '/website' },
  '/website/visits': { label: 'panel.page.visits', parent: '/website', icon: 'eye', button: true },
  // docs/slices/P2-09.md: what people said of a season, and the one library of pictures, each with the one that is open.
  '/website/testimonials': {
    label: 'panel.page.testimonials',
    parent: '/admin',
    icon: 'heart',
  },
  '/website/testimonials/[testimonial]': {
    label: 'panel.page.testimonial',
    parent: '/website/testimonials',
  },
  '/website/pictures': { label: 'panel.tab.pictures', parent: '/admin', icon: 'image' },
  '/website/pictures/[item]': { label: 'panel.page.galleryItem', parent: '/website/pictures' },
  // The addresses before. Each leads on; the page of one keeps its posts, and draws it again when one is refused.
  '/admin/pages': {
    label: 'panel.page.pages',
    parent: '/admin',
    leadsOn: true,
    icon: 'monitor',
  },
  '/admin/pages/[key]': { label: 'panel.page.pageEdit', parent: '/website', leadsOn: true },
  '/admin/pages/[key]/opening': {
    label: 'panel.page.pageEdit',
    parent: '/website',
    leadsOn: true,
  },
  '/admin/pages/[key]/preview': {
    label: 'panel.page.preview',
    parent: '/admin/pages/[key]',
    leadsOn: true,
  },
  '/admin/pages/[key]/history': {
    label: 'panel.page.history',
    parent: '/admin/pages/[key]',
    leadsOn: true,
  },
  // docs/slices/P1-23.md, section 4: the materials and one of them, for whoever reads and for whoever changes them.
  '/materials': {
    label: 'panel.tab.materials',
    parent: '/admin',
    icon: 'book',
  },
  '/materials/[resource]': { label: 'panel.page.resource', parent: '/materials' },
  // Where their forms are posted. Each address leads on, but for whoever changes the materials and is let in to no page
  // that reads them: for them it draws its part (components/resource-editor/reach.ts).
  '/admin/resources': {
    label: 'panel.page.resources',
    parent: '/admin',
    leadsOn: true,
    icon: 'book',
  },
  '/admin/resources/new': {
    label: 'panel.page.newResource',
    parent: '/admin/resources',
    leadsOn: true,
  },
  '/admin/resources/[resource]': {
    label: 'panel.page.resource',
    parent: '/admin/resources',
    leadsOn: true,
  },
  '/admin/resources/[resource]/song': {
    label: 'panel.page.song',
    parent: '/admin/resources/[resource]',
    leadsOn: true,
  },
  '/admin/resources/setlists': {
    label: 'panel.page.setlists',
    parent: '/admin/resources',
    leadsOn: true,
    icon: 'music',
  },
  // docs/slices/P2-09.md: testimonials, a new one and one testimonial; the gallery and one picture.
  '/admin/testimonials': {
    label: 'panel.page.testimonials',
    parent: '/admin',
    leadsOn: true,
    icon: 'heart',
  },
  '/admin/testimonials/new': {
    label: 'panel.page.newTestimonial',
    parent: '/website/testimonials',
    leadsOn: true,
  },
  '/admin/testimonials/[testimonial]': {
    label: 'panel.page.testimonial',
    parent: '/website/testimonials',
    leadsOn: true,
  },
  '/admin/gallery': {
    label: 'panel.tab.pictures',
    parent: '/admin',
    leadsOn: true,
    icon: 'image',
  },
  '/admin/gallery/[item]': {
    label: 'panel.page.galleryItem',
    parent: '/website/pictures',
    leadsOn: true,
  },
  '/admin/statistics/visits': {
    label: 'panel.page.visits',
    parent: '/admin',
    leadsOn: true,
    icon: 'eye',
  },

  // ---- Settings ----
  // docs/slices/P1-23.md, sections 4 and 5: the list of the sections. A section has one page, at a short address under
  // `/settings`; the address it had leads on behind its own guard and keeps the posts.
  '/settings': { label: 'panel.place.settings', parent: '/admin' },
  '/admin/settings': { label: 'panel.place.settings', parent: '/admin', leadsOn: true },

  // This season: docs/slices/P1-01.md, P1-11.md, P1-02.md; its thank-you (P4-01) and its clone (P2-10).
  // The settings of the season in hand (docs/slices/P1-23.md, section 5): its sections stand in a list the page itself
  // draws (components/season-editor/SectionList.astro), so each is a button of the first (`button`).
  '/admin/seasons/[season]': {
    label: 'app.place.season',
    parent: '/admin',
  },
  '/season/website': {
    label: 'season.settings.website',
    parent: '/admin/seasons/[season]',
    button: true,
  },
  '/season/teams': {
    label: 'season.settings.teams',
    parent: '/admin/seasons/[season]',
    button: true,
  },
  '/admin/seasons/[season]/questions': {
    label: 'season.settings.form',
    parent: '/admin/seasons/[season]',
    button: true,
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
    label: 'season.settings.state',
    parent: '/admin/seasons/[season]',
    button: true,
  },
  '/admin/seasons/[season]/thanks': {
    label: 'panel.page.thanks',
    parent: '/admin/seasons/[season]/state',
    button: true,
  },
  // The clone is a form of the page of a new season, and the list of the seasons is the season's own menu in the card.
  '/admin/seasons/[season]/clone': {
    label: 'panel.page.cloneSeason',
    parent: '/admin/seasons/[season]',
    leadsOn: true,
  },
  '/admin/seasons': {
    label: 'panel.page.seasons',
    parent: '/admin',
    leadsOn: true,
  },
  '/admin/seasons/new': {
    label: 'panel.page.newSeason',
    parent: '/admin/seasons/[season]',
    icon: 'layers',
  },

  // Access: docs/slices/P1-02.md; what each role may do, with the editor of a role (docs/slices/P2-11.md). Whoever changes
  // roles and gives none has the table at the address it had, which stands in for the section (`sectionPages`).
  '/settings/access': {
    label: 'panel.section.access',
    parent: '/settings',
    section: 'access',
    icon: 'users',
  },
  '/settings/access/roles': {
    label: 'access.table',
    parent: '/settings/access',
    button: true,
    icon: 'shield',
  },
  '/admin/roles': { label: 'panel.section.access', parent: '/settings', leadsOn: true },
  '/admin/seasons/[season]/roles': {
    label: 'app.view.whoRuns',
    parent: '/admin/seasons/[season]',
    button: true,
  },
  '/admin/roles/definitions': {
    label: 'access.table',
    parent: '/settings',
    section: 'access',
    icon: 'shield',
    leadsOn: true,
  },
  '/admin/roles/definitions/[role]': {
    label: 'panel.page.roleDefinition',
    parent: '/settings/access/roles',
  },

  // Places: docs/slices/P2-03.md. Churches and regions: docs/slices/P2-01.md and P1-01.md.
  '/settings/places': {
    label: 'panel.section.places',
    parent: '/settings',
    section: 'places',
    icon: 'pin',
  },
  '/admin/locations': { label: 'panel.section.places', parent: '/settings', leadsOn: true },
  '/settings/churches': {
    label: 'panel.section.churches',
    parent: '/settings',
    section: 'churches',
    icon: 'list',
  },
  '/admin/churches': { label: 'panel.section.churches', parent: '/settings', leadsOn: true },
  '/admin/regions': { label: 'panel.section.churches', parent: '/settings', leadsOn: true },

  // Automatic emails: docs/slices/P1-14.md, part 2c (ruling 21), the organisation's words and a season's own.
  '/settings/emails': {
    label: 'panel.section.emails',
    parent: '/settings',
    section: 'emails',
    icon: 'pencil',
  },
  '/settings/emails/[key]': { label: 'templates.editor.nav.key', parent: '/settings/emails' },
  '/admin/email-templates': { label: 'panel.section.emails', parent: '/settings', leadsOn: true },
  '/admin/email-templates/[key]': {
    label: 'templates.editor.nav.key',
    parent: '/settings/emails',
    leadsOn: true,
  },
  '/admin/seasons/[season]/email-templates': {
    label: 'app.also.seasonEmails',
    parent: '/admin/seasons/[season]',
    button: true,
  },
  '/season/emails/[key]': {
    label: 'templates.editor.nav.key',
    parent: '/admin/seasons/[season]/email-templates',
  },
  '/admin/seasons/[season]/email-templates/[key]': {
    label: 'templates.editor.nav.key',
    parent: '/admin/seasons/[season]/email-templates',
    leadsOn: true,
  },

  // The contact form: the routes a visitor chooses among (docs/slices/P1-09.md).
  '/settings/contact': {
    label: 'panel.section.contact',
    parent: '/settings',
    section: 'contact',
    icon: 'forward',
  },
  '/admin/inbox/routes': { label: 'panel.section.contact', parent: '/settings', leadsOn: true },

  // Personal data: docs/slices/P2-02.md (decision 8), P4-02.md and P4-06.md: the requests, the seasons due to go and how
  // long everything is kept, on one page, and one season's data. The addresses these had lead on and keep the posts; that
  // of the lifecycle stands in for the section (`sectionPages`) for whoever deletes data and does not see the requests.
  '/settings/data': {
    label: 'panel.section.data',
    parent: '/settings',
    section: 'data',
    icon: 'archive',
  },
  '/settings/data/seasons/[season]': {
    label: 'panel.page.seasonErase',
    parent: '/settings/data',
  },
  '/admin/requests': { label: 'panel.section.data', parent: '/settings', leadsOn: true },
  '/admin/requests/[request]': {
    label: 'panel.section.data',
    parent: '/settings',
    leadsOn: true,
  },
  '/admin/lifecycle': {
    label: 'panel.section.data',
    parent: '/settings',
    section: 'data',
    tab: 'data.kept',
    icon: 'archive',
    leadsOn: true,
  },
  '/admin/lifecycle/seasons/[season]': {
    label: 'panel.page.seasonErase',
    parent: '/settings/data',
    leadsOn: true,
  },

  // History: the changes, the reads and the exports (docs/slices/P2-13.md) with the reasons given for them (P1-13), as
  // one list. The three addresses these had lead on.
  '/settings/history': {
    label: 'panel.section.history',
    parent: '/settings',
    section: 'history',
    icon: 'history',
  },
  '/admin/audit': { label: 'panel.section.history', parent: '/settings', leadsOn: true },
  '/admin/audit/access': { label: 'panel.section.history', parent: '/settings', leadsOn: true },
  '/admin/applications/reasons': {
    label: 'panel.section.history',
    parent: '/settings',
    leadsOn: true,
  },

  // Server: the system panels (docs/slices/P2-13.md) with the chat's rosters and requests (docs/slices/P2-14.md) on the
  // same page. Whoever restores access to the chat and does not keep the server has the part of the chat alone, at the
  // address it had, beside Messages: it is no section of Settings for them (`hasApart`).
  '/settings/server': {
    label: 'panel.section.server',
    parent: '/settings',
    section: 'server',
    icon: 'server',
  },
  '/admin/system': { label: 'panel.section.server', parent: '/settings', leadsOn: true },
  '/admin/chat': {
    label: 'app.also.chatAccess',
    parent: '/settings',
    section: 'server',
    icon: 'message',
    leadsOn: true,
  },

  // ---- The field in the frame ----
  // docs/slices/P1-22.md, 3.2: the search. The names a page had before are in components/search/pages.ts.
  '/admin/search': { label: 'search.title', parent: '/admin', field: true, icon: 'search' },

  // ---- The menu of the person's picture ----
  // docs/slices/P2-11.md: whoever stands in for the person, reached from `/me`.
  '/admin/delegations': {
    label: 'you.standIn',
    parent: '/admin',
    menu: true,
    icon: 'swap',
  },
};

/** The manifest, each page with the place it stands in and its name among the views there. */
export const PANEL_PAGES: Readonly<Record<string, PanelPage>> = Object.fromEntries(
  Object.entries(PAGES).map(([pattern, page]) => {
    const home = HOMES.get(pattern);
    if (home === undefined) return [pattern, page];
    return [
      pattern,
      { ...page, place: home.in, ...(home.view === undefined ? {} : { tab: home.view }) },
    ];
  }),
);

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
 * wins over one that takes a parameter in their place: `/admin/seasons/new` is not a season, and the short address
 * `/messages/for-me` (src/shell/places.ts) no message. A short address names its page without a parameter; the root of
 * the app is of no page alone.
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
  if (best?.fixed === path.length) return best.place;
  const [short] = [...HOMES.values()].filter((page) => pathname !== '/' && page.at === pathname);
  return short === undefined ? best?.place : { pattern: short.page, params: {} };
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

/** The address of a page of the menu: its short one when it has it (src/shell/places.ts), else its pattern's. */
export function addressOf(pattern: string, params: Params): string | undefined {
  return HOMES.get(pattern)?.at ?? pathOf(pattern, params);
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

/** The pages a person has for themselves, as src/portal/nav.ts gives them to the readers below. */
export interface OwnPages {
  /** The entry of one of them. */
  pageOf: (pattern: string) => AppPage | undefined;
  /** Whether it opens to the person and has something for them. */
  opens: (pattern: string, params: Params) => boolean;
  /** Somebody without a menu, who applied and waits: every page but Today has a link back in its stead. */
  alone?: true;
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
  /** Whose guards are asked for the pages of the office; an actor without a role for somebody who has no part in it. */
  actor: Actor;
  /** The person's own pages; left out where the pages of the office alone are asked for, as by the search. */
  own?: OwnPages | undefined;
  place: Place;
  t: Translate;
  /** The page's own address, whose `?lang=` every link keeps. */
  url: URL;
  /** The season in the frame; none when there is none, or none was read. */
  season?: NavSeason | undefined;
}

/** One link of the menu. */
export interface NavLink {
  pattern: string;
  href: string;
  label: string;
  icon: IconName | undefined;
  /** Whether it leads to the page drawn, or to the item that holds it. */
  current: boolean;
}

/** A place of the menu, leading to the first of its pages the person sees. */
export interface PlaceLink {
  place: PanelPlace;
  group: PlaceGroup;
  drawing: PlaceDrawing;
  /** The page it leads to. */
  pattern: string;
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

/** The entry of a page of either kind. */
function pageOf(context: NavContext, pattern: string): AppPage | undefined {
  return panelPageOf(pattern) ?? context.own?.pageOf(pattern);
}

/** Whether a page of either kind opens to the person. */
function opensTo(context: NavContext, pattern: string, params: Params): boolean {
  if (panelPageOf(pattern) !== undefined) return sees(context.actor, pattern, params);
  return context.own?.opens(pattern, params) === true;
}

/** The chain of patterns from Today to `pattern`, both included; a loop or a gap ends it. */
export function chainOf(
  pattern: string,
  entryOf: (pattern: string) => AppPage | undefined = panelPageOf,
): string[] {
  const chain: string[] = [];
  let current: string | undefined = pattern;
  while (current !== undefined && !chain.includes(current)) {
    const page = entryOf(current);
    if (page === undefined) break;
    chain.unshift(current);
    current = page.parent;
  }
  return chain;
}

const chainIn = (context: NavContext): string[] =>
  chainOf(context.place.pattern, (pattern) => pageOf(context, pattern));

/** The parameters of an address of the frame: those of the page drawn, with the season in the frame. */
function paramsOf(context: NavContext): Params {
  return context.season === undefined
    ? context.place.params
    : { ...context.place.params, season: context.season.id };
}

/** Whether the address of a page names its season in its path: its short one does not (src/shell/places.ts). */
export function seasonInPath(pattern: string): boolean {
  return (HOMES.get(pattern)?.at ?? pattern).includes('[season]');
}

/**
 * What a link to `pattern` says of the season: nothing when the path says it, or no season is in the frame. A page of a
 * person's own says it only while another than the one that stands anyway is in the frame.
 */
function seasonIn(context: NavContext, pattern: string): Record<string, string> {
  const { season } = context;
  if (season === undefined || seasonInPath(pattern)) return {};
  return panelPageOf(pattern)?.follows === true || season.carried ? { season: season.id } : {};
}

/** The name of a page of the menu: as a view of its place, as one of "Also here", or its own. */
function labelOf(context: NavContext, pattern: string): MessageKey | undefined {
  const page = pageOf(context, pattern);
  const home = HOMES.get(pattern);
  return home?.view ?? home?.also ?? panelPageOf(pattern)?.tab ?? page?.label;
}

/** The address of a page for the person: the place's own, for the page that shares it and is their first one there. */
function addressIn(context: NavContext, pattern: string, params: Params): string | undefined {
  const home = HOMES.get(pattern);
  return home?.first !== undefined && pagesOf(context, home.in)[0]?.page === pattern
    ? home.first
    : addressOf(pattern, params);
}

function linkOf(
  context: NavContext,
  pattern: string,
  current: boolean,
  params: Params = paramsOf(context),
): NavLink | undefined {
  const label = labelOf(context, pattern);
  const path = addressIn(context, pattern, params);
  if (label === undefined || path === undefined) return undefined;
  return {
    pattern,
    href: withQuery(path, context.url, seasonIn(context, pattern)),
    label: context.t(label),
    icon: panelPageOf(pattern)?.icon,
    current,
  };
}

/** The link to the page of `pattern`, when the person sees it, marked when it is the page drawn. */
export function linkTo(context: NavContext, pattern: string): NavLink | undefined {
  if (!opensTo(context, pattern, paramsOf(context))) return undefined;
  return linkOf(context, pattern, context.place.pattern === pattern);
}

const TRIP = '/trip';

/** Whether the person has My trip, which then holds what is theirs of a season. */
const hasTrip = (context: NavContext): boolean => context.own?.opens(TRIP, {}) === true;

/**
 * Whether a page is reached from the menu itself: one of a place, or a page of a section. One that a button of its
 * parent opens (`button`) is, for whoever does not see that parent; one of the person's own (`ofTrip`), for whoever has
 * no My trip to open it from.
 */
function isFirst(context: NavContext, pattern: string): boolean {
  const page = panelPageOf(pattern);
  const home = HOMES.get(pattern);
  if (context.own?.alone === true) return home?.in === 'today';
  if (home === undefined) return page?.section !== undefined;
  if (home.ofTrip === true && hasTrip(context)) return false;
  return (
    page?.button !== true ||
    page.parent === undefined ||
    !opensTo(context, page.parent, paramsOf(context))
  );
}

/** The first page of the menu at or above the one drawn, which every reader marks as the current one. */
function holderOf(context: NavContext): string | undefined {
  return chainIn(context)
    .reverse()
    .find((pattern) => isFirst(context, pattern));
}

/**
 * The pages of a section the person sees, in the season of the frame: one that leads on (`leadsOn`) for whoever is let
 * in at none of the others alone.
 */
function sectionPages(context: NavContext, section: SettingsSection): NavLink[] {
  const holder = holderOf(context);
  const open = Object.entries(PANEL_PAGES).filter(
    ([pattern, page]) => page.section === section && opensTo(context, pattern, paramsOf(context)),
  );
  const own = open.filter(([, page]) => page.leadsOn !== true);
  return (own.length > 0 ? own : open).flatMap(
    ([pattern]) => linkOf(context, pattern, pattern === holder) ?? [],
  );
}

/**
 * Whether the person opens of a section the part alone that has a place of its own (`apart`): a Director, who restores
 * access to the chat and has no Server (docs/slices/P1-23.md, section 3).
 */
export function hasApart(context: NavContext, section: SettingsSection): boolean {
  const { apart } = SECTIONS[section];
  const pages = sectionPages(context, section);
  return apart !== undefined && pages.length > 0 && pages.every((each) => each.pattern === apart);
}

/** The sections of Settings that open for the person. */
function openSections(context: NavContext): SettingsSection[] {
  return SETTINGS_SECTIONS.filter(
    (section) => sectionPages(context, section).length > 0 && !hasApart(context, section),
  );
}

/**
 * Whether the person has Settings (docs/slices/P1-22.md, section 2): when two of its sections open for them. The
 * pages of a single one stand in the place that uses them (`usedBy`), in the row "Also here": the places of a
 * Coordinator of one season under Teams.
 */
export function hasSettings(context: NavContext): boolean {
  return openSections(context).length > 1;
}

/**
 * The pages of `place` that open to the person, in the order of the list, without those that stand in for another and,
 * before the first season, without those of one.
 */
function pagesOf(context: NavContext, place: PanelPlace): PlacePage[] {
  const params = paramsOf(context);
  const open = PLACE[place].pages.filter(
    ({ page }) =>
      isFirst(context, page) &&
      addressOf(page, params) !== undefined &&
      opensTo(context, page, params),
  );
  return open.filter(
    (each, index) =>
      each.stead !== true || open.slice(0, index).every((before) => before.stead === true),
  );
}

/** What the place that uses a section has of it: its pages without Settings, and with them a part that stands apart. */
function borrowedOf(context: NavContext, place: PanelPlace): NavLink[] {
  const settings = hasSettings(context);
  return SETTINGS_SECTIONS.filter(
    (section) => SECTIONS[section].usedBy === place && (!settings || hasApart(context, section)),
  ).flatMap((section) => sectionPages(context, section));
}

/** The place the page drawn stands in; none for a page behind the person's name. */
export function currentPlace(context: NavContext): PanelPlace | undefined {
  const holder = holderOf(context);
  if (holder === undefined) return undefined;
  const home = HOMES.get(holder);
  // Today is above every page: one that reaches it alone, and is not it, belongs to no place.
  if (home?.in === 'today' && context.place.pattern !== holder) return undefined;
  if (home !== undefined) return home.in;
  const page = panelPageOf(holder);
  if (page?.section === undefined) return undefined;
  return hasSettings(context) && !hasApart(context, page.section)
    ? 'settings'
    : SECTIONS[page.section].usedBy;
}

/** What a place is called for the person: "Team" for whoever has one team and no list of them. */
function placeName(context: NavContext, place: PanelPlace, first: PlacePage | undefined): string {
  return context.t(first?.place ?? PLACE[place].label);
}

/**
 * The places of the menu: each with a page the person sees, in their order, leading to the first of them; the
 * one that holds the page drawn marked. Settings leads to the list of its sections.
 */
export function placesOf(context: NavContext): PlaceLink[] {
  const marked = currentPlace(context);
  return PANEL_PLACES.flatMap((place) => {
    if (place === 'settings' && !hasSettings(context)) return [];
    const [first] = pagesOf(context, place);
    const link =
      first === undefined
        ? borrowedOf(context, place)[0]
        : linkOf(context, first.page, first.page === context.place.pattern);
    if (link === undefined) return [];
    return [
      {
        place,
        group: PLACE[place].group,
        drawing: PLACE[place].drawing,
        pattern: link.pattern,
        label: placeName(context, place, first),
        href: link.href,
        current: place === marked,
      },
    ];
  });
}

/** Whether the page drawn is reached from the menu: it has views beside its title and no way back. */
export function isFirstLevel(context: NavContext): boolean {
  return isFirst(context, context.place.pattern);
}

/**
 * The views of a place, at most four, and the rest of its pages. A place whose first page is no view has that page as
 * its one view, by the name of the place: the way back from the others.
 */
function partsOf(context: NavContext, place: PanelPlace): { views: NavLink[]; also: NavLink[] } {
  const pages = pagesOf(context, place);
  const holder = holderOf(context);
  const named = pages.filter(
    ({ view, after }) =>
      view !== undefined && (after === undefined || !pages.some(({ page }) => page === after)),
  );
  const [first] = pages;
  const views = named.length > 0 ? named.slice(0, VIEWS) : first === undefined ? [] : [first];
  const draw = (each: PlacePage): NavLink[] => {
    const link = linkOf(context, each.page, each.page === holder);
    return link === undefined ? [] : [link];
  };
  return {
    views: views
      .flatMap(draw)
      .map((link) =>
        named.length > 0 ? link : { ...link, label: placeName(context, place, first) },
      ),
    also: [
      ...pages.filter((each) => !views.includes(each)).flatMap(draw),
      ...borrowedOf(context, place),
    ],
  };
}

/**
 * The views on the line of the title: a place's on its own pages, a section's of Settings on a page of one, and on a
 * record the pages of its set. One alone is no row of views, but for the way back to it.
 */
export function tabsUnderTitle(context: NavContext): NavLink[] {
  const page = panelPageOf(context.place.pattern);
  if (!isFirstLevel(context)) return setTabs(context);
  const place = currentPlace(context);
  // A page that stands in for another, opened by whoever has that one, has nothing to lead back to: the place's link is
  // the way there.
  const { pattern } = context.place;
  if (
    HOMES.get(pattern)?.stead === true &&
    !(place !== undefined && pagesOf(context, place).some((each) => each.page === pattern))
  ) {
    return [];
  }
  const tabs =
    page?.section !== undefined && place === 'settings'
      ? sectionPages(context, page.section)
      : place === undefined || place === 'settings'
        ? []
        : partsOf(context, place).views;
  return tabs.length > 1 || (tabs.length === 1 && !tabs[0]?.current) ? tabs : [];
}

/** The name of the row of views, for a reader who moves by regions: the place's, the section's or the record's. */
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

/** The quiet row under the title: the pages of the place that are no view of it. */
export function alsoHere(context: NavContext): NavLink[] {
  const place = currentPlace(context);
  if (!isFirstLevel(context) || place === undefined || place === 'settings') return [];
  return partsOf(context, place).also;
}

/**
 * The sections of Settings the person may open (docs/slices/P1-22.md, 3.9), each leading to the first of its pages
 * they see, with what it holds: in words, or by the names of those pages.
 */
export function settingsSections(context: NavContext): SectionLink[] {
  const holder = holderOf(context);
  const current = holder === undefined ? undefined : panelPageOf(holder)?.section;
  const sections: SectionLink[] = [];
  for (const section of openSections(context)) {
    const pages = sectionPages(context, section);
    const [first] = pages;
    if (first === undefined) continue;
    const { label, about, whole, part } = SECTIONS[section];
    const partly = part !== undefined && !opensTo(context, part.page, paramsOf(context));
    // One that stands in for the section holds a part of it, and is none of its pages.
    const all = Object.values(PANEL_PAGES).filter(
      (page) => page.section === section && page.leadsOn !== true,
    ).length;
    const open = pages.filter((page) => PANEL_PAGES[page.pattern]?.leadsOn !== true).length;
    sections.push({
      section,
      label: context.t(label),
      about:
        about === undefined || open === 0 || (whole === true && open < all)
          ? pages.map((page) => page.label).join(', ')
          : context.t(partly ? part.words : about),
      href: first.href,
      current: section === current,
    });
  }
  return sections;
}

/**
 * The heading of the page drawn. A view of a place is headed by the place's name, the views say the rest; a page of the
 * office that gives its season's name, which the frame says already, is headed by its own. A title that is neither the
 * page's name nor its season's says something else, that the page was not found or could not be read, and stands.
 */
export function headingOf(context: NavContext, title: string, season: string | undefined): string {
  const { t, place } = context;
  const page = pageOf(context, place.pattern);
  if (page === undefined || !isFirstLevel(context)) return title;
  const office = panelPageOf(place.pattern);
  const own = title === t(page.label) || (office?.title !== undefined && title === t(office.title));
  if (!own && (office === undefined || title !== season)) return title;
  const home = HOMES.get(place.pattern);
  if (home === undefined) return t(page.label);
  const [first] = pagesOf(context, home.in);
  if (home.view !== undefined || first?.page === place.pattern || home.stead === true) {
    return placeName(context, home.in, first);
  }
  return t(home.also ?? page.label);
}

/** The way back from a page: the name and the address of one above it. */
export interface WayBack {
  label: string;
  href: string;
}

/**
 * The name of a page in the way back: the record's name the page gave it, the place's for the page
 * the place opens, a view's for another, or the manifest's.
 */
function nameOf(context: NavContext, pattern: string, names: Readonly<Record<string, string>>) {
  const given = Object.hasOwn(names, pattern) ? names[pattern] : undefined;
  if (given !== undefined) return given;
  const page = pageOf(context, pattern);
  if (page === undefined) return '';
  const home = HOMES.get(pattern);
  if (home === undefined || !isFirst(context, pattern)) return context.t(page.label);
  const [first] = pagesOf(context, home.in);
  const opens = first === undefined || first.page === pattern || home.stead === true;
  return opens
    ? placeName(context, home.in, first)
    : context.t(home.view ?? home.also ?? page.label);
}

/**
 * The way back before the title: to the nearest page above that the person sees, by its name. A page of the menu has
 * none, but one of Settings, whose list a phone shows on a page of its own; a page opened from the person's own
 * settings leads back to them. `back`, given by a page that is a step of another page's flow, leads elsewhere: by the
 * name it brings, by that of the page above it leads to, or under the plain word.
 */
export function backOf(
  context: NavContext,
  names: Readonly<Record<string, string>>,
  back: string | WayBack | undefined,
): WayBack | undefined {
  const page = pageOf(context, context.place.pattern);
  if (typeof back === 'object') return back;
  if (page?.parent === undefined || page.twin === true) return undefined;
  if (back !== undefined) {
    const to = placeOfPath(back.split('?')[0] ?? '')?.pattern;
    const above = to !== undefined && chainIn(context).includes(to);
    return { label: above ? nameOf(context, to, names) : context.t('panel.back'), href: back };
  }
  const { section, menu } = panelPageOf(context.place.pattern) ?? {};
  if (menu === true && context.own?.opens(ME_PATH, {}) === true) {
    return { label: nameOf(context, ME_PATH, names), href: withQuery(ME_PATH, context.url) };
  }
  if (isFirstLevel(context) && (section === undefined || currentPlace(context) !== 'settings')) {
    return undefined;
  }
  const above = chainIn(context).slice(0, -1).reverse();
  for (const pattern of above) {
    if (pattern === PANEL_SETTINGS && !hasSettings(context)) continue;
    const path = addressOf(pattern, context.place.params);
    if (path === undefined || !opensTo(context, pattern, context.place.params)) continue;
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

/** A place with every page of the menu the person reaches from it. */
export interface NavGroup {
  place: PanelPlace;
  label: string;
  items: NavLink[];
}

/**
 * What the office opens for the person beyond Today: every place with its pages, the sections' under Settings. For a
 * person whose roles open none of it, Today says so.
 */
export function directory(context: NavContext): NavGroup[] {
  const settings = hasSettings(context);
  return PANEL_PLACES.flatMap((place) => {
    const { views, also } = partsOf(context, place);
    const items = (
      place === 'settings'
        ? settings
          ? openSections(context).flatMap((section) => sectionPages(context, section))
          : []
        : [...views, ...also]
    ).filter((link) => link.pattern !== PANEL_HOME);
    return items.length === 0 ? [] : [{ place, label: context.t(PLACE_LABELS[place]), items }];
  });
}
