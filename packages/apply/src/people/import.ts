/**
 * The historical import (docs/slices/P2-01.md, choice 4; APL-21, D-21, A-12): the rows of one sheet of a
 * participants' list read as people, then written into one season as people without an account and their
 * participations.
 *
 * `participantsOf` reads the sheet: the first row that names a given name and a family name (or a full name) is
 * the header, each column found by its words in English, Romanian or Spanish (`HEADERS`). A value that cannot
 * be used is left out and named by its line and field, never by its value. `importParticipants` then writes,
 * in a context made for `system.manage`: a row's person is the one with its address, else the one with its
 * names and birth date, else a new imported person, with the address unverified; the participation is added
 * once per season; a church not in the list is added to it.
 *
 * Nothing here logs: the caller prints the counts and the findings it gives back.
 */
import { normalId } from '@platform/core/access/scopes';
import { recordChange } from '@platform/db/records';
import { countryNames, LOCALES } from '@platform/i18n';

import type { Client } from '../application.ts';
import { LIMITS } from '../core.ts';
import { isE164, toE164 } from '../phone.ts';
import { knownOrAdded } from './churches.ts';
import { lineText, PeopleError } from './errors.ts';

/** The fields a row of a list may give. */
export const IMPORT_FIELDS = [
  'givenName',
  'familyName',
  'fullName',
  'familyFirst',
  'email',
  'phone',
  'birthDate',
  'country',
  'city',
  'church',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

/**
 * The words of a header for each field, folded (lower case, no accents, one space between words). A full name
 * is given name first; `familyFirst` is a full name written family name first, as Romanian lists write
 * "Nume și prenume".
 */
export const HEADERS: Readonly<Record<ImportField, readonly string[]>> = {
  givenName: ['given name', 'first name', 'forename', 'prenume', 'nombre', 'nombres'],
  familyName: [
    'family name',
    'last name',
    'surname',
    'nume',
    'nume de familie',
    'apellido',
    'apellidos',
  ],
  fullName: ['name', 'full name', 'nume complet', 'nombre completo', 'nombre y apellidos'],
  familyFirst: ['nume si prenume', 'nume prenume', 'numele si prenumele'],
  email: [
    'email',
    'e mail',
    'mail',
    'email address',
    'adresa de email',
    'adresa email',
    'correo',
    'correo electronico',
  ],
  phone: [
    'phone',
    'telephone',
    'mobile',
    'phone number',
    'telefon',
    'nr telefon',
    'numar de telefon',
    'telefono',
    'movil',
  ],
  birthDate: [
    'birth date',
    'date of birth',
    'birthday',
    'data nasterii',
    'data de nastere',
    'fecha de nacimiento',
  ],
  country: ['country', 'tara', 'pais'],
  city: ['city', 'town', 'oras', 'localitate', 'localitatea', 'ciudad', 'localidad'],
  church: ['church', 'biserica', 'iglesia'],
};

/** A participant as a row gives them, each value checked. */
export interface Participant {
  /** The row's number in the sheet, from 1. */
  line: number;
  givenName: string;
  familyName: string;
  email?: string;
  phone?: string;
  /** `YYYY-MM-DD`. */
  birthDate?: string;
  /** ISO 3166-1 alpha-2. */
  country?: string;
  city?: string;
  church?: string;
}

/** A value that was left out, or a row that was, by its line and field. */
export interface Finding {
  line: number;
  field: 'names' | 'email' | 'phone' | 'birthDate' | 'country' | 'city' | 'church' | 'ambiguous';
}

export interface ReadParticipants {
  participants: Participant[];
  findings: Finding[];
  /** The fields the header names, in the order of its columns. */
  columns: ImportField[];
}

/** A header's words as they are compared. */
export function foldHeader(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function fieldOfHeader(text: string): ImportField | undefined {
  const folded = foldHeader(text);
  if (folded === '') return undefined;
  return IMPORT_FIELDS.find((field) => HEADERS[field].includes(folded));
}

/** The address of a cell, lower case, when it is one the database takes. */
export function emailOf(text: string): string | undefined {
  const value = text.trim().toLowerCase();
  if (value.length < 3 || value.length > 254) return undefined;
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(value)
    ? value
    : undefined;
}

/** A day as `YYYY-MM-DD` when it is one between 1900 and today. */
function dayText(year: number, month: number, day: number): string | undefined {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    year < 1900 ||
    date.getTime() > Date.now()
  ) {
    return undefined;
  }
  return date.toISOString().slice(0, 10);
}

/**
 * A birth date written as `YYYY-MM-DD`, `DD.MM.YYYY`, `DD/MM/YYYY`, `DD-MM-YYYY`, or a spreadsheet's count of
 * days from 30 December 1899.
 */
export function birthDateOf(text: string): string | undefined {
  const value = text.trim();
  let found = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  if (found !== null) return dayText(Number(found[1]), Number(found[2]), Number(found[3]));
  found = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(value);
  if (found !== null) return dayText(Number(found[3]), Number(found[2]), Number(found[1]));
  if (/^\d{4,5}(\.0+)?$/.test(value)) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.trunc(Number(value)) * 86_400_000);
    return dayText(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }
  return undefined;
}

