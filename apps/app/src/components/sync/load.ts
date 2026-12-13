/**
 * What the pages of offline writing read (docs/slices/P3-06.md): the person's history and the list of what a
 * device keeps, and the person's own tasks kept for writing. The history and the tasks are read in the
 * person's own context; the seasons of their checklists under `checklists.use` and the teams of their
 * expenses under `expenses.enter`, where the actor holds them, as the pages kept read them. The rules are
 * `@platform/season/sync/*`; nothing here decides access.
 */
import {
  type Actor,
  authorize,
  authorizeAnywhere,
  isPlain,
  plainContext,
} from '@platform/core/access/authorize';
import { listMoneySeasons, listMoneyTeams } from '@platform/season/finance/money';
import { listOwnChecklists } from '@platform/season/checklists/own';
import { type KeptTask, listKeptTasks } from '@platform/season/sync/kept';
import { listSyncWrites, type SyncWrite } from '@platform/season/sync/writes';
import type { Translated } from '@platform/forms/definition';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';
import { loadMore } from '../portal/load.ts';

/** A season whose checklists a device keeps. */
export interface KeptSeason {
  id: string;
  name: Translated;
}

/** A team whose expense form a device keeps. */
export interface KeptTeam {
  id: string;
  name: string;
}

/** The page /portal/sync: the history, and what a device keeps for writing. */
export interface SyncPage {
  actor: Actor | undefined;
  writes: SyncWrite[];
  seasons: KeptSeason[];
  teams: KeptTeam[];
  /** The person has tasks given to them: the copy of their tasks is kept. */
  tasks: boolean;
}

/** The seasons, not archived, whose checklists the actor uses. */
async function keptSeasons(pool: pg.Pool, actor: Actor): Promise<KeptSeason[]> {
  if (!isPlain(authorizeAnywhere(actor, 'checklists.use'))) return [];
  const { seasons } = await asStaff(pool, actor, 'checklists.use', (client) =>
    listOwnChecklists(client, actor.person),
  );
  return seasons
    .filter((season) => season.state !== 'archived')
    .map((season) => ({ id: season.id, name: season.name }));
}

/**
 * The teams whose expenses the actor's own roles enter, in seasons not archived: the teams a leader's portal
 * draws (docs/slices/P3-01.md, choice 11).
 */
async function keptTeams(pool: pg.Pool, actor: Actor): Promise<KeptTeam[]> {
  const named = new Set(plainContext(actor, 'expenses.enter').teams);
  const seasonsOf = new Map<string, string>();
  for (const assignment of actor.assignments) {
    if (
      assignment.scope.type === 'team' &&
      named.has(assignment.scope.id) &&
      isPlain(authorize(actor, 'expenses.enter', { team: assignment.scope.id }))
    ) {
      seasonsOf.set(assignment.scope.id, assignment.scope.season);
    }
  }
  if (seasonsOf.size === 0) return [];
  return asStaff(pool, actor, 'expenses.enter', async (client) => {
    const found: KeptTeam[] = [];
    for (const season of await listMoneySeasons(client, 'expenses.enter')) {
      if (season.state === 'archived') continue;
      for (const team of await listMoneyTeams(client, season.id)) {
        if (seasonsOf.get(team.id) === season.id) found.push({ id: team.id, name: team.name });
      }
    }
    return found;
  });
}

export async function loadSyncPage(pool: pg.Pool, person: string): Promise<SyncPage> {
  const own = await asOwn(pool, person, async (client) => ({
    writes: await listSyncWrites(client),
    tasks: (await listKeptTasks(client, person)).length > 0,
    actor: (await loadMore(client, person)).actor,
  }));
  const { actor } = own;
  return {
    ...own,
    seasons: actor === undefined ? [] : await keptSeasons(pool, actor),
    teams: actor === undefined ? [] : await keptTeams(pool, actor),
  };
}

/** The person's own tasks kept for writing, and their actor for the frame. */
export function loadKeptTasks(
  pool: pg.Pool,
  person: string,
): Promise<{ tasks: KeptTask[]; actor: Actor | undefined }> {
  return asOwn(pool, person, async (client) => ({
    tasks: await listKeptTasks(client, person),
    actor: (await loadMore(client, person)).actor,
  }));
}
