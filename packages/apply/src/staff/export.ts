/**
 * The rows and the columns of an export (docs/slices/P1-13.md, decisions 21 to 23): the applications of a
 * view, over all its pages, or the ticked ones among them, as the typed cells `@platform/sheet` writes.
 *
 * Every function runs inside its caller's `withContext`, in a context made for `exports.people`. Row
 * security gives the rows that context reaches, and the query names the same reach: a person's own policy
 * would otherwise add their own draft. No statement here names a table of class C3, and no column says that
 * a value of one exists: a file on a laptop is outside every control those values have.
 *
 * What is read is what the file holds: of an application's answers only those of the columns asked for leave
 * the database. The export is recorded by its filter, its format and its columns before the rows are given,
 * so that a record that cannot be written gives none.
 */
import { isId } from '@platform/core/access/scopes';
import { type AccessFilter, recordAccess } from '@platform/db/records';
import { isCalendarDate, QUESTION_KEY, type Question, textIn } from '@platform/forms/definition';
import { formatAnswer } from '@platform/forms/format';
import { getDefinition, listVersions } from '@platform/forms/store';
import type { Answer } from '@platform/forms/validate';
import { countryNames, type Locale, type MessageKey, MESSAGES, translate } from '@platform/i18n';
import type { Cell, SheetColumn } from '@platform/sheet/sheet';

import { ADULT_AGE } from '../age.ts';
import { type Client, seasonText } from '../application.ts';
import { OTHER } from '../options.ts';
import { StaffError } from './errors.ts';
import {
  APPLICATIONS,
  BELOW_AGE,
  Bindings,
  conditionsOf,
  CONSENT_MISSING,
  orderOf,
} from './list.ts';
import { type Flag, FLAGS, recordedView, type Status, type View } from './view.ts';

/** The most applications of one file (decision 22). */
export const EXPORT_ROWS = 5000;
/** The most columns of one file (decision 21). */
export const EXPORT_COLUMNS_MOST = 75;
/** The most ticked applications (decision 10). */
export const EXPORT_IDS = 50;
/** The most bytes of text in the cells of one file, 20 MiB (decision 22). */
const TEXT_BYTES = 20 * 1024 * 1024;

// ---------------------------------------------------------------------------------------------------------
// The columns
// ---------------------------------------------------------------------------------------------------------

/**
 * The columns of every export, in the order a page offers them: those of the table, then the rest of what an
 * application holds in class C2. The questions of a season come after them, each under its own key.
 */
export const EXPORT_COLUMNS = [
  { key: 'name', type: 'text' },
  { key: 'given_name', type: 'text' },
  { key: 'family_name', type: 'text' },
  { key: 'status', type: 'text' },
  { key: 'season', type: 'text' },
  { key: 'region', type: 'text' },
  { key: 'country', type: 'text' },
  { key: 'city', type: 'text' },
  { key: 'postal_address', type: 'text' },
  { key: 'church', type: 'text' },
  { key: 'age', type: 'number' },
  { key: 'birth_date', type: 'date' },
  { key: 'flags', type: 'text' },
  { key: 'submitted', type: 'date' },
  { key: 'changed', type: 'date' },
  { key: 'languages', type: 'text' },
  { key: 'tshirt', type: 'text' },
  { key: 'email', type: 'text' },
  { key: 'phone', type: 'text' },
  { key: 'service', type: 'text' },
  { key: 'experience', type: 'text' },
  { key: 'earlier_trips', type: 'text' },
  { key: 'help_during', type: 'text' },
  { key: 'help_before', type: 'text' },
  { key: 'serve_with', type: 'text' },
  { key: 'preferred_location', type: 'text' },
  { key: 'emergency_name', type: 'text' },
  { key: 'emergency_relationship', type: 'text' },
  { key: 'emergency_phone', type: 'text' },
  { key: 'dependents', type: 'number' },
  { key: 'dependents_list', type: 'text' },
  { key: 'photo_consent', type: 'text' },
  { key: 'newsletter_consent', type: 'text' },
  { key: 'guardian_consent', type: 'text' },
] as const satisfies readonly { key: string; type: 'text' | 'number' | 'date' }[];

type FixedKey = (typeof EXPORT_COLUMNS)[number]['key'];

/** A column of every export, or a season's question by its key (`QUESTION_KEY`). */
export type ExportKey = FixedKey | `q${string}`;

