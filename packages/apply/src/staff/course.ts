/**
 * What the record of a person says around their application (docs/slices/P1-22.md, 3.4, "Record"; docs/slices/P1-23.md,
 * "People"): who they are, whether they read the rules that stand now, the days the season names for the contribution and
 * the travel, what is expected of somebody who is not accepted yet, and the other seasons they applied for.
 *
 * In a context made for `applications.read`. Row security gives the rows, and the reach is asked for again, as every
 * list of applications does. The application itself is read and recorded by `readApplication`; the other applications of
 * the same person are a reading of their own.
 */
import { isId } from '@platform/core/access/scopes';
import { recordAccess } from '@platform/db/records';

import type { Client } from '../application.ts';
import type { Money } from '../trip/contributions.ts';
import { APPLICATIONS, Bindings, reachOf } from './list.ts';
import { isStatus, type Status } from './view.ts';

/** Another season of the same person. */
export interface OtherSeason {
  application: string;
  season: string;
  name: Record<string, string>;
  /** The year of its first day; null while it has none. */
  year: number | null;
  status: Status;
  /** It began before the season of the record. */
  before: boolean;
}

export interface PersonCourse {
  person: string;
  /** Since when their account is suspended; null when it is not. */
  suspendedAt: Date | null;
  /** Today where the season takes place, `YYYY-MM-DD`. */
  today: string;
  /** The days the season names, each while it has not gone by; null otherwise. */
  due: { contribution: string | null; travel: string | null };
  /** The season's cost for the region of the application: what is expected of whoever is accepted. */
  cost: Money | null;
  /** When they agreed to the rules that stand now: null when they have not; undefined while no rules are published. */
  rulesReadAt: Date | null | undefined;
  /** The latest season first. */
  others: OtherSeason[];
}

interface CourseRow {
  person: string;
  suspended_at: Date | null;
  today: string;
  contribution_due: string | null;
  travel_due: string | null;
  cost_minor: string | null;
  cost_currency: string | null;
  published: boolean;
  read_at: Date | null;
}

export async function readPersonCourse(
  client: Client,
  application: string,
): Promise<PersonCourse | null> {
  if (!isId(application)) return null;
  const bound = new Bindings();
  const { rows } = await client.query(
    `select a.person_id::text as person, pe.suspended_at, own.today::text as today,
            case when s.contribution_due_on >= own.today then s.contribution_due_on::text end as contribution_due,
            case when s.travel_due_on >= own.today then s.travel_due_on::text end as travel_due,
            k.amount_minor::text as cost_minor, k.currency as cost_currency,
            rules_revision() is not null as published,
            (select r.acknowledged_at from rules_ack r
              where r.person_id = a.person_id and r.revision_id = rules_revision()) as read_at
       from ${APPLICATIONS}
       join person pe on pe.id = a.person_id
       left join season_cost k on k.season_id = a.season_id and k.region_id = a.region_id
       cross join lateral (select (now() at time zone s.time_zone)::date as today) own
      where a.id = ${bound.bind(application)} and ${reachOf('applications.read', bound)}`,
    bound.values,
  );
  const [row] = rows as CourseRow[];
  if (row === undefined) return null;
  return {
    person: row.person,
    suspendedAt: row.suspended_at,
    today: row.today,
    due: { contribution: row.contribution_due, travel: row.travel_due },
    cost:
      row.cost_minor === null || row.cost_currency === null
        ? null
        : { amountMinor: Number(row.cost_minor), currency: row.cost_currency },
    rulesReadAt: row.published ? row.read_at : undefined,
    others: await otherSeasons(client, row.person, application),
  };
}

/** The other applications of a person that are within reach. The reading is recorded with the person. */
async function otherSeasons(
  client: Client,
  person: string,
  application: string,
): Promise<OtherSeason[]> {
  const bound = new Bindings();
  const { rows } = await client.query(
    `select a.id::text as application, a.season_id::text as season, s.name,
            extract(year from s.starts_on)::integer as year, a.status,
            coalesce(s.starts_on < (select o.starts_on from application b join season o on o.id = b.season_id
                                     where b.id = ${bound.bind(application)}), false) as before
       from ${APPLICATIONS}
      where a.person_id = ${bound.bind(person)}::uuid and a.id <> ${bound.bind(application)}
        and ${reachOf('applications.read', bound)}
      order by s.starts_on desc nulls first, a.id`,
    bound.values,
  );
  const others = (rows as (Omit<OtherSeason, 'status'> & { status: string })[]).flatMap(
    ({ status, ...rest }) => (isStatus(status) ? [{ ...rest, status }] : []),
  );
  if (others.length > 0) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'application',
      filter: { person_id: person },
      rowCount: others.length,
    });
  }
  return others;
}

/**
 * The sent application of a person for a season, within reach: where the address of a person leads on to while the frame
 * holds that season. It names nobody and says nothing of what the application holds, so no read is recorded.
 */
export async function applicationIn(
  client: Client,
  person: string,
  season: string,
): Promise<string | null> {
  if (!isId(person) || !isId(season)) return null;
  const bound = new Bindings();
  const { rows } = await client.query(
    `select a.id::text as id from application a
      where a.person_id = ${bound.bind(person)}::uuid and a.season_id = ${bound.bind(season)}::uuid
        and ${reachOf('applications.read', bound)}`,
    bound.values,
  );
  return (rows as { id: string }[])[0]?.id ?? null;
}

/** Whom to reach when something happens to the person, as they wrote it. */
export interface EmergencyContact {
  name: string;
  relationship: string | null;
  phone: string;
}

/**
 * The emergency contact of an application, which the reading of the application leaves out: it is read when its own
 * button is pressed, and recorded as a reading of its own. Null when the application is out of reach or names nobody.
 */
export async function readEmergency(
  client: Client,
  application: string,
): Promise<EmergencyContact | null> {
  if (!isId(application)) return null;
  const bound = new Bindings();
  const { rows } = await client.query(
    `select a.core -> 'emergency' ->> 'name' as name, a.core -> 'emergency' ->> 'relationship' as relationship,
            a.core -> 'emergency' ->> 'phone' as phone
       from application a
      where a.id = ${bound.bind(application)} and ${reachOf('applications.read', bound)}`,
    bound.values,
  );
  const [row] = rows as {
    name: string | null;
    relationship: string | null;
    phone: string | null;
  }[];
  if (row === undefined) return null;
  const { name, relationship, phone } = row;
  const given = [name, phone].some((text) => text !== null && text !== '');
  await recordAccess(client, {
    kind: 'read',
    subject: 'emergency_contact',
    filter: { id: application },
    rowCount: given ? 1 : 0,
  });
  return given ? { name: name ?? '', relationship, phone: phone ?? '' } : null;
}
