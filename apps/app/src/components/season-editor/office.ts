/**
 * What every section of a season's settings is drawn from (docs/slices/P1-23.md, sections 4 and 5): at its short address
 * under `/season`, and again at the address of a post that was refused, which stays where the posts are
 * (`/admin/seasons/[season]`).
 *
 * The guard of the short addresses asks for `seasons.manage` in any place, for they name no season. The season is the
 * one in hand when the person may change it, else the first of theirs that is not archived. Its frame says whose
 * settings these are: the season's name in the title, its sea over the head, its state and how many are coming.
 */
import type { PermissionKey } from '@platform/core/access/catalogue';
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { dayIn } from '@platform/core/season/time';
import type { MessageKey } from '@platform/i18n';
import type { Season } from '@platform/season/store';
import { readOpening } from '@platform/season/teams/opening';
import type { AstroGlobal } from 'astro';
import type pg from 'pg';

import { sees } from '../../panel/nav.ts';
import { type FrameSeason, type PanelFrame, panelFrame } from '../../panel/season.ts';
import { courseOf, type SeasonColour } from '../../shell/course.ts';
import { asStaff } from '../../staff.ts';
import { mayUse } from '../applications/load.ts';
import { seasonTemplatesPath } from '../email-templates/paths.ts';
import { seasonRolesPath } from '../roles/paths.ts';
import { withQuery } from '../staff/paths.ts';
import { failure } from '../staff/refusal.ts';
import { OPENING } from '../teams/opening-plan.ts';
import { TEAMS_PATH } from '../teams/paths.ts';

import {
  FORM_PATH,
  KNOWS_PATH,
  NEW_SEASON_PATH,
  SETTINGS_PATH,
  STATE_PATH,
  WEBSITE_PATH,
} from './paths.ts';
import { type Refusal, refusalOf } from './refusal.ts';

/** Where the sections stand in the frame, whatever their address says (src/shell/places.ts). */
export const SEASON = '/admin/seasons/[season]';
export const SEASON_QUESTIONS = '/admin/seasons/[season]/questions';
export const SEASON_EMAILS = '/admin/seasons/[season]/email-templates';
export const SEASON_ROLES = '/admin/seasons/[season]/roles';
export const SEASON_STATE = '/admin/seasons/[season]/state';
export const SEASON_THANKS = '/admin/seasons/[season]/thanks';
export const SEASON_WEBSITE = '/season/website';
export const SEASON_KNOWS = '/season/teams';
const SEASON_ERASE = '/admin/lifecycle/seasons/[season]';

type Page = Pick<AstroGlobal, 'locals' | 'url' | 'params'>;

/** What an address of the settings says of the season: nothing while it is the one that stands anyway. */
export type Said = Readonly<Record<string, string>>;

/** The frame of the page, whose season is the one in hand. */
export function settingsFrame({ locals, url, params }: Page, actor: Actor): Promise<PanelFrame> {
  return panelFrame(locals, actor, { pattern: SEASON, params }, url);
}

export function saidOf(frame: PanelFrame, season: string): Said {
  return frame.season?.id === season && !frame.carried ? {} : { season };
}

/** Whether the person holds `permission` for the season without a condition. */
export function holdsFor(actor: Actor, permission: PermissionKey, season: string): boolean {
  return isPlain(authorize(actor, permission, { season }));
}

/** The season whose settings the person opens; none where they may change none. */
export function seasonOfSettings(
  frame: PanelFrame,
  actor: Actor,
  may: (season: string) => boolean = (season) => holdsFor(actor, 'seasons.manage', season),
): string | undefined {
  const theirs = frame.seasons.filter((season) => may(season.id));
  const [first] = theirs.filter((season) => season.state !== 'archived');
  return (theirs.find((season) => season.id === frame.season?.id) ?? first ?? theirs[0])?.id;
}

/** What stands in the address of a section beside its season and its language, by which it is drawn again. */
const KEPT = ['done', 'error', 'asset', 'open', 'older', 'notice', 'add', 'question'] as const;

/**
 * An address of before led on to its section in one step, with what it asked for. One that names a season in its path
 * leads to that season: another behind it, in a link made up by somebody, is not taken over.
 */
export function leadOn(url: URL, path: string, said: Said): string {
  const from = new URL(url);
  if (from.pathname.startsWith('/admin/seasons/')) from.searchParams.delete('season');
  const [base = path, text = ''] = withQuery(path, from, said).split('?');
  const query = new URLSearchParams(text);
  for (const name of KEPT) {
    const value = url.searchParams.get(name);
    if (value !== null && !query.has(name)) query.set(name, value);
  }
  const asked = query.toString();
  return asked === '' ? base : `${base}?${asked}`;
}

