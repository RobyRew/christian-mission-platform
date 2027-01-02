/**
 * The places of the app (docs/slices/P1-23.md, sections 3 and 4): each with its name, its drawing, the group of the
 * menu it stands in, and the pages under it at the addresses they have today. A link of the frame comes from here and
 * from nowhere else: when a place gets its short address, or two pages become one, this list changes and the frame with
 * it. Data alone; the readers are in src/panel/nav.ts, which ask the guard of each page, and the frame is put together
 * in ./frame.ts.
 *
 * The first page of a place that opens to a person is the address of the place for them. The names and the order are the
 * same for everybody.
 */
import type { MessageKey } from '@platform/i18n';
import type { Place as Drawing } from '@platform/ui/places';

/** The three parts of the menu: what is the person's, what is the season's, what is the organisation's. */
export const PLACE_GROUPS = ['yours', 'season', 'organisation'] as const;
export type PlaceGroup = (typeof PLACE_GROUPS)[number];

export const PLACES = [
  'today',
  'messages',
  'trip',
  'calendar',
  'people',
  'teams',
  'money',
  'materials',
  'season',
  'everyone',
  'website',
  'settings',
] as const;
export type PlaceName = (typeof PLACES)[number];

/** What a place is drawn with (components/shell/ShellIcon.astro). */
export type PlaceDrawing = Exclude<Drawing, 'receipt'> | 'calendar' | 'everyone' | 'season';

/** A page of a place, by its route pattern. */
export interface PlacePage {
  page: string;
  /** Its short address, once it has one that is not the pattern's. */
  at?: string;
  /** Its name among the views on the line of the title. A page without one stands in the row "Also here". */
  view?: MessageKey;
  /** Its name in the row "Also here", where the page's own says too little beside the place's. */
  also?: MessageKey;
  /** What the place is called for whoever has this page as the first of it: "Team" for somebody of one team. */
  place?: MessageKey;
  /** A page of the place for whoever has none of those before it that stand for themselves, and no link for the others. */
  stead?: true;
  /** For whoever has My trip it is reached from there, and stands in this place for the others. */
  ofTrip?: true;
  /** Its address for whoever it is the first page of the place for: the place's own. */
  first?: string;
  /** Whoever has this other page of the place finds it in the row "Also here" and not among the views. */
  after?: string;
}

export interface PlaceEntry {
  label: MessageKey;
  drawing: PlaceDrawing;
  group: PlaceGroup;
  pages: readonly PlacePage[];
}

