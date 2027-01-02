/**
 * The applicant's functions over their own application (docs/slices/P1-12.md, decisions 3 to 15, 18, 24
 * to 27): opening it, starting a draft, saving a step, reading it back, listing them, withdrawing.
 *
 * Each takes the connection `withContext` gives, in the person's own context (`ownContext({ person })`: a
 * context made for no permission), and sends raw SQL with bound values. The person, the season and the
 * application come from the arguments, never from the posted input. The database holds what a bug here
 * must not break (`application_guard`, the policies, `c3_key_current`); this module adds the checks of the
 * steps, the move to a later version of the questions, and the records.
 *
 * A sensitive value (medical, the pastor's group, the guardian's group, an answer to a question marked
 * sensitive) goes to the database only sealed, through the queries of its kind's module in
 * `@platform/db/c3`, and never into a log line, an error, an event, an audit entry, a record of a read or a
 * C2 column. A refusal is an `ApplyError` that names codes and fields, never a value. The pastor's and the
 * guardian's groups are written and never read back here (03 §5 row 9): whether each was given, and
 * whether it passed the rules of sending, comes from `application_part_state`, which returns no value.
 */
import { ownContext } from '@platform/core/access/authorize';
import { isId } from '@platform/core/access/scopes';
import type { Logger } from '@platform/core/log';
import type { JsonValue, KeyRing } from '@platform/db/c3/core';
import { writeGuardianDetails } from '@platform/db/c3/guardian';
import { readMedical, writeMedical } from '@platform/db/c3/medical';
import { writePastor } from '@platform/db/c3/pastor';
import {
  deleteSensitiveAnswers,
  readSensitiveAnswers,
  sensitiveAnswerKeys,
  writeSensitiveAnswer,
} from '@platform/db/c3/sensitive-answer';
import { type Pool, withContext } from '@platform/db/context';
import { hitCounter } from '@platform/db/rate-counter';
import { recordAccess, recordChange } from '@platform/db/records';
import { sendTemplate, type TemplateSettings } from '@platform/email/templates/render';
import { type Definition, isCalendarDate, type Question } from '@platform/forms/definition';
import { splitByClass } from '@platform/forms/split';
import { currentPublished, getDefinition } from '@platform/forms/store';
import {
  type AnswerError,
  type Answers,
  validateAnswer,
  validateAnswers,
} from '@platform/forms/validate';
import { isLocale, type Locale, type MessageKey, translate } from '@platform/i18n';

import { ageFault, ageRefusal, isMinor } from './age.ts';
import {
  APPLICANT_CONSENTS,
  type ApplicantConsent,
  pageRef,
  TEXT_REF,
  textRef,
} from './consents.ts';
import {
  CORE_KEYS_OF,
  checkStep,
  type Consents,
  type Dependent,
  type DraftCore,
  type FieldError,
  type FieldErrorCode,
  type Mode,
  type StepFacts,
  type StepValues,
} from './core.ts';
import { ApplyError } from './errors.ts';
import { KeyRingHolder, type RingSource, writeSealed } from './keys.ts';
import type { DependentSize } from './options.ts';
import { prefillAfterAbout, readPrefill } from './prefill.ts';
import { promisesOf } from './promises.ts';
import { isStepKey, STEP_KEYS, type StepKey, stepsFor } from './steps.ts';
// submit.ts imports this module too; both use each other's functions only when called, never as the
// modules load.
import { askGuardian, type SubmitSettings } from './submit.ts';
import { closedByUs, toldStatus, toldVersion } from './told.ts';

// ---------------------------------------------------------------------------------------------------------
// What the functions share
// ---------------------------------------------------------------------------------------------------------

/**
 * A connection of the driver in a transaction: what `withContext` gives. The form engine's store and the
 * helpers of the kinds take it as it is.
 */
export interface Client {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[]; rowCount: number | null }>;
}

/** The seven statuses of APL-13, as the database's check names them. */
export type ApplicationStatus =
  'draft' | 'submitted' | 'in_review' | 'accepted' | 'waitlisted' | 'declined' | 'withdrawn';

/** The groups whose state `application_part_state` gives. */
export type PartName = 'medical' | 'pastor' | 'guardian';

/** Whether a group was given: whether it passed the rules of sending, and when it was written. */
export interface PartState {
  complete: boolean;
  /** ISO 8601. */
  at: string;
}

/**
 * An application as its applicant sees it, without a sensitive value: the core answers, the answers to the
 * season's questions that are not marked sensitive, the dependents, and the state of each sealed group.
 */
export interface OwnApplication {
  id: string;
  season: string;
  /** What they have been told of it (`toldStatus` of ./told.ts): never "in review", nor an answer still taken back. */
  status: ApplicationStatus;
  /** Whether the answers still change here. The page does not say so before the person asks for it. */
  editable: boolean;
  /** It was withdrawn by the office, and not by the person. */
  closedByUs: boolean;
  version: number;
  /** The version the forms of the person carry (`toldVersion` of ./told.ts), and the only one a page of theirs holds. */
  toldVersion: number;
  /** The furthest step saved; null for a row made outside the steps. */
  step: StepKey | null;
  minor: boolean;
  formDefinitionId: string;
  core: DraftCore;
  extra: Answers;
  dependents: Dependent[];
  parts: Record<PartName, PartState | null>;
  /** ISO 8601; null while a draft. */
  submittedAt: string | null;
}

/**
 * What became of the email of a guardian's request (ruling 47): `waiting` until it goes out, `sent` once a
 * mail server took it, `undelivered` when it was refused, held back or came back, `lost` when it was never
 * queued or nothing is known of it any more.
 */
export type GuardianMail = 'waiting' | 'sent' | 'undelivered' | 'lost';

/**
 * Why no request is taken: the limit of 24 hours, the one of the whole application, after which none ever is, or a no
 * after which the guardian's details were written anew (`guardian_once_refused`, 0110_guardian_once_refused.sql).
 */
export type GuardianLimit = 'day' | 'all' | 'refused';

/** How often a guardian is asked for one application (decision 22); `guardian_request_issue` holds both. */
export const GUARDIAN_REQUESTS = { day: 3, all: 10 } as const;

/** The statuses a guardian is asked in (decision 22). */
const GUARDIAN_ASKED_IN: ReadonlySet<ApplicationStatus> = new Set([
  'submitted',
  'in_review',
  'waitlisted',
]);

/** The latest guardian's request of an application, without its token. */
export interface GuardianRequestState {
  /** ISO 8601. */
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  supersededAt: string | null;
  outcome: 'given' | 'declined' | null;
  /** What became of its email; never the address it went to. */
  mail: GuardianMail;
}

/**
 * What the applicant's page reads: the application, the medical answers and the sensitive answers opened
 * (each opening recorded), and the guardian's state. Never a value of the pastor's or the guardian's group.
 */
