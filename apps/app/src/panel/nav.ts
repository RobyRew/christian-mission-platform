/**
 * The navigation of the control panel as data (docs/slices/P1-18.md, decisions 3 to 7): one manifest,
 * `PANEL_PAGES`, keyed by the route pattern of src/routes.ts, and the readers that draw from it the side
 * bar, the phone's tab bar, the list of "More", the trail, the link back on a phone, the tabs of a record
 * and the tiles of the overview. Nothing else names a navigation link of the panel.
 *
 * Who sees an item is asked of the guard of the item's route (`sees`), never decided by a page: an item
 * whose route the person cannot open is not drawn, and a group left with no item is not drawn either.
 */
import { type Actor, authorize, authorizeAnywhere } from '@platform/core/access/authorize';
import type { MessageKey, Translate } from '@platform/i18n';
import type { IconName } from '@robyrew/ui/icons';

import { withQuery } from '../components/staff/paths.ts';
import { type Params, routeOf } from '../routes.ts';

/** The groups of the side bar, in their order (decision 5). */
export const PANEL_GROUPS = [
  'overview',
  'applications',
  'seasons',
  // docs/slices/P3-01.md: the money of a season, a group of its own.
  'money',
  'content',
  'messages',
  'people',
  'system',
] as const;
export type PanelGroup = (typeof PANEL_GROUPS)[number];

/** The tabs of the phone's tab bar, in their order (decision 9). `more` is always drawn. */
export const PANEL_TABS = ['overview', 'applications', 'inbox', 'content', 'more'] as const;
export type PanelTab = (typeof PANEL_TABS)[number];

/** The short names of the tabs, which share a phone's width five ways. */
export const PANEL_TAB_LABELS: Readonly<Record<PanelTab, MessageKey>> = {
  overview: 'panel.tab.overview',
  applications: 'panel.tab.applications',
  inbox: 'panel.tab.inbox',
  content: 'panel.tab.content',
  more: 'panel.tab.more',
};

/** The sets of sibling pages drawn as tabs under a record's title (decision 6). */
export type PanelSet =
  'season' | 'page' | 'application' | 'campaign' | 'statistics' | 'audit' | 'survey';

/** One page of the panel in the manifest. */
export interface PanelPage {
  /** Its name: in the side bar, the trail, a tab, "More" and the overview. */
  label: MessageKey;
  /** The pattern of the page above it on the trail; only the overview has none. */
  parent?: string;
  /** The group of the side bar it is an item of; a page without one is reached from another page. */
  group?: PanelGroup;
  /**
   * It is opened from a button of its parent, so the side bar leaves it to "More": the side bar of a System
   * Admin held 45 entries and was cut at a laptop's height. Whoever sees it but not its parent keeps it there.
   */
  aside?: boolean;
  /** Its icon in the side bar, the rail, the tab bar, "More" and the overview. */
  icon?: IconName;
  /** The tab of the phone's tab bar it is the root of. */
  tab?: PanelTab;
  /** The set of a record's pages it is a tab of, in the order of this manifest. */
  set?: PanelSet;
  /**
   * In a long set its tab stands behind "More", after the ones opened every week (components/panel/Tabs.astro): a
   * season has twelve pages, and most are opened a few times in its life.
   */
  later?: true;
}

/** The overview of the panel, the root of every trail. */
export const PANEL_HOME = '/admin';
/** The page "More": the whole manifest as grouped lists, the last tab on a phone. */
export const PANEL_MORE = '/admin/more';

/**
 * Every page route under `/admin` of src/routes.ts, by its pattern (decision 3). The order is the order of
 * the side bar's items within a group, of a set's tabs and of the overview's tiles.
 */
