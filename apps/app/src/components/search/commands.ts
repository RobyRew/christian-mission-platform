/**
 * The things to do in the search, beside people and pages (docs/slices/P1-23.md, section 9; drawing 06-search): "dark"
 * finds Appearance, "new team" the form that makes one. Each leads to the page that does it, where it is done under that
 * page's own guard; nothing is done by the search.
 *
 * A thing is offered to whoever passes the guard of what it does: the reading of its page, and the post of it, or the
 * page `asks` names, where reading and doing are not one permission. A thing that is closed is not said to be, and one
 * whose page can do nothing for an archived season is not offered while such a season is in the frame.
 *
 * It is found by its name and by its other words in all three languages, since whoever reads the panel in one may think
 * of the thing in another. What a thing is found by besides its name stands in the messages as `….words` and is never
 * drawn.
 */
import { authorize, authorizeAnywhere } from '@platform/core/access/authorize';
import { LOCALE_NAMES, LOCALES, type MessageKey, translate } from '@platform/i18n';

import { linkTo, type NavContext, NEW_SEASON, sees, STAND_IN } from '../../panel/nav.ts';
import { type Params, routeOf } from '../../routes.ts';
import { ME_PATH } from '../../shell/places.ts';
import type { FaceIcon } from '../panel/faces.ts';
import { withQuery } from '../staff/paths.ts';
import { groupOf, namesHold } from './pages.ts';

interface Command {
  label: MessageKey;
  /** The line under it; the place it stands in when there is none. */
  about?: MessageKey;
  /** What else finds it. */
  words?: MessageKey;
  icon: FaceIcon;
  /** The page that does it, by its pattern; `OWN` is the person's own page, for a setting of theirs. */
  page: string;
  /** What the address says besides: the form to open, the rows to show. */
  query?: Readonly<Record<string, string>>;
  at?: string;
  /** Who may do it, when reading the page is less: the post of the page, or another page under the same guard. */
  asks?: 'post' | (string & {});
  /** Where the page posts, when it is not its own address: the address it had before keeps the posts. */
  postsTo?: string;
  /** It changes the season in the frame alone, which takes no change once it is archived. */
  ofSeason?: true;
}

const OWN = 'own';
const TEAMS = '/admin/seasons/[season]/teams';

/** In the order they are offered. */
export const COMMANDS = [
  {
    label: 'search.do.newTeam',
    about: 'search.do.newTeam.about',
    words: 'search.do.newTeam.words',
    icon: 'plus',
    page: TEAMS,
    query: { add: 'team' },
    at: 'team-new',
    asks: `${TEAMS}/board`,
    ofSeason: true,
  },
  {
    // The order is a sheet over the teams, no page of its own.
    label: 'teams.shirts',
    words: 'panel.page.tshirts',
    icon: 'package',
    page: TEAMS,
    query: { export: 'tshirts' },
    asks: '/admin/seasons/[season]/tshirts',
  },
  {
    label: 'search.do.paid',
    words: 'search.do.paid.words',
    icon: 'money',
    page: '/money/contributions',
    asks: 'post',
    postsTo: '/admin/contributions',
    ofSeason: true,
  },
  {
    label: 'search.do.write',
    about: 'search.do.write.about',
    words: 'search.do.write.words',
    icon: 'message',
    page: '/messages/new',
  },
  {
    label: 'panel.page.newExpense',
    words: 'search.do.new.words',
    icon: 'plus',
    page: '/money/expenses/new',
  },
  {
    label: 'panel.page.newEvent',
    words: 'search.do.new.words',
    icon: 'plus',
    page: '/admin/events',
    query: { add: 'event' },
    at: 'event-new',
    asks: '/admin/events/new',
  },
  {
    label: 'survey.list.new',
    words: 'search.do.new.words',
    icon: 'plus',
    page: '/messages/surveys',
    query: { add: 'survey' },
    at: 'survey-new',
    asks: 'post',
    postsTo: '/admin/surveys',
  },
  {
    label: 'app.make.material',
    words: 'search.do.new.words',
    icon: 'plus',
    page: '/materials',
    query: { add: '1' },
    at: 'material-new',
    asks: '/admin/resources/new',
  },
  {
    label: 'panel.page.newTestimonial',
    words: 'search.do.new.words',
    icon: 'plus',
    page: '/website/testimonials',
    query: { add: '1' },
    at: 'testimonial-new',
    asks: '/admin/testimonials/new',
  },
  {
    label: 'places.add',
    words: 'search.do.new.words',
    icon: 'plus',
    page: '/settings/places',
    at: 'places-new',
    asks: 'post',
    postsTo: '/admin/locations',
  },
  {
    label: 'panel.page.newSeason',
    words: 'search.do.new.words',
    icon: 'plus',
    page: NEW_SEASON,
  },
  { label: 'panel.me.standIn', icon: 'swap', page: STAND_IN },
  {
    label: 'search.do.appearance',
    about: 'search.do.appearance.about',
    words: 'search.do.appearance.words',
    icon: 'moon',
    page: OWN,
    at: 'appearance',
  },
  {
    label: 'shell.language',
    words: 'search.do.language.words',
    icon: 'globe',
    page: OWN,
    at: 'language',
  },
] as const satisfies readonly Command[];