type Words = Readonly<Record<Locale, string>>;

/**
 * The headers: a key of the messages where the form's own label reads as well over a column of other people's
 * answers, else words of this file. The form speaks to the applicant ("Your church"), a header does not.
 */
const HEADERS: Readonly<Record<FixedKey, MessageKey | Words>> = {
  name: { en: 'Name', ro: 'Nume', es: 'Nombre y apellidos' },
  given_name: 'apply.field.givenName.label',
  family_name: 'apply.field.familyName.label',
  status: { en: 'Status', ro: 'Stare', es: 'Estado' },
  season: { en: 'Season', ro: 'Sezon', es: 'Temporada' },
  region: { en: 'Region', ro: 'Regiune', es: 'Región' },
  country: 'apply.field.country.label',
  city: 'apply.field.city.label',
  postal_address: 'apply.field.postalAddress.label',
  church: { en: 'Church', ro: 'Biserică', es: 'Iglesia' },
  age: {
    en: 'Age on the first day',
    ro: 'Vârsta în prima zi',
    es: 'Edad el primer día',
  },
  birth_date: 'apply.field.birthDate.label',
  flags: { en: 'Flags', ro: 'Semnalări', es: 'Avisos' },
  submitted: { en: 'Sent on', ro: 'Trimisă la', es: 'Enviada el' },
  changed: { en: 'Last changed on', ro: 'Ultima modificare', es: 'Último cambio' },
  languages: { en: 'Languages', ro: 'Limbi', es: 'Idiomas' },
  tshirt: { en: 'T-shirt', ro: 'Tricou', es: 'Camiseta' },
  email: 'apply.field.email.label',
  phone: 'apply.field.phone.label',
  service: {
    en: 'Service in church or in the community',
    ro: 'Slujirea în biserică sau în comunitate',
    es: 'Servicio en la iglesia o en la comunidad',
  },
  experience: {
    en: 'Experience with children',
    ro: 'Experiența în lucrul cu copii',
    es: 'Experiencia con niños',
  },
  earlier_trips: 'apply.field.earlierTrips.label',
  help_during: {
    en: 'Help during the mission',
    ro: 'Ajutor în timpul misiunii',
    es: 'Ayuda durante la misión',
  },
  help_before: {
    en: 'Help before the mission',
    ro: 'Ajutor înainte de misiune',
    es: 'Ayuda antes de la misión',
  },
  serve_with: { en: 'Serve with', ro: 'Slujire împreună cu', es: 'Servir con' },
  preferred_location: 'apply.field.preferredLocation.label',
  emergency_name: 'apply.field.emergency.name.label',
  emergency_relationship: {
    en: "Emergency contact's relationship",
    ro: 'Relația cu persoana de contact în caz de urgență',
    es: 'Relación del contacto de emergencia',
  },
  emergency_phone: 'apply.field.emergency.phone.label',
  dependents: { en: 'Dependents', ro: 'Copii însoțitori', es: 'Niños acompañantes' },
  dependents_list: {
    en: 'Ages and T-shirt sizes of dependents',
    ro: 'Vârsta și mărimea copiilor însoțitori',
    es: 'Edad y talla de los niños acompañantes',
  },
  photo_consent: {
    en: 'Consent to photographs',
    ro: 'Acord pentru fotografii',
    es: 'Consentimiento para fotografías',
  },
  newsletter_consent: {
    en: 'Consent to news by email',
    ro: 'Acord pentru noutăți prin email',
    es: 'Consentimiento para novedades por correo',
  },
  guardian_consent: {
    en: "Guardian's consent (minors)",
    ro: 'Acordul tutorelui (minori)',
    es: 'Consentimiento del tutor (menores)',
  },
};

const FLAG_WORDS: Readonly<Record<Flag, Words>> = {
  minor: { en: 'Minor', ro: 'Minor', es: 'Menor' },
  below_age: {
    en: 'Below the stated age',
    ro: 'Sub vârsta anunțată',
    es: 'Por debajo de la edad indicada',
  },
  consent_missing: {
    en: "Guardian's consent missing",
    ro: 'Lipsește acordul tutorelui',
    es: 'Falta el consentimiento del tutor',
  },
  returning: { en: 'Returning', ro: 'A mai participat', es: 'Ya ha participado' },
  dependents: { en: 'With dependents', ro: 'Cu copii', es: 'Con niños' },
};