/** What the head of a section is drawn from, whatever stands under it. */
export interface SectionHead {
  season: string;
  said: Said;
  /** The season as the frame has it: the colour of its year and its days. */
  shown: FrameSeason | undefined;
  /** How many are coming, in all and from each region; none for whoever reads no applications. */
  coming: Coming | undefined;
}

/** A section as it was read, or why it was not. */
export interface SectionRead<P> extends SectionHead {
  page: P | undefined;
  refusal: Refusal | undefined;
  status: number;
}

export interface Coming {
  all: number;
  regions: ReadonlyMap<string, number>;
}

/** The accepted people of the season within the person's reach, by the region each comes from. */
async function readComing(client: pg.PoolClient, season: string): Promise<Coming> {
  const { rows } = await client.query<{ region: string | null; count: number }>(
    `select r.key as region, count(*)::integer as count
       from application a left join region r on r.id = a.region_id
      where a.season_id = $1 and a.status = 'accepted'
        and application_in_reach('applications.read', a.season_id, a.region_id)
      group by r.key`,
    [season],
  );
  return {
    all: rows.reduce((sum, { count }) => sum + count, 0),
    regions: new Map(
      rows.flatMap(({ region, count }) => (region === null ? [] : [[region, count]])),
    ),
  };
}

/** Reads the head of a section. The number of people is the head's alone, so the section stands without it. */
export async function readHead(
  { locals }: Pick<Page, 'locals'>,
  actor: Actor,
  { season, frame, page }: { season: string; frame: PanelFrame; page: string },
): Promise<SectionHead> {
  const head: SectionHead = {
    season,
    said: saidOf(frame, season),
    shown: frame.seasons.find((each) => each.id === season),
    coming: undefined,
  };
  // Nobody comes to a season that is not there: a post that names none has an empty one here.
  if (season === '' || !mayUse(actor, 'applications.read', { season })) return head;
  try {
    const coming = await asStaff(locals.services().pool, actor, 'applications.read', (client) =>
      readComing(client, season),
    );
    return { ...head, coming };
  } catch (error) {
    failure(error, 'people of the season not counted', { requestId: locals.requestId, page });
    return head;
  }
}

/**
 * Reads a section of the settings of `season` with `load`, in one transaction of `permission`, after a post that was
 * `refused` or none: it is read again after a refused post too, so that what was typed is not lost with it.
 */
export async function readSection<P>(
  page: Pick<Page, 'locals'>,
  actor: Actor,
  options: {
    season: string;
    frame: PanelFrame;
    page: string;
    permission?: PermissionKey;
    load: (client: pg.PoolClient) => Promise<P | null>;
  },
  refused?: Refusal,
): Promise<SectionRead<P>> {
  const { load, permission = 'seasons.manage' } = options;
  const { locals } = page;
  const read: SectionRead<P> = {
    ...(await readHead(page, actor, options)),
    page: undefined,
    refusal: refused,
    status: refused?.status ?? 200,
  };
  if (refused?.kind === 'failed') return read;
  try {
    const found = await asStaff(locals.services().pool, actor, permission, load);
    return found === null ? { ...read, status: 404 } : { ...read, page: found };
  } catch (error) {
    const refusal = refusalOf(error, { requestId: locals.requestId, page: options.page });
    return { ...read, refusal, status: refusal.status };
  }
}

/** The season a short address shows, or what it answers without one. */
export type OpenedSeason =
  | { kind: 'season'; season: string; frame: PanelFrame }
  | { kind: 'leads'; to: string }
  | { kind: 'none'; read: SectionRead<never> };

/**
 * The season in hand at a short address. While there is no season at all, whoever may make one is led to the page of a
 * new one.
 */
export async function openSeason(
  page: Page,
  actor: Actor,
  may?: (season: string) => boolean,
): Promise<OpenedSeason> {
  const frame = await settingsFrame(page, actor);
  const season = seasonOfSettings(frame, actor, may);
  if (season !== undefined) return { kind: 'season', season, frame };
  // The frame was not read, which its own part of the page says and has logged: so is this one.
  const unread = frame.name === undefined;
  if (!unread && frame.seasons.length === 0 && sees(actor, NEW_SEASON_PATH, {})) {
    return { kind: 'leads', to: withQuery(NEW_SEASON_PATH, page.url) };
  }
  const none = { season: '', said: {}, shown: undefined, coming: undefined, page: undefined };
  return {
    kind: 'none',
    read: unread
      ? { ...none, refusal: { kind: 'failed', status: 500 }, status: 500 }
      : { ...none, refusal: undefined, status: 404 },
  };
}

/** What a short address answers with: another address, or its section. */
export type Opened<P> = { leads: string } | { leads?: undefined; read: SectionRead<P> };