/** A thing to do as a line of the search. */
export interface FoundCommand {
  /** Tells it from every other line. */
  key: MessageKey;
  name: string;
  detail: string | undefined;
  icon: FaceIcon;
  href: string;
}

/** Whether a post to `pattern` passes its guard. */
function posts(context: NavContext, pattern: string, params: Params): boolean {
  const guard = routeOf(pattern)?.methods.POST;
  if (guard?.kind !== 'permission') return false;
  const target = guard.anywhere === true ? undefined : guard.target(params);
  if (target === undefined && guard.anywhere !== true) return false;
  const decision =
    target === undefined
      ? authorizeAnywhere(context.actor, guard.permission)
      : authorize(context.actor, guard.permission, target);
  if (!decision.allowed) return false;
  const holds: readonly string[] = guard.holds ?? [];
  return decision.alternatives.some((way) =>
    way.conditions.every((condition) => holds.includes(condition)),
  );
}

/** The address a thing is done at, when it opens for the person. */
function wayTo(context: NavContext, command: Command): string | undefined {
  const { page, query = {}, at, asks, postsTo = page } = command;
  const anchor = at === undefined ? '' : `#${at}`;
  if (page === OWN) return `${withQuery(ME_PATH, context.url)}${anchor}`;
  const params = context.season === undefined ? {} : { season: context.season.id };
  if (asks === 'post' && !posts(context, postsTo, params)) return undefined;
  if (asks !== undefined && asks !== 'post' && !sees(context.actor, asks, params)) return undefined;
  const link = linkTo(context, page);
  if (link === undefined) return undefined;
  const [path = '', asked] = link.href.split('?');
  const says = new URLSearchParams(asked);
  for (const [name, value] of Object.entries(query)) says.set(name, value);
  const text = says.toString();
  return `${path}${text === '' ? '' : `?${text}`}${anchor}`;
}

/** Every word a thing is found by, in each of the languages. */
function saidOf(command: Command): string {
  const keys = [command.label, command.words].filter((key) => key !== undefined);
  return LOCALES.flatMap((locale) => [
    ...keys.map((key) => translate(locale, key)),
    ...(command.label === 'shell.language' ? [LOCALE_NAMES[locale]] : []),
  ]).join(' ');
}

/**
 * The things `words` name that the person may do, those whose name in their own language holds the words first. The name
 * is compared before any guard is asked. `archived`: the season in the frame is.
 */
export function findCommands(
  context: NavContext,
  words: readonly string[],
  archived = false,
): FoundCommand[] {
  const { t } = context;
  const found = COMMANDS.flatMap((command: Command) => {
    if (archived && command.ofSeason === true) return [];
    if (!namesHold(saidOf(command), words)) return [];
    const href = wayTo(context, command);
    if (href === undefined) return [];
    const { label, about, icon, page } = command;
    const name = t(label);
    const line = {
      key: label,
      name,
      detail: detailOf(context, about, page, name),
      icon,
      href,
    };
    return [{ line, own: namesHold(name, words) }];
  });
  return [...found.filter((each) => each.own), ...found.filter((each) => !each.own)].map(
    ({ line }) => line,
  );
}

/** What stands under a thing to do: its own line, the languages there are, or the place it is done in. */
function detailOf(
  context: NavContext,
  about: MessageKey | undefined,
  page: string,
  name: string,
): string | undefined {
  if (about !== undefined) return context.t(about);
  if (page === OWN) return LOCALES.map((locale) => LOCALE_NAMES[locale]).join(', ');
  const place = groupOf(context, page);
  return place === name ? undefined : place;
}