export interface OwnView extends OwnApplication {
  /** The medical answers as saved, or null when none were saved or the reading opened nothing. */
  medical: JsonValue | null;
  /** The answers to the questions marked sensitive, under their keys; none when the reading opened nothing. */
  sensitive: Record<string, JsonValue>;
  /**
   * The keys of the questions marked sensitive that were answered, whether or not they were opened; none where the
   * view was not made by a reading of the person's own (`readOwnApplication`).
   */
  sealed?: readonly string[];
  guardian: {
    /** The latest request, or null when none was made. */
    request: GuardianRequestState | null;
    /**
     * Whether the guardian can be asked again now: a minor's application, sent and not yet decided, without
     * the consent, within the limits of decision 22, and not under other details than a no was given to.
     * `requestGuardianConsent` checks the same under its lock.
     */
    canAsk: boolean;
    /** What keeps the guardian from being asked, when the application still waits for their consent. */
    limit: GuardianLimit | null;
    /** Whether the latest answers to the two required questions are both yes (decision 22). */
    consentGiven: boolean;
    /**
     * Whether the latest answers refuse the consent, whoever recorded them, by the link or by staff, and
     * nobody has been asked since (ruling 75).
     */
    refused: boolean;
  };
}

/** One line of the list of a person's applications. */
export interface OwnSummary {
  id: string;
  season: string;
  seasonSlug: string;
  /** The season's name in each language it has. */
  seasonName: Record<string, string>;
  status: ApplicationStatus;
  submittedAt: string | null;
}

/** The references of the texts the applicant's consents are given to; none for a page not published. */
export type ConsentRefs = Partial<Record<ApplicantConsent, string>>;

/** The consents' answers and the references of their texts, as `core.consents` holds them (decision 18). */
export interface StoredConsents extends Partial<Consents> {
  /** The language the texts were shown in. */
  locale?: Locale;
  /** The text each answer was given to, as `consent.text_ref` takes it. */
  refs?: ConsentRefs;
}

/** The kinds whose text is one of the message files, with its key (decision 18; I-09). */
export const CONSENT_TEXT = {
  photo: 'consent.photo.text',
  newsletter: 'consent.newsletter.text',
  guardian_processing: 'consent.guardian_processing.text',
  guardian_rules: 'consent.guardian_rules.text',
  guardian_photo: 'consent.guardian_photo.text',
  guardian_chat: 'consent.guardian_chat.text',
} as const satisfies Record<string, MessageKey>;

/** The reference of a consent's text of the message files, from its words in the language shown. */
export function messageRef(kind: keyof typeof CONSENT_TEXT, locale: Locale): string {
  const key = CONSENT_TEXT[kind];
  return textRef(key, translate(locale, key));
}

/** The id of the latest published revision of a page, or undefined when it has none. */
export async function publishedRevision(
  client: Client,
  key: 'privacy' | 'rules',
): Promise<string | undefined> {
  const { rows } = await client.query(
    `select r.id::text as id
       from page_revision r join page p on p.id = r.page_id
      where p.key = $1 and r.status = 'published'
      order by r.number desc
      limit 1`,
    [key],
  );
  const [row] = rows as { id: string }[];
  return row?.id;
}

/** The person's language, from their own row; English when it cannot be read. */
export async function personLocale(client: Client, person: string): Promise<Locale> {
  const { rows } = await client.query(`select locale from person where id = $1`, [person]);
  const [row] = rows as { locale: string | null }[];
  return isLocale(row?.locale) ? row.locale : 'en';
}

/** A season's name in `locale`, else in English, else the first it has. */
export function seasonText(name: unknown, locale: Locale): string {
  if (typeof name !== 'object' || name === null) return '';
  const names = name as Record<string, unknown>;
  for (const value of [names[locale], names['en'], ...Object.values(names)]) {
    if (typeof value === 'string' && value !== '') return value;
  }
  return '';
}

