/**
 * What a person types for an event, read into values (docs/slices/P2-07.md, choices 1 to 3). Each reader
 * takes the raw texts of a form and gives typed values or throws `EventError('invalid')` with the fields at
 * fault. The limits are those the checks of 0038_events.sql hold; the instants are made by the database from
 * the days, the hours and the zone read here.
 */
import { isRoleKey, type RoleKey } from '@platform/core/access/catalogue';
import { isId } from '@platform/core/access/scopes';
import { charCount, normaliseText } from '@platform/forms/text';

import { EventError } from './errors.ts';

/** The kinds of event (choice 1), in the order a form offers them. */
export const EVENT_KINDS = ['meeting', 'training', 'deadline', 'other'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/** Who an event is for (choice 2), in the order a form offers them. */
export const AUDIENCES = ['public', 'season', 'region', 'team', 'role'] as const;
export type Audience = (typeof AUDIENCES)[number];

export function isEventKind(value: unknown): value is EventKind {
  return typeof value === 'string' && (EVENT_KINDS as readonly string[]).includes(value);
}

export function isAudience(value: unknown): value is Audience {
  return typeof value === 'string' && (AUDIENCES as readonly string[]).includes(value);
}

/** The languages of a text: English is the base and always there. */
export const TEXT_LANGUAGES = ['en', 'ro', 'es'] as const;
export interface Words {
  en: string;
  ro?: string;
  es?: string;
}

/** The longest title and description, in code points, and the longest place. */
export const TITLE_MOST = 120;
export const DESCRIPTION_MOST = 1000;
export const PLACE_MOST = 200;

export interface EventValues {
  kind: EventKind;
  visibility: Audience;
  season: string | null;
  region: string | null;
  team: string | null;
  role: RoleKey | null;
  title: Words;
  description: Words | null;
  place: string | null;
  allDay: boolean;
  /** `YYYY-MM-DD`, days in the event's zone. */
  startsOn: string;
  endsOn: string;
  /** `HH:MM` in the event's zone; null for an all-day event. */
  startTime: string | null;
  endTime: string | null;
  timeZone: string;
}

/**
 * A typed text, normalised as every typed text is: no control character, no markup, one line unless
 * `multiline`; `null` for an empty one, `undefined` for one that does not pass.
 */
function typed(value: unknown, most: number, multiline: boolean): string | null | undefined {
  const normalised = normaliseText(typeof value === 'string' ? value : '', multiline);
  if ('error' in normalised) return undefined;
  const { text } = normalised;
  if (text === '') return null;
  return charCount(text) > most ? undefined : text;
}

/**
 * A text in the three languages from the fields `<name>.en`, `.ro`, `.es`: `null` when all three are empty;
 * `undefined` when one does not pass, or when a translation is given without the English.
 */
function words(
  read: (field: string) => unknown,
  name: string,
  most: number,
  multiline: boolean,
): Words | null | undefined {
  const en = typed(read(`${name}.en`), most, multiline);
  const ro = typed(read(`${name}.ro`), most, multiline);
  const es = typed(read(`${name}.es`), most, multiline);
  if (en === undefined || ro === undefined || es === undefined) return undefined;
  if (en === null) return ro === null && es === null ? null : undefined;
  return { en, ...(ro === null ? {} : { ro }), ...(es === null ? {} : { es }) };
}

const DAY = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const TIME = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;

/** A calendar day `YYYY-MM-DD` of the years 1900 to 9999 that exists; `undefined` for anything else. */
export function readDay(value: unknown): string | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  const match = DAY.exec(text);
  if (match === null) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 1900) return undefined;
  const at = new Date(Date.UTC(year, month - 1, day));
  return at.getUTCFullYear() === year && at.getUTCMonth() === month - 1 && at.getUTCDate() === day
    ? text
    : undefined;
}

/** An hour `HH:MM` of the 24-hour clock; `null` for an empty field, `undefined` for anything else. */
export function readTime(value: unknown): string | null | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') return null;
  return TIME.test(text) ? text : undefined;
}

/** A zone `Intl` knows, such as `Europe/Bucharest`; `undefined` for anything else. */
export function readTimeZone(value: unknown): string | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '' || text.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(text)) return undefined;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: text }).resolvedOptions().timeZone === ''
      ? undefined
      : text;
  } catch {
    return undefined;
  }
}

