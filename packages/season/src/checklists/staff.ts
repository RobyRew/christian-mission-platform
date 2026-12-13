/**
 * Where the people of a season stand with the rules and the checklists (docs/slices/P2-06.md, choice 7): the
 * people of the season's sent applications that the context opens, each with their acknowledgement of the
 * current rules and the number of its checklist items they ticked. It runs in its caller's transaction, in a
 * context made for `applications.read`, and sends raw SQL with bound values only; the policies of
 * 0037_checklists.sql give the rows of the people in reach and no other. The read is recorded with its count.
 */
import { normalId } from '@platform/core/access/scopes';
import type { SeasonState } from '@platform/core/season/states';
import type { Queryable } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';
import type { Translated } from '@platform/forms/definition';

import { ChecklistError } from './errors.ts';
import { checklistKeys, readRules, seasonValuesOf } from './rules.ts';
import { getSeason } from '../store.ts';

/** One person of the season and where they stand. */
export interface PersonProgress {
  person: string;
  givenName: string;
  familyName: string;
  /** The status of their application of the season. */
  status: string;
  /** When they acknowledged the current rules; null when they have not. */
  acknowledgedAt: Date | null;
  /** Whether they acknowledged an earlier revision of the rules. */
  earlier: boolean;
  /** How many of the season's checklist items they ticked. */
  ticked: number;
}

export interface SeasonProgress {
  season: { id: string; slug: string; name: Translated; state: SeasonState };
  /** The current rules, or null while the Rules page has no published revision. */
  rules: { id: string; number: number; publishedAt: Date } | null;
  /** How many items the season's checklists hold. */
  items: number;
  people: PersonProgress[];
}

interface Row {
  person: string;
  given_name: string;
  family_name: string;
  status: string;
  acknowledged_at: Date | string | null;
  earlier: boolean;
  ticked: string[] | null;
}

/** The season's people and their progress, by family name; `not_found` for no such season. */
export async function readSeasonProgress(
  client: Queryable,
  season: unknown,
): Promise<SeasonProgress> {
  const id = typeof season === 'string' ? normalId(season) : undefined;
  if (id === undefined) throw new ChecklistError('not_found');
  const found = await getSeason(client, id);
  if (found === null) throw new ChecklistError('not_found');
  const rules = await readRules(client);
  const values = await seasonValuesOf(client, found.id, 'en');
  const keys = new Set(rules === null ? [] : checklistKeys(rules.blocks, values ?? undefined));
  const result = await client.query(
    `select a.person_id::text as person, p.given_name, p.family_name, a.status,
            (select k.acknowledged_at from rules_ack k
              where k.person_id = a.person_id and k.revision_id = $2::uuid) as acknowledged_at,
            exists (select from rules_ack k
                     where k.person_id = a.person_id
                       and k.revision_id is distinct from $2::uuid) as earlier,
            (select array_agg(c.item_key) from checklist_state c
              where c.person_id = a.person_id and c.season_id = a.season_id) as ticked
       from application a
       join person p on p.id = a.person_id
      where a.season_id = $1 and a.submitted_at is not null
      order by p.family_name, p.given_name, a.person_id`,
    [found.id, rules?.id ?? null],
  );
  const rows = (result as { rows: Row[] }).rows;
  await recordAccess(client, {
    kind: 'read',
    subject: 'checklist_state',
    filter: { season_id: found.id },
    rowCount: rows.length,
  });
  return {
    season: { id: found.id, slug: found.slug, name: found.name, state: found.state },
    rules:
      rules === null
        ? null
        : { id: rules.id, number: rules.number, publishedAt: rules.publishedAt },
    items: keys.size,
    people: rows.map((row) => ({
      person: row.person,
      givenName: row.given_name,
      familyName: row.family_name,
      status: row.status,
      acknowledgedAt:
        row.acknowledged_at === null
          ? null
          : row.acknowledged_at instanceof Date
            ? row.acknowledged_at
            : new Date(row.acknowledged_at),
      earlier: row.earlier,
      ticked: (row.ticked ?? []).filter((key) => keys.has(key)).length,
    })),
  };
}
