/**
 * The groups of a season's people (docs/slices/P1-22.md, 3.4; docs/slices/P1-23.md, "People"): who waits for an
 * answer, who is accepted and has no team, who misses something, who is ready, who stands on the waiting list; how many
 * are in each; and what the table says of a person beside their application: what they miss, whom they wish to be with,
 * how often they came.
 *
 * The statements run over `APPLICATIONS` (list.ts) in a context made for `applications.read`. Two facts are not that
 * permission's to give, who is in a team and who still owes a contribution: whoever may know them reads them first,
 * each under its own permission, and hands them over as `Known`. Where they are left out nothing is said of them:
 * without the contributions somebody who owes one alone counts as ready, as docs/slices/P1-22.md, 3.4 asks, and
 * without the teams `teamless` holds everybody accepted.
 *
 * What is missing is what a reminder names (`reminder_state`, 0086_reminder.sql), on the same terms.
 */
import { ADULT_AGE } from '../age.ts';
import type { Client } from '../application.ts';
import { APPLICATIONS, Bindings, conditionsOf, reachOf } from './list.ts';
import { type Group, GROUPS, MISSING, type MissingThing, type View } from './view.ts';

/** What other permissions say of the people of a season, read before the list. */
export interface Known {
  /** The people who are in a team of the season. */
  placed?: readonly string[] | undefined;
  /** The applications whose contribution is still to come. */
  owing?: readonly string[] | undefined;
}

/** Over `APPLICATIONS`: whether somebody accepted misses a thing; nothing for what the reader may not know. */
function missingOne(thing: MissingThing, known: Known, bound: Bindings): string | undefined {
  switch (thing) {
    case 'contribution':
      return known.owing === undefined
        ? undefined
        : `(s.state <> 'archived' and a.id = any (${bound.bind([...known.owing])}::uuid[]))`;
    case 'travel':
      return `(s.state not in ('in_mission', 'thanks', 'archived')
        and not exists (select from travel_details d where d.application_id = a.id))`;
    case 'rules':
      return `(s.state not in ('thanks', 'archived') and rules_revision() is not null
        and not exists (select from rules_ack k
                         where k.person_id = a.person_id and k.revision_id = rules_revision()))`;
    case 'guardian':
      return `(s.state <> 'archived' and case when aged.years < ${String(ADULT_AGE)}
        then not application_guardian_consent(a.id) else false end)`;
  }
}

/** Any of `things` is missing, and no row for things the reader may not know of. */
function missingAny(things: readonly MissingThing[], known: Known, bound: Bindings): string {
  const any = things.flatMap((thing) => missingOne(thing, known, bound) ?? []);
  return any.length === 0 ? 'false' : `(${any.join(' or ')})`;
}

/** The condition of a group over `APPLICATIONS`. */
export function groupCondition(group: Group, known: Known, bound: Bindings): string {
  switch (group) {
    case 'decide':
      return `a.status in ('submitted', 'in_review')`;
    case 'teamless':
      return known.placed === undefined
        ? `a.status = 'accepted'`
        : `(a.status = 'accepted' and not (a.person_id = any (${bound.bind([...known.placed])}::uuid[])))`;
    case 'missing':
      return `(a.status = 'accepted' and ${missingAny(MISSING, known, bound)})`;
    case 'ready':
      return `(a.status = 'accepted' and not ${missingAny(MISSING, known, bound)})`;
    case 'waiting':
      return `a.status = 'waitlisted'`;
  }
}

/** The conditions of the group and of the missing things a view names; none when it names neither. */
export function groupConditions(
  view: Pick<View, 'show' | 'missing'>,
  known: Known,
  bound: Bindings,
): string[] {
  const all: string[] = [];
  if (view.show !== undefined) all.push(groupCondition(view.show, known, bound));
  if (view.missing !== undefined && view.missing.length > 0) {
    all.push(`(a.status = 'accepted' and ${missingAny(view.missing, known, bound)})`);
  }
  return all;
}

/** How many people each group holds under the other filters of a view, and how many there are without a group. */
export type GroupCounts = Readonly<Record<Group | 'everyone', number>>;

