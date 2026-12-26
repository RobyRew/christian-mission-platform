/**
 * Arrivals, the second view of People (docs/slices/P1-23.md, section 4; docs/slices/P1-22.md, 3.4 and section 6, item
 * 4): the people accepted for the season in the frame by the day and the hour they come, or leave, with the place, the
 * way they travel, who fetches them and their telephone; first those who have not said how they travel.
 *
 * All of it is read, and who fetches is set, under `applications.read`, the permission the office's travel stands under
 * (docs/slices/P2-04.md, choice 2). The travel itself stays the person's to change (choice 3).
 */
import { TripError } from '@platform/apply/trip/errors';
import {
  type Fetch,
  type FetchCandidate,
  listFetchCandidates,
  readFetcher,
  readSeasonArrivals,
  setFetcher,
} from '@platform/apply/trip/fetch';
import {
  type SeasonTravel,
  type TravelDetails,
  type TravelRowOfSeason,
  travelRowsOf,
} from '@platform/apply/trip/travel';
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { foldText } from '@platform/db/search';
import type { Locale, Translate } from '@platform/i18n';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { UnknownAction } from '../staff/form.ts';
import { transportText } from './words.ts';

/** The two ways of a journey, by the word of the address. */
export type Way = 'arrivals' | 'departures';

/** The parameter that opens the question of who fetches somebody, by their application. */
export const FETCH = 'fetch';
/** The parameter that opens the question of a reminder to everybody without details; Today says it the same way. */
export const REMIND_ALL = 'travel';
/** What the address says after a change: whose driver was set, and for how many. */
export const SET = 'set';

/** The fields of the sheet. */
export const FIELD = {
  application: 'application',
  version: 'version',
  person: 'fetcher',
  words: 'fetcher-name',
  also: 'also',
} as const;

/** The most people one press sets a driver for: a coach. */
const TOGETHER = 60;

/** A day with more people than this is drawn closed, unless it is the next one. */
const LONG_DAY = 12;

/** A note of the journey as long as this stands beside the way they travel, a longer one on a line of its own. */
const SHORT_NOTE = 32;

export interface ArrivalsRead {
  travel: SeasonTravel;
  fetches: ReadonlyMap<string, Fetch>;
  /** Who may be named, read only for the open sheet. */
  candidates: readonly FetchCandidate[] | undefined;
}

/** The travel of `season` with who fetches each, and the list of the sheet when `choosing`. */
export function loadArrivals(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  choosing: boolean,
): Promise<ArrivalsRead> {
  return asStaff(pool, actor, 'applications.read', async (client) => {
    const { travel, fetches } = await readSeasonArrivals(client, season);
    return {
      travel,
      fetches,
      candidates: choosing ? await listFetchCandidates(client, season) : undefined,
    };
  });
}

/** One journey as a row: whose it is, when and where, and who fetches them. */
export interface Journey {
  application: string;
  name: string;
  given: string;
  family: string;
  hour: string | null;
  place: string | null;
  /** The way they travel with what they said of it: "Plane, EX 210". */
  how: string;
  /** What they said of the journey when it is longer than that, then what staff should know. */
  notes: readonly string[];
  phone: string | null;
  meeting: TravelDetails['meeting'];
  /** Who fetches them; undefined for nobody. */
  fetcher: string | undefined;
  version: number;
  /** The person changed their travel after somebody was named to fetch them. */
  changed: boolean;
}

export interface JourneyDay {
  day: string;
  journeys: Journey[];
  /** How many of them wait to be fetched and have nobody. */
  unmet: number;
  open: boolean;
}

/** Whether somebody asks to be fetched and nobody is named. */
export const isUnmet = (journey: Pick<Journey, 'meeting' | 'fetcher'>): boolean =>
  journey.meeting === 'pickup' && journey.fetcher === undefined;

function journeyOf(
  t: Translate,
  row: TravelRowOfSeason,
  travel: TravelDetails,
  way: Way,
  fetch: Fetch | undefined,
): Journey {
  const said = travel.details?.replace(/\s*\n\s*/g, ', ') ?? null;
  const short = said !== null && said.length <= SHORT_NOTE;
  const by = transportText(t, travel.transport);
  return {
    application: row.application,
    name: `${row.givenName} ${row.familyName}`,
    given: row.givenName,
    family: row.familyName,
    hour: way === 'arrivals' ? travel.arrivalTime : travel.departureTime,
    place: way === 'arrivals' ? travel.arrivalPlace : travel.departurePlace,
    how: short ? `${by}, ${said}` : by,
    notes: [short ? null : said, travel.special].filter((note) => note !== null),
    phone: row.phone,
    meeting: travel.meeting,
    fetcher: fetch?.name ?? undefined,
    version: fetch?.version ?? 0,
    changed:
      typeof fetch?.name === 'string' && fetch.setAt !== null && travel.updatedAt > fetch.setAt,
  };
}

/**
 * The journeys of one way by their day, each day by the hour, an hour not given last. A day is open while it is not
 * over and short, or the next one, or holds the row the address is about (`shown`).
 */