const NO_REGION_WORDS: Words = { en: 'No region', ro: 'Fără regiune', es: 'Sin región' };

const CONSENT_WORDS: Readonly<Record<'given' | 'missing' | 'alone', Words>> = {
  given: { en: 'Given', ro: 'Dat', es: 'Dado' },
  missing: { en: 'Missing', ro: 'Lipsește', es: 'Falta' },
  /** A minor's own yes to photographs, without the guardian's. */
  alone: {
    en: "Yes, without the guardian's consent",
    ro: 'Da, fără acordul tutorelui',
    es: 'Sí, sin el consentimiento del tutor',
  },
};

/** The widths of the columns whose header says little of what stands under it. */
const WIDTHS: Readonly<Partial<Record<FixedKey, number>>> = {
  name: 28,
  given_name: 18,
  family_name: 18,
  season: 24,
  church: 28,
  flags: 28,
  email: 30,
  service: 40,
  experience: 40,
  earlier_trips: 40,
};

/** A column an export can have: its key, the type of its cells and its header in a language. */
export interface ExportColumn extends SheetColumn {
  key: ExportKey;
  type: 'text' | 'number' | 'date';
}

function isFixedKey(key: string): key is FixedKey {
  return EXPORT_COLUMNS.some((column) => column.key === key);
}

/** The questions of each published version, by the version's id, then by the question's key. */
type Questions = ReadonlyMap<string, ReadonlyMap<string, Question>>;

/**
 * The questions of the season's published versions, the latest version first, without those marked
 * sensitive. A question marked so in any version is left out of all of them: its author has said what it is
 * about. Class C1.
 */
async function questionsOfSeason(client: Client, season: string): Promise<Questions> {
  const versions = new Map<string, ReadonlyMap<string, Question>>();
  const sensitive = new Set<string>();
  for (const { id, status } of await listVersions(client, season, 'application')) {
    if (status !== 'published') continue;
    const questions = (await getDefinition(client, id))?.definition.questions ?? [];
    versions.set(id, new Map(questions.map((question) => [question.key, question])));
    for (const question of questions) if (question.class === 'C3') sensitive.add(question.key);
  }
  return new Map(
    [...versions].map(([id, questions]) => [
      id,
      new Map([...questions].filter(([key]) => !sensitive.has(key))),
    ]),
  );
}

/** The type of the cells of a question: a rating is the number given, a choice the words of its options. */
function typeOf(question: Question): ExportColumn['type'] {
  if (question.type === 'number' || question.type === 'rating') return 'number';
  return question.type === 'date' ? 'date' : 'text';
}

function columnsOf(questions: Questions, locale: Locale): ExportColumn[] {
  const columns: ExportColumn[] = EXPORT_COLUMNS.map(({ key, type }) => {
    const header = HEADERS[key];
    const width = WIDTHS[key];
    return {
      key,
      type,
      header: typeof header === 'string' ? translate(locale, header) : header[locale],
      ...(width === undefined ? {} : { width }),
    };
  });
  // The latest version comes first, and its words are the header; a question keeps its type with its key.
  const seen = new Set<string>();
  for (const version of questions.values()) {
    for (const question of version.values()) {
      if (seen.has(question.key)) continue;
      seen.add(question.key);
      columns.push({
        key: question.key as `q${string}`,
        type: typeOf(question),
        header: textIn(question.label, locale),
      });
    }
  }
  return columns;
}

/**
 * The columns an export of this view can have, for the page that offers them: those of `EXPORT_COLUMNS`
 * and, when the view names one season, one for each question of its published versions that is not marked
 * sensitive. It reads no application and records nothing.
 */
export async function exportColumns(
  client: Client,
  view: View,
  locale: Locale,
): Promise<ExportColumn[]> {
  const questions =
    view.season === undefined ? new Map() : await questionsOfSeason(client, view.season);
  return columnsOf(questions, locale);
}

// ---------------------------------------------------------------------------------------------------------
// The rows
// ---------------------------------------------------------------------------------------------------------

