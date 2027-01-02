/**
 * What the one frame of the app draws around a page (docs/slices/P1-23.md, section 3): the places of the person by
 * group, the season's card, the numbers, the bar of a phone, and what stands at the title. It puts together what the
 * readers know, src/panel/nav.ts of the places, src/panel/season.ts of the season, src/panel/waiting.ts of what waits,
 * src/portal/person.ts of the person, and names no page itself. layouts/One.astro draws it.
 *
 * Who works in the office is asked of the guard of its Today with the second step (`opensPanel`); somebody whose only
 * role of staff is Team Leader has their own pages wherever they stand, on an address of the office too.
 */
import type { Actor } from '@platform/core/access/authorize';
import { ROLE_KEYS, ROLES } from '@platform/core/access/catalogue';
import { type Locale, plural, type Translate } from '@platform/i18n';
import type { AstroGlobal } from 'astro';

import { seasonPath } from '../components/application/paths.ts';
import { countText, nameIn } from '../components/applications/words.ts';
import { CHAT_PATH, chatBadgeCount, chatServiceFor } from '../components/chat/load.ts';
import { CONTRIBUTIONS_PATH } from '../components/finance/contributions/paths.ts';
import { EXPENSES_PATH } from '../components/finance/paths.ts';
import { bellCount, NOTIFICATIONS_LIST_PATH } from '../components/notifications/load.ts';
import { shortDay } from '../components/portal/words.ts';
import { TESTIMONIALS_PATH } from '../components/showcase/paths.ts';
import { withQuery } from '../components/staff/paths.ts';
import {
  alsoHere,
  backOf,
  chainOf,
  currentPlace,
  headingOf,
  isFirstLevel,
  linkTo,
  type NavContext,
  type NavLink,
  NEW_SEASON,
  PANEL_HOME,
  panelPageOf,
  type Place,
  type PlaceLink,
  placeOf,
  placesOf,
  tabsName,
  tabsUnderTitle,
  type WayBack,
} from '../panel/nav.ts';
import {
  addressInSeason,
  type FrameSeason,
  ownFrame,
  panelFrame,
  poolOf,
  seasonLine,
  standing,
} from '../panel/season.ts';
import { readWaits, type Waits, waitsToday } from '../panel/waiting.ts';
import { portalActor } from '../portal/actor.ts';
import {
  hasMenu,
  opensPanel,
  ownPages,
  PORTAL_HOME,
  portalPageOf,
  portalPlaceOf,
  portalReceipt,
  tripPath,
} from '../portal/nav.ts';
import { initialsOf, portalPerson, type PortalPerson } from '../portal/person.ts';
import { courseOf, type SeasonColour } from './course.ts';
import { type MakeLink, makesOf } from './make.ts';
import { ME_PATH, type PlaceGroup, type PlaceName } from './places.ts';

/** The most places the bar of a phone holds, Menu among them. */
export const BAR = 5;

/** The bar of somebody who goes, and of a leader, whose trip opens from Today. */
const BAR_OF_WHOEVER_GOES: readonly PlaceName[] = [
  'today',
  'trip',
  'teams',
  'money',
  'materials',
  'messages',
];
/** The bar of the office beside Menu, when its places are more than a bar holds. */
const BAR_OF_THE_OFFICE: readonly PlaceName[] = ['today', 'messages', 'people', 'teams'];

/** What is not read in a view of Messages; none in any other. */
function unreadIn(pattern: string, unread: { forMe: number; chat: number }): number {
  if (pattern === NOTIFICATIONS_LIST_PATH) return unread.forMe;
  return pattern === CHAT_PATH ? unread.chat : 0;
}

/** What waits for the person in a view: the testimonials, and those of Money in the season of the frame. */
function waitingIn(pattern: string, waits: Waits | undefined, season: string | undefined): number {
  if (pattern === TESTIMONIALS_PATH) return waits?.testimonials ?? 0;
  if (season === undefined) return 0;
  if (pattern === EXPENSES_PATH) return waits?.money?.expenses.get(season) ?? 0;
  return pattern === CONTRIBUTIONS_PATH ? (waits?.money?.contributions.get(season) ?? 0) : 0;
}

/** The places that open without a connection: the materials, from the copies a device keeps. */
export const OFFLINE_PLACES: ReadonlySet<PlaceName> = new Set(['materials']);

/**
 * The places of a phone's bar, and whether Menu stands after them. Five places or fewer are all in the bar; of more,
 * the office has four of them and Menu, which opens every group in the order of the side bar. Nobody else has Menu: the
 * trip of a leader opens from Today, and so do the years of whoever is between two seasons.
 */