/** A key of `core` as a record names a field: `phoneCountry` as `phone_country`. */
export function fieldName(key: string): string {
  return key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  return typeof value === 'string' || typeof value === 'number'
    ? new Date(value).toISOString()
    : null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The ids of the arguments, checked before anything is sent: another text names no row. */
export function requireIds(ids: Readonly<Record<string, unknown>>): void {
  for (const value of Object.values(ids)) {
    if (!isId(value)) throw new ApplyError('not-found');
  }
}

// ---------------------------------------------------------------------------------------------------------
// Reading the row
// ---------------------------------------------------------------------------------------------------------

/** An application's row as this module reads it. */
export interface ApplicationRow {
  id: string;
  season: string;
  person: string;
  status: ApplicationStatus;
  version: number;
  step: StepKey | null;
  minor: boolean;
  formDefinitionId: string;
  core: Record<string, unknown>;
  extra: Record<string, unknown>;
  idempotencyKey: string | null;
  submittedAt: string | null;
  /** The status its applicant has been told (./told.ts); `status` is the office's. */
  told: ApplicationStatus;
  /** The version its applicant may know, which their forms carry; `version` is the row's. */
  toldVersion: number;
  closedByUs: boolean;
}

const ROW_COLUMNS = `id::text as id, season_id::text as season_id, person_id::text as person_id, status,
  version, step, minor, form_definition_id::text as form_definition_id, core, extra,
  idempotency_key::text as idempotency_key, submitted_at,
  ${toldStatus('application')} as told, ${toldVersion('application')} as told_version,
  ${closedByUs('application')} as closed_by_us`;

interface RawRow {
  id: string;
  season_id: string;
  person_id: string;
  status: ApplicationStatus;
  version: number;
  step: string | null;
  minor: boolean;
  form_definition_id: string;
  core: unknown;
  extra: unknown;
  idempotency_key: string | null;
  submitted_at: unknown;
  told: ApplicationStatus;
  told_version: number;
  closed_by_us: boolean;
}

function rowOf(raw: RawRow): ApplicationRow {
  return {
    id: raw.id,
    season: raw.season_id,
    person: raw.person_id,
    status: raw.status,
    version: raw.version,
    step: isStepKey(raw.step) ? raw.step : null,
    minor: raw.minor,
    formDefinitionId: raw.form_definition_id,
    core: isPlainObject(raw.core) ? raw.core : {},
    extra: isPlainObject(raw.extra) ? raw.extra : {},
    idempotencyKey: raw.idempotency_key,
    submittedAt: iso(raw.submitted_at),
    told: raw.told,
    toldVersion: raw.told_version,
    closedByUs: raw.closed_by_us,
  };
}

/**
 * The person's application of this id, or of this season, locked for the transaction when `lock` is set;
 * undefined when the person has none the context sees.
 */
export async function readRow(
  client: Client,
  person: string,
  by: { application: string } | { season: string },
  lock = false,
): Promise<ApplicationRow | undefined> {
  const [column, value] = 'application' in by ? ['id', by.application] : ['season_id', by.season];
  const { rows } = await client.query(
    `select ${ROW_COLUMNS} from application
      where person_id = $1 and ${column} = $2${lock ? ' for update' : ''}`,
    [person, value],
  );
  const [row] = rows as RawRow[];
  return row === undefined ? undefined : rowOf(row);
}

/** The state of each sealed group, from `application_part_state`: no value, no key, no sealed byte. */
export async function partsOf(
  client: Client,
  application: string,
): Promise<Record<PartName, PartState | null>> {
  const parts: Record<PartName, PartState | null> = { medical: null, pastor: null, guardian: null };
  const { rows } = await client.query(
    `select part, complete, written_at from application_part_state($1)`,
    [application],
  );
  for (const row of rows as { part: string; complete: boolean; written_at: unknown }[]) {
    if (row.part === 'medical' || row.part === 'pastor' || row.part === 'guardian') {
      parts[row.part] = { complete: row.complete, at: iso(row.written_at) ?? '' };
    }
  }
  return parts;
}

/** The application's dependents, in their order. */
export async function dependentsOf(client: Client, application: string): Promise<Dependent[]> {
  const { rows } = await client.query(
    `select name, age, tshirt_size from dependent where application_id = $1 order by position`,
    [application],
  );
  return (rows as { name: string; age: number; tshirt_size: DependentSize | null }[]).map(
    ({ name, age, tshirt_size: size }) => ({
      name,
      age,
      ...(size === null ? {} : { tshirtSize: size }),
    }),
  );
}

async function ownOf(client: Client, row: ApplicationRow): Promise<OwnApplication> {
  return {
    id: row.id,
    season: row.season,
    status: row.told,
    editable: row.status === 'draft' || row.status === 'submitted',
    closedByUs: row.closedByUs && row.told === 'withdrawn',
    version: row.version,
    toldVersion: row.toldVersion,
    step: row.step,
    minor: row.minor,
    formDefinitionId: row.formDefinitionId,
    core: row.core,
    extra: row.extra as Answers,
    dependents: await dependentsOf(client, row.id),
    parts: await partsOf(client, row.id),
    submittedAt: row.submittedAt,
  };
}

/** The season's first day, `YYYY-MM-DD`, or undefined for no such season. */
export async function seasonStart(client: Client, season: string): Promise<string | undefined> {
  const { rows } = await client.query(
    `select starts_on::text as starts_on from season where id = $1`,
    [season],
  );
  const [row] = rows as { starts_on: string | null }[];
  if (row === undefined) return undefined;
  return row.starts_on ?? '';
}

/** Whether the season takes applications today, in its own time zone (the database's own rule). */
export async function seasonAccepts(client: Client, season: string): Promise<boolean> {
  const { rows } = await client.query(`select season_accepts_applications($1) as accepts`, [
    season,
  ]);
  const [row] = rows as { accepts: boolean }[];
  return row?.accepts === true;
}

/** The questions of the version `id` answers; a version that is not there is a fault of the database. */
export async function definitionOf(client: Client, id: string): Promise<Definition> {
  const stored = await getDefinition(client, id);
  if (stored === null) throw new ApplyError('not-found');
  return stored.definition;
}

/** The questions an application is asked at this moment, and what it holds of them. */
export interface AskedQuestions {
  /** The id of the version. */
  id: string;
  definition: Definition;
  /** The answers of `extra` the version still takes. */
  extra: Answers;
  /** Whether the version is later than the one the row names: the next write moves the draft to it. */
  moved: boolean;
}

/**
 * The questions of `row`: the season's current published version for a draft when that one is later, with the
 * answers carried over (decision 12), otherwise the version the row names. It writes nothing. A write that
 * moves the draft sets the version and the answers in its update, and then calls `dropUnasked`.
 */
export async function questionsOf(client: Client, row: ApplicationRow): Promise<AskedQuestions> {
  const named = await getDefinition(client, row.formDefinitionId);
  if (named === null) throw new ApplyError('not-found');
  if (row.status === 'draft') {
    const current = await currentPublished(client, row.season, 'application');
    if (current !== null && current.version > named.version) {
      const { id, definition } = current;
      return { id, definition, extra: carriedOver(row.extra, definition), moved: true };
    }
  }
  return {
    id: row.formDefinitionId,
    definition: named.definition,
    extra: row.extra as Answers,
    moved: false,
  };
}

/** Deletes the sensitive answers of an application that `definition` does not ask, once it moved there. */
export async function dropUnasked(
  client: Client,
  application: string,
  definition: Definition,
): Promise<void> {
  await deleteSensitiveAnswers(client, application, sensitiveKeysOf(definition));
}

// ---------------------------------------------------------------------------------------------------------
// The refusals of the season's questions as faults of fields
// ---------------------------------------------------------------------------------------------------------

const SAME_CODES: ReadonlySet<string> = new Set<FieldErrorCode>([
  'required',
  'too_long',
  'control_character',
  'markup',
  'not_a_date',
  'out_of_range',
  'unknown_option',
  'too_few',
  'too_many',
  'wrong_type',
]);

/** A refusal of the form engine as a fault of the field under the question's key. */
export function answerFault(error: AnswerError): FieldError {
  let code: FieldErrorCode;
  if (error.code === 'unknown_question') code = 'unknown_field';
  else if (SAME_CODES.has(error.code)) code = error.code as FieldErrorCode;
  else code = 'wrong_type';
  return { field: error.key, code };
}

// ---------------------------------------------------------------------------------------------------------
// Opening and reading
// ---------------------------------------------------------------------------------------------------------

/**
 * The person's application for the season, or null when they have none. The reading is recorded
 * (`recordAccess`, subject `application`, its id, one row) when there is one (03 §5, note 6).
 */
export async function openApplication(
  client: Client,
  a: { person: string; season: string },
): Promise<OwnApplication | null> {
  if (!isId(a.person) || !isId(a.season)) return null;
  const row = await readRow(client, a.person, { season: a.season });
  if (row === undefined) return null;
  await recordAccess(client, {
    kind: 'read',
    subject: 'application',
    filter: { id: row.id },
    rowCount: 1,
  });
  return ownOf(client, row);
}

/**
 * The person's application with its medical answers and its sensitive answers opened, and the state of the
 * guardian's consent. One record of the reading of the application, and one more for each kind opened,
 * written by the kind's helper before it gives a value (P-161). An application that is not the person's
 * is refused as `not-found`.
 *
 * Without the ring nothing sealed is opened, and no reading of it is recorded: the page of what was sent says when it
 * was given and never what it holds (docs/slices/P1-23.md, step B, parcel B7), so it has no key to read it with. The
 * form, which draws the health answers again to be changed, gives the ring.
 */
export async function readOwnApplication(
  client: Client,
  ring: KeyRing | null,
  a: { person: string; application: string },
): Promise<OwnView> {
  requireIds({ person: a.person, application: a.application });
  const row = await readRow(client, a.person, { application: a.application });
  if (row === undefined) throw new ApplyError('not-found');
  await recordAccess(client, {
    kind: 'read',
    subject: 'application',
    filter: { id: row.id },
    rowCount: 1,
  });
  const own = await ownOf(client, row);
  const medical = ring === null ? null : await readMedical(client, ring, row.id);
  const sensitive = ring === null ? {} : await readSensitiveAnswers(client, ring, row.id);
  const sealed = ring === null ? await sensitiveAnswerKeys(client, row.id) : Object.keys(sensitive);

  const { rows: requests } = await client.query(
    `select created_at, expires_at, used_at, superseded_at, outcome,
            application_guardian_mail(application_id) as mail,
            (count(*) over ())::int as total,
            (count(*) filter (where created_at > now() - interval '24 hours') over ())::int as recent
       from guardian_consent_request
      where application_id = $1
      order by created_at desc, id desc
      limit 1`,
    [row.id],
  );
  const [latest] = requests as {
    created_at: unknown;
    expires_at: unknown;
    used_at: unknown;
    superseded_at: unknown;
    outcome: 'given' | 'declined' | null;
    mail: GuardianMail | null;
    total: number;
    recent: number;
  }[];
  // An answer older than the latest request is not the one the page waits for.
  const { rows: stands } = await client.query(
    `select application_guardian_consent($1) as given,
            guardian_once_refused($1) as once_refused,
            exists (
              select from consent c
               where c.application_id = $1
                 and c.kind in ('guardian_processing', 'guardian_rules')
                 and not exists (
                   select from guardian_consent_request r
                    where r.application_id = $1 and r.created_at > c.created_at
                 )
            ) as answered`,
    [row.id],
  );
  const [consent] = stands as { given: boolean; once_refused: boolean; answered: boolean }[];
  const given = consent?.given === true;
  const asked = row.minor && GUARDIAN_ASKED_IN.has(row.told) && !given;
  const spent = latest === undefined ? null : limitOf(latest);
  const limit = !asked ? null : consent?.once_refused === true ? 'refused' : spent;

  return {
    ...own,
    medical: medical?.value ?? null,
    sensitive,
    sealed,
    guardian: {
      request:
        latest === undefined
          ? null
          : {
              createdAt: iso(latest.created_at) ?? '',
              expiresAt: iso(latest.expires_at) ?? '',
              usedAt: iso(latest.used_at),
              supersededAt: iso(latest.superseded_at),
              outcome: latest.outcome,
              mail: latest.mail ?? 'lost',
            },
      canAsk: asked && limit === null,
      limit,
      consentGiven: given,
      refused: !given && consent?.answered === true,
    },
  };
}

/** The limit the requests of an application have reached: the one of all of them before the one of a day. */
function limitOf(made: { total: number; recent: number }): GuardianLimit | null {
  if (made.total >= GUARDIAN_REQUESTS.all) return 'all';
  return made.recent >= GUARDIAN_REQUESTS.day ? 'day' : null;
}

/** The person's applications across seasons, the latest first; the reading is recorded. */
export async function listOwnApplications(client: Client, person: string): Promise<OwnSummary[]> {
  if (!isId(person)) return [];
  const { rows } = await client.query(
    `select a.id::text as id, a.season_id::text as season_id, s.slug, s.name,
            ${toldStatus('a')} as status, a.submitted_at
       from application a join season s on s.id = a.season_id
      where a.person_id = $1
      order by a.created_at desc, a.id`,
    [person],
  );
  const list = (
    rows as {
      id: string;
      season_id: string;
      slug: string;
      name: unknown;
      status: ApplicationStatus;
      submitted_at: unknown;
    }[]
  ).map((row) => ({
    id: row.id,
    season: row.season_id,
    seasonSlug: row.slug,
    seasonName: Object.fromEntries(
      Object.entries(isPlainObject(row.name) ? row.name : {}).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    ),
    status: row.status,
    submittedAt: iso(row.submitted_at),
  }));
  await recordAccess(client, {
    kind: 'read',
    subject: 'application',
    filter: { person_id: person },
    rowCount: list.length,
  });
  return list;
}

// ---------------------------------------------------------------------------------------------------------
// Starting a draft
// ---------------------------------------------------------------------------------------------------------

/** The SQLSTATE of a unique violation, and the constraint of one application per person and season. */
const UNIQUE_VIOLATION = '23505';
const ONE_PER_SEASON = 'application_one_per_season';

function isOnePerSeason(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === UNIQUE_VIOLATION && constraint === ONE_PER_SEASON;
}

/**
 * Makes the person's draft for the season from the step `about`, answering the season's current published
 * version (decisions 3, 5, 12, 19). Refused: `not-found` for no such season; `exists` when the person has
 * one; `closed` when the season takes no applications today or has no published version; `invalid` with
 * the fields of the step. The Applicant role comes with the row (the database's trigger); the making is
 * recorded (`application.create`) with an event `created`.
 */
export async function startApplication(
  client: Client,
  _ring: KeyRing,
  a: { person: string; season: string; about: unknown },
): Promise<OwnApplication> {
  requireIds({ person: a.person, season: a.season });
  const startsOn = await seasonStart(client, a.season);
  if (startsOn === undefined) throw new ApplyError('not-found');
  if ((await readRow(client, a.person, { season: a.season })) !== undefined) {
    throw new ApplyError('exists');
  }
  if (!(await seasonAccepts(client, a.season))) throw new ApplyError('closed');
  const current = await currentPublished(client, a.season, 'application');
  if (current === null) throw new ApplyError('closed');

  const checked = checkStep('about', a.about, 'draft', {
    startsOn,
    given: { pastor: false, guardian: false },
  });
  if (!checked.ok) throw new ApplyError('invalid', { fields: checked.errors });
  const { birthDate } = checked.values.core;
  const young = await ageFault(client, { season: a.season, birthDate });
  if (young !== undefined) throw new ApplyError('invalid', { fields: [young] });
  // A returning person's later steps start from their last sent application (APL-20, prefill.ts).
  const carried = prefillAfterAbout(await readPrefill(client, a.person));

  let id: string;
  try {
    const { rows } = await client.query(
      `insert into application (season_id, person_id, form_definition_id, core, step)
       values ($1, $2, $3, $4::jsonb, 'about')
       returning id::text as id`,
      [a.season, a.person, current.id, JSON.stringify({ ...carried, ...checked.values.core })],
    );
    const [row] = rows as { id: string }[];
    if (row === undefined) throw new ApplyError('not-found');
    id = row.id;
  } catch (error) {
    if (isOnePerSeason(error)) throw new ApplyError('exists');
    throw error;
  }
  await client.query(
    `insert into application_event (application_id, kind, to_status) values ($1, 'created', 'draft')`,
    [id],
  );
  await recordChange(client, { action: 'application.create', entity: 'application', entityId: id });
  const row = await readRow(client, a.person, { application: id });
  if (row === undefined) throw new ApplyError('not-found');
  return ownOf(client, row);
}

// ---------------------------------------------------------------------------------------------------------
// Saving a step
// ---------------------------------------------------------------------------------------------------------

/** Saves per person in an hour (decision 15). */
export const SAVES_PER_HOUR = 300;
export const SAVE_LIMIT = 'application.save';

/** The keys of `core` that sending copies to the person (decision 26). */
const COPIED_KEYS = [
  'givenName',
  'familyName',
  'birthDate',
  'country',
  'city',
  'tshirtSize',
  'tshirtFit',
  'phone',
] as const;

/** The furthest of two steps, by their order. */
function furthest(saved: StepKey | null, step: StepKey): StepKey {
  if (saved === null) return step;
  return STEP_KEYS.indexOf(step) > STEP_KEYS.indexOf(saved) ? step : saved;
}

/**
 * A value with the keys of each object in sorted order, a key without a value left out; arrays keep their
 * order. The stored jsonb gives an object's keys in an order of its own (shorter keys first), not in the
 * order a step builds them, so two values are compared in this form.
 */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => [key, canonical(value[key])]),
  );
}

