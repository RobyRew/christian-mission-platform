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
import { countRefusedWrites, listSyncWrites, type SyncWrite } from '@platform/season/sync/writes';
import type { Queryable } from '@platform/db/context';
import type { Translated } from '@platform/forms/definition';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';
import { loadMore } from '../portal/load.ts';

import { partWrites, type ToFix } from './refused.ts';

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
  /** The refused writes to put right (./refused.ts). */
  toFix: ToFix[];
  /** The writes sent, and the refusals nobody has to answer. */
  history: SyncWrite[];
  seasons: KeptSeason[];
  teams: KeptTeam[];
  /** The person has tasks given to them: the copy of their tasks is kept. */
  tasks: boolean;
  /** The person reads the materials of a season: the device keeps those too (docs/slices/P2-05.md, choice 8). */
  materials: boolean;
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

/**
 * The keys of the person's refused writes whose line was written again later and taken, from a queue or at once, in
 * their own context. An expense's line names its shop or its team, so one expense says nothing of another.
 */
async function takenAgain(client: Queryable): Promise<Set<string>> {
  const { rows } = (await client.query(
    `select refused.key::text as key
       from sync_write refused
      where refused.person_id = ctx_person() and refused.outcome = 'refused'
        and refused.kind <> 'expense'
        and exists (
          select from sync_write taken
           where taken.person_id = refused.person_id and taken.kind = refused.kind
             and taken.label = refused.label and taken.outcome = 'done'
             and taken.sent_at > refused.sent_at
        )`,
  )) as { rows: { key: string }[] };
  return new Set(rows.map((row) => row.key));
}

/** The person's writes, those to put right apart from the history, and their tasks, in their own context. */
async function partedWrites(
  client: pg.PoolClient,
  person: string,
): Promise<Pick<SyncPage, 'writes' | 'toFix' | 'history'> & { tasks: KeptTask[] }> {
  const writes = await listSyncWrites(client);
  const tasks = await listKeptTasks(client, person);
  const again = await takenAgain(client);
  return { writes, tasks, ...partWrites(writes, { tasks, again, now: new Date() }) };
}

/**
 * The refused writes to put right alone, for the home page: those /portal/sync lists, and no other. The writes and
 * the tasks are read only when a device's write was refused of late.
 */
export function loadToFix(pool: pg.Pool, person: string): Promise<ToFix[]> {
  return asOwn(pool, person, async (client) =>
    (await countRefusedWrites(client)) === 0 ? [] : (await partedWrites(client, person)).toFix,
  );
}

export async function loadSyncPage(pool: pg.Pool, person: string): Promise<SyncPage> {
  const own = await asOwn(pool, person, async (client) => {
    const parted = await partedWrites(client, person);
    return {
      ...parted,
      tasks: parted.tasks.length > 0,
      actor: (await loadMore(client, person)).actor,
    };
  });
  const { actor } = own;
  return {
    ...own,
    seasons: actor === undefined ? [] : await keptSeasons(pool, actor),
    teams: actor === undefined ? [] : await keptTeams(pool, actor),
    // Under the guard of the list the device reads, /portal/resources/offline.
    materials: actor !== undefined && authorizeAnywhere(actor, 'portal.read').allowed,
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
