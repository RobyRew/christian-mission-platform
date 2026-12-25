/**
 * The season in the frame (docs/slices/P1-23.md, section 3): chosen once, carried in the address, the same for every
 * place of its card. The frame reads it once a request, with the seasons a person may choose among.
 *
 * For whoever works in the office (`panelFrame`) the season drawn is, in this order: the one the page's address names,
 * in its path or by the record it opens; the one of `?season=`, by its id or its slug; the one shown unasked, which is
 * the season on the website, or the next to start while none is there. A season out of the person's reach is no season
 * to choose, and never drawn: an address that names one draws the one shown unasked, and its page answers by its own
 * guard. For everybody else (`ownFrame`) it is the season they go to, and between two seasons their years.
 *
 * It decides no access. The rows it reads are the seasons' own, which every page of the office names, and the
 * person's name; no read is recorded, as the reads of the actor and of the counts are not.
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import { isSeasonState, type SeasonState } from '@platform/core/season/states';
import type { Locale, MessageKey, Translate } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';
import type pg from 'pg';

import { asOwn } from '../applicant.ts';
import { failure } from '../components/staff/refusal.ts';
import type { PortalPerson } from '../portal/person.ts';
import { routeOf } from '../routes.ts';
import { type SeasonColour, yearColours } from '../shell/course.ts';
import { asStaff, asStaffHolding } from '../staff.ts';
import {
  addressOf,
  chainOf,
  hasSettings,
  type NavContext,
  PANEL_HOME,
  PANEL_SETTINGS,
  panelPageOf,
  pathOf,
  type Place,
  SEASON_SETTINGS,
  sees,
} from './nav.ts';

/** The days of a season the frame may say, by their columns. */
const DAYS = [
  'registration_opens_on',
  'registration_closes_on',
  'training_day',
  'starts_on',
  'ends_on',
  'evaluation_day',
] as const;
type Day = (typeof DAYS)[number];

/** A season as the frame draws it. */
export interface FrameSeason {
  id: string;
  slug: string;
  /** The name in each language it has. */
  name: Readonly<Record<string, string>>;
  state: SeasonState;
  /** It is the season of the public site. */
  featured: boolean;
  days: Readonly<Record<Day, string | null>>;
  /** Today where the season takes place, `YYYY-MM-DD`. */
  today: string;
  /** The colour of its year (src/shell/course.ts); the first one where it was not counted. */
  colour?: SeasonColour;
}

export interface PanelFrame {
  /** The person's name, for their picture; none when it could not be read. */
  name: { given: string; family: string } | undefined;
  /** The seasons within the person's reach: the one on the website first, then the latest first. */
  seasons: readonly FrameSeason[];
  /** The season drawn; none before there is one. */
  season: FrameSeason | undefined;
  /** It is another than the one shown unasked, so every link of the frame says it. */
  carried: boolean;
  /** It is not the one on the website, while there is one: its button is drawn light on dark. */
  other: boolean;
}

const NOTHING: PanelFrame = {
  name: undefined,
  seasons: [],
  season: undefined,
  carried: false,
  other: false,
};

/**
 * Whether a season is one the person may choose: they hold a role for the organisation, for a region, for the season
 * or for a team of it. A draft is known to whoever may open its settings or see its money.
 */
export function inReach(actor: Actor, season: Pick<FrameSeason, 'id' | 'state'>): boolean {
  const reached = actor.assignments.some(({ staff, scope }) => {
    if (!staff) return false;
    if (scope.type === 'season') return scope.id === season.id;
    if (scope.type === 'team') return scope.season === season.id;
    return true;
  });
  if (!reached || season.state !== 'draft') return reached;
  return (
    sees(actor, SEASON_SETTINGS, { season: season.id }) ||
    isPlain(authorize(actor, 'money.view', { season: season.id }))
  );
}

