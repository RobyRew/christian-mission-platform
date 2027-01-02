/**
 * One application as staff read it (docs/slices/P1-13.md, decisions 2, 14 and 17): everything of class C2 at
 * once, under one record. What is sensitive is not here, and nothing here says whether any was given: the
 * groups of `sensitive.ts` and the notes open one by one, each in a context of its own.
 *
 * It runs on the connection `withContext` gives, in a context made for `applications.read`. Opening an
 * application changes nothing of it.
 */
import { isId } from '@platform/core/access/scopes';
import type { SeasonState } from '@platform/core/season/states';
import { recordAccess } from '@platform/db/records';
import type { Definition } from '@platform/forms/definition';
import type { Answers } from '@platform/forms/validate';
import { isLocale, type Locale } from '@platform/i18n';

import { ADULT_AGE } from '../age.ts';
import { type ApplicationStatus, type Client, definitionOf, dependentsOf } from '../application.ts';
import type { ConsentKind } from '../consents.ts';
import type { Dependent, DraftCore } from '../core.ts';
import { APPLICATIONS, BELOW_AGE, Bindings, CONSENT_MISSING, reachOf } from './list.ts';
import type { Status } from './view.ts';

/**
 * Who did something to an application: staff by name, the applicant, the guardian by their link, or the
 * platform itself. A name is null when the context may not read whose it is.
 */
export type Actor =
  | { by: 'staff'; name: string | null }
  | { by: 'applicant' }
  | { by: 'guardian' }
  | { by: 'platform' };

/**
 * What became of the email of a change of status: `held` back by its sender, `waiting` until it goes out,
 * `sent` once a mail server took it, `undelivered` when it was refused, held by a limit or came back,
 * `recalled` when the change was taken back before it left, `lost` when the outbox no longer has it.
 */
export type ChangeMail = 'held' | 'waiting' | 'sent' | 'undelivered' | 'recalled' | 'lost';

/** One line of the history. */
export interface HistoryEvent {
  id: string;
  kind:
    | 'created'
    | 'submitted'
    | 'edited'
    | 'withdrawn'
    | 'guardian_requested'
    | 'guardian_consented'
    | 'guardian_declined'
    | 'guardian_recorded'
    | 'status'
    /** A change of status taken back within its 30 seconds (docs/slices/P1-22.md, 3.1). */
    | 'undone'
    | 'document_added'
    | 'document_removed';
  from: ApplicationStatus | null;
  to: ApplicationStatus | null;
  /** For `edited`: the names of what changed, as `saveStep` writes them. */
  fields: string[];
  actor: Actor;
  at: Date;
  /** For `status`: what became of its email; null for every other kind. */
  mail: ChangeMail | null;
}

/** One answer to one consent. The newest of a kind is the one that counts. */
export interface ConsentRecord {
  kind: ConsentKind;
  given: boolean;
  givenBy: 'self' | 'guardian';
  /** Who recorded a guardian's answer given by phone or on paper; null for any other. */
  recordedBy: string | null;
  /** A guardian's own answer by the link, which went to the address the applicant typed. */
  byLink: boolean;
  /** The language the text was shown or read in. */
  locale: string;
  at: Date;
}

/** A file of the application: one the applicant answered a question with, or one staff added. */
export interface DocumentLine {
  id: string;
  asset: string;
  /** Null when nothing of the name the applicant uploaded it under was left. */
  name: string | null;
  /** The question it answers; null for a file staff added, the only kind staff remove. */
  question: string | null;
  kind: 'image' | 'pdf';
  bytes: number;
  /** An image is `pending` until its variants are made, and `failed` when it could not be opened. */
  state: 'pending' | 'ready' | 'failed';
  at: Date;
}

