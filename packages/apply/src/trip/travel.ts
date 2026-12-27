/**
 * The travel details of a person accepted for a season (docs/slices/P2-04.md, APL-18): when and where they
 * arrive and leave, how they travel, how they reach the meeting point, and what staff should know. The
 * person writes them in their own context; staff read them in a context made for `applications.read`.
 * Every function runs in its caller's transaction and sends raw SQL with bound values only.
 *
 * The person's page also shows the contribution of each season (`contributions.ts`), so the reading of the
 * person's own trips joins it here.
 */
import type { SeasonState } from '@platform/core/season/states';
import { isId, normalId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';
import { charCount, normaliseText } from '@platform/forms/text';

import { toldStatus } from '../told.ts';
import { type ContributionState, expectedOf, type Money } from './contributions.ts';
import { refusing, TripError } from './errors.ts';

/** How a person travels to the country of the mission. */
export const TRANSPORTS = ['plane', 'train', 'bus', 'car', 'other'] as const;
export type Transport = (typeof TRANSPORTS)[number];

/** How a person reaches the meeting point from where they arrive. */
export const MEETINGS = ['own_way', 'pickup', 'with_someone'] as const;
export type Meeting = (typeof MEETINGS)[number];

/** The longest text of each free field, as the table's checks hold them. */
export const TRAVEL_LIMITS = { place: 120, details: 500, special: 1000 } as const;

/** The fields of the form, in the order a refusal names them. */
export const TRAVEL_FIELDS = [
  'arrivalOn',
  'arrivalTime',
  'arrivalPlace',
  'departureOn',
  'departureTime',
  'departurePlace',
  'transport',
  'meeting',
  'details',
  'special',
] as const;
export type TravelField = (typeof TRAVEL_FIELDS)[number];

/** The travel details as the form gives them, checked. A day is `YYYY-MM-DD`, an hour `HH:MM`. */
export interface TravelValues {
  arrivalOn: string;
  arrivalTime: string | null;
  arrivalPlace: string | null;
  departureOn: string;
  departureTime: string | null;
  departurePlace: string | null;
  transport: Transport;
  meeting: Meeting;
  details: string | null;
  special: string | null;
}

/** Travel details as stored, with the version a change is made against. */
export interface TravelDetails extends TravelValues {
  version: number;
  updatedAt: Date;
}

const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const HOUR = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** Whether `value` is a day of the calendar written `YYYY-MM-DD`. */
function isDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const at = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value;
}

/** A text of the form, trimmed, line ends as `\n`; nothing when it is empty or not a text. */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/\r\n?/g, '\n').trim();
  return text === '' ? undefined : text;
}

/**
 * The travel details a form gives, checked: both days required and real, the departure not before the
 * arrival; an hour optional and `HH:MM`; a transport and a way to the meeting point from their lists; each
 * free text normalised as every typed text is (`normaliseText` of the forms: no control character, no
 * markup; one line for a place) and within its length in code points. `invalid` names every field at fault.
 */