export const PLACE: Readonly<Record<PlaceName, PlaceEntry>> = {
  today: {
    label: 'panel.place.today',
    drawing: 'today',
    group: 'yours',
    // The door draws both (src/door.ts).
    pages: [
      { page: '/admin', at: '/' },
      { page: '/home', at: '/', stead: true },
    ],
  },
  messages: {
    label: 'panel.place.messages',
    drawing: 'messages',
    group: 'yours',
    pages: [
      // The two share the address of the place (pages/messages/index.astro): it opens the inbox for whoever answers it,
      // and "For me" for everybody else. Whoever has the inbox finds "For me" in the row "Also here".
      { page: '/admin/inbox', at: '/messages', view: 'panel.tab.inbox' },
      {
        page: '/notifications',
        at: '/messages/for-me',
        first: '/messages',
        view: 'app.view.forMe',
        after: '/admin/inbox',
      },
      { page: '/chat', view: 'portal.tab.chat' },
      { page: '/messages/sent', view: 'panel.tab.sent' },
      { page: '/messages/surveys', view: 'panel.page.surveys' },
      { page: '/messages/subscribers' },
      // A message in the app, for whoever writes there and sends no email; the others write both at `/messages/new`.
      { page: '/admin/seasons/[season]/announcements', stead: true },
      // What the person is asked for in their own name: a place of itself for nobody, whatever else they may open.
      { page: '/portal/testimonials', also: 'app.also.ownTestimonials', ofTrip: true },
    ],
  },

  // The season's.
  trip: {
    label: 'portal.place.trip',
    drawing: 'trip',
    group: 'season',
    pages: [{ page: '/trip' }, { page: '/trip/[season]', stead: true }],
  },
  calendar: {
    label: 'panel.tab.calendar',
    drawing: 'calendar',
    group: 'season',
    pages: [
      // One address for two pages (pages/calendar/index.astro): the season's calendar for whoever keeps the events, and
      // their own for everybody else.
      { page: '/admin/events', at: '/calendar', view: 'panel.tab.calendar' },
      { page: '/calendar', view: 'panel.tab.calendar', ofTrip: true, stead: true },
      // Its guard asks for the season's; the short address says the season as `?season=` (pages/calendar/tasks).
      { page: '/admin/seasons/[season]/tasks', at: '/calendar/tasks', view: 'panel.page.tasks' },
    ],
  },
  people: {
    label: 'panel.place.people',
    drawing: 'people',
    group: 'season',
    pages: [
      { page: '/people', view: 'app.view.table' },
      { page: '/people/arrivals', view: 'panel.tab.arrivals' },
      { page: '/people/figures', view: 'panel.tab.figures' },
      { page: '/admin/applications/export' },
    ],
  },
  teams: {
    label: 'panel.place.teams',
    drawing: 'teams',
    group: 'season',
    pages: [
      // The teams are one page without views: the board is its cards, the T-shirts a sheet over it. Its guard asks for
      // the season's teams; the short address says the season as `?season=` (pages/teams).
      { page: '/admin/seasons/[season]/teams', at: '/teams' },
      { page: '/team', also: 'app.also.ownTeam', place: 'portal.tab.team' },
    ],
  },
  money: {
    label: 'panel.place.money',
    drawing: 'money',
    group: 'season',
    pages: [
      { page: '/money', view: 'app.view.overview' },
      // The plan and the expenses, for whoever sets the one or reviews the other and sees no money
      // (src/components/finance/reach.ts). Each stands right after what it stands in for: whoever has the contributions
      // besides has both.
      { page: '/admin/money/budget', stead: true },
      { page: '/money/expenses', view: 'panel.page.expenses' },
      { page: '/admin/money/review', stead: true },
      { page: '/money/contributions', view: 'panel.page.contributions' },
      { page: '/money/expenses/new' },
      { page: '/money/kinds' },
      { page: '/money/rates' },
      // A leader's own team (pages/money/index.astro): Money itself for whoever has no part in the office.
      { page: '/portal/money', first: '/money', also: 'portal.page.money' },
    ],
  },
  materials: {
    label: 'panel.tab.materials',
    drawing: 'materials',
    group: 'season',
    pages: [
      { page: '/materials' },
      // For whoever changes the materials and reads none (src/components/resource-editor/reach.ts).
      { page: '/admin/resources', stead: true },
      // A person's own: Materials itself for whoever has no part in the office (pages/materials/index.astro).
      { page: '/portal/resources', first: '/materials', stead: true },
      { page: '/checklists', ofTrip: true },
    ],
  },
  season: {
    label: 'app.place.season',
    drawing: 'season',
    group: 'season',
    pages: [
      // Its sections stand in a list of the page (src/components/season-editor/office.ts): no views and nothing beside
      // them. Who runs it is the first page for whoever gives the season's roles and may not change the season.
      { page: '/admin/seasons/[season]', at: '/season' },
      { page: '/season/website' },
      { page: '/admin/seasons/[season]/questions', at: '/season/form' },
      { page: '/admin/seasons/[season]/email-templates', at: '/season/emails' },
      { page: '/admin/seasons/[season]/roles', at: '/season/roles' },
      { page: '/admin/seasons/[season]/state', at: '/season/state' },
      { page: '/admin/seasons/[season]/thanks', at: '/season/thanks' },
    ],
  },

  // The organisation's.
  everyone: {
    label: 'panel.page.people',
    drawing: 'everyone',
    group: 'organisation',
    pages: [{ page: '/everyone' }],
  },
  website: {
    label: 'panel.place.website',
    drawing: 'website',
    group: 'organisation',
    pages: [
      // The list of the site's pages with the open one beside it. The addresses before lead on (docs/slices/P1-23.md,
      // section 4).
      { page: '/website', view: 'panel.page.pages' },
      { page: '/website/testimonials', view: 'panel.page.testimonials' },
      { page: '/website/pictures', view: 'panel.tab.pictures' },
      // A link at the end of the title of the pages; the place itself for whoever sees the visits alone.
      { page: '/website/visits' },
    ],
  },
  // Its pages are those of its sections (src/panel/nav.ts, `SECTIONS`).
  settings: {
    label: 'panel.place.settings',
    drawing: 'settings',
    group: 'organisation',
    pages: [{ page: '/settings' }],
  },
};

/** The most views the line of the title holds; the next ones stand first in the row "Also here". */
export const VIEWS = 4;

/** The page of the person, their own settings: what their picture and their name open (pages/me/index.astro). */
export const ME_PATH = '/me';

/** Where a page of a place stands, by its pattern. */
export const HOMES: ReadonlyMap<string, PlacePage & { in: PlaceName }> = new Map(
  PLACES.flatMap((name) =>
    PLACE[name].pages.map((each) => [each.page, { ...each, in: name }] as const),
  ),
);
