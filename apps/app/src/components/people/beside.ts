/**
 * What the narrow list beside an open record reads (PeopleBeside.astro): the people of its season in five folds, on the
 * terms of the table of people (../applications/people.ts): the teams under `teams.read` and the contributions under the
 * permission of their own page, each only for whoever holds it, and the folds after them under `applications.read`. When
 * it cannot be read the record stands without it, and the list says so.
 */
import { type BesideFold, readFolds } from '@platform/apply/staff/beside';
import type { Actor } from '@platform/core/access/authorize';
import type { Placed } from '@platform/season/teams/placed';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { knownOf, readBeside, type Where } from '../applications/people.ts';
import { failure } from '../staff/refusal.ts';

export interface PeopleBesideList {
  folds: BesideFold[];
  /** By person; null for whoever does not read the teams of the season. */
  teams: ReadonlyMap<string, Placed> | null;
}

/** `keep` are the ones named wherever they stand: the open one, and the one answered a moment before. */
export async function readPeopleBeside(
  pool: pg.Pool,
  actor: Actor,
  a: { season: { id: string }; keep: readonly string[]; where: Where },
): Promise<PeopleBesideList | undefined> {
  try {
    const beside = await readBeside(pool, actor, a.season.id, a.where);
    const folds = await asStaff(pool, actor, 'applications.read', (client) =>
      readFolds(client, { season: a.season.id, keep: a.keep, known: knownOf(beside) }),
    );
    return { folds, teams: beside.teams };
  } catch (error) {
    failure(error, 'people: list beside not read', a.where);
    return undefined;
  }
}