export function readTravel(input: Readonly<Partial<Record<TravelField, unknown>>>): TravelValues {
  const faults: TravelField[] = [];
  const day = (field: 'arrivalOn' | 'departureOn'): string => {
    const text = textOf(input[field]);
    if (text === undefined || !isDay(text)) faults.push(field);
    return text ?? '';
  };
  const hour = (field: 'arrivalTime' | 'departureTime'): string | null => {
    const text = textOf(input[field]);
    if (text === undefined) return null;
    if (!HOUR.test(text)) faults.push(field);
    return text;
  };
  const free = (
    field: 'arrivalPlace' | 'departurePlace' | 'details' | 'special',
    most: number,
    long: boolean,
  ): string | null => {
    const value = input[field];
    const normalised = normaliseText(typeof value === 'string' ? value : '', long);
    if ('error' in normalised) {
      faults.push(field);
      return null;
    }
    const { text } = normalised;
    if (text === '') return null;
    if (charCount(text) > most) faults.push(field);
    return text;
  };
  const arrivalOn = day('arrivalOn');
  const arrivalTime = hour('arrivalTime');
  const arrivalPlace = free('arrivalPlace', TRAVEL_LIMITS.place, false);
  const departureOn = day('departureOn');
  const departureTime = hour('departureTime');
  const departurePlace = free('departurePlace', TRAVEL_LIMITS.place, false);
  const transport = input.transport;
  if (!(TRANSPORTS as readonly unknown[]).includes(transport)) faults.push('transport');
  const meeting = input.meeting;
  if (!(MEETINGS as readonly unknown[]).includes(meeting)) faults.push('meeting');
  const details = free('details', TRAVEL_LIMITS.details, true);
  const special = free('special', TRAVEL_LIMITS.special, true);
  if (!faults.includes('arrivalOn') && !faults.includes('departureOn') && departureOn < arrivalOn) {
    faults.push('departureOn');
  }
  if (faults.length > 0) {
    throw new TripError(
      'invalid',
      TRAVEL_FIELDS.filter((field) => faults.includes(field)),
    );
  }
  return {
    arrivalOn,
    arrivalTime,
    arrivalPlace,
    departureOn,
    departureTime,
    departurePlace,
    transport: transport as Transport,
    meeting: meeting as Meeting,
    details,
    special,
  };
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The columns of a travel row as `travelOf` reads them, from the alias `t`. */
const TRAVEL_COLUMNS = `t.arrival_on::text as arrival_on, to_char(t.arrival_time, 'HH24:MI') as arrival_time,
  t.arrival_place, t.departure_on::text as departure_on,
  to_char(t.departure_time, 'HH24:MI') as departure_time, t.departure_place, t.transport, t.meeting,
  t.details, t.special, t.version as travel_version, t.updated_at as travel_updated_at`;

interface TravelRow {
  arrival_on: string | null;
  arrival_time: string | null;
  arrival_place: string | null;
  departure_on: string | null;
  departure_time: string | null;
  departure_place: string | null;
  transport: Transport | null;
  meeting: Meeting | null;
  details: string | null;
  special: string | null;
  travel_version: number | null;
  travel_updated_at: Date | null;
}

/** The travel details of a row, or null when the person has given none. */
function travelOf(row: TravelRow): TravelDetails | null {
  if (
    row.arrival_on === null ||
    row.departure_on === null ||
    row.transport === null ||
    row.meeting === null ||
    row.travel_version === null ||
    row.travel_updated_at === null
  ) {
    return null;
  }
  return {
    arrivalOn: row.arrival_on,
    arrivalTime: row.arrival_time,
    arrivalPlace: row.arrival_place,
    departureOn: row.departure_on,
    departureTime: row.departure_time,
    departurePlace: row.departure_place,
    transport: row.transport,
    meeting: row.meeting,
    details: row.details,
    special: row.special,
    version: row.travel_version,
    updatedAt: row.travel_updated_at,
  };
}

/** The states of a season in which its accepted people still change their travel (the slice's choice 3). */
export function travelOpen(state: SeasonState): boolean {
  return state !== 'in_mission' && state !== 'thanks' && state !== 'archived';
}

// ---------------------------------------------------------------------------------------------------------
// The person
// ---------------------------------------------------------------------------------------------------------

/** One season the person is accepted for, with their travel details and their contribution. */
export interface OwnTrip {
  application: string;
  season: string;
  seasonSlug: string;
  /** The season's name in each language it has. */
  seasonName: Record<string, string>;
  state: SeasonState;
  /** `YYYY-MM-DD`, or null while the season has no such date. */
  startsOn: string | null;
  endsOn: string | null;
  /** Whether the person may still change their travel details. */
  open: boolean;
  travel: TravelDetails | null;
  contribution: {
    state: ContributionState;
    /**
     * The amount expected: the one staff set, else the season's cost for the region; null when voluntary. Once it is
     * paid, what was paid.
     */
    expected: Money | null;
    /** The season's words beside the cost of the region, in each language it has, when it has some. */
    note: Record<string, string> | null;
  };
}

interface OwnRow extends TravelRow {
  application: string;
  season: string;
  slug: string;
  name: Record<string, string>;
  state: SeasonState;
  starts_on: string | null;
  ends_on: string | null;
  contribution_state: ContributionState | null;
  amount_minor: string | null;
  currency: string | null;
  paid_minor: string | null;
  paid_currency: string | null;
  cost_minor: string | null;
  cost_currency: string | null;
  cost_note: Record<string, string> | null;
}

function ownTripOf(row: OwnRow): OwnTrip {
  return {
    application: row.application,
    season: row.season,
    seasonSlug: row.slug,
    seasonName: row.name,
    state: row.state,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    open: travelOpen(row.state),
    travel: travelOf(row),
    contribution: {
      state: row.contribution_state ?? 'pending',
      expected: expectedOf({ ...row, state: row.contribution_state }),
      note: row.cost_note,
    },
  };
}

const OWN_QUERY = `select a.id::text as application, s.id::text as season, s.slug, s.name, s.state,
       s.starts_on::text as starts_on, s.ends_on::text as ends_on, ${TRAVEL_COLUMNS},
       c.state as contribution_state, c.amount_minor::text as amount_minor, c.currency,
       c.paid_minor::text as paid_minor, c.paid_currency,
       k.amount_minor::text as cost_minor, k.currency as cost_currency, k.note as cost_note
  from application a
  join season s on s.id = a.season_id
  left join travel_details t on t.application_id = a.id
  left join contribution c on c.application_id = a.id
  left join season_cost k on k.season_id = a.season_id and k.region_id = a.region_id
 where a.person_id = $1 and a.status = 'accepted' and ${toldStatus('a')} = 'accepted'
   and s.state <> 'archived'`;

/**
 * The seasons the person is accepted for and that are not archived, the soonest first, each with the
 * person's travel details and contribution. Read in the person's own context; the reading is recorded.
 */
export async function listOwnTrips(client: Queryable, person: string): Promise<OwnTrip[]> {
  if (!isId(person)) return [];
  const rows = rowsOf<OwnRow>(
    await client.query(`${OWN_QUERY} order by s.starts_on nulls last, s.slug`, [person]),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'travel_details',
    filter: { person_id: person },
    rowCount: rows.length,
  });
  return rows.map(ownTripOf);
}