export const PANEL_PAGES: Readonly<Record<string, PanelPage>> = {
  '/admin': {
    label: 'panel.page.overview',
    group: 'overview',
    icon: 'layers',
    tab: 'overview',
  },
  '/admin/more': { label: 'panel.page.more', parent: '/admin', icon: 'more', tab: 'more' },

  // Applications (docs/slices/P1-13.md): the list, the export, the reasons of the reads, one application.
  '/admin/applications': {
    label: 'panel.page.applications',
    parent: '/admin',
    group: 'applications',
    icon: 'fileText',
    tab: 'applications',
  },
  '/admin/applications/export': {
    label: 'panel.page.export',
    parent: '/admin/applications',
    group: 'applications',
    aside: true,
    icon: 'download',
  },
  '/admin/applications/reasons': {
    label: 'panel.page.reasons',
    parent: '/admin/applications',
    group: 'applications',
    aside: true,
    icon: 'shield',
  },
  // docs/slices/P1-S4.md: the saved views of the table.
  '/admin/applications/views': {
    label: 'panel.page.views',
    parent: '/admin/applications',
    group: 'applications',
    aside: true,
    icon: 'copy',
  },
  '/admin/applications/[application]': {
    label: 'panel.page.application',
    parent: '/admin/applications',
    set: 'application',
  },
  // docs/slices/P2-04.md (choice 6): the travel and the contributions of a season's accepted people.
  '/admin/travel': {
    label: 'panel.page.travel',
    parent: '/admin',
    group: 'applications',
    icon: 'send',
  },
  '/admin/contributions': {
    label: 'panel.page.contributions',
    parent: '/admin',
    group: 'applications',
    icon: 'heart',
  },

  // Money (docs/slices/P3-01.md): budget against spending, the budget, the advances, the expenses and one
  // expense, the categories.
  '/admin/money': {
    label: 'panel.page.money',
    parent: '/admin',
    group: 'money',
    icon: 'tag',
  },
  '/admin/money/budget': {
    label: 'panel.page.budget',
    parent: '/admin/money',
    group: 'money',
    icon: 'sliders',
  },
  '/admin/money/advances': {
    label: 'panel.page.advances',
    parent: '/admin/money',
    group: 'money',
    icon: 'swap',
  },
  '/admin/money/expenses': {
    label: 'panel.page.expenses',
    parent: '/admin/money',
    group: 'money',
    icon: 'list',
  },
  '/admin/money/expenses/new': { label: 'panel.page.newExpense', parent: '/admin/money/expenses' },
  '/admin/money/expenses/[expense]': {
    label: 'panel.page.expense',
    parent: '/admin/money/expenses',
  },
  '/admin/money/categories': {
    label: 'panel.page.categories',
    parent: '/admin/money',
    group: 'money',
    aside: true,
    icon: 'folder',
  },
  // docs/slices/P3-03.md: the daily exchange rates.
  '/admin/money/rates': {
    label: 'panel.page.rates',
    parent: '/admin/money',
    group: 'money',
    aside: true,
    icon: 'refresh',
  },
  // docs/slices/P3-04.md: the review queue and one decision, the reconciliations and one team's, the season
  // summary, the export pack.
  '/admin/money/review': {
    label: 'panel.page.review',
    parent: '/admin/money',
    group: 'money',
    icon: 'checklist',
  },
  '/admin/money/review/[expense]': {
    label: 'panel.page.reviewExpense',
    parent: '/admin/money/review',
  },
  '/admin/money/reconciliation': {
    label: 'panel.page.reconciliation',
    parent: '/admin/money',
    group: 'money',
    icon: 'checkCircle',
  },
  '/admin/money/reconciliation/[team]': {
    label: 'panel.page.teamReconciliation',
    parent: '/admin/money/reconciliation',
  },
  '/admin/money/summary': {
    label: 'panel.page.moneySummary',
    parent: '/admin/money',
    group: 'money',
    icon: 'hash',
  },
  '/admin/money/export': {
    label: 'panel.page.moneyExport',
    parent: '/admin/money',
    group: 'money',
    aside: true,
    icon: 'external',
  },
  // docs/slices/P4-09.md: the packs of receipt photographs the worker makes.
  '/admin/money/export/packs': {
    label: 'panel.page.moneyPacks',
    parent: '/admin/money/export',
    group: 'money',
    aside: true,
    icon: 'package',
  },

  // Seasons (docs/slices/P1-01.md, P1-11.md, P1-02.md): the seasons, one season and its pages, the regions.
  '/admin/seasons': {
    label: 'panel.page.seasons',
    parent: '/admin',
    group: 'seasons',
    icon: 'sun',
  },
  '/admin/seasons/new': { label: 'panel.page.newSeason', parent: '/admin/seasons' },
  '/admin/seasons/[season]': {
    label: 'panel.page.season',
    parent: '/admin/seasons',
    set: 'season',
  },
  '/admin/seasons/[season]/state': {
    label: 'panel.page.seasonState',
    parent: '/admin/seasons/[season]',
    set: 'season',
    later: true,
  },
  '/admin/seasons/[season]/questions': {
    label: 'panel.page.questions',
    parent: '/admin/seasons/[season]',
    set: 'season',
    later: true,
  },
  '/admin/seasons/[season]/questions/[version]': {
    label: 'panel.page.questionsVersion',
    parent: '/admin/seasons/[season]/questions',
  },
  '/admin/seasons/[season]/questions/[version]/preview': {
    label: 'panel.page.preview',
    parent: '/admin/seasons/[season]/questions/[version]',
  },
  '/admin/seasons/[season]/roles': {
    label: 'roles.title',
    parent: '/admin/seasons/[season]',
    set: 'season',
    later: true,
  },
  // docs/slices/P1-14.md, part 2c (ruling 21): a season's own words of its emails, a tab of the season.
  '/admin/seasons/[season]/email-templates': {
    label: 'templates.editor.nav.season',
    parent: '/admin/seasons/[season]',
    set: 'season',
    later: true,
  },
  '/admin/seasons/[season]/email-templates/[key]': {
    label: 'templates.editor.nav.key',
    parent: '/admin/seasons/[season]/email-templates',
  },
  '/admin/regions': {
    label: 'panel.page.regions',
    parent: '/admin',
    group: 'seasons',
    icon: 'globe',
  },
  // docs/slices/P2-03.md: a season's teams as a tab of the season, its board and one team; the locations.
  '/admin/seasons/[season]/teams': {
    label: 'panel.page.teams',
    parent: '/admin/seasons/[season]',
    set: 'season',
  },
  '/admin/seasons/[season]/teams/board': {
    label: 'panel.page.board',
    parent: '/admin/seasons/[season]/teams',
  },
  '/admin/seasons/[season]/teams/[team]': {
    label: 'panel.page.team',
    parent: '/admin/seasons/[season]/teams',
  },
  // docs/slices/P3-05.md: a season's tasks across its teams as a tab of the season, and one task.
  '/admin/seasons/[season]/tasks': {
    label: 'panel.page.tasks',
    parent: '/admin/seasons/[season]',
    set: 'season',
  },
  '/admin/seasons/[season]/tasks/[task]': {
    label: 'tasks.task.page',
    parent: '/admin/seasons/[season]/tasks',
  },
  // docs/slices/P2-08.md: a season's announcements, a tab of the season.
  '/admin/seasons/[season]/announcements': {
    label: 'panel.page.announcements',
    parent: '/admin/seasons/[season]',
    set: 'season',
  },
  // docs/slices/P2-04.md: a season's T-shirt order, a tab of the season.
  '/admin/seasons/[season]/tshirts': {
    label: 'panel.page.tshirts',
    parent: '/admin/seasons/[season]',
    set: 'season',
    later: true,
  },
  // docs/slices/P2-06.md: where the people of a season stand with the rules and the checklists, a tab of it.
  '/admin/seasons/[season]/checklists': {
    label: 'checklists.title',
    parent: '/admin/seasons/[season]',
    set: 'season',
  },
  // docs/slices/P4-01.md: a season's thank-you to its participants and what archiving does, a tab of it.
  '/admin/seasons/[season]/thanks': {
    label: 'panel.page.thanks',
    parent: '/admin/seasons/[season]',
    set: 'season',
    later: true,
  },
  // docs/slices/P2-10.md: the clone of a season, its last tab; its guard is the organisation's.
  '/admin/seasons/[season]/clone': {
    label: 'panel.page.cloneSeason',
    parent: '/admin/seasons/[season]',
    set: 'season',
    later: true,
  },
  '/admin/locations': {
    label: 'panel.page.locations',
    parent: '/admin',
    group: 'seasons',
    icon: 'pin',
  },

  // Content (docs/slices/P1-04.md, P1-08.md): the pages of the public site and its resources.
  '/admin/pages': {
    label: 'panel.page.pages',
    parent: '/admin',
    group: 'content',
    icon: 'monitor',
    tab: 'content',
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
    group: 'content',
    icon: 'book',
  },
  '/admin/resources/new': { label: 'panel.page.newResource', parent: '/admin/resources' },
  '/admin/resources/[resource]': { label: 'panel.page.resource', parent: '/admin/resources' },
  // docs/slices/P2-07.md: the events, a new event and one event.
  '/admin/events': {
    label: 'panel.page.events',
    parent: '/admin',
    group: 'content',
    icon: 'calendar',
  },
  '/admin/events/new': { label: 'panel.page.newEvent', parent: '/admin/events' },
  '/admin/events/[event]': { label: 'panel.page.event', parent: '/admin/events' },
  // docs/slices/P2-09.md: testimonials, a new one and one testimonial; the gallery and one picture.
  '/admin/testimonials': {
    label: 'panel.page.testimonials',
    parent: '/admin',
    group: 'content',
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
    group: 'content',
    icon: 'image',
  },
  '/admin/gallery/[item]': { label: 'panel.page.galleryItem', parent: '/admin/gallery' },
  // docs/slices/P2-05.md: a song's lyrics and audio, and the set lists of the seasons.
  '/admin/resources/[resource]/song': {
    label: 'panel.page.song',
    parent: '/admin/resources/[resource]',
  },
  '/admin/resources/setlists': {
    label: 'panel.page.setlists',
    parent: '/admin/resources',
    group: 'content',
    icon: 'music',
  },

  // Messages (docs/slices/P1-09.md): the inbox, one message, the routes a visitor chooses among.
  '/admin/inbox': {
    label: 'panel.page.inbox',
    parent: '/admin',
    group: 'messages',
    icon: 'message',
    tab: 'inbox',
  },
  '/admin/inbox/[id]': { label: 'panel.page.message', parent: '/admin/inbox' },
  '/admin/inbox/routes': {
    label: 'panel.page.inboxRoutes',
    parent: '/admin/inbox',
    group: 'messages',
    aside: true,
    icon: 'send',
  },
  // docs/slices/P1-14.md, part 2c (ruling 21): the organisation's words of its emails.
  '/admin/email-templates': {
    label: 'templates.editor.nav.list',
    parent: '/admin',
    group: 'messages',
    icon: 'pencil',
  },
  '/admin/email-templates/[key]': {
    label: 'templates.editor.nav.key',
    parent: '/admin/email-templates',
  },
  // docs/slices/P2-08.md: the campaigns, one campaign as a record of two tabs, the newsletter.
  '/admin/campaigns': {
    label: 'panel.page.campaigns',
    parent: '/admin',
    group: 'messages',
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
  '/admin/newsletter': {
    label: 'panel.page.newsletter',
    parent: '/admin',
    group: 'messages',
    icon: 'file',
  },
  // docs/slices/P3-07.md: the surveys, one survey as a record of four tabs, one respondent's answers.
  '/admin/surveys': {
    label: 'panel.page.surveys',
    parent: '/admin',
    group: 'messages',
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

  // People and access (docs/slices/P1-02.md).
  '/admin/roles': {
    label: 'roles.title',
    parent: '/admin',
    group: 'people',
    icon: 'users',
  },
  // docs/slices/P2-11.md: the role editor, one role of it, and a holder's delegations.
  '/admin/roles/definitions': {
    label: 'panel.page.roleDefinitions',
    parent: '/admin/roles',
    group: 'system',
    icon: 'shield',
  },
  '/admin/roles/definitions/[role]': {
    label: 'panel.page.roleDefinition',
    parent: '/admin/roles/definitions',
  },
  '/admin/delegations': {
    label: 'panel.page.delegations',
    parent: '/admin',
    group: 'people',
    icon: 'forward',
  },
  // docs/slices/P2-02.md (decision 8): the requests about personal data.
  '/admin/requests': {
    label: 'panel.page.requests',
    parent: '/admin',
    group: 'people',
    icon: 'archive',
  },
  // docs/slices/P2-01.md: the people directory, one person, and the list of known churches.
  '/admin/people': {
    label: 'panel.page.people',
    parent: '/admin',
    group: 'people',
    icon: 'userCircle',
  },
  '/admin/people/[person]': { label: 'panel.page.person', parent: '/admin/people' },
  // docs/slices/P4-02.md: one request about a person's data, a person's erasure, and the data lifecycle.
  '/admin/requests/[request]': { label: 'panel.page.request', parent: '/admin/requests' },
  '/admin/people/[person]/erase': { label: 'panel.page.erase', parent: '/admin/people/[person]' },
  '/admin/lifecycle': {
    label: 'panel.page.lifecycle',
    parent: '/admin',
    group: 'system',
    icon: 'clock',
  },
  // docs/slices/P4-06.md: the deletion of one season's personal data, reached from the lifecycle's seasons.
  '/admin/lifecycle/seasons/[season]': {
    label: 'panel.page.seasonErase',
    parent: '/admin/lifecycle',
  },
  // docs/slices/P2-14.md: the chat's rosters as sent, and the requests to reset a person's chat access.
  '/admin/chat': {
    label: 'panel.page.chat',
    parent: '/admin',
    group: 'people',
    icon: 'message',
  },
  '/admin/churches': {
    label: 'panel.page.churches',
    parent: '/admin',
    group: 'people',
    icon: 'flag',
  },
  // docs/slices/P2-13.md: the statistics of applications, the season comparison and the visits, one set of
  // tabs; the audit explorer's two lists; the system panels.
  '/admin/statistics': {
    label: 'panel.page.statistics',
    parent: '/admin',
    group: 'applications',
    icon: 'activity',
    set: 'statistics',
  },
  '/admin/statistics/seasons': {
    label: 'panel.page.statisticsSeasons',
    parent: '/admin/statistics',
    set: 'statistics',
  },
  '/admin/statistics/visits': {
    label: 'panel.page.visits',
    parent: '/admin',
    group: 'content',
    icon: 'eye',
    set: 'statistics',
  },
  '/admin/audit': {
    label: 'panel.page.audit',
    parent: '/admin',
    group: 'system',
    icon: 'history',
    set: 'audit',
  },
  '/admin/audit/access': { label: 'panel.page.auditAccess', parent: '/admin/audit', set: 'audit' },
  '/admin/system': {
    label: 'panel.page.system',
    parent: '/admin',
    group: 'system',
    icon: 'server',
  },
};

/** The names of the groups, by group. */
export const GROUP_LABELS: Readonly<Record<PanelGroup, MessageKey>> = {
  overview: 'panel.group.overview',
  applications: 'panel.group.applications',
  seasons: 'panel.group.seasons',
  money: 'panel.group.money',
  content: 'panel.group.content',
  messages: 'panel.group.messages',
  people: 'panel.group.people',
  system: 'panel.group.system',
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

/** The chain of patterns from the overview to `pattern`, both included; a loop or a gap ends it. */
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

/** The nearest page of the chain of `pattern`, itself included, that `has` and `also` hold for. */
function nearest(
  pattern: string,
  has: (page: PanelPage) => boolean,
  also: (pattern: string) => boolean = () => true,
): string | undefined {
  return chainOf(pattern)
    .reverse()
    .find((candidate) => {
      const page = panelPageOf(candidate);
      return page !== undefined && has(page) && also(candidate);
    });
}

/** What the readers below need to draw a link: the words, the page's address and where it stands. */
export interface NavContext {
  actor: Actor;
  place: Place;
  t: Translate;
  /** The page's own address, whose `?lang=` every link keeps. */
  url: URL;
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

/** A group of the side bar, of "More" or of the overview, with the items the person sees. */
export interface NavGroup {
  group: PanelGroup;
  label: string;
  items: NavLink[];
}

function linkOf(context: NavContext, pattern: string, current: boolean): NavLink | undefined {
  const page = panelPageOf(pattern);
  const path = pathOf(pattern, context.place.params);
  if (page === undefined || path === undefined) return undefined;
  return {
    pattern,
    href: withQuery(path, context.url),
    label: context.t(page.label),
    icon: page.icon,
    current,
  };
}

/** The link to the page of `pattern`, when the person sees it, marked when it is the page drawn. */
export function linkTo(context: NavContext, pattern: string): NavLink | undefined {
  if (!sees(context.actor, pattern, context.place.params)) return undefined;
  return linkOf(context, pattern, context.place.pattern === pattern);
}

/** The patterns of a group's items that the person sees, in the manifest's order. */
function itemsOf(context: NavContext, group: PanelGroup): string[] {
  return Object.entries(PANEL_PAGES)
    .filter(([pattern, page]) => page.group === group && sees(context.actor, pattern, {}))
    .map(([pattern]) => pattern);
}

/** Whether the side bar leaves `pattern` to "More": opened from a page above it that the person sees too. */
function isAside(context: NavContext, pattern: string): boolean {
  if (panelPageOf(pattern)?.aside !== true) return false;
  return chainOf(pattern)
    .slice(0, -1)
    .some((above) => {
      const page = panelPageOf(above);
      return (
        page?.group !== undefined &&
        page.group !== 'overview' &&
        page.aside !== true &&
        sees(context.actor, above, {})
      );
    });
}

/** The groups with the items `draws` holds for, the one nearest to the page drawn marked. */
function groupsOf(context: NavContext, draws: (pattern: string) => boolean): NavGroup[] {
  // "More" stands beside the groups and marks itself; its parent, the overview, does not hold it.
  const holder =
    context.place.pattern === PANEL_MORE
      ? undefined
      : nearest(
          context.place.pattern,
          (page) => page.group !== undefined,
          (pattern) => draws(pattern),
        );
  const groups: NavGroup[] = [];
  for (const group of PANEL_GROUPS) {
    const items: NavLink[] = [];
    for (const pattern of itemsOf(context, group)) {
      if (!draws(pattern)) continue;
      const link = linkOf({ ...context, place: { ...context.place, params: {} } }, pattern, false);
      if (link !== undefined) items.push({ ...link, current: pattern === holder });
    }
    if (items.length > 0) groups.push({ group, label: context.t(GROUP_LABELS[group]), items });
  }
  return groups;
}

/**
 * The groups of the side bar (decision 5): each group in its order with the items of the manifest that
 * belong to it and that the person sees, but the ones opened from a button of their parent (`aside`), the
 * item that holds the page drawn marked; a group with none is left out. The layout draws each group as a
 * disclosure, the one with the marked item open.
 */
export function sideBar(context: NavContext): NavGroup[] {
  return groupsOf(context, (pattern) => !isAside(context, pattern));
}

/** The most links a side bar shows with every group open: they fit a laptop's height with their names. */
const OPEN_LINKS = 14;

/** Whether the side bar of `groups` has room for all of them open, as that of a person of few roles does. */
export function allOpen(groups: readonly NavGroup[]): boolean {
  return groups.reduce((links, group) => links + group.items.length, 0) <= OPEN_LINKS;
}

/**
 * The tabs of the phone's tab bar (decision 9): each tab of `PANEL_TABS` whose page the person sees, "More"
 * always; the tab that holds the page drawn marked, and "More" for a page that no other tab holds.
 */
export function tabBar(context: NavContext): NavLink[] {
  const holder = nearest(context.place.pattern, (page) => page.tab !== undefined);
  // A page under the overview that no other tab holds is one of the side bar's, reached from "More".
  const marked =
    holder === undefined || (holder === PANEL_HOME && context.place.pattern !== PANEL_HOME)
      ? PANEL_MORE
      : holder;
  const tabs: NavLink[] = [];
  for (const tab of PANEL_TABS) {
    const entry = Object.entries(PANEL_PAGES).find(([, page]) => page.tab === tab);
    if (entry === undefined) continue;
    const [pattern] = entry;
    if (tab !== 'more' && !sees(context.actor, pattern, {})) continue;
    const link = linkOf(context, pattern, pattern === marked);
    if (link !== undefined) tabs.push({ ...link, label: context.t(PANEL_TAB_LABELS[tab]) });
  }
  return tabs;
}

/** One step of the trail: a name, and the address of a page above the one drawn. */
export interface Crumb {
  label: string;
  /** Nothing for the page drawn, the last step. */
  href: string | undefined;
}

/** The name of a page on the trail: the record's name the page gave, or the manifest's. */
function nameOf(context: NavContext, pattern: string, names: Readonly<Record<string, string>>) {
  const given = Object.hasOwn(names, pattern) ? names[pattern] : undefined;
  if (given !== undefined) return given;
  const page = panelPageOf(pattern);
  return page === undefined ? '' : context.t(page.label);
}

/**
 * The trail of the page drawn (decision 7): the overview, each page above, and the page itself last, a
 * record's page by the name `names` gives it. A step above links only when the person sees its page for
 * the record the address names (decision 4); one they do not see is drawn as its words alone. The steps
 * used to link every page above, so a Coordinator of one season was led to the list of seasons, which
 * refuses them.
 */
export function trailOf(context: NavContext, names: Readonly<Record<string, string>>): Crumb[] {
  const chain = chainOf(context.place.pattern);
  return chain.map((pattern, index) => {
    const path = pathOf(pattern, context.place.params);
    const linked =
      index !== chain.length - 1 &&
      path !== undefined &&
      sees(context.actor, pattern, context.place.params);
    return {
      label: nameOf(context, pattern, names),
      href: linked ? withQuery(path, context.url) : undefined,
    };
  });
}

/**
 * The link back on a phone (decision 7): to the nearest page above that the person sees (decision 4), by
 * its name; it used to lead to the parent whether or not the person may open it. A page that is the root of
 * a tab has none. An item of the side bar whose parent is the overview is reached on a phone from "More",
 * so a link back that would reach the overview from such an item leads there. `back`, given by a page that
 * is a step of another page's flow, leads elsewhere, under the plain word.
 */
export function backOf(
  context: NavContext,
  names: Readonly<Record<string, string>>,
  back: string | undefined,
): Crumb | undefined {
  const page = panelPageOf(context.place.pattern);
  if (page === undefined || page.tab !== undefined || page.parent === undefined) return undefined;
  if (back !== undefined) return { label: context.t('panel.back'), href: back };
  let below: PanelPage = page;
  let above: string | undefined = page.parent;
  const passed = new Set<string>([context.place.pattern]);
  while (above !== undefined && !passed.has(above)) {
    passed.add(above);
    const target = above === PANEL_HOME && below.group !== undefined ? PANEL_MORE : above;
    const path = pathOf(target, context.place.params);
    if (path !== undefined && sees(context.actor, target, context.place.params)) {
      return { label: nameOf(context, target, names), href: withQuery(path, context.url) };
    }
    const next = panelPageOf(above);
    if (next === undefined) return undefined;
    below = next;
    above = next.parent;
  }
  return undefined;
}

/**
 * The tabs of the record the page drawn belongs to (decision 6): the pages of the set of the nearest page
 * of its chain that is in one, in the manifest's order, each the person sees for the record its address
 * names; the one that holds the page drawn marked, and the ones a long set keeps behind "More" (`later`).
 * Nothing for a page in no set, or a set of one tab.
 */
export function setTabs(context: NavContext): NavLink[] {
  const holder = nearest(context.place.pattern, (page) => page.set !== undefined);
  const set = holder === undefined ? undefined : panelPageOf(holder)?.set;
  if (set === undefined) return [];
  const tabs: NavLink[] = [];
  for (const [pattern, page] of Object.entries(PANEL_PAGES)) {
    if (page.set !== set || !sees(context.actor, pattern, context.place.params)) continue;
    const link = linkOf(context, pattern, pattern === holder);
    if (link !== undefined) tabs.push(page.later === true ? { ...link, later: true } : link);
  }
  return tabs.length > 1 ? tabs : [];
}

/**
 * The tiles of the overview (decision 10) and the lists of "More" (decision 9): every group with all the items
 * the person sees, the ones the side bar leaves out among them, the overview's own group left out.
 */
export function directory(context: NavContext): NavGroup[] {
  return groupsOf(context, () => true)
    .filter((group) => group.group !== 'overview')
    .map((group) => ({
      ...group,
      items: group.items.map((item) => ({ ...item, current: false })),
    }));
}
