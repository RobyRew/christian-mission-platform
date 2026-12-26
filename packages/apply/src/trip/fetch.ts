/**
 * Who fetches a person who arrives (docs/slices/P1-22.md, section 6, item 4): somebody of the office, somebody of a
 * team of the season, or a name in words. It stands on the travel details of the person (0091_arrivals_figures.sql),
 * and is read and set in a context made for `applications.read`, the permission the office's travel stands under
 * (docs/slices/P2-04.md, choice 2); the travel itself stays the person's to change (choice 3). The person who arrives
 * reads a name in their own context, and nothing else.
 *
 * Every function runs in its caller's transaction and sends raw SQL with bound values only.
 */
import { isId, normalId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';
import { charCount, normaliseText } from '@platform/forms/text';

import { refusing, TripError } from './errors.ts';
import { readSeasonTravel, type SeasonTravel } from './travel.ts';

/** The longest name in words, as the table's check holds it. */
export const FETCHER_NAME_MAX = 120;

/** Who fetches: a person of the platform by their id, or somebody it does not know, by a name alone. */
export type Fetcher = { person: string } | { words: string };

/** Who fetches a person now, and what a change of it is made against. */
export interface Fetch {
  /** The id of the person who fetches; null for nobody, for a name in words and for one who may fetch nobody now. */
  person: string | null;
  /** The name to show; null when nobody fetches them. */
  name: string | null;
  setAt: Date | null;
  version: number;
}

/** Somebody who may be asked to fetch. */
export interface FetchCandidate {
  id: string;
  givenName: string;
  familyName: string;
  /** Whether they hold a role of the office; else they are in a team of the season. */
  office: boolean;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * The travel of a season with who fetches each of its people, by application; somebody without travel details is not
 * in the map, and a driver who withdrew or left the office or their team since is nobody. The names who fetch are of the office and of the season's own people: the reading is recorded once, as
 * the one of the travel it stands on (`readSeasonTravel`).
 */
export async function readSeasonArrivals(
  client: Queryable,
  season: string,
): Promise<{ travel: SeasonTravel; fetches: Map<string, Fetch> }> {
  const travel = await readSeasonTravel(client, season);
  const rows = rowsOf<{
    application: string;
    person: string | null;
    given_name: string | null;
    family_name: string | null;
    words: string | null;
    set_at: Date | null;
    version: number;
  }>(
    await client.query(
      `select application::text as application, person::text as person, given_name, family_name, words, set_at,
              version
         from arrival_fetchers($1)`,
      [season],
    ),
  );
  const fetches = new Map(
    rows.map((row) => [
      row.application,
      {
        person: row.person,
        name: row.person === null ? row.words : `${row.given_name ?? ''} ${row.family_name ?? ''}`,
        setAt: row.set_at,
        version: row.version,
      },
    ]),
  );
  return { travel, fetches };
}

/** Everybody who may fetch a person of `season`, by name; the reading is recorded as one of people. */
export async function listFetchCandidates(
  client: Queryable,
  season: string,
): Promise<FetchCandidate[]> {
  if (!isId(season)) throw new TripError('not_found');
  const rows = rowsOf<{ id: string; given_name: string; family_name: string; office: boolean }>(
    await client.query(
      `select person::text as id, given_name, family_name, office
         from arrival_fetch_candidates($1)
        order by given_name, family_name, person`,
      [season],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'person',
    filter: { season_id: season },
    rowCount: rows.length,
  });
  return rows.map((row) => ({
    id: row.id,
    givenName: row.given_name,
    familyName: row.family_name,
    office: row.office,
  }));
}

/**
 * Who a form names: the id of a person, a name in words, or nobody when both are empty. Words count before a person,
 * for the field they are typed in stands beside the list. `invalid` on `fetcher` for an id that is none, and for
 * words that are too long or hold a control character or markup.
 */
export function readFetcher(input: { person?: unknown; words?: unknown }): Fetcher | null {
  const typed = typeof input.words === 'string' ? input.words : '';
  const normalised = normaliseText(typed, false);
  if ('error' in normalised || charCount(normalised.text) > FETCHER_NAME_MAX) {
    throw new TripError('invalid', ['fetcher']);
  }
  if (normalised.text !== '') return { words: normalised.text };
  if (typeof input.person !== 'string' || input.person === '') return null;
  const person = normalId(input.person);
  if (person === undefined) throw new TripError('invalid', ['fetcher']);
  return { person };
}

/**
 * Sets who fetches the person of `application`, against the version that was read; `null` for nobody. Refused:
 * `not_found` where the context opens no such arrival, `stale` when it was changed since, `invalid` on `fetcher` for
 * somebody who is neither of the office nor of a team, `archived` once the season is. The person's own change of their
 * travel makes a version stale as well; naming the same driver again says that they know of it. The change is recorded
 * with the application and the field, without a name.
 */
export async function setFetcher(
  client: Queryable,
  input: { application: string; version: number; fetcher: Fetcher | null },
): Promise<void> {
  const application = normalId(input.application);
  if (application === undefined) throw new TripError('not_found');
  const { fetcher } = input;
  await refusing(() =>
    client.query(`select arrival_fetch_set($1, $2, $3, $4)`, [
      application,
      input.version,
      fetcher !== null && 'person' in fetcher ? fetcher.person : null,
      fetcher !== null && 'words' in fetcher ? fetcher.words : null,
    ]),
  );
  await recordChange(client, {
    action: 'travel_details.fetch',
    entity: 'travel_details',
    entityId: application,
    fields: [fetcher !== null && 'words' in fetcher ? 'fetcher_name' : 'fetcher_id'],
  });
}

/**
 * The name of whoever fetches the person of the context, by their application: read in the person's own context,
 * which gets the name alone, and `null` for somebody of a team while the teams are a secret (docs/slices/P1-24.md).
 * `null` too for somebody of a team while the person's own team is not opened (0096_team_clues.sql): a leader mostly
 * fetches their own, so the name said who leads it. Nothing for an application nobody is named for.
 */
export async function readOwnFetchers(client: Queryable): Promise<Map<string, string | null>> {
  const rows = rowsOf<{ application: string; name: string | null }>(
    await client.query(`select application::text as application, name from own_arrival_fetchers()`),
  );
  return new Map(rows.map((row) => [row.application, row.name]));
}