/** Whether two values are the same, key by key whatever the order of an object's keys (ruling 17). */
function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a ?? null)) === JSON.stringify(canonical(b ?? null));
}

/**
 * The answers of `extra` that a later version still takes: under a key it asks, of a question not marked
 * sensitive, and passing its rules in `draft` mode (decision 12).
 */
function carriedOver(extra: Record<string, unknown>, definition: Definition): Answers {
  const kept: Answers = {};
  for (const question of definition.questions) {
    if (question.class === 'C3' || !Object.hasOwn(extra, question.key)) continue;
    const value = extra[question.key];
    if (value === undefined || validateAnswer(question, value, 'draft') !== null) continue;
    kept[question.key] = value as Answers[string];
  }
  return kept;
}

function sensitiveKeysOf(definition: Definition): string[] {
  return definition.questions
    .filter((question: Question) => question.class === 'C3')
    .map((question) => question.key);
}

/**
 * The references of the four texts as they stand, the two of the message files in `locale` (decision 18). A
 * page without a published revision has none.
 */
export async function consentRefs(client: Client, locale: Locale): Promise<ConsentRefs> {
  const refs: ConsentRefs = {
    photo: messageRef('photo', locale),
    newsletter: messageRef('newsletter', locale),
  };
  const privacy = await publishedRevision(client, 'privacy');
  if (privacy !== undefined) refs.privacy = pageRef('privacy', privacy);
  // What a participant agrees to is the published page `rules` until the owner names another text (Open, 3).
  const rules = await publishedRevision(client, 'rules');
  if (rules !== undefined) refs.conduct = pageRef('rules', rules);
  return refs;
}