let countryIndex: Map<string, string> | undefined;

/** A country by its two letters or its name in English, Romanian or Spanish. */
export function countryOf(text: string): string | undefined {
  const value = text.trim();
  if (/^[A-Za-z]{2}$/.test(value)) {
    const code = value.toUpperCase();
    return countryNames('en').some((country) => country.code === code) ? code : undefined;
  }
  if (countryIndex === undefined) {
    countryIndex = new Map();
    for (const locale of LOCALES) {
      for (const country of countryNames(locale)) {
        countryIndex.set(foldHeader(country.name), country.code);
      }
    }
  }
  return countryIndex.get(foldHeader(value));
}

/** The language a person of a country most likely reads. */
export function localeOfCountry(country: string | undefined): 'en' | 'ro' | 'es' {
  if (country === 'RO' || country === 'MD') return 'ro';
  const spanish = [
    'ES',
    'MX',
    'AR',
    'CO',
    'CL',
    'PE',
    'VE',
    'EC',
    'GT',
    'CU',
    'BO',
    'DO',
    'HN',
    'PY',
  ];
  if ([...spanish, 'SV', 'NI', 'CR', 'PA', 'UY'].includes(country ?? '')) return 'es';
  return 'en';
}

/** A text of a cell as a field takes it, or undefined when it cannot. */
function line(text: string, least: number, most: number): string | undefined {
  try {
    return lineText('value', text, least, most);
  } catch {
    return undefined;
  }
}

/** The participants of a sheet's rows. */
export function participantsOf(rows: readonly (readonly string[])[]): ReadParticipants {
  const headerAt = rows.findIndex((row) => {
    const fields = row.map(fieldOfHeader);
    return (
      (fields.includes('givenName') && fields.includes('familyName')) ||
      fields.includes('fullName') ||
      fields.includes('familyFirst')
    );
  });
  if (headerAt < 0) return { participants: [], findings: [], columns: [] };
  const header = rows[headerAt] ?? [];
  const columns = header.map(fieldOfHeader);
  const named = columns.filter((field): field is ImportField => field !== undefined);

  const participants: Participant[] = [];
  const findings: Finding[] = [];
  for (let index = headerAt + 1; index < rows.length; index += 1) {
    const row = rows[index] ?? [];
    if (row.every((cell) => cell.trim() === '')) continue;
    const lineNumber = index + 1;
    const cell = (field: ImportField): string => {
      const at = columns.indexOf(field);
      return at < 0 ? '' : (row[at] ?? '');
    };

    let given = line(cell('givenName'), 1, LIMITS.givenName);
    let family = line(cell('familyName'), 1, LIMITS.familyName);
    const full = line(cell('fullName') || cell('familyFirst'), 1, 201);
    if ((given === undefined || family === undefined) && full !== undefined) {
      const words = full.split(' ');
      if (words.length >= 2) {
        if (cell('familyFirst') !== '') {
          family = line(words[0] ?? '', 1, LIMITS.familyName);
          given = line(words.slice(1).join(' '), 1, LIMITS.givenName);
        } else {
          given = line(words.slice(0, -1).join(' '), 1, LIMITS.givenName);
          family = line(words.at(-1) ?? '', 1, LIMITS.familyName);
        }
      }
    }
    if (given === undefined || family === undefined) {
      findings.push({ line: lineNumber, field: 'names' });
      continue;
    }
    const participant: Participant = { line: lineNumber, givenName: given, familyName: family };

    const country = cell('country') === '' ? undefined : countryOf(cell('country'));
    if (cell('country') !== '' && country === undefined)
      findings.push({ line: lineNumber, field: 'country' });
    if (country !== undefined) participant.country = country;

    const typed: [Finding['field'], string, (text: string) => string | undefined][] = [
      ['email', cell('email'), emailOf],
      [
        'phone',
        cell('phone'),
        (text) => (isE164(text.trim()) ? text.trim() : toE164(country ?? '', text)),
      ],
      ['birthDate', cell('birthDate'), birthDateOf],
      ['city', cell('city'), (text) => line(text, 1, LIMITS.city)],
      ['church', cell('church'), (text) => line(text, 2, LIMITS.church)],
    ];
    for (const [field, text, read] of typed) {
      if (text.trim() === '') continue;
      const value = read(text);
      if (value === undefined) {
        findings.push({ line: lineNumber, field });
        continue;
      }
      if (field === 'email') participant.email = value;
      else if (field === 'phone') participant.phone = value;
      else if (field === 'birthDate') participant.birthDate = value;
      else if (field === 'city') participant.city = value;
      else if (field === 'church') participant.church = value;
    }
    participants.push(participant);
  }
  return { participants, findings, columns: named };
}