/** The season shown unasked: the one on the website, else the next to start, else the latest there was. */
export function standing(seasons: readonly FrameSeason[]): FrameSeason | undefined {
  const running = seasons.filter((season) => season.state !== 'archived');
  const known = running.filter((season) => season.state !== 'draft');
  const next = (among: readonly FrameSeason[]): FrameSeason | undefined =>
    [...among].sort((one, other) =>
      (one.days.starts_on ?? '9999') < (other.days.starts_on ?? '9999') ? -1 : 1,
    )[0];
  return running.find((season) => season.featured) ?? next(known) ?? next(running) ?? seasons[0];
}

/** The season `asked` names, by its id or its slug, among those the person may choose. */
export function seasonNamed(
  seasons: readonly FrameSeason[],
  asked: string | null | undefined,
): FrameSeason | undefined {
  if (asked === null || asked === undefined || asked === '') return undefined;
  const id = normalId(asked);
  return seasons.find((season) => season.id === id || season.slug === asked);
}

/** The table of each record whose page says its season nowhere in its address, by the name of its parameter. */
const RECORDS: Readonly<Record<string, string>> = {
  application: 'application',
  campaign: 'campaign',
  event: 'event',
  expense: 'expense',
  survey: 'survey',
  team: 'team',
  testimonial: 'testimonial',
};

/** The season of the record a page opens, read as its route reads it; nothing for a page of no such record. */
async function seasonOfRecord(
  pool: pg.Pool,
  actor: Actor,
  place: Place,
): Promise<string | undefined> {
  const [parameter] = Object.keys(place.params).filter((name) => Object.hasOwn(RECORDS, name));
  const id = normalId((parameter === undefined ? undefined : place.params[parameter]) ?? '');
  const guard = routeOf(place.pattern)?.methods.GET;
  if (parameter === undefined || id === undefined || guard?.kind !== 'permission') return undefined;
  const read = async (client: pg.PoolClient): Promise<string | undefined> => {
    const { rows } = await client.query<{ season: string | null }>(
      `select season_id::text as season from ${RECORDS[parameter] ?? ''} where id = $1`,
      [id],
    );
    return rows[0]?.season ?? undefined;
  };
  return guard.holds === undefined
    ? asStaff(pool, actor, guard.permission, read)
    : asStaffHolding(pool, actor, guard.permission, guard.holds, read);
}

/** Every season with its days, and the person's own name. */
async function readFrame(
  client: pg.PoolClient,
  person: string,
): Promise<{ name: PanelFrame['name']; seasons: FrameSeason[] }> {
  const own = await client.query<{ given_name: string; family_name: string }>(
    'select given_name, family_name from person where id = $1',
    [person],
  );
  const { rows } = await client.query<
    Omit<FrameSeason, 'days' | 'state'> & { state: string } & Record<Day, string | null>
  >(
    `select id::text as id, slug, name, state, featured,
            to_char(now() at time zone time_zone, 'YYYY-MM-DD') as today,
            ${DAYS.map((day) => `${day}::text as ${day}`).join(', ')}
       from season
      order by featured desc, starts_on desc nulls first, id`,
  );
  const [named] = own.rows;
  const seasons = rows.flatMap(({ id, slug, name, state, featured, today, ...row }) =>
    isSeasonState(state)
      ? [
          {
            id,
            slug,
            name,
            state,
            featured,
            today,
            days: Object.fromEntries(DAYS.map((day) => [day, row[day]])) as FrameSeason['days'],
          },
        ]
      : [],
  );
  const colours = yearColours(seasons);
  return {
    name: named === undefined ? undefined : { given: named.given_name, family: named.family_name },
    seasons: seasons.map((season) => ({
      ...season,
      colour: colours.get(season.id) ?? ('orange' as const),
    })),
  };
}

const frames = new WeakMap<App.Locals, PanelFrame>();

/**
 * The frame of the request, read once. A page is drawn without its season, its name and its numbers when they cannot
 * be read: the places lead on all the same.
 */
export async function panelFrame(
  locals: App.Locals,
  actor: Actor,
  place: Place,
  url: URL,
): Promise<PanelFrame> {
  const known = frames.get(locals);
  if (known !== undefined) return known;
  const frame = await frameOf(locals, actor, place, url);
  frames.set(locals, frame);
  return frame;
}