/**
 * The consents of a step with the reference of each text and the language shown (decision 18): `shown`, the
 * language the page drew the texts in, or the person's own when the caller names none (ruling 59).
 *
 * `drawn` is what the page showed. Read here, in the save's own transaction, a text published since the step
 * was drawn refuses the save (`texts-changed`): an answer is kept under the text it was given to or not at
 * all. An answer to a text that is not there is no consent, and is left out (ruling 67).
 */
async function withReferences(
  client: Client,
  person: string,
  answers: Partial<Consents>,
  shown: Locale | undefined,
  drawn: ConsentRefs | undefined,
): Promise<StoredConsents> {
  const locale = shown ?? (await personLocale(client, person));
  const refs = await consentRefs(client, locale);
  if (drawn !== undefined && APPLICANT_CONSENTS.some((kind) => drawn[kind] !== refs[kind])) {
    throw new ApplyError('texts-changed');
  }
  const kept: StoredConsents = { locale, refs };
  for (const kind of APPLICANT_CONSENTS) {
    const answer = answers[kind];
    if (answer !== undefined && refs[kind] !== undefined) kept[kind] = answer;
  }
  return kept;
}

/**
 * The answers of the step `season`, checked against the version the draft answers. A question the post
 * does not carry keeps what is stored: its answer in `extra`, or its sensitive row, which is not opened for
 * this (in `submit` mode a stored sensitive answer stands for a required one left out). A question the post
 * carries empty loses its answer. Gives the new `extra` and the sensitive answers to write, with the keys
 * of the sensitive rows to keep.
 *
 * The answer of a question of type `file` is not the step's to give (decision 28, ruling 48): the post of the
 * file writes it beside the `document` row that names the asset. A post that carries one keeps what is stored
 * when it is empty or the same, and is refused for any other value, which would be an asset no row of this
 * application names; a file question marked sensitive has no answer at all. `files` are the assets the caller
 * writes a `document` row for in the same transaction.
 */
async function seasonAnswers(
  client: Client,
  application: string,
  definition: Definition,
  extra: Answers,
  input: unknown,
  mode: Mode,
  files: Readonly<Record<string, string>> = {},
): Promise<{ extra: Answers; sensitive: { answers: Answers; keep: string[]; named: boolean } }> {
  let candidate: unknown = input ?? {};
  let posted: Record<string, unknown> = {};
  const sensitiveKeys = sensitiveKeysOf(definition);
  const stored = new Set(await sensitiveAnswerKeys(client, application));
  if (isPlainObject(candidate)) {
    posted = withoutFiles(definition, extra, candidate);
    const merged: Record<string, unknown> = {};
    for (const question of definition.questions) {
      if (question.class !== 'C3' && !Object.hasOwn(posted, question.key)) {
        const kept = extra[question.key];
        if (kept !== undefined) merged[question.key] = kept;
      }
    }
    candidate = { ...merged, ...posted, ...files };
  }
  let checked = validateAnswers(definition, candidate, mode);
  if (!checked.ok) {
    const faults = checked.errors.filter(
      (error) =>
        !(
          error.code === 'required' &&
          sensitiveKeys.includes(error.key) &&
          !Object.hasOwn(posted, error.key) &&
          stored.has(error.key)
        ),
    );
    if (faults.length > 0) throw new ApplyError('invalid', { fields: faults.map(answerFault) });
    // Only required sensitive answers that are stored were missing: the rest passes in `draft` mode.
    checked = validateAnswers(definition, candidate, 'draft');
    if (!checked.ok) throw new ApplyError('invalid', { fields: checked.errors.map(answerFault) });
  }
  const { c2, c3 } = splitByClass(definition, checked.answers);
  const keep = sensitiveKeys.filter((key) => !Object.hasOwn(posted, key) || Object.hasOwn(c3, key));
  // Named by an edit after sending only when the post holds a sensitive answer, re-sealed whether or not
  // its value changed (telling would mean opening it), or posts one empty that a stored row answered.
  const named =
    Object.keys(c3).length > 0 ||
    sensitiveKeys.some((key) => Object.hasOwn(posted, key) && stored.has(key));
  return { extra: c2, sensitive: { answers: c3, keep, named } };
}

/**
 * The posted answers without those of the questions of type `file`. One that is neither empty nor the answer
 * stored is refused as a value the question does not take.
 */
function withoutFiles(
  definition: Definition,
  extra: Answers,
  posted: Record<string, unknown>,
): Record<string, unknown> {
  const files = new Set(
    definition.questions.filter(({ type }) => type === 'file').map(({ key }) => key),
  );
  const faults = definition.questions
    .filter(({ key, type, class: kind }) => {
      if (type !== 'file' || !Object.hasOwn(posted, key)) return false;
      const value = posted[key];
      if (value === undefined || value === null || value === '') return false;
      return kind === 'C3' || value !== extra[key];
    })
    .map(({ key }): FieldError => ({ field: key, code: 'unknown_option' }));
  if (faults.length > 0) throw new ApplyError('invalid', { fields: faults });
  return Object.fromEntries(Object.entries(posted).filter(([key]) => !files.has(key)));
}