export interface Detail {
  id: string;
  version: number;
  status: Status;
  season: {
    id: string;
    slug: string;
    name: Record<string, string>;
    /** `YYYY-MM-DD`; null while the season has no first day. */
    startsOn: string | null;
    /** `YYYY-MM-DD`, the day by which everyone who applied has an answer; null when the season names none. */
    answersOn: string | null;
    state: SeasonState;
  };
  region: { id: string; name: Record<string, string> } | null;
  /** Whether it is the acting person's own, which a colleague handles (decision 5). */
  own: boolean;
  /** Full years on the season's first day, computed at this reading. */
  age: number | null;
  minor: boolean;
  /** Younger on that day than the age the season says. */
  belowAge: boolean;
  /** A minor without a guardian's consent in force. */
  consentMissing: boolean;
  returning: boolean;
  /** The verified address; null when there is none, and then a change of status sends no email. */
  email: string | null;
  /** The language the applicant's emails are written in. */
  language: Locale;
  submittedAt: Date;
  updatedAt: Date;
  withdrawnAt: Date | null;
  /**
   * The core answers as sent, but the consents, which are rows of their own below, and the emergency contact, which is
   * read when its own button is pressed (course.ts).
   */
  core: Omit<DraftCore, 'consents' | 'emergency'>;
  /** The questions of the version answered that are not marked sensitive, and the answers to them. */
  questions: Definition;
  extra: Answers;
  /** Those marked sensitive, for whoever opens `readSensitive`; no answer, nor that one exists. */
  sensitiveQuestions: Definition;
  dependents: Dependent[];
  /** Newest first. */
  consents: ConsentRecord[];
  guardian: {
    /** The latest request sent to the guardian; null when none was made. */
    request: {
      at: Date;
      expiresAt: Date;
      usedAt: Date | null;
      supersededAt: Date | null;
      outcome: 'given' | 'declined' | null;
    } | null;
    /** Whether the latest answers to the two required questions are both yes. */
    consentGiven: boolean;
  };
  /** In the order they were added. */
  documents: DocumentLine[];
  /** Newest first. */
  history: HistoryEvent[];
}

interface RawApplication {
  id: string;
  version: number;
  status: Status;
  own: boolean;
  person: string;
  form_definition: string;
  age: number | null;
  below_age: boolean;
  consent_missing: boolean;
  consent_given: boolean;
  returnee: boolean;
  email: string | null;
  language: string;
  submitted_at: Date;
  updated_at: Date;
  withdrawn_at: Date | null;
  core: Record<string, unknown>;
  extra: Answers;
  season: Detail['season'];
  region: Detail['region'];
}

interface RawEvent {
  id: string;
  kind: HistoryEvent['kind'];
  from_status: ApplicationStatus | null;
  to_status: ApplicationStatus | null;
  fields: string[];
  actor_person: string | null;
  created_at: Date;
  mail_held: boolean;
  state: string | null;
}

/** What became of a queued message, from the state of its row (`application_mail_states`). */
function mailOf(event: RawEvent): ChangeMail | null {
  if (event.kind !== 'status') return null;
  if (event.mail_held) return 'held';
  switch (event.state) {
    case 'queued':
    case 'sending':
      return 'waiting';
    case 'sent':
    case 'complained':
      return 'sent';
    case 'recalled':
      return 'recalled';
    case null:
      return 'lost';
    default:
      return 'undelivered';
  }
}

/** The names of the people the history names, by id. The authors of its notes are never among them. */
async function namesOf(client: Client, application: string): Promise<Map<string, string>> {
  const { rows } = await client.query(
    `select person::text as person, given_name, family_name from application_people($1)`,
    [application],
  );
  return new Map(
    (rows as { person: string; given_name: string; family_name: string }[]).map((row) => [
      row.person,
      `${row.given_name} ${row.family_name}`,
    ]),
  );
}

async function historyOf(
  client: Client,
  application: string,
  applicant: string,
  names: ReadonlyMap<string, string>,
): Promise<HistoryEvent[]> {
  const { rows } = await client.query(
    `select e.id::text as id, e.kind, e.from_status, e.to_status, e.fields,
            e.actor_person::text as actor_person, e.created_at, e.mail_held, m.state
       from application_event e
       left join application_mail_states($1) m on m.event = e.id
      where e.application_id = $1
      order by e.created_at desc, e.id desc`,
    [application],
  );
  return (rows as RawEvent[]).map((event) => {
    let actor: Actor;
    if (event.actor_person === applicant) actor = { by: 'applicant' };
    else if (event.actor_person !== null) {
      actor = { by: 'staff', name: names.get(event.actor_person) ?? null };
    } else if (event.kind === 'guardian_consented' || event.kind === 'guardian_declined') {
      actor = { by: 'guardian' };
    } else actor = { by: 'platform' };
    return {
      id: event.id,
      kind: event.kind,
      from: event.from_status,
      to: event.to_status,
      fields: event.fields,
      actor,
      at: event.created_at,
      mail: mailOf(event),
    };
  });
}