export function barOf(
  places: readonly PlaceLink[],
  who: { office: boolean; leads: boolean },
): { bar: PlaceLink[]; menu: boolean } {
  const pick = (names: readonly PlaceName[]): PlaceLink[] =>
    names.flatMap((name) => places.find((link) => link.place === name) ?? []);
  if (!who.office) {
    const first = pick(BAR_OF_WHOEVER_GOES);
    const all = [...first, ...places.filter((link) => !first.includes(link))];
    return {
      bar: all.filter((link) => !who.leads || link.place !== 'trip').slice(0, BAR),
      menu: false,
    };
  }
  if (places.length <= BAR) return { bar: [...places], menu: false };
  const first = pick(BAR_OF_THE_OFFICE);
  const rest = places.filter((link) => !first.includes(link));
  return { bar: [...first, ...rest].slice(0, BAR - 1), menu: true };
}

/** The sea of a season as the card draws it. */
export interface SeaOf {
  /** The season's address: each has waves of its own. */
  seed: string;
  colour: SeasonColour;
  /** How far the season has come, 0 to 1: the sun stands there. */
  at: number;
}

/** The sea of `season`: in its year's colour, and grey for whoever works on an archived one. */
const seaOf = (season: FrameSeason, office: boolean): SeaOf => ({
  seed: season.slug,
  colour: office && season.state === 'archived' ? 'grey' : (season.colour ?? 'orange'),
  at: courseOf(season),
});

/** A season in the menu of the card, or a year of somebody who came before. */
export interface SeasonChoice {
  href: string;
  name: string;
  line: string | undefined;
  sea: SeaOf;
  /** What waits in it, in words. */
  waits: string | undefined;
  current: boolean;
}

/** The season's card. */
export type SeasonCard =
  /** A season, with the menu of the others when there is something in it. */
  | {
      kind: 'season';
      name: string;
      line: string;
      sea: SeaOf;
      choices: SeasonChoice[];
      create: string | undefined;
    }
  /** Before the first season: the way to make one, for whoever may. */
  | { kind: 'first'; create: string }
  /** Between two seasons: the next date when one is known, and the person's years. */
  | {
      kind: 'between';
      line: string | undefined;
      again: string | undefined;
      years: SeasonChoice[];
    }
  /** The places alone: on a page a device keeps, which says nothing of the person, and with no season to name. */
  | { kind: 'plain' };

export interface Shell {
  context: NavContext;
  /** Works in the office, with the second step. */
  office: boolean;
  /** Somebody without a menu, who applied and waits. */
  alone: boolean;
  places: Readonly<Record<PlaceGroup, PlaceLink[]>>;
  counts: { today: number; messages: number; forMe: number; chat: number };
  bar: PlaceLink[];
  /** Menu stands at the end of the bar. */
  menu: boolean;
  card: SeasonCard | undefined;
  /** The season is another than the one that stands anyway, so a phone says its name under the title. */
  carried: boolean;
  receipt: string | undefined;
  person: { name: string; initials: string; line: string | undefined; href: string; here: boolean };
  /** Who opened the page, for what was opened last. */
  staff: Actor | undefined;
  stands: Place;
  heading: string;
  back: WayBack | undefined;
  /** The views on the line of the title, each with what is not read in it and what waits in it. */
  views: (NavLink & { unread: number; waits: number })[];
  viewsName: string;
  /** The other pages of the place, each with what is not read in it. */
  also: (NavLink & { unread: number })[];
  /** The page is Today, whose title has "New" at its end. */
  today: boolean;
  makes: MakeLink[];
}

export interface ShellAsked {
  title: string;
  locale: Locale;
  t: Translate;
  names?: Readonly<Record<string, string>> | undefined;
  back?: string | { label: string; href: string } | undefined;
  /** The pattern the page stands at, when its own address is an action's. */
  place?: string | undefined;
  /** The person's actor, when the page read it. */
  actor?: Actor | undefined;
  /** The page is one a device keeps: nothing of the person is drawn. */
  offline: boolean;
}

type Asked = Pick<AstroGlobal, 'locals' | 'url' | 'params' | 'routePattern'>;

/** Where a page of either kind stands. */
function standsAt({ url, params, routePattern }: Asked, place: string | undefined): Place {
  const pattern = place ?? routePattern;
  if (panelPageOf(pattern) !== undefined) return { pattern, params };
  if (portalPageOf(pattern) !== undefined) return { pattern, params };
  return url.pathname === PANEL_HOME || url.pathname.startsWith(`${PANEL_HOME}/`)
    ? placeOf(pattern, url.pathname, params)
    : portalPlaceOf(pattern, url.pathname, params);
}