/** A section at its short address, read under `seasons.manage`. */
export async function openSection<P>(
  page: Page,
  actor: Actor,
  options: {
    page: string;
    load: (client: pg.PoolClient, season: string) => Promise<P | null>;
  },
): Promise<Opened<P>> {
  const opened = await openSeason(page, actor);
  if (opened.kind === 'leads') return { leads: opened.to };
  if (opened.kind === 'none') return { read: opened.read };
  const { season, frame } = opened;
  return {
    read: await readSection(page, actor, {
      season,
      frame,
      page: options.page,
      load: (client) => options.load(client, season),
    }),
  };
}

/** The day the teams of the season open, and the sheet that sets it, for whoever may read them; none while it is open. */
export async function teamsDay(
  { locals, url }: Pick<Page, 'locals' | 'url'>,
  actor: Actor,
  season: Season,
  said: Said,
): Promise<{ day: string; href: string } | undefined> {
  if (!holdsFor(actor, 'teams.read', season.id)) return undefined;
  try {
    const { pool } = locals.services();
    const opening = await asStaff(pool, actor, 'teams.read', (client) =>
      readOpening(client, season.id),
    );
    const day =
      opening.participants === 'placed' || opening.opensAt === null
        ? null
        : dayIn(opening.opensAt, season.timeZone);
    if (day === null) return undefined;
    const sheet = holdsFor(actor, 'teams.manage', season.id) ? { [OPENING]: 'open' } : {};
    return { day, href: withQuery(TEAMS_PATH, url, { ...said, ...sheet }) };
  } catch (error) {
    failure(error, 'opening of the teams not read', {
      requestId: locals.requestId,
      page: 'season.settings',
    });
    return undefined;
  }
}

/** The sections, in their order. */
export const SECTIONS = [
  'dates',
  'website',
  'form',
  'emails',
  'roles',
  'teams',
  'state',
  'erase',
] as const;
export type Section = (typeof SECTIONS)[number];

export interface SectionLink {
  section: Section;
  label: MessageKey;
  href: string;
}

/** Whether the person may choose who knows the teams of the season, and may read what was chosen. */
export function mayChooseKnowing(actor: Actor, season: string): boolean {
  return (
    (holdsFor(actor, 'teams.manage', season) || holdsFor(actor, 'seasons.manage', season)) &&
    (holdsFor(actor, 'teams.manage', season) || holdsFor(actor, 'teams.read', season))
  );
}

/** What each is called: two of them are named so elsewhere too. */
export const SECTION_LABELS: Readonly<Record<Section, MessageKey>> = {
  dates: 'season.settings.dates',
  website: 'season.settings.website',
  form: 'season.settings.form',
  emails: 'app.also.seasonEmails',
  roles: 'app.view.whoRuns',
  teams: 'season.settings.teams',
  state: 'season.settings.state',
  erase: 'season.settings.erase',
};

/**
 * The sections of the season the person may open, by the guard of each: two of them, its emails and who runs it, are
 * pages of their own, and its data goes from the page of what is deleted.
 */
export function sectionsOf(actor: Actor, season: string, url: URL, said: Said): SectionLink[] {
  const manages = holdsFor(actor, 'seasons.manage', season);
  const opens = (pattern: string): boolean => sees(actor, pattern, { season });
  const all: Record<Section, { open: boolean; path: string; own?: true }> = {
    dates: { open: manages, path: SETTINGS_PATH },
    website: { open: manages, path: WEBSITE_PATH },
    form: { open: manages, path: FORM_PATH },
    emails: { open: opens(SEASON_EMAILS), path: seasonTemplatesPath(season), own: true },
    roles: { open: opens(SEASON_ROLES), path: seasonRolesPath(season), own: true },
    teams: { open: mayChooseKnowing(actor, season), path: KNOWS_PATH },
    state: { open: manages, path: STATE_PATH },
    erase: { open: opens(SEASON_ERASE), path: `/admin/lifecycle/seasons/${season}`, own: true },
  };
  return SECTIONS.flatMap((section) => {
    const { open, path, own } = all[section];
    if (!open) return [];
    return {
      section,
      label: SECTION_LABELS[section],
      href: withQuery(path, url, own === true ? {} : said),
    };
  });
}

/** What the sea over the head is drawn from: the season's own waves, the colour of its year, how far it has come. */
export interface HeadSea {
  seed: string;
  colour: SeasonColour;
  at: number;
}

export function headSea(
  season: { slug: string; state: FrameSeason['state'] },
  shown: FrameSeason | undefined,
): HeadSea {
  return {
    seed: season.slug,
    colour: season.state === 'archived' ? 'grey' : (shown?.colour ?? 'orange'),
    at: courseOf(
      shown ?? {
        state: season.state,
        today: '',
        days: {
          registration_opens_on: null,
          registration_closes_on: null,
          training_day: null,
          starts_on: null,
          ends_on: null,
          evaluation_day: null,
        },
      },
    ),
  };
}
