/**
 * What the contributions of a season are drawn from, under `applications.read_contribution`: the rows the reader
 * reaches, when each was last reminded, and the regions by name. Which of them the reader may also change decides only
 * what is offered: the post is guarded on its own.
 */
import { type ContributionRow, readSeasonContributions } from '@platform/apply/trip/contributions';
import { lastReminders } from '@platform/apply/staff/remind';
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import type pg from 'pg';

import type { FrameSeason } from '../../../panel/season.ts';
import { asStaff } from '../../../staff.ts';
import type { Queryable } from '../../../panel/queue/counts.ts';
import { remindedOn } from './groups.ts';
import { namedIn, PAID } from './paths.ts';

/** A region with its name in each language. */
export interface Region {
  id: string;
  name: Readonly<Record<string, string>>;
}

export interface ContributionsRead {
  rows: ContributionRow[];
  /** When each application was last reminded of its contribution. */
  reminded: ReadonlyMap<string, Date>;
  /** Every region of the organisation, in its order. */
  regions: Region[];
}

async function regionsOf(client: Queryable): Promise<Region[]> {
  const { rows } = await client.query(
    'select id::text as id, name from region order by position, key',
  );
  return rows as Region[];
}

export function readContributions(
  pool: pg.Pool,
  actor: Actor,
  season: string,
): Promise<ContributionsRead> {
  return asStaff(pool, actor, 'applications.read_contribution', async (client) => {
    const rows = await readSeasonContributions(client, season);
    const last = await lastReminders(
      client,
      rows.filter(({ state }) => state === 'pending').map(({ application }) => application),
    );
    return { rows, reminded: remindedOn(last), regions: await regionsOf(client) };
  });
}

/** Whether the reader marks, changes and reminds the contribution of a row. */
export type Changes = (row: Pick<ContributionRow, 'person' | 'region'>) => boolean;

/**
 * What the person changes of a season: whoever is of a place they hold `contributions.set` in, which for a role made in
 * the role editor may be a region (packages/core/src/access/definitions.ts), and never themselves. An archived season
 * takes no change.
 */
export function changesOf(
  actor: Actor,
  season: Pick<FrameSeason, 'id' | 'state'> | undefined,
): Changes {
  if (season === undefined || season.state === 'archived') return () => false;
  const inPlace = new Map<string | null, boolean>();
  return ({ person, region }) => {
    if (person === actor.person) return false;
    const known =
      inPlace.get(region) ??
      isPlain(
        authorize(actor, 'contributions.set', { season: season.id, region: region ?? undefined }),
      );
    inPlace.set(region, known);
    return known;
  };
}

/**
 * The contributions an address says were marked paid a moment ago, for a page that has not read them (Today), under
 * `contributions.set`; none for an address that names nobody.
 */
export function readMarked(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  url: URL,
): Promise<ContributionRow[]> {
  const named = namedIn(url, PAID);
  if (named.length === 0) return Promise.resolve([]);
  return asStaff(pool, actor, 'contributions.set', async (client) =>
    (await readSeasonContributions(client, season)).filter(({ application }) =>
      named.includes(application),
    ),
  );
}
