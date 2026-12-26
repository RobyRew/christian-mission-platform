/**
 * Who opened one application and its private parts (docs/slices/P1-22.md, 3.4, "History"), newest first, from the
 * record of readings, for whoever holds `audit.read`: `access_trail` (0044_reports.sql) gives nothing to anybody else.
 *
 * A record names what was read by an identifier in its filter: the application's own (`id`), the application a private
 * part belongs to (`application_id`), or, for a kind that is recorded by its own rows, those rows, one or a list. Which
 * rows are the application's only the kind's own permission says, so the caller finds them first and gives their ids
 * (`rows`). The function takes no such filter: its pages are gone through, the newest first and no further back than
 * `since`, until enough are found or `PAGES` of a subject are read. What lies further back is in the history of the
 * whole platform. What the person themselves opened of their own (`person`) is no opening by somebody else, and is left
 * out: their visits to their own page would fill the list. The reading is recorded as one of that history.
 */
import { normalId } from '@platform/core/access/scopes';

import type { Queryable } from '../context.ts';
import { recordAccess } from '../records.ts';
import type { RecordActor } from './audit.ts';

/** The most rows `access_trail` gives at once, and how many such pages of a subject are gone through. */
const PAGE = 200;
const PAGES = 50;

export interface Opening extends RecordActor {
  at: Date;
  subject: string;
}

/** A subject the readings are recorded with and, for a kind recorded by its own rows, the application's rows. */
export interface OpenedSubject {
  subject: string;
  rows?: readonly string[];
}

interface Row {
  id: string;
  occurred_at: Date;
  actor_person: string | null;
  actor_system: string | null;
  given_name: string | null;
  family_name: string | null;
  own: boolean;
}

async function openingsOf(
  client: Queryable,
  application: string,
  a: OpenedSubject & { person: string | null; since: Date | null; most: number },
): Promise<Opening[]> {
  const found: Opening[] = [];
  let before: string | null = null;
  for (let page = 0; page < PAGES && found.length < a.most; page += 1) {
    const { rows } = (await client.query(
      `select trail.id::text as id, trail.occurred_at, trail.actor_person::text as actor_person, trail.actor_system,
              trail.given_name, trail.family_name,
              trail.actor_person is distinct from $7::uuid
                and (coalesce($3 in (trail.filter ->> 'application_id', trail.filter ->> 'id'), false)
                     or coalesce(trail.filter -> 'id' ?| $5::text[], false)) as own
         from access_trail(null, 'read', $1, $6::timestamptz, null, $2::bigint, $4::integer) as trail
        order by trail.id desc`,
      [a.subject, before, application, PAGE, [...(a.rows ?? [])], a.since, a.person],
    )) as { rows: Row[] };
    for (const row of rows) {
      if (!row.own || found.length === a.most) continue;
      found.push({
        at: row.occurred_at,
        subject: a.subject,
        person: row.actor_person,
        givenName: row.given_name,
        familyName: row.family_name,
        system: row.actor_system,
      });
    }
    before = rows.at(-1)?.id ?? null;
    if (rows.length < PAGE) break;
  }
  return found;
}

/**
 * The last openings of an application since `since`, the newest first: at most `most` of each of `subjects`. In a context
 * made for `audit.read`.
 */
export async function readOpenings(
  client: Queryable,
  a: {
    application: string;
    /** Whose application it is. */
    person?: string | undefined;
    subjects: readonly OpenedSubject[];
    /** When the application began to stand: nobody opened it earlier. */
    since?: Date | undefined;
    most: number;
  },
): Promise<Opening[]> {
  const application = normalId(a.application);
  if (application === undefined) return [];
  const found: Opening[] = [];
  for (const subject of a.subjects) {
    found.push(
      ...(await openingsOf(client, application, {
        ...subject,
        person: a.person ?? null,
        since: a.since ?? null,
        most: a.most,
      })),
    );
  }
  await recordAccess(client, {
    kind: 'read',
    subject: 'data_access_event',
    filter: { application_id: application },
    rowCount: found.length,
  });
  return found.sort((one, other) => other.at.getTime() - one.at.getTime());
}