/** The person's trip of the season whose slug is `slug`, or `not_found`. The reading is recorded. */
export async function readOwnTrip(
  client: Queryable,
  person: string,
  slug: string,
): Promise<OwnTrip> {
  if (!isId(person) || slug.length > 80) throw new TripError('not_found');
  const [row] = rowsOf<OwnRow>(await client.query(`${OWN_QUERY} and s.slug = $2`, [person, slug]));
  if (row === undefined) throw new TripError('not_found');
  await recordAccess(client, {
    kind: 'read',
    subject: 'travel_details',
    filter: { application_id: row.application },
    rowCount: 1,
  });
  return ownTripOf(row);
}

/**
 * Saves the person's travel details for the season whose slug is `slug`: the first time with `expected`
 * null, after that against the version the person read. Refused: `not_found` for no accepted application of
 * that season, `closed` once the season is in mission, `invalid` on `arrivalOn` or `departureOn` for a stay
 * that does not touch the season's days, `stale` when the details changed since they were read.
 */
export async function saveTravel(
  client: Queryable,
  person: string,
  input: { slug: string; expected: number | null; values: TravelValues },
): Promise<void> {
  const trip = await readOwnTrip(client, person, input.slug);
  if (!trip.open) throw new TripError('closed');
  const { values } = input;
  const faults: TravelField[] = [];
  if (trip.endsOn !== null && values.arrivalOn > trip.endsOn) faults.push('arrivalOn');
  if (trip.startsOn !== null && values.departureOn < trip.startsOn) faults.push('departureOn');
  if (faults.length > 0) throw new TripError('invalid', faults);

  const parameters = [
    trip.application,
    values.arrivalOn,
    values.arrivalTime,
    values.arrivalPlace,
    values.departureOn,
    values.departureTime,
    values.departurePlace,
    values.transport,
    values.meeting,
    values.details,
    values.special,
  ];
  let changed: TravelField[];
  if (input.expected === null) {
    if (trip.travel !== null) throw new TripError('stale');
    const written = rowsOf<{ application_id: string }>(
      await refusing(() =>
        client.query(
          `insert into travel_details (application_id, arrival_on, arrival_time, arrival_place, departure_on,
                                       departure_time, departure_place, transport, meeting, details, special)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           on conflict (application_id) do nothing
           returning application_id`,
          parameters,
        ),
      ),
    );
    if (written.length === 0) throw new TripError('stale');
    changed = TRAVEL_FIELDS.filter((field) => values[field] !== null);
  } else {
    const written = rowsOf<{ application_id: string }>(
      await refusing(() =>
        client.query(
          `update travel_details
              set arrival_on = $2, arrival_time = $3, arrival_place = $4, departure_on = $5,
                  departure_time = $6, departure_place = $7, transport = $8, meeting = $9, details = $10,
                  special = $11, version = version + 1
            where application_id = $1 and version = $12
           returning application_id`,
          [...parameters, input.expected],
        ),
      ),
    );
    if (written.length === 0) throw new TripError('stale');
    const before = trip.travel;
    changed = TRAVEL_FIELDS.filter((field) => before?.[field] !== values[field]);
  }
  await recordChange(client, {
    action: 'travel_details.save',
    entity: 'travel_details',
    entityId: trip.application,
    fields: changed.map(columnOf),
  });
}