/** The database of the request, or nothing in a rendering that has none. */
export function poolOf(locals: App.Locals): pg.Pool | undefined {
  try {
    return locals.services().pool;
  } catch {
    return undefined;
  }
}

async function frameOf(
  locals: App.Locals,
  actor: Actor,
  place: Place,
  url: URL,
): Promise<PanelFrame> {
  const pool = poolOf(locals);
  if (pool === undefined) return NOTHING;
  const told = { requestId: locals.requestId, page: place.pattern };
  let read: Awaited<ReturnType<typeof readFrame>>;
  let seasons: FrameSeason[];
  try {
    read = await asOwn(pool, actor.person, (client) => readFrame(client, actor.person));
    seasons = read.seasons.filter((season) => inReach(actor, season));
  } catch (error) {
    failure(error, 'panel frame not read', told);
    return NOTHING;
  }
  let ofRecord: string | undefined;
  if (seasons.length > 1) {
    try {
      ofRecord = await seasonOfRecord(pool, actor, place);
    } catch (error) {
      failure(error, 'season of the record not read', told);
    }
  }
  const unasked = standing(seasons);
  const season =
    seasonNamed(seasons, place.params['season']) ??
    seasonNamed(seasons, ofRecord) ??
    seasonNamed(seasons, url.searchParams.get('season')) ??
    unasked;
  return {
    name: read.name,
    seasons,
    season,
    carried: season?.id !== unasked?.id,
    other:
      season !== undefined &&
      !season.featured &&
      read.seasons.some((each) => each.featured && each.state !== 'archived'),
  };
}

/** The season of somebody who has no part in the office. */
export interface OwnFrame {
  /** Theirs that are not archived, the one they go to first. */
  seasons: readonly FrameSeason[];
  /** The one drawn in the card; none between two seasons. */
  season: FrameSeason | undefined;
  /** The seasons they were part of, archived now, the latest first. */
  years: readonly FrameSeason[];
  /** The season to come, when one is known: the next to open its registration, or one that takes it now. */
  next: FrameSeason | undefined;
  /** The season that stands anyway, for a role that is of none: one of staff that waits for its second step. */
  standing: FrameSeason | undefined;
}

const NO_SEASON: OwnFrame = {
  seasons: [],
  season: undefined,
  years: [],
  next: undefined,
  standing: undefined,
};

/** The seasons a person's roles and teams are of. */
function seasonsOfPerson(who: PortalPerson): ReadonlySet<string> {
  const held = (who.roles?.assignments ?? []).flatMap(({ scope }) => {
    if (scope.type === 'season') return [scope.id];
    return scope.type === 'team' ? [scope.season] : [];
  });
  return new Set([...held, ...(who.teams ?? []).map((team) => team.season)]);
}

/** How near a season is to somebody who goes: the ones to come, then the one that says thank you. */
const nearness = (season: FrameSeason): string =>
  `${season.state === 'thanks' ? '1' : '0'}${season.days.starts_on ?? '9999'}`;

/** What of `all` is the person's, with the one an address names, by its id or its slug, before the others. */
export function ownSeasons(
  all: readonly FrameSeason[],
  who: PortalPerson,
  named: string | null | undefined,
): OwnFrame {
  const ids = seasonsOfPerson(who);
  const own = all.filter((season) => ids.has(season.id));
  const seasons = own
    .filter((season) => season.state !== 'archived')
    .sort((one, other) => nearness(one).localeCompare(nearness(other)));
  const years = own
    .filter((season) => season.state === 'archived')
    .sort((one, other) => (other.days.starts_on ?? '').localeCompare(one.days.starts_on ?? ''));
  const open = all.filter((season) => season.state === 'registration_open');
  const announced = all.filter(
    ({ state, days, today }) =>
      state === 'announced' &&
      days.registration_opens_on !== null &&
      days.registration_opens_on >= today,
  );
  const [next] = [...open, ...announced].sort((one, other) =>
    (one.days.registration_opens_on ?? '').localeCompare(other.days.registration_opens_on ?? ''),
  );
  return {
    seasons,
    season: seasonNamed(seasons, named) ?? seasons[0],
    years,
    next,
    standing: standing(all.filter((season) => season.state !== 'draft')),
  };
}