export function journeyDays(
  t: Translate,
  read: Pick<ArrivalsRead, 'travel' | 'fetches'>,
  way: Way,
  a: { today: string; shown?: string | undefined },
): JourneyDay[] {
  const days = new Map<string, Journey[]>();
  for (const row of travelRowsOf(read.travel, way)) {
    if (row.travel === null) continue;
    const day = way === 'arrivals' ? row.travel.arrivalOn : row.travel.departureOn;
    const journeys = days.get(day) ?? [];
    journeys.push(journeyOf(t, row, row.travel, way, read.fetches.get(row.application)));
    days.set(day, journeys);
  }
  const next = [...days.keys()].find((day) => day >= a.today);
  return [...days].map(([day, journeys]) => ({
    day,
    journeys,
    unmet: way === 'arrivals' ? journeys.filter(isUnmet).length : 0,
    open:
      day === next ||
      (day > a.today && journeys.length <= LONG_DAY) ||
      journeys.some((journey) => journey.application === a.shown),
  }));
}

/** Whoever has not said how they travel, by name. */
export function withoutDetails(
  travel: SeasonTravel,
): { application: string; name: string; given: string; family: string }[] {
  return travelRowsOf(travel, 'missing').map((row) => ({
    application: row.application,
    name: `${row.givenName} ${row.familyName}`,
    given: row.givenName,
    family: row.familyName,
  }));
}

/** What a press of the sheet had chosen: who, as the list posts them, and whether the others come with them. */
export interface Chosen {
  fetcher: string;
  also: boolean;
}

/** Before a name in words that the list posts as one of its choices; no id begins with it. */
const WORDS = '=';

/** A name in words as a choice of the list. */
export const inWords = (name: string): string => WORDS + name;

/** The name in words a choice of the list holds; undefined for a person or nobody. */
export const wordsOf = (choice: string): string | undefined =>
  choice.startsWith(WORDS) ? choice.slice(WORDS.length) : undefined;

/** Who a post chose: the name typed, else the choice of the list. */
export function chosenOf(form: URLSearchParams): Chosen {
  const typed = (form.get(FIELD.words) ?? '').trim();
  return {
    fetcher: typed === '' ? (form.get(FIELD.person) ?? '') : inWords(typed),
    also: form.has(FIELD.also),
  };
}

/** What the sheet of one arrival is about: the journey, its day, and who comes with it and has nobody yet. */
export interface FetchQuestion {
  day: string;
  journey: Journey;
  chosen: string | null;
  together: Journey[];
}

/** The sheet of `application`, or nothing for one who has given no travel details. */
export function fetchQuestion(
  days: readonly JourneyDay[],
  fetches: ReadonlyMap<string, Fetch>,
  application: string | undefined,
): FetchQuestion | undefined {
  for (const { day, journeys } of days) {
    const journey = journeys.find((each) => each.application === application);
    if (journey === undefined) continue;
    const at = foldText(journey.place ?? '');
    return {
      day,
      journey,
      chosen: fetches.get(journey.application)?.person ?? null,
      together:
        journey.hour === null || at === ''
          ? []
          : journeys
              .filter(
                (each) =>
                  each !== journey &&
                  isUnmet(each) &&
                  each.hour === journey.hour &&
                  foldText(each.place ?? '') === at,
              )
              .slice(0, TOGETHER - 1),
    };
  }
  return undefined;
}

/** An arrival with the version its driver was read at, as a field carries it. */
export const markOf = (journey: Pick<Journey, 'application' | 'version'>): string =>
  `${journey.application}.${String(journey.version)}`;

function readMark(value: string): { application: string; version: number } {
  const [id = '', version = ''] = value.split('.', 2);
  const application = normalId(id);
  if (application === undefined || !/^[0-9]{1,9}$/.test(version)) throw new TripError('not_found');
  return { application, version: Number(version) };
}

/**
 * The post of the sheet: `application` with its version, whoever comes with them (`also`, their marks with a space
 * between), and who fetches them all, a person of the list or a name in words, or nobody. All of them or none: the
 * transaction of the page holds the whole, so one changed meanwhile leaves the others as they were too. They are set
 * in the order of their ids: two presses that name the same people wait for each other and do not block each other.
 */
export async function setFetchers(
  client: Queryable,
  form: URLSearchParams,
): Promise<{ application: string; count: number }> {
  if (form.get('action') !== FETCH) throw new UnknownAction();
  const first = readMark(form.get(FIELD.application) ?? '');
  const others = (form.get(FIELD.also) ?? '')
    .split(' ')
    .filter((mark) => mark !== '')
    .map(readMark)
    .filter(({ application }) => application !== first.application);
  const arrivals = [
    ...new Map([first, ...others].map((each) => [each.application, each])).values(),
  ].sort((one, other) => (one.application < other.application ? -1 : 1));
  if (arrivals.length > TOGETHER) throw new TripError('invalid', ['fetcher']);
  const { fetcher: choice } = chosenOf(form);
  const words = wordsOf(choice);
  const fetcher = readFetcher(words === undefined ? { person: choice } : { words });
  for (const arrival of arrivals) await setFetcher(client, { ...arrival, fetcher });
  return { application: first.application, count: arrivals.length };
}

/** Names as the language lists them: "Ada Example, Ruth Example and Sara Example". */
export function namesText(locale: Locale, names: readonly string[]): string {
  return new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);
}
