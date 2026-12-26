/**
 * What the teams of a season are drawn from (docs/slices/P1-23.md, section 4) at their short addresses, `/teams` and
 * `/teams/[team]`, and again at the address of a post that was refused, which stays where the posts are
 * (`/admin/seasons/[season]/teams`).
 *
 * The guard of the short addresses asks for `teams.read` in any place, for they name no season. Whoever reads one team
 * alone passes it and is led on to their own team: what the page names of the other teams is not for them
 * (docs/slices/P1-24.md).
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import type { AstroGlobal } from 'astro';

import { type PanelFrame, panelFrame } from '../../panel/season.ts';
import { withQuery } from '../staff/paths.ts';

import { loadTeamPage, loadTeamsPage, type TeamPage, type TeamsPage } from './load.ts';
import { TEAMS_PATH } from './paths.ts';
import { type Refusal, refusalOf } from './refusal.ts';

/** Where the two pages stand in the frame, whatever their address says (src/shell/places.ts). */
export const SEASON_TEAMS = '/admin/seasons/[season]/teams';
export const SEASON_TEAM = '/admin/seasons/[season]/teams/[team]';

type Page = Pick<AstroGlobal, 'locals' | 'url' | 'params'>;

/** The frame of the page, whose season is the one in hand. */
export function teamsFrame(
  { locals, url, params }: Page,
  actor: Actor,
  pattern: string,
): Promise<PanelFrame> {
  return panelFrame(locals, actor, { pattern, params }, url);
}

/** What an address of the teams says of the season: nothing while it is the one that stands anyway. */
export function teamsSaid(frame: PanelFrame, season: string): Record<string, string> {
  return frame.season?.id === season && !frame.carried ? {} : { season };
}

/** Whether the person reads the teams of the season, and not one of them alone. */
export function readsTeamsOf(actor: Actor, season: string): boolean {
  return isPlain(authorize(actor, 'teams.read', { season }));
}

/**
 * The season whose teams the person reads: the one in hand, else the first of theirs that is not archived. Nothing for
 * whoever reads a team alone.
 */
export function seasonOfTeams(frame: PanelFrame, actor: Actor): string | undefined {
  const read = frame.seasons.filter((season) => readsTeamsOf(actor, season.id));
  const [first] = read.filter((season) => season.state !== 'archived');
  return (read.find((season) => season.id === frame.season?.id) ?? first ?? read[0])?.id;
}

/** What stands in the address of the page beside its season and its language, by which it is drawn again. */
export const KEPT = [
  'done',
  'moved',
  'undo',
  'person',
  'tick',
  'item',
  'with',
  'add',
  'opening',
  'export',
  'back',
] as const;

/** An address of before led on to the short one in one step, with what it asked for. */
export function leadOn(
  url: URL,
  path: string,
  said: Readonly<Record<string, string>>,
  more: Readonly<Record<string, string>> = {},
): string {
  const [base = path, text = ''] = withQuery(path, url, { ...said, ...more }).split('?');
  const query = new URLSearchParams(text);
  for (const name of KEPT) {
    if (query.has(name)) continue;
    for (const value of url.searchParams.getAll(name)) query.append(name, value);
  }
  const asked = query.toString();
  return asked === '' ? base : `${base}?${asked}`;
}

/** The teams as they were read, or why they were not. */
export interface TeamsRead {
  season: string;
  /** What an address of the page says of the season. */
  said: Record<string, string>;
  page: TeamsPage | undefined;
  missing: boolean;
  refusal: Refusal | undefined;
  status: number;
}

/**
 * Reads the teams of `season`, after a post that was `refused` or none: the page is read again after a refused post
 * too, so that what was typed is not lost with it.
 */
export async function readTeams(
  { locals }: Pick<Page, 'locals'>,
  actor: Actor,
  { season, said }: { season: string; said: Record<string, string> },
  refused?: Refusal,
): Promise<TeamsRead> {
  const read: TeamsRead = {
    season,
    said,
    page: undefined,
    missing: false,
    refusal: refused,
    status: refused?.status ?? 200,
  };
  if (refused?.kind === 'failed') return read;
  try {
    return { ...read, page: await loadTeamsPage(locals.services().pool, actor, season) };
  } catch (error) {
    const failed = refusalOf(error, { requestId: locals.requestId, page: 'teams' });
    if (failed.kind === 'refused' && failed.code === 'not_found') {
      return { ...read, missing: true, status: 404 };
    }
    return { ...read, refusal: failed, status: failed.status };
  }
}

/** One team as it was read, or why it was not. */
export interface TeamRead extends Omit<TeamsRead, 'page'> {
  team: string | undefined;
  page: TeamPage | undefined;
}

export async function readOneTeam(
  { locals }: Pick<Page, 'locals'>,
  actor: Actor,
  {
    season,
    team,
    said,
  }: { season: string; team: string | undefined; said: Record<string, string> },
  refused?: Refusal,
): Promise<TeamRead> {
  const read: TeamRead = {
    season,
    team,
    said,
    page: undefined,
    missing: team === undefined,
    refusal: refused,
    status: team === undefined ? 404 : (refused?.status ?? 200),
  };
  if (team === undefined || refused?.kind === 'failed') return read;
  try {
    return { ...read, page: await loadTeamPage(locals.services().pool, actor, season, team) };
  } catch (error) {
    const failed = refusalOf(error, { requestId: locals.requestId, page: 'teams.team' });
    if (failed.kind === 'refused' && failed.code === 'not_found') {
      return { ...read, missing: true, status: 404 };
    }
    return { ...read, refusal: failed, status: failed.status };
  }
}

/** The page of the teams with `more` in its address. */
export function teamsAddress(
  url: URL,
  said: Readonly<Record<string, string>>,
  more: Readonly<Record<string, string>> = {},
): string {
  return withQuery(TEAMS_PATH, url, { ...said, ...more });
}
