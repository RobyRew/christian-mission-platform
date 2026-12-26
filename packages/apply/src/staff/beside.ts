/**
 * The people of a season as the narrow list beside an open record draws them (docs/slices/P1-22.md, 3.4, "List";
 * docs/slices/P1-23.md, section 9, "Lists beside a record"): five folds with their numbers, whoever waits for an answer
 * first, and in each the first of its people by name.
 *
 * The groups are those of the table (groups.ts), read on the same terms: in a context made for `applications.read`, with
 * what other permissions say of the people handed over as `Known`. Drawing the list is one reading, recorded once with
 * the season and the number of people it names.
 */
import { recordAccess } from '@platform/db/records';

import type { Client } from '../application.ts';
import { groupCondition, type Known, type PersonLine, personLines } from './groups.ts';
import { APPLICATIONS, Bindings, reachOf } from './list.ts';
import type { Status } from './view.ts';

/** The folds in their order. The last holds who was declined and who withdrew. */
export const FOLDS = ['decide', 'missing', 'ready', 'waiting', 'ended'] as const;
export type FoldName = (typeof FOLDS)[number];

/** How many people of a fold are named; the table holds the others. */
export const FOLD_SHOWN = 40;

export interface BesideRow {
  id: string;
  givenName: string;
  familyName: string;
  age: number | null;
  status: Status;
  sentOn: Date;
  line: PersonLine | undefined;
}

export interface BesideFold {
  name: FoldName;
  count: number;
  rows: BesideRow[];
}

function foldCondition(name: FoldName, known: Known, bound: Bindings): string {
  return name === 'ended'
    ? `a.status in ('declined', 'withdrawn')`
    : groupCondition(name, known, bound);
}

interface RawRow {
  id: string;
  fold: FoldName;
  count: number;
  given_name: string | null;
  family_name: string | null;
  age: number | null;
  status: Status;
  sent_on: Date;
}

/**
 * The folds of `season`. The people of `keep` are named wherever they stand in theirs: the one whose record is open and
 * the one answered a moment before.
 */
export async function readFolds(
  client: Client,
  a: { season: string; keep?: readonly string[]; known: Known },
): Promise<BesideFold[]> {
  const bound = new Bindings();
  const fold = FOLDS.map((name) => `when ${foldCondition(name, a.known, bound)} then '${name}'`);
  const { rows } = await client.query(
    `select id, fold, count, given_name, family_name, age, status, sent_on
       from (
         select of.*, count(*) over (partition by fold)::integer as count,
                row_number() over (partition by fold order by
                  case when fold = 'decide' then sent_on end, family, given, id) as place
           from (
             select a.id::text as id, case ${fold.join(' ')} end as fold,
                    a.core ->> 'givenName' as given_name, a.core ->> 'familyName' as family_name,
                    fold_text(a.core ->> 'familyName') as family, fold_text(a.core ->> 'givenName') as given,
                    aged.years as age, a.status, a.submitted_at as sent_on
               from ${APPLICATIONS}
              where a.season_id = ${bound.bind(a.season)}::uuid and ${reachOf('applications.read', bound)}
           ) of
          where fold is not null
       ) placed
      where place <= ${bound.bind(FOLD_SHOWN)} or id = any (${bound.bind(
        (a.keep ?? []).map((id) => id.toLowerCase()),
      )}::text[])
      order by place`,
    bound.values,
  );
  const people = rows as RawRow[];
  const lines = await personLines(
    client,
    people.map(({ id }) => id),
    a.known,
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'application',
    filter: { season_id: a.season },
    rowCount: people.length,
  });
  return FOLDS.map((name) => {
    const own = people.filter((row) => row.fold === name);
    return {
      name,
      count: own[0]?.count ?? 0,
      rows: own.map((row) => ({
        id: row.id,
        givenName: row.given_name ?? '',
        familyName: row.family_name ?? '',
        age: row.age,
        status: row.status,
        sentOn: row.sent_on,
        line: lines.get(row.id),
      })),
    };
  });
}