/**
 * What the person is here, in a few words: the team they lead or are of once it is open to them, their role, or how
 * often they came. While a team is a secret the line is that of everybody who goes (docs/slices/P1-24.md, section 3). A role made
 * in the role editor goes before one the platform gives by itself, such as that of whoever came in a year.
 */
function personLine(
  { t, locale }: Pick<ShellAsked, 't' | 'locale'>,
  who: PortalPerson | undefined,
  { office, season, years }: { office: boolean; season: string | undefined; years: number },
): string | undefined {
  const held = who?.roles?.assignments.filter((each) => each.delegated === undefined) ?? [];
  const [role] = ROLE_KEYS.filter((key) => held.some((each) => each.role === key));
  const made = role === undefined || ROLES[role].automatic ? who?.madeRole : undefined;
  const named = made ?? (role === undefined ? undefined : t(`roles.role.${role}`));
  if (office) return named;
  // Of the season in hand alone: a team of another one would say, by standing here, that this one's is not open yet.
  const team = who?.teams?.find((each) => each.season === season);
  if (team !== undefined && !team.over) {
    return team.leads ? t('app.me.leads', { team: team.name }) : team.name;
  }
  if (season === undefined && years > 0) {
    return t(plural(locale, 'app.me.came', years), { count: countText(locale, years) });
  }
  return named;
}

/** An actor without a role, for whoever has no part in the office. */
const nobody = (person: string): Actor => ({ person, secondFactor: false, assignments: [] });

export async function shellOf(astro: Asked, asked: ShellAsked): Promise<Shell> {
  const { locals, url } = astro;
  const { title, locale, t, offline, names = {} } = asked;
  const { session, person } = locals.access;
  if (session === undefined) throw new Error('A page of the app was reached without a session');
  const stands = standsAt(astro, asked.place);
  const actor = asked.actor ?? locals.access.actor ?? (await portalActor(locals));
  const office = actor?.secondFactor === true && opensPanel(actor);
  const pool = poolOf(locals);
  const chatOpen = chatServiceFor(locals.settings.chatOrigin) !== undefined;

  // A page of the office asks for the season of the frame itself, whoever opened it.
  const asksFrame = actor !== undefined && (office || panelPageOf(stands.pattern) !== undefined);
  // Whoever applied and waits has no menu to say a number in, and none is read for them.
  const counted = async (read: () => Promise<number | undefined>): Promise<number | undefined> =>
    !offline && (office || hasMenu(await portalPerson(locals))) ? read() : undefined;
  const [known, frame, waits, forMe, chat] = await Promise.all([
    pool === undefined && office ? undefined : portalPerson(locals),
    asksFrame ? panelFrame(locals, actor, stands, url) : undefined,
    office && !offline ? readWaits(pool, actor, locals.requestId) : undefined,
    counted(() => bellCount(pool, person)),
    chatOpen ? counted(() => chatBadgeCount(pool, person)) : undefined,
  ]);
  const who: PortalPerson | undefined =
    known ?? (office ? { name: frame?.name, roles: actor, team: false, leads: [] } : undefined);
  const own = office
    ? undefined
    : await ownFrame(locals, who, stands.params['season'] ?? url.searchParams.get('season'));

  const season = office ? frame?.season : own?.season;
  const carried = office && frame?.carried === true;
  const context: NavContext = {
    actor: office ? actor : nobody(person ?? ''),
    own: ownPages(who, chatOpen, { office }),
    place: stands,
    t,
    url,
    season: season === undefined ? undefined : { id: season.id, carried },
  };
  const alone = !office && !hasMenu(who);
  const years = own?.years ?? [];
  // Whoever came before has no season now; a role of staff that waits for the second step sees the one that stands.
  const between = !alone && !office && season === undefined && years.length > 0;
  const all = alone ? [] : placesOf(context).filter((link) => !between || link.group === 'yours');
  const leads = !office && (who?.leads.length ?? 0) > 0;
  const { bar, menu } = barOf(all, { office, leads });

  const unread = { forMe: forMe ?? 0, chat: chat ?? 0 };
  const withUnread = (links: readonly NavLink[]): (NavLink & { unread: number })[] =>
    links.map((link) => ({ ...link, unread: unreadIn(link.pattern, unread) }));
  const name = who?.name === undefined ? `@${session.handle}` : full(who.name);
  const today = stands.pattern === PANEL_HOME || stands.pattern === PORTAL_HOME;
  const seasonName = season === undefined ? undefined : nameIn(season.name, locale);
  return {
    context,
    office,
    alone,
    places: {
      yours: all.filter((link) => link.group === 'yours'),
      season: all.filter((link) => link.group === 'season'),
      organisation: all.filter((link) => link.group === 'organisation'),
    },
    counts: {
      // An archived season asks for nothing; what waits in the organisation does all the same.
      today: waitsToday(waits, season?.state === 'archived' ? undefined : season?.id),
      // What waits for an answer, for whoever has the inbox, and what the person has not read.
      messages: (waits?.messages ?? 0) + unread.forMe + unread.chat,
      ...unread,
    },
    bar,
    menu,
    card: alone
      ? undefined
      : cardOf(
          { t, locale, url, context, offline },
          office
            ? {
                office,
                seasons: frame?.seasons ?? [],
                season,
                waits,
                read: frame?.name !== undefined,
              }
            : {
                office,
                seasons: own?.seasons ?? [],
                season: season ?? (between ? undefined : own?.standing),
                between: between ? { years, next: own?.next, who } : undefined,
              },
        ),
    carried,
    receipt: portalReceipt({ actor, who, url }),
    person: {
      name,
      initials: initialsOf(who?.name),
      line: personLine({ t, locale }, who, { office, season: season?.id, years: years.length }),
      href: withQuery(ME_PATH, url),
      here:
        panelPageOf(stands.pattern)?.menu === true ||
        (currentPlace(context) === undefined &&
          chainOf(stands.pattern, portalPageOf).includes(ME_PATH)),
    },
    staff: actor,
    stands,
    heading: headingOf(context, title, seasonName),
    back: backOf(context, names, asked.back),
    views: withUnread(tabsUnderTitle(context)).map((view) => ({
      ...view,
      waits: waitingIn(view.pattern, waits, season?.state === 'archived' ? undefined : season?.id),
    })),
    viewsName: tabsName(context),
    also: withUnread(alsoHere(context)),
    today,
    makes: today && office && isFirstLevel(context) ? makesOf(context) : [],
  };
}