/**
 * The numbers on the groups, in a context made for `applications.read`: the view's other filters hold, its group does
 * not. Numbers alone, drawn with the list, whose reading is recorded: they write no record of their own.
 */
export async function countGroups(client: Client, view: View, known: Known): Promise<GroupCounts> {
  const bound = new Bindings();
  const where = conditionsOf({ ...view, show: undefined }, 'applications.read', bound, { known });
  const each = GROUPS.map(
    (group) =>
      `count(*) filter (where ${groupCondition(group, known, bound)})::integer as "${group}"`,
  );
  const { rows } = await client.query(
    `select count(*)::integer as everyone, ${each.join(', ')} from ${APPLICATIONS} where ${where}`,
    bound.values,
  );
  const [row] = rows as GroupCounts[];
  return row ?? { everyone: 0, decide: 0, teamless: 0, missing: 0, ready: 0, waiting: 0 };
}

/**
 * The applications of a view that names a group or what is missing, for a reading under another permission, which could
 * not tell: an export. In a context made for `applications.read`. Ids alone; the reading they are for is recorded.
 */
export async function idsOfView(client: Client, view: View, known: Known): Promise<string[]> {
  const bound = new Bindings();
  const where = conditionsOf(view, 'applications.read', bound, { known });
  const { rows } = await client.query(
    `select a.id::text as id from ${APPLICATIONS} where ${where}`,
    bound.values,
  );
  return (rows as { id: string }[]).map((row) => row.id);
}

/** What the table says of a person beside their application. */
export interface PersonLine {
  person: string;
  /** Keys of the application's list of languages. */
  languages: string[];
  /** Whom they wish to be with, as they wrote it. */
  wish: string | null;
  /** The seasons before this one they were accepted for, within the reader's reach. */
  came: { times: number; last: number | null };
  /** What somebody accepted still misses, of what the reader may know. */
  missing: MissingThing[];
  /** A minor whose parent agreed: nobody has to be asked. */
  agreed: boolean;
}

/**
 * The lines of these applications, by their ids, in a context made for `applications.read`; one out of reach has none.
 * It says more of the rows a list gave, in the list's own transaction, and the list's record is of these rows.
 */
export async function personLines(
  client: Client,
  ids: readonly string[],
  known: Known,
): Promise<Map<string, PersonLine>> {
  if (ids.length === 0) return new Map();
  const bound = new Bindings();
  const things = MISSING.flatMap((thing) => {
    const condition = missingOne(thing, known, bound);
    return condition === undefined ? [] : [`case when ${condition} then '${thing}' end`];
  });
  const { rows } = await client.query(
    `select a.id::text as id, a.person_id::text as person, a.core -> 'languages' as languages,
            nullif(btrim(a.core ->> 'serveWith'), '') as wish, came.times, came.last,
            case when a.status = 'accepted' then array_remove(array[${things.join(', ')}]::text[], null)
                 else '{}'::text[] end as missing,
            case when aged.years < ${String(ADULT_AGE)}
                 then application_guardian_consent(a.id) else false end as agreed
       from ${APPLICATIONS}
       cross join lateral (
         select count(distinct o.season_id)::integer as times,
                max(extract(year from before.starts_on))::integer as last
           from application o join season before on before.id = o.season_id
          where o.person_id = a.person_id and o.season_id <> a.season_id and o.status = 'accepted'
            and before.starts_on < s.starts_on and o.submitted_at is not null
            and application_in_reach('applications.read', o.season_id, o.region_id)
       ) came
      where ${reachOf('applications.read', bound)} and a.id = any (${bound.bind([...ids])}::uuid[])`,
    bound.values,
  );
  const isText = (value: unknown): value is string => typeof value === 'string';
  return new Map(
    (
      rows as {
        id: string;
        person: string;
        languages: unknown;
        wish: string | null;
        times: number;
        last: number | null;
        missing: string[];
        agreed: boolean;
      }[]
    ).map((row) => [
      row.id,
      {
        person: row.person,
        languages: Array.isArray(row.languages) ? row.languages.filter(isText) : [],
        wish: row.wish,
        came: { times: row.times, last: row.last },
        missing: MISSING.filter((thing) => row.missing.includes(thing)),
        agreed: row.agreed,
      },
    ]),
  );
}