/**
 * Saves one step of the person's application (decisions 12 to 15, 25 to 27). The input is checked in
 * `draft` mode while the application is a draft and in `submit` mode once it is sent; a save that carries
 * another version than the row's is refused as `stale`. A draft moves first to a later published version
 * of the questions when there is one (`moved`): the answers it no longer asks are dropped from `extra` and
 * their sensitive rows deleted. Every save raises the version by one. A draft save writes no audit entry;
 * an edit after sending writes `application.edit` and an event `edited` with the names of what changed
 * (core keys, `extra` for the season's answers not marked sensitive, and the kinds `medical`, `pastor`,
 * `guardian`, `sensitive_answer` and `dependents`), copies the person's fields again, and writes a new
 * consent row for a changed answer to photographs or to the newsletter.
 *
 * What changed is compared key by key, whatever the order of an object's keys; a sealed group, or a
 * sensitive answer, is named by its kind when the post holds it, since telling whether its value changed
 * would mean opening it (ruling 17). A save after sending with the same answers writes no entry and no
 * event.
 *
 * It takes connections of `pool` for three transactions in the person's own context or under a system
 * context: the attempt counted (decision 15) and committed before the save, so that a refused save counts
 * too (ruling 22); the save; and, when an edit after sending completed the guardian's part of a minor's
 * application, the guardian's request under `guardian-consent` as a sending makes it (ruling 18, through
 * `askGuardian` with `a.settings` and `a.log`; its refusal is logged and the save stands).
 *
 * Refused: `not-found`, `stale`, `not-editable` (review started), `texts-changed` (a consent's text is
 * another one than the page showed), `limit` (300 saves an hour) with the
 * seconds until the counter's window ends, `invalid` with the fields. Each sealed write goes through
 * `writeSealed` under a savepoint (ruling 21): given the key holder, a refusal by `c3_key_current` (a key
 * retired since the ring was loaded) loads the ring once more and tries the write once more, and a second
 * refusal is thrown as the database gave it; given one ring as it is, its refusal is thrown after the one
 * attempt.
 */
export async function saveStep<C extends Client>(
  pool: Pool<C>,
  ring: RingSource,
  a: SaveArgs,
): Promise<{ application: OwnApplication; moved: boolean }> {
  requireIds({ person: a.person, application: a.application });
  const own = { actor: ownContext({ person: a.person }) };
  // The attempt is counted in a transaction of its own, committed before the save's begins, so that a save
  // refused below (stale, invalid, not editable) still counts for the limit (ruling 22).
  const hit = await withContext(pool, own, (client) =>
    hitCounter(client, {
      name: SAVE_LIMIT,
      key: a.person,
      windowSeconds: 3600,
      limit: SAVES_PER_HOUR,
      secret: a.secret,
    }),
  );
  if (!hit.allowed) {
    throw new ApplyError('limit', { retryAfterSeconds: hit.retryAfterSeconds });
  }

  const saved = await withContext(pool, own, (client) =>
    saveInTransaction(client, ring, { ...a, parts: [{ step: a.step, input: a.input }] }),
  );
  // The guardian's link, once the save that completed the part has committed: a context holds for one
  // whole transaction, and the applicant's own never opens the guardian's details (ruling 18).
  if (saved.askGuardian) {
    const keys = ring instanceof KeyRingHolder ? await ring.ring() : ring;
    await askGuardian(pool, keys, {
      person: a.person,
      application: a.application,
      settings: a.settings,
      log: a.log,
    });
  }
  return { application: saved.application, moved: saved.moved };
}

/** What `saveStep` takes besides the pool and the ring. */
export interface SaveArgs {
  person: string;
  application: string;
  version: number;
  step: StepKey;
  input: unknown;
  /**
   * For the step `consents`: the language the texts were drawn in, which the references name (ruling 59); the
   * person's own without one.
   */
  shown?: Locale | undefined;
  /**
   * For the step `consents`: the references of the texts the page showed. Given, the save is refused as
   * `texts-changed` when they are not the ones that stand (ruling 67).
   */
  texts?: ConsentRefs | undefined;
  /** The counters' secret (decision 15). */
  secret: Uint8Array;
  settings: SubmitSettings;
  log?: Logger | undefined;
}

/** Runs a write of an application; the refusal of its age, which the database checks once more, names the field. */
export async function namingAge<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    const young = ageRefusal(error);
    if (young === undefined) throw error;
    throw new ApplyError('invalid', { fields: [young] });
  }
}

/** Whether these core answers are a minor's on the season's first day, as `application_derive` derives it. */
export function minorWith(core: Readonly<Record<string, unknown>>, startsOn: string): boolean {
  const { birthDate } = core;
  return (
    typeof birthDate === 'string' &&
    isCalendarDate(birthDate) &&
    isCalendarDate(startsOn) &&
    isMinor(birthDate, startsOn)
  );
}

/** One step's posted input, for a save that writes several at once. */
export interface StepInput {
  step: StepKey;
  input: unknown;
}

/** What one write of an application takes: whose, at which version, and the steps it carries. */
export interface WriteArgs {
  person: string;
  application: string;
  version: number;
  /** Each step once, in the order of the form. */
  parts: readonly StepInput[];
  shown?: Locale | undefined;
  texts?: ConsentRefs | undefined;
  /**
   * The files a post of the whole form brings (docs/slices/P1-19.md, rule 10): the asset of each file question
   * it answers, whose `document` row the caller writes in this transaction.
   */
  files?: Readonly<Record<string, string>> | undefined;
}

/**
 * The save's own transaction, on a connection `withContext` gives in the person's own context. The steps are
 * checked one after the other, their faults gathered, and written in one update, with one event and one audit
 * entry. `askGuardian` is set when the save is an edit after sending of a minor's
 * application whose guardian's part was not complete before it and is complete after it (ruling 18).
 */