const full = ({ given, family }: { given: string; family: string }): string =>
  `${given} ${family}`.trim();

interface CardAsked {
  t: Translate;
  locale: Locale;
  url: URL;
  context: NavContext;
  /** The page is one a device keeps. */
  offline: boolean;
}

interface CardSeasons {
  office: boolean;
  seasons: readonly FrameSeason[];
  season: FrameSeason | undefined;
  waits?: Waits | undefined;
  /** The seasons were read, and there is none. */
  read?: boolean;
  between?:
    | {
        years: readonly FrameSeason[];
        next: FrameSeason | undefined;
        who: PortalPerson | undefined;
      }
    | undefined;
}

function cardOf(
  { t, locale, url, context, offline }: CardAsked,
  { office, seasons, season, waits, read, between }: CardSeasons,
): SeasonCard {
  if (offline) return { kind: 'plain' };
  if (between !== undefined) {
    const { next, who } = between;
    const opens = next?.days.registration_opens_on ?? undefined;
    return {
      kind: 'between',
      line:
        next === undefined
          ? undefined
          : next.state === 'announced' && opens !== undefined
            ? t('app.between.next', { day: shortDay(opens, locale) })
            : seasonLine(t, next, locale),
      again:
        next?.state === 'registration_open' ? withQuery(seasonPath(next.slug), url) : undefined,
      years: between.years.map((each) => ({
        href: withQuery(tripPath(each.slug), url),
        name: nameIn(each.name, locale),
        line: who?.teams?.find((team) => team.season === each.id)?.name,
        sea: seaOf(each, office),
        waits: undefined,
        current: Object.values(context.place.params).some(
          (value) => value === each.slug || value === each.id,
        ),
      })),
    };
  }
  const create = office ? linkTo(context, NEW_SEASON)?.href : undefined;
  if (season === undefined) {
    // A frame that could not be read has no name either, and says nothing of a first season.
    return seasons.length === 0 && read === true && create !== undefined
      ? { kind: 'first', create }
      : { kind: 'plain' };
  }
  const unasked = standing(seasons)?.id;
  const others = seasons.some((each) => each.id !== season.id);
  return {
    kind: 'season',
    name: nameIn(season.name, locale),
    line: seasonLine(t, season, locale),
    sea: seaOf(season, office),
    choices:
      !others && create === undefined
        ? []
        : seasons.map((each) => {
            const count = each.state === 'archived' ? 0 : (waits?.seasons.get(each.id) ?? 0);
            return {
              href: office
                ? addressInSeason(context, each.id, unasked)
                : withQuery(tripPath(each.slug), url),
              name: nameIn(each.name, locale),
              line: seasonLine(t, each, locale),
              sea: seaOf(each, office),
              waits:
                count === 0
                  ? undefined
                  : t(plural(locale, 'panel.waits', count), { count: countText(locale, count) }),
              current: each.id === season.id,
            };
          }),
    create,
  };
}
