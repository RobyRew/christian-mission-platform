/**
 * Folding a duplicate into another person (docs/slices/P2-01.md, choice 2; ADM-03 "merging duplicates,
 * linking imported records"). Runs in a context made for `applications.decide` for the organisation; the
 * database holds the same rules for every role (`person_directory_guard`, 0032_people.sql).
 *
 * The record folded in has no account, no application and no role, and is not merged itself nor suspended
 * (0080_loose_ends.sql); the person it is folded into stands. Its participations move to that person, one per season; the records once merged into
 * it follow it; it keeps its names and its address, so that the history still names who it was, and the
 * directory lists it under "merged". A sign-in with its address then leads to the person it was merged into
 * when that one is imported and has no account (`claim_person`).
 *
 * An imported record merged into a person who has an account gives that person the Alumni role of each
 * archived season the record took part in (docs/slices/P4-08.md, choices 5 to 7; `merge_alumni` of
 * 0059_owed_notices.sql), as a claim gives it: read from the record's participations before they move.
 */
import { recordChange } from '@platform/db/records';

import type { Client } from '../application.ts';
import { PeopleError, requireId, sqlState } from './errors.ts';

export interface MergeResult {
  /** The participations moved to the person. */
  moved: number;
  /** The participations dropped, of a season the person had already. */
  dropped: number;
  /** The Alumni roles the person was given, one per archived season of the record they did not hold. */
  alumni: number;
}

/** Folds `person` into `into`. Refused: `same`, `not_found`, `merge`. */
export async function mergePerson(
  client: Client,
  a: { person: string; into: string },
): Promise<MergeResult> {
  const source = requireId(a.person);
  const target = requireId(a.into);
  if (source === target) throw new PeopleError('same');

  const { rows } = await client.query(
    `select p.id::text as id, person_mergeable(p.id) as mergeable, person_stands(p.id) as stands
       from person p where p.id = any ($1::uuid[])`,
    [[source, target]],
  );
  const found = rows as { id: string; mergeable: boolean; stands: boolean }[];
  const from = found.find((row) => row.id === source);
  const to = found.find((row) => row.id === target);
  if (from === undefined || to === undefined) throw new PeopleError('not_found');
  if (!from.mergeable || !to.stands) throw new PeopleError('merge');

  try {
    const merged = await client.query(
      `update person set merged_into = $2, merged_at = now(), updated_at = now()
        where id = $1 and merged_into is null`,
      [source, target],
    );
    if (merged.rowCount !== 1) throw new PeopleError('merge');
    // Those merged into it before follow it, so that a record is never merged into a merged one.
    await client.query(
      `update person set merged_into = $2, updated_at = now() where merged_into = $1`,
      [source, target],
    );
  } catch (error) {
    const { code, constraint } = sqlState(error);
    if (code === '23514' && constraint === 'person_merge') throw new PeopleError('merge');
    throw error;
  }

  const given = await client.query(`select merge_alumni($1::uuid) as alumni`, [source]);
  const alumni = Number((given.rows as { alumni: number | string }[])[0]?.alumni ?? 0);

  const dropped = await client.query(
    `delete from participation
      where person_id = $1
        and season_id in (select season_id from participation where person_id = $2)`,
    [source, target],
  );
  const moved = await client.query(`update participation set person_id = $2 where person_id = $1`, [
    source,
    target,
  ]);
  await recordChange(client, {
    action: 'person.merge',
    entity: 'person',
    entityId: source,
    fields: ['merged_into'],
  });
  return { moved: moved.rowCount ?? 0, dropped: dropped.rowCount ?? 0, alumni };
}