/** What one application gives its cells, as the query reads it; a column not asked for reads as null. */
interface Source {
  form: string;
  status: Status;
  season: unknown;
  region: unknown;
  country: string | null;
  years: number | null;
  below_age: boolean;
  consent_missing: boolean;
  returnee: boolean;
  submitted: string;
  changed: string;
  email: string | null;
  /** The age and the T-shirt size of each dependent, in their order; never a name. */
  dependents: { age: number; size: string | null }[] | null;
  photo: boolean | null;
  guardian_photo: boolean | null;
  newsletter: boolean | null;
  /** The answers of `core` and of `extra` the columns name. */
  core: Record<string, unknown>;
  extra: Record<string, unknown>;
}

/** The answers of `core` each column is made from; a column that is not here needs none. */
const CORE_OF: Readonly<Partial<Record<FixedKey, readonly string[]>>> = {
  name: ['givenName', 'familyName'],
  given_name: ['givenName'],
  family_name: ['familyName'],
  city: ['city'],
  postal_address: ['postalAddress'],
  church: ['church'],
  birth_date: ['birthDate'],
  languages: ['languages', 'otherLanguage'],
  tshirt: ['tshirtSize', 'tshirtFit'],
  phone: ['phone'],
  service: ['service'],
  experience: ['experienceKinds', 'experienceChildren'],
  earlier_trips: ['tripsBefore', 'earlierTrips'],
  help_during: ['helpDuring', 'helpDuringOther'],
  help_before: ['helpBefore', 'helpBeforeOther'],
  serve_with: ['serveWith'],
  preferred_location: ['preferredLocation'],
  emergency_name: ['emergency'],
  emergency_relationship: ['emergency'],
  emergency_phone: ['emergency'],
};

/** The entries of a column of answers whose keys are in the list bound at `keys`, as one object. */
function picked(column: 'core' | 'extra', keys: string): string {
  return `(select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
             from jsonb_each(a.${column}) e where e.key = any (${keys}::text[]))`;
}

/** The latest answer to a consent of the application `a`, or null when none was given. */
function latestConsent(kind: 'photo' | 'newsletter' | 'guardian_photo'): string {
  return `(select k.given from consent k
            where k.application_id = a.id and k.kind = '${kind}'
            order by k.created_at desc, k.id desc limit 1)`;
}

const DEPENDENTS = `(select jsonb_agg(jsonb_build_object('age', d.age, 'size', d.tshirt_size)
                             order by d.position)
                       from dependent d where d.application_id = a.id)`;

/** The columns of the query, with what costs a look at another table only where a column asks for it. */
function selected(keys: ReadonlySet<string>, core: string, extra: string): string {
  const when = (wanted: readonly FixedKey[], value: string): string =>
    wanted.some((key) => keys.has(key)) ? value : 'null';
  return `a.form_definition_id::text as form, a.status, s.name as season, r.name as region, a.country,
    aged.years, ${BELOW_AGE} as below_age, ${CONSENT_MISSING} as consent_missing, a.returnee,
    to_char(a.submitted_at at time zone 'UTC', 'YYYY-MM-DD') as submitted,
    to_char(a.updated_at at time zone 'UTC', 'YYYY-MM-DD') as changed,
    ${when(['email'], 'c.email')} as email,
    ${when(['flags', 'dependents', 'dependents_list'], DEPENDENTS)} as dependents,
    ${when(['photo_consent'], latestConsent('photo'))} as photo,
    ${when(['photo_consent'], latestConsent('guardian_photo'))} as guardian_photo,
    ${when(['newsletter_consent'], latestConsent('newsletter'))} as newsletter,
    ${core} as core, ${extra} as extra`;
}

function textCell(value: unknown): Cell {
  return typeof value === 'string' && value !== '' ? { type: 'text', value } : null;
}

function numberCell(value: unknown): Cell {
  return typeof value === 'number' && Number.isFinite(value) ? { type: 'number', value } : null;
}

/** A day as a date; a text that names none stays the text it is. */
function dateCell(value: unknown): Cell {
  return typeof value === 'string' && isCalendarDate(value)
    ? { type: 'date', value }
    : textCell(value);
}