export async function saveInTransaction(
  client: Client,
  ring: RingSource,
  a: WriteArgs,
): Promise<{ application: OwnApplication; moved: boolean; askGuardian: boolean }> {
  if (a.parts.length === 0 || !a.parts.every(({ step }) => isStepKey(step))) {
    throw new ApplyError('invalid', { fields: [{ field: 'step', code: 'unknown_option' }] });
  }

  const row = await readRow(client, a.person, { application: a.application }, true);
  if (row === undefined) throw new ApplyError('not-found');
  if (row.status !== 'draft' && row.status !== 'submitted') throw new ApplyError('not-editable');
  if (row.version !== a.version) throw new ApplyError('stale');
  const mode: Mode = row.status === 'draft' ? 'draft' : 'submit';

  // The version of the questions: a draft moves to a later published one (decision 12).
  const asked = await questionsOf(client, row);
  const { definition, moved } = asked;
  let { extra } = asked;

  const startsOn = (await seasonStart(client, row.season)) ?? '';
  const parts = await partsOf(client, row.id);
  const facts: StepFacts = {
    startsOn,
    given: { pastor: parts.pastor?.complete === true, guardian: parts.guardian?.complete === true },
  };
  const { phone: ownPhone, phoneCountry: ownCountry } = row.core;
  if (typeof ownPhone === 'string') facts.ownPhone = ownPhone;
  if (typeof ownCountry === 'string') facts.ownCountry = ownCountry;

  // The steps' inputs, checked, and the core with them: the keys a step owns are replaced whole. A fault of one
  // step does not hide the next one's.
  const values: StepValues = { core: {}, complete: {} };
  let sensitive: Awaited<ReturnType<typeof seasonAnswers>>['sensitive'] | undefined;
  const oldExtra = row.extra as Answers;
  let core: Record<string, unknown> = { ...row.core };
  const faults: FieldError[] = [];
  for (const { step, input } of a.parts) {
    if (step === 'season') {
      try {
        const files = a.files ?? {};
        const season = await seasonAnswers(client, row.id, definition, extra, input, mode, files);
        extra = season.extra;
        sensitive = season.sensitive;
      } catch (error) {
        if (!(error instanceof ApplyError) || error.code !== 'invalid') throw error;
        faults.push(...error.fields);
      }
      continue;
    }
    if (step === 'guardian' && !minorWith(core, startsOn)) {
      faults.push({ field: 'guardian', code: 'unknown_field' });
      continue;
    }
    const checked = checkStep(step, input, mode, facts);
    if (!checked.ok) {
      faults.push(...checked.errors);
      continue;
    }
    const owned: readonly string[] = CORE_KEYS_OF[step];
    core = {
      ...Object.fromEntries(Object.entries(core).filter(([key]) => !owned.includes(key))),
      ...checked.values.core,
    };
    if (step === 'consents' && checked.values.core.consents !== undefined) {
      const { consents } = checked.values.core;
      core['consents'] = await withReferences(client, a.person, consents, a.shown, a.texts);
    }
    if (step === 'contact') {
      // The next steps read someone else's number beside the one this save brings.
      const { phone, phoneCountry } = checked.values.core;
      if (phone === undefined) delete facts.ownPhone;
      else facts.ownPhone = phone;
      if (phoneCountry !== undefined) facts.ownCountry = phoneCountry;
    }
    const { complete, ...given } = checked.values;
    Object.assign(values, { ...given, core: { ...values.core, ...given.core } });
    Object.assign(values.complete, complete);
  }
  // A draft's birth date is asked about at every save; a sent one's when it changes, so that an age raised since
  // does not hold up another correction.
  if (mode === 'draft' || !same(row.core['birthDate'], core['birthDate'])) {
    const young = await ageFault(client, { season: row.season, birthDate: core['birthDate'] });
    if (young !== undefined) faults.unshift(young);
  }
  if (faults.length > 0) throw new ApplyError('invalid', { fields: faults });

  const { rows: updated } = await namingAge(() =>
    client.query(
      `update application
        set core = $3::jsonb, extra = $4::jsonb, step = $5, form_definition_id = $6,
            version = version + 1, updated_at = now()
      where id = $1 and version = $2
      returning ${ROW_COLUMNS}`,
      [
        row.id,
        row.version,
        JSON.stringify(core),
        JSON.stringify(extra),
        a.parts.reduce<StepKey | null>((reached, { step }) => furthest(reached, step), row.step),
        asked.id,
      ],
    ),
  );
  const [raw] = updated as RawRow[];
  if (raw === undefined) throw new ApplyError('stale');
  const after = rowOf(raw);

  // The sealed parts, each through its kind's module.
  if (values.medical !== undefined) {
    const { medical } = values;
    await writeSealed(client, ring, (current) =>
      writeMedical(client, current, row.id, medical, values.complete.medical === true),
    );
  }
  if (values.pastor !== undefined) {
    const { pastor } = values;
    await writeSealed(client, ring, (current) =>
      writePastor(client, current, row.id, pastor, values.complete.pastor === true),
    );
  }
  if (values.guardian !== undefined) {
    const { guardian } = values;
    await writeSealed(client, ring, (current) =>
      writeGuardianDetails(client, current, row.id, guardian, values.complete.guardian === true),
    );
  }
  if (moved) await dropUnasked(client, row.id, definition);
  if (sensitive !== undefined) {
    await deleteSensitiveAnswers(client, row.id, sensitive.keep);
    for (const [key, answer] of Object.entries(sensitive.answers)) {
      await writeSealed(client, ring, (current) =>
        writeSensitiveAnswer(client, current, row.id, key, answer),
      );
    }
  }

  // The dependents, replaced whole when the step gives them.
  let dependentsChanged = false;
  if (values.dependents !== undefined) {
    const before = await dependentsOf(client, row.id);
    dependentsChanged = !same(before, values.dependents);
    await client.query(`delete from dependent where application_id = $1`, [row.id]);
    for (const [position, dependent] of values.dependents.entries()) {
      await client.query(
        `insert into dependent (application_id, position, name, age, tshirt_size)
         values ($1, $2, $3, $4, $5)`,
        [row.id, position, dependent.name, dependent.age, dependent.tshirtSize ?? null],
      );
    }
  }

  if (row.status === 'submitted') {
    const changed: string[] = [];
    for (const key of new Set([...Object.keys(row.core), ...Object.keys(core)])) {
      if (!same(row.core[key], core[key])) changed.push(fieldName(key));
    }
    // The season's answers are named as one field: a version may hold more questions than an event names.
    if (!same(oldExtra, extra)) changed.push('extra');
    if (values.medical !== undefined) changed.push('medical');
    if (values.pastor !== undefined) changed.push('pastor');
    if (values.guardian !== undefined) changed.push('guardian');
    if (sensitive?.named === true) changed.push('sensitive_answer');
    if (dependentsChanged) changed.push('dependents');
    if (changed.length > 0) {
      await client.query(
        `insert into application_event (application_id, kind, from_status, to_status, fields)
         values ($1, 'edited', 'submitted', 'submitted', $2::text[])`,
        [row.id, changed],
      );
      await recordChange(client, {
        action: 'application.edit',
        entity: 'application',
        entityId: row.id,
        fields: changed,
      });
    }
    if (COPIED_KEYS.some((key) => !same(row.core[key], core[key]))) {
      await copyToPerson(client, after);
    }
    if (a.parts.some(({ step }) => step === 'consents'))
      await consentChanges(client, after, row.core['consents']);
  }

  const application = await ownOf(client, after);
  // A sent application that is a minor's (made one by this save or an earlier one) asks for the guardian
  // as a sending does, when this save completed the guardian's part: once, at the save that completed it.
  const askGuardian =
    row.status === 'submitted' &&
    after.minor &&
    parts.guardian?.complete !== true &&
    application.parts.guardian?.complete === true;
  return { application, moved, askGuardian };
}

/**
 * Copies to the person what sending copies (decision 26): names, birth date, country and its region, city,
 * T-shirt size and fit, and the phone to their contact row. A key without a value keeps what stands.
 */
export async function copyToPerson(client: Client, row: ApplicationRow): Promise<void> {
  const text = (key: string): string | null => {
    const value = row.core[key];
    return typeof value === 'string' && value !== '' ? value : null;
  };
  const { rows } = await client.query(
    `select region_id::text as region from application where id = $1`,
    [row.id],
  );
  const [derived] = rows as { region: string | null }[];
  await client.query(
    `update person
        set given_name = coalesce($2, given_name),
            family_name = coalesce($3, family_name),
            birth_date = coalesce($4::date, birth_date),
            country = coalesce($5, country),
            region_id = case when $5::text is null then region_id else $6::uuid end,
            city = coalesce($7, city),
            tshirt_size = coalesce($8, tshirt_size),
            tshirt_fit = coalesce($9, tshirt_fit),
            updated_at = now()
      where id = $1`,
    [
      row.person,
      text('givenName'),
      text('familyName'),
      text('birthDate'),
      text('country'),
      derived?.region ?? null,
      text('city'),
      text('tshirtSize'),
      text('tshirtFit'),
    ],
  );
  const phone = text('phone');
  if (phone !== null) {
    await client.query(
      `update person_contact set phone = $2, updated_at = now() where person_id = $1`,
      [row.person, phone],
    );
  }
}