/** The column of the table a field of the form is written to. */
function columnOf(field: TravelField): string {
  return field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

// ---------------------------------------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------------------------------------

/** A season the staff pages offer in their filter. */
export interface TripSeason {
  id: string;
  slug: string;
  name: Record<string, string>;
  state: SeasonState;
  featured: boolean;
}

/**
 * The seasons that can have accepted people, the latest start first: every season but a draft or an
 * announced one. Seasons are the organisation's facts, read by any context.
 */
export async function listTripSeasons(client: Queryable): Promise<TripSeason[]> {
  return rowsOf<TripSeason>(
    await client.query(
      `select id::text as id, slug, name, state, featured
         from season
        where state not in ('draft', 'announced')
        order by starts_on desc nulls last, slug`,
    ),
  );
}

/**
 * The season a staff page shows when its address names none or one it does not list: the featured season
 * that is not archived, else the first listed. Nothing when none is listed.
 */
export function chosenSeason(
  seasons: readonly TripSeason[],
  asked: string | null,
): TripSeason | undefined {
  const id = asked === null ? undefined : normalId(asked);
  return (
    seasons.find((season) => season.id === id) ??
    seasons.find((season) => season.featured && season.state !== 'archived') ??
    seasons[0]
  );
}

/** One accepted person of a season with their travel details, as the staff page lists them. */
export interface TravelRowOfSeason {
  application: string;
  givenName: string;
  familyName: string;
  /** The number the application gives, in the international form; null when it gives none. */
  phone: string | null;
  travel: TravelDetails | null;
}

/** The travel of a season and its counts. */
export interface SeasonTravel {
  rows: TravelRowOfSeason[];
  /** How many have given their details, and how many have not. */
  given: number;
  missing: number;
  /** Of those who gave them, how many reach the meeting point each way. */
  meetings: Record<Meeting, number>;
}

interface StaffRow extends TravelRow {
  application: string;
  given_name: string;
  family_name: string;
  phone: string | null;
}

/**
 * The accepted people of the season whose applications the context opens under `applications.read`, each
 * with their telephone and their travel details: those who gave them by the day they arrive, then those who have
 * not, by name. The reading is recorded with its season and its number of rows.
 */
export async function readSeasonTravel(client: Queryable, season: string): Promise<SeasonTravel> {
  if (!isId(season)) throw new TripError('not_found');
  const rows = rowsOf<StaffRow>(
    await client.query(
      `select a.id::text as application,
              coalesce(nullif(a.core ->> 'givenName', ''), p.given_name) as given_name,
              coalesce(nullif(a.core ->> 'familyName', ''), p.family_name) as family_name,
              nullif(a.core ->> 'phone', '') as phone,
              ${TRAVEL_COLUMNS}
         from application a
         join person p on p.id = a.person_id
         left join travel_details t on t.application_id = a.id
        where a.season_id = $1 and a.status = 'accepted'
        order by t.arrival_on nulls last, t.arrival_time nulls last, 3, 2, a.id`,
      [season],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'travel_details',
    filter: { season_id: season },
    rowCount: rows.length,
  });
  const list = rows.map((row) => ({
    application: row.application,
    givenName: row.given_name,
    familyName: row.family_name,
    phone: row.phone,
    travel: travelOf(row),
  }));
  const meetings: Record<Meeting, number> = { own_way: 0, pickup: 0, with_someone: 0 };
  for (const row of list) {
    if (row.travel !== null) meetings[row.travel.meeting] += 1;
  }
  const given = list.filter((row) => row.travel !== null).length;
  return { rows: list, given, missing: list.length - given, meetings };
}

/** The views of a season's travel: who arrives when, who leaves when, who has not answered. */
export const TRAVEL_VIEWS = ['arrivals', 'departures', 'missing'] as const;
export type TravelView = (typeof TRAVEL_VIEWS)[number];

/** The view an address names, else the arrivals. */
export function travelViewOf(value: string | null): TravelView {
  return TRAVEL_VIEWS.find((view) => view === value) ?? 'arrivals';
}

/**
 * The rows of a view: those who gave their details by the day and hour they arrive, or leave (an hour not
 * given counts last in its day), or those who have not, in the order they were read.
 */
export function travelRowsOf(travel: SeasonTravel, view: TravelView): TravelRowOfSeason[] {
  if (view === 'missing') return travel.rows.filter((row) => row.travel === null);
  const moment = (row: TravelRowOfSeason): string => {
    const details = row.travel;
    if (details === null) return '';
    return view === 'arrivals'
      ? `${details.arrivalOn} ${details.arrivalTime ?? '99:99'}`
      : `${details.departureOn} ${details.departureTime ?? '99:99'}`;
  };
  return travel.rows
    .filter((row) => row.travel !== null)
    .sort((one, other) => moment(one).localeCompare(moment(other)));
}

// ---------------------------------------------------------------------------------------------------------
// The joins of docs/slices/P2-15.md
// ---------------------------------------------------------------------------------------------------------

/** What the staff page of an application reads of its trip: whose it is, and their travel details. */
export interface ApplicationTravel {
  person: string;
  travel: TravelDetails | null;
}

/**
 * The person and the travel details of one accepted application, as the staff page of the application draws
 * them: in a context made for `applications.read` that opens the application (policies of `application` and
 * `travel_details_staff`); `travel` null when the person has given none; null when the application is not
 * accepted or out of reach. The reading is recorded with the application.
 */
export async function readApplicationTravel(
  client: Queryable,
  application: string,
): Promise<ApplicationTravel | null> {
  const id = normalId(application);
  if (id === undefined) return null;
  const [row] = rowsOf<TravelRow & { person: string }>(
    await client.query(
      `select a.person_id::text as person, ${TRAVEL_COLUMNS}
         from application a
         left join travel_details t on t.application_id = a.id
        where a.id = $1 and a.status = 'accepted'`,
      [id],
    ),
  );
  if (row === undefined) return null;
  const travel = travelOf(row);
  await recordAccess(client, {
    kind: 'read',
    subject: 'travel_details',
    filter: { application_id: id },
    rowCount: travel === null ? 0 : 1,
  });
  return { person: row.person, travel };
}

/**
 * The travel details of the people `persons` in the season, by person, as a team's leader reads them on the
 * team's page: in a context made for `applications.read` held for the team under `assignments_published`
 * (policy `travel_details_team`, 0056). A person without a row is not in the map. The reading is recorded with
 * the season and the number of rows.
 */
export async function readTeamTravel(
  client: Queryable,
  season: string,
  persons: readonly string[],
): Promise<Map<string, TravelDetails>> {
  const ids = persons.map((person) => normalId(person)).filter((id) => id !== undefined);
  if (!isId(season) || ids.length === 0) return new Map();
  const rows = rowsOf<TravelRow & { person: string }>(
    await client.query(
      `select t.person_id::text as person, ${TRAVEL_COLUMNS}
         from travel_details t
        where t.season_id = $1 and t.person_id = any ($2::uuid[])`,
      [season, ids],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'travel_details',
    filter: { season_id: season },
    rowCount: rows.length,
  });
  const found = new Map<string, TravelDetails>();
  for (const row of rows) {
    const travel = travelOf(row);
    if (travel !== null) found.set(row.person, travel);
  }
  return found;
}