async function consentsOf(
  client: Client,
  application: string,
  names: ReadonlyMap<string, string>,
): Promise<ConsentRecord[]> {
  const { rows } = await client.query(
    `select kind, given, given_by, recorded_by::text as recorded_by, locale, created_at
       from consent where application_id = $1
      order by created_at desc, id desc`,
    [application],
  );
  return (
    rows as {
      kind: ConsentKind;
      given: boolean;
      given_by: 'self' | 'guardian';
      recorded_by: string | null;
      locale: string;
      created_at: Date;
    }[]
  ).map((row) => ({
    kind: row.kind,
    given: row.given,
    givenBy: row.given_by,
    recordedBy: row.recorded_by === null ? null : (names.get(row.recorded_by) ?? null),
    byLink: row.given_by === 'guardian' && row.recorded_by === null,
    locale: row.locale,
    at: row.created_at,
  }));
}

async function requestOf(
  client: Client,
  application: string,
): Promise<Detail['guardian']['request']> {
  const { rows } = await client.query(
    `select created_at, expires_at, used_at, superseded_at, outcome
       from guardian_consent_request where application_id = $1
      order by created_at desc, id desc limit 1`,
    [application],
  );
  const [row] = rows as {
    created_at: Date;
    expires_at: Date;
    used_at: Date | null;
    superseded_at: Date | null;
    outcome: 'given' | 'declined' | null;
  }[];
  if (row === undefined) return null;
  return {
    at: row.created_at,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
    supersededAt: row.superseded_at,
    outcome: row.outcome,
  };
}

async function documentsOf(client: Client, application: string): Promise<DocumentLine[]> {
  const { rows } = await client.query(
    `select d.id::text as id, d.asset_id::text as asset, d.name, d.question_key as question,
            m.kind, m.byte_size::float8 as bytes, m.state, d.created_at as at
       from document d join media_asset m on m.id = d.asset_id
      where d.application_id = $1
      order by d.created_at, d.id`,
    [application],
  );
  return rows as DocumentLine[];
}

/**
 * The application as staff read it, or null when there is none the context reaches: unknown, another
 * place's, or a draft, the reader's own among them. The reading is one record with the application's id; null
 * records nothing.
 */
export async function readApplication(client: Client, id: string): Promise<Detail | null> {
  if (!isId(id)) return null;
  const bound = new Bindings();
  const { rows } = await client.query(
    `select a.id::text as id, a.version, a.status, a.person_id = ctx_person() as own,
            a.person_id::text as person, a.form_definition_id::text as form_definition,
            aged.years as age, ${BELOW_AGE} as below_age, ${CONSENT_MISSING} as consent_missing,
            application_guardian_consent(a.id) as consent_given, a.returnee, c.email,
            (select p.locale from person p where p.id = a.person_id) as language,
            a.submitted_at, a.updated_at, a.withdrawn_at, a.core - 'consents' - 'emergency' as core, a.extra,
            jsonb_build_object('id', s.id, 'slug', s.slug, 'name', s.name,
                               'startsOn', s.starts_on, 'answersOn', s.answers_on,
                               'state', s.state) as season,
            case when r.id is not null
                 then jsonb_build_object('id', r.id, 'name', r.name) end as region
       from ${APPLICATIONS}
      where a.id = ${bound.bind(id)} and ${reachOf('applications.read', bound)}`,
    bound.values,
  );
  const [row] = rows as RawApplication[];
  if (row === undefined) return null;

  const { questions } = await definitionOf(client, row.form_definition);
  const names = await namesOf(client, row.id);
  const detail: Detail = {
    id: row.id,
    version: row.version,
    status: row.status,
    season: row.season,
    region: row.region,
    own: row.own,
    age: row.age,
    minor: row.age !== null && row.age < ADULT_AGE,
    belowAge: row.below_age,
    consentMissing: row.consent_missing,
    returning: row.returnee,
    email: row.email,
    language: isLocale(row.language) ? row.language : 'en',
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at,
    withdrawnAt: row.withdrawn_at,
    core: row.core,
    questions: { questions: questions.filter((question) => question.class === 'C2') },
    extra: row.extra,
    sensitiveQuestions: { questions: questions.filter((question) => question.class === 'C3') },
    dependents: await dependentsOf(client, row.id),
    consents: await consentsOf(client, row.id, names),
    guardian: {
      request: await requestOf(client, row.id),
      consentGiven: row.consent_given,
    },
    documents: await documentsOf(client, row.id),
    history: await historyOf(client, row.id, row.person, names),
  };
  await recordAccess(client, {
    kind: 'read',
    subject: 'application',
    filter: { id: row.id },
    rowCount: 1,
  });
  return detail;
}
