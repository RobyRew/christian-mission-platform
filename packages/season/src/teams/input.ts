/**
 * What a person types for a location, a team or a placement, read into values (docs/slices/P2-03.md). Each
 * reader takes the raw texts of a form and gives typed values or throws `TeamError('invalid')` with the
 * fields at fault. The limits are those the checks of 0033_teams.sql hold.
 */
import { isId } from '@platform/core/access/scopes';
import { charCount, normaliseText } from '@platform/forms/text';

import { TeamError } from './errors.ts';

/** The functions of a member (TEA-02), in the order a roster lists them. */
export const FUNCTIONS = ['leader', 'assistant_leader', 'teacher', 'helper', 'other'] as const;

export type TeamFunction = (typeof FUNCTIONS)[number];

export function isTeamFunction(value: unknown): value is TeamFunction {
  return typeof value === 'string' && (FUNCTIONS as readonly string[]).includes(value);
}

/** The experience levels staff set on a person (TEA-02; A-19: their meaning is the organisation's). */
export const LEVELS = [1, 2, 3] as const;

export type Level = (typeof LEVELS)[number];

/** A range of whole years of the children of a team. */
export interface AgeGroup {
  from: number;
  to: number;
}

/** The most age groups a team has, and the oldest age one names. */
export const AGE_GROUPS_MOST = 8;
export const AGE_OLDEST = 18;

/**
 * A typed text, normalised as every typed text is (`normaliseText` of the forms: no control character, no
 * markup; one line unless `multiline`), of up to `most` code points; `null` for an empty one that is not
 * `required`, `undefined` for one that does not pass.
 */
function typed(
  value: unknown,
  options: { most: number; required: boolean; multiline: boolean },
): string | null | undefined {
  const normalised = normaliseText(typeof value === 'string' ? value : '', options.multiline);
  if ('error' in normalised) return undefined;
  const { text } = normalised;
  if (text === '') return options.required ? undefined : null;
  return charCount(text) > options.most ? undefined : text;
}

/** A text of one line. */
function line(
  value: unknown,
  options: { most: number; required: boolean },
): string | null | undefined {
  return typed(value, { ...options, multiline: false });
}

/** A text that may hold line breaks; `null` when empty. */
function block(value: unknown, most: number): string | null | undefined {
  return typed(value, { most, required: false, multiline: true });
}

/** Throws `invalid` with the fields whose value is `undefined`. */
function refuseMissing(values: Record<string, unknown>): void {
  const fields = Object.entries(values)
    .filter(([, value]) => value === undefined)
    .map(([name]) => name);
  if (fields.length > 0) throw new TeamError('invalid', fields);
}

export interface LocationValues {
  name: string;
  place: string | null;
  note: string | null;
}

/** A location's fields: a name of 1 to 120, a place of up to 200, a note of up to 1,000 code points. */
export function readLocation(form: {
  name?: unknown;
  place?: unknown;
  note?: unknown;
}): LocationValues {
  const name = line(form.name, { most: 120, required: true });
  const place = line(form.place, { most: 200, required: false });
  const note = block(form.note, 1000);
  refuseMissing({ name, place, note });
  return { name: name ?? '', place: place ?? null, note: note ?? null };
}

/**
 * Age groups typed as ranges apart by commas, `4-6, 7-10, 11-14`, a single age standing for itself: whole
 * years from 0 to 18, the first not after the second, at most eight. `undefined` for anything else.
 */
export function readAgeGroups(value: unknown): AgeGroup[] | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') return [];
  const groups: AgeGroup[] = [];
  for (const part of text.split(',')) {
    const match = /^\s*(\d{1,2})\s*(?:[-–]\s*(\d{1,2})\s*)?$/u.exec(part);
    if (match === null) return undefined;
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : Number(match[2]);
    if (from > to || to > AGE_OLDEST) return undefined;
    groups.push({ from, to });
  }
  return groups.length > AGE_GROUPS_MOST ? undefined : groups;
}

/** Age groups as they are typed back into the form. */
export function ageGroupsText(groups: readonly AgeGroup[]): string {
  return groups
    .map((group) =>
      group.from === group.to ? String(group.from) : `${String(group.from)}-${String(group.to)}`,
    )
    .join(', ');
}

export interface TeamValues {
  location: string;
  name: string;
  expectedChildren: number | null;
  ageGroups: AgeGroup[];
  albumUrl: string | null;
  /** How many places it has; null when nobody said so. */
  places: number | null;
}

/** The most places a team can be given. */
export const MOST_PLACES = 99;

/** The number of places typed in a field: 1 to 99; `null` for an empty one, `undefined` for anything else. */
function readPlaces(value: unknown): number | null | undefined {
  const number = count(value);
  if (number === null || number === undefined) return number;
  return number >= 1 && number <= MOST_PLACES ? number : undefined;
}

/** A whole number of 0 to 9,999 typed in a field; `null` for an empty one, `undefined` for anything else. */
function count(value: unknown): number | null | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') return null;
  return /^\d{1,4}$/u.test(text) ? Number(text) : undefined;
}

/** An `https://` address of at most 500 characters with no space; `null` for an empty field. */
function album(value: unknown): string | null | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '') return null;
  if (text.length > 500 || !/^https:\/\/[^\s<>"]+$/u.test(text)) return undefined;
  try {
    return new URL(text).protocol === 'https:' ? text : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A team's fields: its location by id, a name of 1 to 120 code points (the location's name when left
 * empty), the children expected, the age groups, the album's address and the number of places.
 */
export function readTeam(
  form: {
    location?: unknown;
    name?: unknown;
    expectedChildren?: unknown;
    ageGroups?: unknown;
    albumUrl?: unknown;
    places?: unknown;
  },
  locationName?: (id: string) => string | undefined,
): TeamValues {
  const location =
    typeof form.location === 'string' && isId(form.location) ? form.location : undefined;
  const typed = line(form.name, { most: 120, required: false });
  const fallback = location === undefined ? undefined : locationName?.(location);
  const name = typed === null ? fallback : typed;
  const expectedChildren = count(form.expectedChildren);
  const ageGroups = readAgeGroups(form.ageGroups);
  const albumUrl = album(form.albumUrl);
  const places = readPlaces(form.places);
  refuseMissing({ location, name, expectedChildren, ageGroups, albumUrl, places });
  return {
    location: location ?? '',
    name: name ?? '',
    expectedChildren: expectedChildren ?? null,
    ageGroups: ageGroups ?? [],
    albumUrl: albumUrl ?? null,
    places: places ?? null,
  };
}

/** An id from a form, or `invalid` naming its field. */
export function readId(value: unknown, field: string): string {
  if (typeof value === 'string' && isId(value.toLowerCase())) return value.toLowerCase();
  throw new TeamError('invalid', [field]);
}

/** A function from a form, or `invalid` on `function`. */
export function readFunction(value: unknown): TeamFunction {
  if (isTeamFunction(value)) return value;
  throw new TeamError('invalid', ['function']);
}

/** A level from a form, `null` for none, or `invalid` on `level`. */
export function readLevel(value: unknown): Level | null {
  if (value === '' || value === 'none') return null;
  const level = LEVELS.find((each) => String(each) === value);
  if (level === undefined) throw new TeamError('invalid', ['level']);
  return level;
}

/** A version a form posts back, or `invalid` on `expected`. */
export function readVersion(value: unknown): number {
  if (typeof value === 'string' && /^[1-9]\d{0,8}$/u.test(value)) return Number(value);
  throw new TeamError('invalid', ['expected']);
}
