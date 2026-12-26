/**
 * What the tasks of a season are drawn from for whoever gives them (docs/slices/P1-23.md, section 4), at their short
 * addresses, `/calendar/tasks` and `/calendar/tasks/[task]`, and again at the address of a post that was refused, which
 * stays where the posts are (`/admin/seasons/[season]/tasks`).
 *
 * The guard of the short addresses asks for `tasks.manage` in any place, for they name no season. Whoever gives the
 * tasks of one team alone passes it, and is led on to their team's tasks in place of the season's: what the season's page
 * names of the other teams is not for them (docs/slices/P1-24.md).
 */
import type { Actor } from '@platform/core/access/authorize';
import type { AstroGlobal } from 'astro';

import { type PanelFrame, panelFrame } from '../../panel/season.ts';

import { givesTasksOf, loadSeasonTasks, type SeasonTasksPage } from './load.ts';
import { type Refusal, refusalOf } from './refusal.ts';

/** Where the two pages stand in the frame, whatever their address says (src/shell/places.ts). */
export const SEASON_TASKS = '/admin/seasons/[season]/tasks';
export const SEASON_TASK = '/admin/seasons/[season]/tasks/[task]';

/** The parameter that draws the sheet of a new task open: a link elsewhere leads to it. */
export const NEW_PARAMETER = 'new';

type Page = Pick<AstroGlobal, 'locals' | 'url' | 'params'>;

/** The frame of the page, whose season is the one in hand. */
export function officeFrame(
  { locals, url, params }: Page,
  actor: Actor,
  pattern: string,
): Promise<PanelFrame> {
  return panelFrame(locals, actor, { pattern, params }, url);
}

/** What an address of the season's tasks says of the season: nothing while it is the one that stands anyway. */
export function seasonSaid(frame: PanelFrame, season: string): Record<string, string> {
  return frame.season?.id === season && !frame.carried ? {} : { season };
}

/**
 * The season whose tasks the person gives: the one in hand, else the first of theirs that is not archived. Nothing for
 * whoever gives the tasks of a team alone.
 */
export function seasonGiven(frame: PanelFrame, actor: Actor): string | undefined {
  const given = frame.seasons.filter((season) => givesTasksOf(actor, season.id));
  const [first] = given.filter((season) => season.state !== 'archived');
  return (given.find((season) => season.id === frame.season?.id) ?? first ?? given[0])?.id;
}

/** The season's tasks as they were read, or why they were not. */
export interface OfficeTasks {
  season: string;
  /** What an address of this list says of the season. */
  said: Record<string, string>;
  page: SeasonTasksPage | undefined;
  missing: boolean;
  refusal: Refusal | undefined;
  status: number;
}

/**
 * Reads the tasks of `season`, of the team `team` when it is one of its own, after a post that was `refused` or none. The
 * list is read again after a post that failed too, so that what was typed is not lost with it.
 */
export async function readOffice(
  { locals }: Pick<Page, 'locals'>,
  actor: Actor,
  {
    season,
    team,
    said,
  }: { season: string; team: string | undefined; said: Record<string, string> },
  refused?: Refusal,
): Promise<OfficeTasks> {
  const read: OfficeTasks = {
    season,
    said,
    page: undefined,
    missing: false,
    refusal: refused,
    status: refused?.status ?? 200,
  };
  try {
    return { ...read, page: await loadSeasonTasks(locals.services().pool, actor, season, team) };
  } catch (error) {
    const failed = refusalOf(error, { requestId: locals.requestId, page: 'tasks.season' });
    if (failed.kind === 'refused' && failed.code === 'not_found') {
      return { ...read, missing: true, status: 404 };
    }
    return { ...read, refusal: failed, status: failed.status };
  }
}