/** The stored consents of `core`, read as this module wrote them. */
export function storedConsents(value: unknown): StoredConsents {
  if (!isPlainObject(value)) return {};
  const stored: StoredConsents = {};
  for (const kind of ['privacy', 'conduct', 'photo', 'newsletter'] as const) {
    const answer = value[kind];
    if (typeof answer === 'boolean') stored[kind] = answer;
  }
  if (isLocale(value['locale'])) stored.locale = value['locale'];
  const refs = value['refs'];
  if (isPlainObject(refs)) {
    const kept: ConsentRefs = {};
    for (const kind of ['privacy', 'conduct', 'photo', 'newsletter'] as const) {
      const ref = refs[kind];
      if (typeof ref === 'string' && TEXT_REF.test(ref)) kept[kind] = ref;
    }
    stored.refs = kept;
  }
  return stored;
}

/**
 * After sending, a changed answer to photographs or to the newsletter is a new consent row (decision 18:
 * a withdrawal is a row with `given = false`); privacy and conduct are not unticked once sent, which
 * `submit` mode holds.
 */
async function consentChanges(client: Client, row: ApplicationRow, before: unknown): Promise<void> {
  const old = storedConsents(before);
  const now = storedConsents(row.core['consents']);
  const locale = now.locale ?? (await personLocale(client, row.person));
  for (const kind of ['photo', 'newsletter'] as const) {
    const given = now[kind] ?? false;
    if ((old[kind] ?? false) === given) continue;
    await client.query(
      `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by)
       values ($1, $2, $3, $4, $5, $6, 'self')`,
      [row.person, row.id, kind, now.refs?.[kind] ?? messageRef(kind, locale), locale, given],
    );
  }
}

// ---------------------------------------------------------------------------------------------------------
// Withdrawing
// ---------------------------------------------------------------------------------------------------------

/** The statuses an applicant withdraws from (decision 24). */
export const WITHDRAWABLE: ReadonlySet<ApplicationStatus> = new Set([
  'submitted',
  'in_review',
  'waitlisted',
  'accepted',
]);

/**
 * Withdraws the person's application (decision 24) from `submitted`, `in_review`, `waitlisted` or
 * `accepted`, in one transaction with its event, its audit entry (`application.withdraw`) and the message
 * `application.withdrawn` to the verified address. Refused: `not-found`, `not-editable` from any other
 * status, `stale` for a `version` that is not the one the applicant may know (`toldVersion`): an answer was told since
 * the page was drawn. The Applicant role stays.
 */
export async function withdrawApplication(
  client: Client,
  a: { person: string; application: string; version: number; settings: TemplateSettings },
): Promise<void> {
  requireIds({ person: a.person, application: a.application });
  const row = await readRow(client, a.person, { application: a.application }, true);
  if (row === undefined) throw new ApplyError('not-found');
  if (!WITHDRAWABLE.has(row.status)) throw new ApplyError('not-editable');
  if (row.toldVersion !== a.version) throw new ApplyError('stale');

  const { rowCount } = await client.query(
    `update application
        set status = 'withdrawn', withdrawn_at = now(), version = version + 1, updated_at = now()
      where id = $1 and version = $2`,
    [row.id, row.version],
  );
  if (rowCount !== 1) throw new ApplyError('stale');
  await client.query(
    `insert into application_event (application_id, kind, from_status, to_status)
     values ($1, 'withdrawn', $2, 'withdrawn')`,
    [row.id, row.status],
  );
  await recordChange(client, {
    action: 'application.withdraw',
    entity: 'application',
    entityId: row.id,
  });
  await sendToApplicant(client, row, 'application.withdrawn', a.settings);
}

/** The applicant's messages: that their application arrived, and one for each status staff move it to. */
export type ApplicantMessage =
  | 'application.received'
  | 'application.in_review'
  | 'application.accepted'
  | 'application.waitlisted'
  | 'application.declined'
  | 'application.withdrawn';

/**
 * Where a message about an application leads: `/applications` naming the season, which opens the application
 * itself, after a code for someone the browser does not know. `/apply/<slug>` is the empty form to them, and a
 * refusal once registration has closed (docs/slices/P1-19.md, "The flow", 4).
 */
export function applicationLink(appOrigin: string, slug: string): string {
  const link = new URL('/applications', appOrigin);
  link.searchParams.set('season', slug);
  return link.href;
}

/**
 * Queues one of the applicant's messages to their verified address in their language, with the season's
 * override, and gives the id of the queued message. Its button leads to the application (`applicationLink`),
 * or to `href` when one is given. No verified address is refused as `not-found`: the applicant's own session
 * carries one, and staff who change a status are told (docs/slices/P1-13.md, decision 11). `act` names the
 * decision the message tells of, which can be taken back while the message waits.
 */
export async function sendToApplicant(
  client: Client,
  row: ApplicationRow,
  key: ApplicantMessage,
  settings: TemplateSettings,
  href?: string,
  act?: string,
): Promise<string> {
  const { rows } = await client.query(
    `select c.email, p.locale, p.given_name
       from person p join person_contact c on c.person_id = p.id
      where p.id = $1 and c.verified_at is not null`,
    [row.person],
  );
  const [contact] = rows as { email: string; locale: string; given_name: string }[];
  if (contact === undefined) throw new ApplyError('not-found');
  const locale: Locale = isLocale(contact.locale) ? contact.locale : 'en';
  const { rows: seasons } = await client.query(`select name, slug from season where id = $1`, [
    row.season,
  ]);
  const [season] = seasons as { name: unknown; slug: string }[];
  if (season === undefined) throw new ApplyError('not-found');
  const givenName = row.core['givenName'];
  return sendTemplate(
    client,
    {
      key,
      recipient: contact.email,
      locale,
      seasonId: row.season,
      values: {
        givenName:
          typeof givenName === 'string' && givenName !== '' ? givenName : contact.given_name,
        season: seasonText(season.name, locale),
        organisation: settings.orgName,
      },
      action: { href: href ?? applicationLink(settings.appOrigin, season.slug) },
      act,
      after: await promisesOf(client, { key, season: row.season, locale }),
    },
    settings,
  );
}

/** The steps a draft has, from what it holds (decision 14). */
export function stepsOfRow(row: ApplicationRow, definition: Definition): StepKey[] {
  const hasDependents = row.core['hasDependents'];
  return stepsFor({
    minor: row.minor,
    hasDependents: typeof hasDependents === 'boolean' ? hasDependents : undefined,
    questions: definition.questions.length,
  });
}