/** The season of the person's own pages, or nothing of it when it cannot be read: the places lead on all the same. */
export async function ownFrame(
  locals: App.Locals,
  who: PortalPerson | undefined,
  named: string | null | undefined,
): Promise<OwnFrame> {
  const pool = poolOf(locals);
  const { person } = locals.access;
  if (pool === undefined || person === undefined || who === undefined) return NO_SEASON;
  try {
    const { seasons } = await asOwn(pool, person, (client) => readFrame(client, person));
    return ownSeasons(seasons, who, named);
  } catch (error) {
    failure(error, 'own seasons not read', { requestId: locals.requestId, page: 'shell' });
    return NO_SEASON;
  }
}

/** The season in the frame of the page being drawn, for a part of the page that would say it again. */
export function frameDrawn(locals: App.Locals): PanelFrame | undefined {
  return frames.get(locals);
}

/** The state of a season with its next day: "Registration until 31 May". */
export function seasonLine(t: Translate, season: FrameSeason, locale: Locale): string {
  const { days, state, today } = season;
  const ahead = (day: Day): string | undefined => {
    const value = days[day];
    return value === null || value < today ? undefined : value;
  };
  const say = (key: MessageKey, day: string | null | undefined): string | undefined =>
    day === null || day === undefined ? undefined : t(key, { day: dayAndMonth(day, locale) });
  const plain = t(`season.state.${state}`);
  switch (state) {
    case 'draft':
      return t('panel.season.draft');
    case 'announced':
      return say('panel.season.announced', days.registration_opens_on) ?? plain;
    case 'registration_open':
      return say('panel.season.open', days.registration_closes_on) ?? plain;
    case 'preparation':
      return (
        say('panel.season.training', ahead('training_day')) ??
        say('panel.season.start', days.starts_on) ??
        plain
      );
    case 'in_mission':
      return say('panel.season.mission', days.ends_on) ?? plain;
    case 'thanks':
      return say('panel.season.thanks', ahead('evaluation_day')) ?? plain;
    case 'archived':
      return plain;
  }
}

/** A day with its month and no year: the season's name says the year. */
function dayAndMonth(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** What an address says of a page of rows, of a row or of a post just made: none holds for another season. */
export const DROPPED = [
  'page',
  'after',
  'before',
  'cursor',
  'done',
  'error',
  'changed',
  'team',
  'edit',
] as const;

/**
 * Where a press on another season leads: the page drawn, for that season, with the rest of its address. A page that
 * is a record's own (an application, a team) leads to the list above it, and so does one the person may not open
 * for that season; the last resort is Today.
 */
export function addressInSeason(
  context: NavContext,
  season: string,
  unasked: string | undefined,
): string {
  const params = { season };
  const there: NavContext = { ...context, season: { id: season, carried: season !== unasked } };
  const pattern =
    chainOf(context.place.pattern)
      .reverse()
      .find(
        (each) =>
          pathOf(each, params) !== undefined &&
          sees(context.actor, each, params) &&
          (each !== PANEL_SETTINGS || hasSettings(there)),
      ) ?? PANEL_HOME;
  const query =
    pattern === context.place.pattern
      ? new URLSearchParams(context.url.searchParams)
      : new URLSearchParams();
  for (const each of [...DROPPED, 'season']) query.delete(each);
  const language = context.url.searchParams.get('lang');
  if (language !== null) query.set('lang', language);
  const inPath = pattern.includes('[season]');
  if (!inPath && (panelPageOf(pattern)?.follows === true || season !== unasked)) {
    query.set('season', season);
  }
  const text = query.toString();
  return `${addressOf(pattern, params) ?? PANEL_HOME}${text === '' ? '' : `?${text}`}`;
}