// ---------------------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------------------

export interface ImportCounts {
  /** People made. */
  created: number;
  /** Rows that found a person already known. */
  matched: number;
  /** Participations added. */
  participations: number;
  /** Rows whose person had a participation in the season already. */
  already: number;
  /** Churches added to the list. */
  churches: number;
}

export interface ImportResult extends ImportCounts {
  findings: Finding[];
}

/** The id of a season by its slug, or `not_found`. */
export async function seasonBySlug(client: Client, slug: string): Promise<string> {
  const { rows } = await client.query(`select id::text as id from season where slug = $1`, [slug]);
  const [row] = rows as { id: string }[];
  if (row === undefined) throw new PeopleError('not_found');
  return row.id;
}

/**
 * The people a participant may be: those with its address, else those with its names and birth date. One is
 * the person; several are too many to choose from (`ambiguous`); none makes one.
 */
async function peopleOf(client: Client, participant: Participant): Promise<string[]> {
  if (participant.email !== undefined) {
    const { rows } = await client.query(
      `select p.id::text as id from person p
         join person_contact c on c.person_id = p.id
        where c.email = $1 and p.merged_into is null`,
      [participant.email],
    );
    if (rows.length > 0) return (rows as { id: string }[]).map((row) => row.id);
  }
  if (participant.birthDate !== undefined) {
    const { rows } = await client.query(
      `select id::text as id from person
        where merged_into is null and birth_date = $1
          and fold_text(given_name) = fold_text($2) and fold_text(family_name) = fold_text($3)`,
      [participant.birthDate, participant.givenName, participant.familyName],
    );
    return (rows as { id: string }[]).map((row) => row.id);
  }
  return [];
}

/**
 * Writes `participants` into the season `season` (an id), in a context made for `system.manage`. Gives the
 * counts and the findings of rows left out.
 */
export async function importParticipants(
  client: Client,
  a: { season: string; participants: readonly Participant[] },
): Promise<ImportResult> {
  const season = normalId(a.season);
  if (season === undefined) throw new PeopleError('not_found');
  const result: ImportResult = {
    created: 0,
    matched: 0,
    participations: 0,
    already: 0,
    churches: 0,
    findings: [],
  };

  for (const participant of a.participants) {
    const found = await peopleOf(client, participant);
    if (found.length > 1) {
      result.findings.push({ line: participant.line, field: 'ambiguous' });
      continue;
    }
    let person = found[0];
    if (person === undefined) {
      const { rows } = await client.query(
        `insert into person (given_name, family_name, birth_date, country, region_id, city, locale, source)
         values ($1, $2, $3::date, $4, (select region_id from country_region where country = $4), $5, $6,
                 'imported')
         returning id::text as id`,
        [
          participant.givenName,
          participant.familyName,
          participant.birthDate ?? null,
          participant.country ?? null,
          participant.city ?? null,
          localeOfCountry(participant.country),
        ],
      );
      const [made] = rows as { id: string }[];
      if (made === undefined) throw new PeopleError('not_found');
      person = made.id;
      if (participant.email !== undefined) {
        await client.query(
          `insert into person_contact (person_id, email, phone) values ($1, $2, $3)`,
          [person, participant.email, participant.phone ?? null],
        );
      }
      result.created += 1;
    } else {
      result.matched += 1;
    }

    if (participant.church !== undefined) {
      const church = await knownOrAdded(client, participant.church);
      if (church.added) result.churches += 1;
    }
    const added = await client.query(
      `insert into participation (person_id, season_id, church) values ($1, $2, $3)
       on conflict (person_id, season_id) do nothing`,
      [person, season, participant.church ?? null],
    );
    if (added.rowCount === 1) result.participations += 1;
    else result.already += 1;
  }
  // One record of the run, by the season it wrote into: never a name or an address of the list.
  await recordChange(client, { action: 'person.import', entity: 'season', entityId: season });
  return result;
}