/** An id in a field, `null` for an empty one, `undefined` for anything else. */
function optionalId(value: unknown): string | null | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') return null;
  return isId(text) ? text.toLowerCase() : undefined;
}

/** The fields of an event's form, by their names. */
export type EventForm = (field: string) => unknown;

/**
 * An event's fields (choices 1 to 3). The audience keeps only the place it names: a region for a public or
 * regional event, a team for a team's, a role for a role's. A team's event takes the team's season, which
 * `teamSeason` gives for a team the reader may aim at; a season's and a team's event need one.
 */
export function readEvent(
  read: EventForm,
  teamSeason: (team: string) => string | undefined,
): EventValues {
  const faults: string[] = [];
  const fault = (field: string): void => {
    if (!faults.includes(field)) faults.push(field);
  };

  const kind = read('kind');
  if (!isEventKind(kind)) fault('kind');
  const visibility = read('visibility');
  if (!isAudience(visibility)) fault('visibility');

  let season = optionalId(read('season'));
  if (season === undefined) fault('season');
  const region = optionalId(read('region'));
  if (region === undefined) fault('region');
  const team = optionalId(read('team'));
  if (team === undefined) fault('team');
  const roleText = typeof read('role') === 'string' ? String(read('role')).trim() : '';
  const role = roleText === '' ? null : isRoleKey(roleText) ? roleText : undefined;
  if (role === undefined) fault('role');

  if (visibility === 'region' && region === null) fault('region');
  if (visibility === 'role' && role === null) fault('role');
  if (visibility === 'team') {
    const of = team === null || team === undefined ? undefined : teamSeason(team);
    if (of === undefined) fault('team');
    else season = of;
  }
  if (visibility === 'season' && season === null) fault('season');

  const title = words(read, 'title', TITLE_MOST, false);
  if (title === null || title === undefined) fault('title');
  const description = words(read, 'description', DESCRIPTION_MOST, true);
  if (description === undefined) fault('description');
  const place = typed(read('place'), PLACE_MOST, false);
  if (place === undefined) fault('place');

  const allDay = read('allDay') === 'yes';
  const startsOn = readDay(read('startsOn'));
  if (startsOn === undefined) fault('startsOn');
  const endsText = typeof read('endsOn') === 'string' ? String(read('endsOn')).trim() : '';
  const endsOn = endsText === '' ? startsOn : readDay(endsText);
  if (endsOn === undefined) fault('endsOn');
  if (startsOn !== undefined && endsOn !== undefined && endsOn < startsOn) fault('endsOn');
  let startTime = readTime(read('startTime'));
  let endTime = readTime(read('endTime'));
  if (startTime === undefined) fault('startTime');
  if (endTime === undefined) fault('endTime');
  if (allDay) {
    startTime = null;
    endTime = null;
  } else if (startTime === null) {
    fault('startTime');
  }
  const timeZone = readTimeZone(read('timeZone'));
  if (timeZone === undefined) fault('timeZone');

  if (
    faults.length > 0 ||
    !isEventKind(kind) ||
    !isAudience(visibility) ||
    season === undefined ||
    region === undefined ||
    team === undefined ||
    role === undefined ||
    title === null ||
    title === undefined ||
    description === undefined ||
    place === undefined ||
    startsOn === undefined ||
    endsOn === undefined ||
    startTime === undefined ||
    endTime === undefined ||
    timeZone === undefined
  ) {
    throw new EventError('invalid', faults);
  }

  return {
    kind,
    visibility,
    season,
    region: visibility === 'public' || visibility === 'region' ? region : null,
    team: visibility === 'team' ? team : null,
    role: visibility === 'role' ? role : null,
    title,
    description,
    place,
    allDay,
    startsOn,
    endsOn,
    startTime,
    // A timed event with no end hour ends at its start hour on its last day.
    endTime: allDay ? null : (endTime ?? startTime),
    timeZone,
  };
}

/** A version the form carries (`expected`); `invalid` on `expected` for a text that is none. */
export function readVersion(value: unknown): number {
  const text = typeof value === 'string' ? value : '';
  if (!/^[1-9][0-9]{0,9}$/.test(text) || Number(text) > 2_147_483_647) {
    throw new EventError('invalid', ['expected']);
  }
  return Number(text);
}

/** The id of an event in a form or an address; `not_found` for a text that is no id. */
export function readEventId(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!isId(text)) throw new EventError('not_found');
  return text.toLowerCase();
}