/** The parts that are there, with `separator` between them. */
function joined(parts: readonly (string | undefined)[], separator: string): Cell {
  return textCell(parts.filter((part) => part !== undefined && part !== '').join(separator));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The cells of every column but the questions', each from one application. */
function cellsIn(locale: Locale): Readonly<Record<FixedKey, (row: Source) => Cell>> {
  const countries = new Map(countryNames(locale).map(({ code, name }) => [code, name]));
  const textOf = (value: unknown): string | undefined =>
    typeof value === 'string' ? value : undefined;
  /** The words of an option of the form; a key the lists no longer hold is given as it was stored. */
  const option = (list: string, key: unknown): string | undefined => {
    if (typeof key !== 'string') return undefined;
    const name = `apply.option.${list}.${key}`;
    return Object.hasOwn(MESSAGES.en, name) ? translate(locale, name as MessageKey) : key;
  };
  /** The words of a list of options, with what was typed in the place of `other`. */
  const options = (list: string, keys: unknown, other: unknown): Cell =>
    joined(
      (Array.isArray(keys) ? keys : []).map((key) =>
        key === OTHER ? (textOf(other) ?? option(list, key)) : option(list, key),
      ),
      ', ',
    );
  const yesNo = (given: boolean | null): Cell =>
    given === null ? null : textCell(translate(locale, given ? 'forms.yes' : 'forms.no'));
  const emergency = (row: Source, part: string): Cell => {
    const contact = row.core['emergency'];
    return isPlainObject(contact) ? textCell(contact[part]) : null;
  };
  const isMinor = (row: Source): boolean => row.years !== null && row.years < ADULT_AGE;
  const dependentsOf = (row: Source): { age: number; size: string | null }[] =>
    row.dependents ?? [];

  return {
    name: (row) => joined([textOf(row.core['familyName']), textOf(row.core['givenName'])], ', '),
    given_name: (row) => textCell(row.core['givenName']),
    family_name: (row) => textCell(row.core['familyName']),
    status: (row) => textCell(translate(locale, `apply.status.${row.status}`)),
    season: (row) => textCell(seasonText(row.season, locale)),
    region: (row) =>
      textCell(row.region === null ? NO_REGION_WORDS[locale] : seasonText(row.region, locale)),
    country: (row) =>
      row.country === null ? null : textCell(countries.get(row.country) ?? row.country),
    city: (row) => textCell(row.core['city']),
    postal_address: (row) => textCell(row.core['postalAddress']),
    church: (row) => textCell(row.core['church']),
    age: (row) => numberCell(row.years),
    birth_date: (row) => dateCell(row.core['birthDate']),
    flags: (row) => {
      const holds: Readonly<Record<Flag, boolean>> = {
        minor: isMinor(row),
        below_age: row.below_age,
        consent_missing: row.consent_missing,
        returning: row.returnee,
        dependents: dependentsOf(row).length > 0,
      };
      return joined(
        FLAGS.filter((flag) => holds[flag]).map((flag) => FLAG_WORDS[flag][locale]),
        '; ',
      );
    },
    submitted: (row) => dateCell(row.submitted),
    changed: (row) => dateCell(row.changed),
    languages: (row) => options('languages', row.core['languages'], row.core['otherLanguage']),
    tshirt: (row) =>
      joined(
        [
          option('tshirtSizes', row.core['tshirtSize']),
          option('tshirtFits', row.core['tshirtFit']),
        ],
        ', ',
      ),
    email: (row) => textCell(row.email),
    phone: (row) => textCell(row.core['phone']),
    service: (row) => textCell(row.core['service']),
    // What was picked, then the line written beside it (docs/slices/P1-19.md).
    experience: (row) =>
      joined(
        [
          ...(Array.isArray(row.core['experienceKinds']) ? row.core['experienceKinds'] : []).map(
            (kind) => option('experienceKinds', kind),
          ),
          textOf(row.core['experienceChildren']),
        ],
        ', ',
      ),
    earlier_trips: (row) =>
      joined(
        [option('tripsBefore', row.core['tripsBefore']), textOf(row.core['earlierTrips'])],
        ', ',
      ),
    help_during: (row) =>
      options('helpDuring', row.core['helpDuring'], row.core['helpDuringOther']),
    help_before: (row) =>
      options('helpBefore', row.core['helpBefore'], row.core['helpBeforeOther']),
    serve_with: (row) => textCell(row.core['serveWith']),
    preferred_location: (row) => textCell(row.core['preferredLocation']),
    emergency_name: (row) => emergency(row, 'name'),
    // A key of the form's chips in words, or the person's own text as it was written.
    emergency_relationship: (row) => {
      const contact = row.core['emergency'];
      return isPlainObject(contact)
        ? textCell(option('emergencyRelationships', contact['relationship']))
        : null;
    },
    emergency_phone: (row) => emergency(row, 'phone'),
    dependents: (row) => numberCell(dependentsOf(row).length),
    // The size as the team orders it: its key is the ages it is made for, in any language.
    dependents_list: (row) =>
      joined(
        dependentsOf(row).map(({ age, size }) =>
          size === null ? String(age) : `${String(age)} (${size})`,
        ),
        '; ',
      ),
    // A minor's own yes is not enough to photograph them: without the guardian's, the cell says so.
    photo_consent: (row) =>
      row.photo === true && isMinor(row) && row.guardian_photo !== true
        ? textCell(CONSENT_WORDS.alone[locale])
        : yesNo(row.photo),
    newsletter_consent: (row) => yesNo(row.newsletter),
    guardian_consent: (row) =>
      isMinor(row)
        ? textCell(CONSENT_WORDS[row.consent_missing ? 'missing' : 'given'][locale])
        : null,
  };
}

/** The cell of a question, read with the words and the options of the version the application answered. */
function answerCell(question: Question | undefined, answer: unknown, locale: Locale): Cell {
  if (question === undefined || answer === undefined || answer === null || answer === '')
    return null;
  const type = typeOf(question);
  if (type === 'number' && typeof answer === 'number') return numberCell(answer);
  const text = formatAnswer(question, answer as Answer, locale);
  return type === 'date' ? (dateCell(answer) ?? textCell(text)) : textCell(text);
}

/** What an export is made from: the view, and the ticked applications when some were. */
export interface ExportOf {
  view: View;
  ids?: readonly string[];
  /**
   * For a view that names a group or what is missing: the applications it holds, read under `applications.read`
   * (`idsOfView`), since this permission does not see who misses what.
   */
  held?: readonly string[] | undefined;
}

/** The conditions of an export over `APPLICATIONS`: the view's under this permission, and the ticked ids. */
function whereOf(
  { view: { show, missing, ...view }, ids, held }: ExportOf,
  bound: Bindings,
): string {
  if (held === undefined && (show !== undefined || missing !== undefined)) {
    throw new Error('An export of a group is given the applications the group holds');
  }
  const among = [held, ids].filter((list) => list !== undefined);
  return [
    conditionsOf(view, 'exports.people', bound),
    ...among.map((list) => `a.id = any (${bound.bind([...list])}::uuid[])`),
  ].join('\n    and ');
}

/**
 * Refuses a selection of none, of more than 50, or with a value that is no id or is there twice: an empty
 * selection read as "no selection" would export the whole view.
 */
function checkIds(ids: readonly string[] | undefined): void {
  if (ids === undefined) return;
  if (ids.length > EXPORT_IDS) throw new StaffError('too_many');
  const code =
    ids.length === 0
      ? 'required'
      : !ids.every(isId) || new Set(ids).size < ids.length
        ? 'unknown_option'
        : undefined;
  if (code !== undefined) throw new StaffError('invalid', [{ field: 'ids', code }]);
}

/**
 * How many applications an export of this view, or of these ticked ones, would hold, for the page that
 * offers it. In a context made for `exports.people`. It gives no row and records nothing.
 */
export async function countExport(client: Client, of: ExportOf): Promise<number> {
  checkIds(of.ids);
  const bound = new Bindings();
  const { rows } = await client.query(
    `select count(*)::integer as n from ${APPLICATIONS} where ${whereOf(of, bound)}`,
    bound.values,
  );
  return (rows as { n: number }[])[0]?.n ?? 0;
}

/** The keys asked for, each once, in the order given; a key that could be no column is refused. */
function checkColumns(columns: readonly ExportKey[]): ExportKey[] {
  const refuse = (code: 'required' | 'too_many' | 'unknown_option'): StaffError =>
    new StaffError('invalid', [{ field: 'columns', code }]);
  const keys = [...new Set(columns)];
  if (keys.length === 0) throw refuse('required');
  if (keys.length > EXPORT_COLUMNS_MOST) throw refuse('too_many');
  if (!keys.every((key) => isFixedKey(key) || QUESTION_KEY.test(key))) {
    throw refuse('unknown_option');
  }
  return keys;
}

function textBytes(rows: readonly (readonly Cell[])[]): number {
  let bytes = 0;
  for (const row of rows) {
    for (const cell of row) {
      if (cell?.type === 'text') bytes += Buffer.byteLength(cell.value, 'utf8');
    }
  }
  return bytes;
}

/**
 * The columns and the rows of an export, in the order of the columns asked for and of the view; the view's
 * page and its own columns change nothing here. In a context made for `exports.people`.
 *
 * - `ids` are ticked applications, at most 50: those of them the view holds and the context reaches. One
 *   that is neither is left out.
 * - A question's key that is no column of this view is left out: one marked sensitive, one of another
 *   season, or any while the view names no season.
 * - Refused, before a row is given: more than 5,000 applications, or 20 MiB of text, as `too_many`; a
 *   column that does not exist, none, or more than 75, as `invalid`.
 *
 * One `data_access_event` of the kind `export` is written before the rows are given: the view's filters and
 * the ticked ids, the format, the keys of the columns and the number of rows.
 */
export async function exportRows(
  client: Client,
  a: ExportOf & { columns: readonly ExportKey[]; locale: Locale; format: 'xlsx' | 'csv' },
): Promise<{ columns: SheetColumn[]; rows: Cell[][] }> {
  checkIds(a.ids);
  const asked = checkColumns(a.columns);
  const questions: Questions =
    a.view.season === undefined ? new Map() : await questionsOfSeason(client, a.view.season);
  const offered = new Map(
    columnsOf(questions, a.locale).map((column) => [column.key as string, column]),
  );
  const columns = asked.flatMap((key) => offered.get(key) ?? []);
  if (columns.length === 0) {
    throw new StaffError('invalid', [{ field: 'columns', code: 'unknown_option' }]);
  }
  const keys = new Set<string>(columns.map(({ key }) => key));
  const answers = {
    core: [...new Set(columns.flatMap(({ key }) => (isFixedKey(key) ? (CORE_OF[key] ?? []) : [])))],
    extra: columns.flatMap(({ key }) => (isFixedKey(key) ? [] : [key])),
  };

  // Measured first, so that what no file may hold is not read into memory: the answers as JSON, which a
  // text of nothing but quotes and line breaks doubles.
  const measure = new Bindings();
  const measured = [
    picked('core', measure.bind(answers.core)),
    picked('extra', measure.bind(answers.extra)),
  ].map((object) => `octet_length(${object}::text)`);
  const { rows: sizes } = await client.query(
    `select count(*)::integer as n, coalesce(sum(${measured.join(' + ')}), 0)::float8 as bytes
       from ${APPLICATIONS} where ${whereOf(a, measure)}`,
    measure.values,
  );
  const [size] = sizes as { n: number; bytes: number }[];
  if (size === undefined || size.n > EXPORT_ROWS || size.bytes > 2 * TEXT_BYTES) {
    throw new StaffError('too_many');
  }

  const bound = new Bindings();
  const core = picked('core', bound.bind(answers.core));
  const extra = picked('extra', bound.bind(answers.extra));
  const { rows: found } = await client.query(
    `select ${selected(keys, core, extra)}
       from ${APPLICATIONS}
      where ${whereOf(a, bound)}
      order by ${orderOf(a.view, a.locale, bound)}
      limit ${bound.bind(EXPORT_ROWS + 1)}`,
    bound.values,
  );
  const cells = cellsIn(a.locale);
  const rows = (found as Source[]).map((row) => {
    const version = questions.get(row.form);
    return columns.map(({ key }) =>
      isFixedKey(key) ? cells[key](row) : answerCell(version?.get(key), row.extra[key], a.locale),
    );
  });
  // Counted again: another application may have been sent between the two statements.
  if (rows.length > EXPORT_ROWS || textBytes(rows) > TEXT_BYTES) throw new StaffError('too_many');

  const filter: AccessFilter = {
    ...recordedView(a.view),
    ...(a.ids === undefined ? {} : { ids: a.ids }),
    format: a.format,
    columns: [...keys],
  };
  await recordAccess(client, {
    kind: 'export',
    subject: 'application',
    filter,
    rowCount: rows.length,
  });
  return {
    columns: columns.map(({ header, width }) => ({
      header,
      ...(width === undefined ? {} : { width }),
    })),
    rows,
  };
}
