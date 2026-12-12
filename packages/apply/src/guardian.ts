/**
 * The guardian's consent (docs/slices/P1-12.md, decisions 18 and 22): the request by email under the
 * context `guardian-consent`, what the guardian's page shows for a token, the guardian's answer by the
 * link, and staff's record of a consent given by phone or on paper.
 *
 * Each takes the connection `withContext` gives. The request and the link run under `guardian-consent`,
 * through the definer functions of `0021_application.sql`, which give nothing under any other context. The
 * guardian's details are opened for the request alone, by the guardian's module of `@platform/db/c3`, which
 * records the opening first; they go to the email and nowhere else: not to a return value, an error, a log
 * line, an event or an audit entry. The token is never stored; only its SHA-256 reaches the database, and
 * the token itself only the email's link.
 */
import { randomUUID } from 'node:crypto';

import { isId } from '@platform/core/access/scopes';
import type { JsonValue, KeyRing } from '@platform/db/c3/core';
import {
  insertGuardianEvidence,
  openGuardianForRequest,
  sealGuardianEvidence,
} from '@platform/db/c3/guardian';
import { recordChange } from '@platform/db/records';
import { isMailAddress } from '@platform/email/message';
import { sendTemplate, type TemplateSettings } from '@platform/email/templates/render';
import { charCount, normaliseText } from '@platform/forms/text';
import { isLocale, type Locale } from '@platform/i18n';

import { type Client, messageRef, requireIds, seasonText } from './application.ts';
import { GUARDIAN_CONSENTS, type GuardianConsent } from './consents.ts';
import { ApplyError } from './errors.ts';
import { newGuardianToken } from './token.ts';

/** What the guardian's page shows for a token: never a value of the guardian's own details. */
export interface GuardianView {
  /** The request's id. */
  request: string;
  /** The applicant's given name. */
  givenName: string;
  /** The season's name in each language it has. */
  seasonName: Record<string, string>;
  /** The language of the request. */
  locale: Locale;
  /** Whether the link can still be used: not used, not superseded, not expired, the application open. */
  live: boolean;
}

/** The four answers of a guardian's consent as staff heard them (04 §4.3). */
export interface GuardianAnswers {
  processing: boolean;
  rules: boolean;
  photo: boolean;
  chat: boolean;
}

/** The longest note staff write beside a consent recorded by phone or on paper. */
export const NOTE_LIMIT = 2000;

/** The outcomes of a guardian's answer and the ways staff hear one, checked again at run time. */
const OUTCOMES: readonly string[] = ['given', 'declined'];
const METHODS: readonly string[] = ['phone', 'paper'];

/** Only a `true` is a yes: an answer of another type is a no. */
function isTrue(value: unknown): boolean {
  return value === true;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function namesOf(value: unknown): Record<string, string> {
  if (!isPlainObject(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** `guardian_request_issue` for a digest, in a language: `issued`, `limit` or `gone`. */
async function issueRequest(
  client: Client,
  a: { application: string; person: string; hash: Uint8Array; locale: Locale },
): Promise<string> {
  const { rows } = await client.query(`select guardian_request_issue($1, $2, $3, $4) as answer`, [
    a.application,
    a.person,
    Buffer.from(a.hash),
    a.locale,
  ]);
  const [row] = rows as { answer: string }[];
  return row?.answer ?? 'gone';
}

/**
 * What `guardian_request_issue` would answer now, with nothing of it kept: the call is made for a digest
 * of its own under a savepoint and taken back. The request's language is in the guardian's details, which
 * are not opened yet, so the check names English; the limits and the application's state do not depend on
 * it. Throws `limit` or `not-found` as the request would.
 */
async function checkIssue(
  client: Client,
  a: { application: string; person: string },
): Promise<void> {
  await client.query('savepoint guardian_request_check');
  let answer: string;
  try {
    answer = await issueRequest(client, { ...a, hash: newGuardianToken().hash, locale: 'en' });
  } finally {
    await client.query('rollback to savepoint guardian_request_check');
    await client.query('release savepoint guardian_request_check');
  }
  if (answer === 'limit') throw new ApplyError('limit');
  if (answer !== 'issued') throw new ApplyError('not-found');
}

/**
 * Asks the guardian of the person's sent application, a minor's, for their consent (decision 22), on the
 * connection of a transaction under the context `guardian-consent`. The request's limits (3 in 24 hours,
 * 10 in all) and the application's state are checked first, under the request's lock, with nothing kept;
 * only then are the details opened (the opening recorded under that context) (ruling 20). A request is
 * then issued superseding the live one, recorded (`application.guardian_request`), and
 * `guardian.consent_request` is queued to the guardian's address in the guardian's language, its button
 * the guardian's link.
 *
 * Answers `issued`; `no-email` when the details hold no email, with no request written (staff then record
 * the consent by phone or on paper); `not-sent` when the queueing of the email is refused after the
 * opening: the opening's record, the request and its audit entry are kept, the email is not, and the
 * transaction can commit.
 *
 * Refused, with nothing opened: `not-found` when the application is not the person's, a minor's, sent and
 * not yet decided, or has no details; `limit` when a link was asked for too often. Outside the context
 * `guardian-consent` the guardian's module refuses before anything is read.
 */
export async function requestGuardianConsent(
  client: Client,
  ring: KeyRing,
  a: {
    person: string;
    application: string;
    settings: TemplateSettings & { addressSecret: Uint8Array };
  },
): Promise<'issued' | 'no-email' | 'not-sent'> {
  requireIds({ person: a.person, application: a.application });
  const ids = { application: a.application, person: a.person };
  const details = await openGuardianForRequest(client, ring, a.application, a.person, () =>
    checkIssue(client, ids),
  );
  if (details === null) throw new ApplyError('not-found');
  const email = details['email'];
  if (typeof email !== 'string' || !isMailAddress(email)) return 'no-email';
  const named = details['name'];
  const guardianName = typeof named === 'string' ? named : '';
  const chosen = details['locale'];
  const locale: Locale = isLocale(chosen) ? chosen : 'en';

  const { token, hash } = newGuardianToken();
  // The lock `guardian_request_details` took is held to the end of the transaction, so this answers as the
  // check did; another answer refuses the whole call.
  const issued = await issueRequest(client, { ...ids, hash, locale });
  if (issued === 'limit') throw new ApplyError('limit');
  if (issued !== 'issued') throw new ApplyError('not-found');
  await recordChange(client, {
    action: 'application.guardian_request',
    entity: 'application',
    entityId: a.application,
  });

  // The email under a savepoint: a refusal takes back the email alone, so that the opening's record stays
  // with the request it was made for.
  await client.query('savepoint guardian_request_email');
  try {
    // The applicant's given name and the season's name, as the guardian's page shows them.
    const { rows: views } = await client.query(
      `select given_name, season_name from guardian_request_view($1)`,
      [Buffer.from(hash)],
    );
    const [view] = views as { given_name: string; season_name: unknown }[];
    if (view === undefined) throw new ApplyError('not-found');
    const message = await sendTemplate(
      client,
      {
        key: 'guardian.consent_request',
        recipient: email,
        locale,
        values: {
          guardianName,
          applicantName: view.given_name,
          season: seasonText(view.season_name, locale),
          organisation: a.settings.orgName,
        },
        action: { href: new URL(`/guardian/${token}`, a.settings.appOrigin).href },
      },
      a.settings,
    );
    // The request names its message, so that the applicant's page can say what became of it.
    const { rows } = await client.query(`select guardian_request_mailed($1, $2) as named`, [
      Buffer.from(hash),
      message,
    ]);
    if ((rows as { named: boolean }[])[0]?.named !== true) throw new ApplyError('not-found');
  } catch {
    await client.query('rollback to savepoint guardian_request_email');
    return 'not-sent';
  }
  await client.query('release savepoint guardian_request_email');
  return 'issued';
}

/**
 * What the guardian's page shows for the digest of a token, on the connection of a transaction under
 * `guardian-consent`: the applicant's given name, the season's name, the request's language and whether
 * the link can still be used; null for an unknown token and under any other context.
 */
export async function viewGuardianRequest(
  client: Client,
  tokenHash: Uint8Array,
): Promise<GuardianView | null> {
  if (!(tokenHash instanceof Uint8Array) || tokenHash.length !== 32) return null;
  const { rows } = await client.query(
    `select request::text as request, given_name, season_name, locale, live
       from guardian_request_view($1)`,
    [Buffer.from(tokenHash)],
  );
  const [row] = rows as {
    request: string;
    given_name: string;
    season_name: unknown;
    locale: string;
    live: boolean;
  }[];
  if (row === undefined) return null;
  return {
    request: row.request,
    givenName: row.given_name,
    seasonName: namesOf(row.season_name),
    locale: isLocale(row.locale) ? row.locale : 'en',
    live: row.live,
  };
}

/** The answers the definer function takes: under each kind, whether it was given and the text shown. */
function guardianAnswers(
  given: Readonly<Record<GuardianConsent, boolean>>,
  locale: Locale,
): Record<GuardianConsent, { given: boolean; text_ref: string }> {
  const answers = {} as Record<GuardianConsent, { given: boolean; text_ref: string }>;
  for (const kind of GUARDIAN_CONSENTS) {
    answers[kind] = { given: given[kind], text_ref: messageRef(kind, locale) };
  }
  return answers;
}

/**
 * Records the guardian's answer given by the link (decision 22), on the connection of a transaction under
 * `guardian-consent`: `given` writes the four consents (processing and rules given, photographs and chat as
 * answered), `declined` the two required ones as not given; with them one sealed evidence row
 * (`{ method: 'link', request, at, outcome }`), the request used, an event, and the audit entry
 * `application.guardian_consent` under the system context. The texts are named in the request's language,
 * the one the guardian's page is shown in and the one stored with them, whatever `locale` the caller passes
 * (ruling 19). An unknown, expired, used or superseded token answers `gone` and writes nothing.
 */
export async function confirmGuardianConsent(
  client: Client,
  ring: KeyRing,
  a: {
    tokenHash: Uint8Array;
    outcome: 'given' | 'declined';
    answers: { photo: boolean; chat: boolean };
    locale: Locale;
  },
): Promise<'recorded' | 'gone'> {
  if (!OUTCOMES.includes(a.outcome)) {
    throw new ApplyError('invalid', { fields: [{ field: 'outcome', code: 'unknown_option' }] });
  }
  const view = await viewGuardianRequest(client, a.tokenHash);
  if (view?.live !== true) return 'gone';

  // The texts are named in the request's language, the one the definer function stores beside them,
  // whatever language the caller names (ruling 19).
  const locale = view.locale;
  const consenting = a.outcome === 'given';
  const answers = guardianAnswers(
    {
      guardian_processing: consenting,
      guardian_rules: consenting,
      guardian_photo: consenting && isTrue(a.answers.photo),
      guardian_chat: consenting && isTrue(a.answers.chat),
    },
    locale,
  );
  const evidenceId = randomUUID();
  const evidence: JsonValue = {
    method: 'link',
    request: view.request,
    at: new Date().toISOString(),
    outcome: a.outcome,
  };
  const { keyId, sealed } = sealGuardianEvidence(ring, evidenceId, evidence);
  // The function locks the request's row for update and checks it again under that lock: that lock is
  // the serialisation of a confirmation with an issue's supersede and with another confirmation of the
  // same token, each reading the other's committed change (ruling 28).
  const { rows } = await client.query(
    `select guardian_request_confirm($1, $2, $3::jsonb, $4, $5, $6) as answer`,
    [
      Buffer.from(a.tokenHash),
      a.outcome,
      JSON.stringify(answers),
      evidenceId,
      keyId,
      Buffer.from(sealed),
    ],
  );
  const [confirmed] = rows as { answer: string }[];
  if (confirmed?.answer !== 'recorded') return 'gone';
  // The request names the consent: its application is not readable under this context.
  await recordChange(client, {
    action: 'application.guardian_consent',
    entity: 'guardian_consent_request',
    entityId: view.request,
  });
  return 'recorded';
}

/**
 * Staff's record of a guardian's consent given by phone or on paper (decision 22; APL-08), on the
 * connection of a transaction under a context made for `applications.record_consent` that reaches the
 * application's season: the four consents with `recorded_by` the staff member, the evidence sealed
 * (`{ method, note, document, at }`), an event `guardian_recorded` and the audit entry
 * `application.guardian_consent`. The texts are named in `locale` (English when none is given), the
 * language staff read them in. The database refuses it under any other context; an application the
 * context does not see is `not-found`, and a note longer than 2,000 code points or holding markup is
 * `invalid`.
 */
export async function recordGuardianConsent(
  client: Client,
  ring: KeyRing,
  a: {
    application: string;
    answers: GuardianAnswers;
    method: 'phone' | 'paper';
    note?: string | undefined;
    document?: string | undefined;
    locale?: Locale | undefined;
  },
): Promise<void> {
  requireIds({ application: a.application });
  if (!METHODS.includes(a.method)) {
    throw new ApplyError('invalid', { fields: [{ field: 'method', code: 'unknown_option' }] });
  }
  if (a.document !== undefined && !isId(a.document)) {
    throw new ApplyError('invalid', { fields: [{ field: 'document', code: 'wrong_type' }] });
  }
  let note: string | undefined;
  if (a.note !== undefined) {
    const normalised = normaliseText(a.note, true);
    if ('error' in normalised) {
      throw new ApplyError('invalid', { fields: [{ field: 'note', code: normalised.error }] });
    }
    if (charCount(normalised.text) > NOTE_LIMIT) {
      throw new ApplyError('invalid', { fields: [{ field: 'note', code: 'too_long' }] });
    }
    if (normalised.text !== '') note = normalised.text;
  }

  const { rows } = await client.query(
    `select person_id::text as person from application where id = $1`,
    [a.application],
  );
  const [row] = rows as { person: string }[];
  if (row === undefined) throw new ApplyError('not-found');

  const locale: Locale = a.locale !== undefined && isLocale(a.locale) ? a.locale : 'en';
  const answers = guardianAnswers(
    {
      guardian_processing: isTrue(a.answers.processing),
      guardian_rules: isTrue(a.answers.rules),
      guardian_photo: isTrue(a.answers.photo),
      guardian_chat: isTrue(a.answers.chat),
    },
    locale,
  );
  for (const kind of GUARDIAN_CONSENTS) {
    await client.query(
      `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by, recorded_by)
       values ($1, $2, $3, $4, $5, $6, 'guardian', public.ctx_person())`,
      [row.person, a.application, kind, answers[kind].text_ref, locale, answers[kind].given],
    );
  }

  const evidence: Record<string, JsonValue> = { method: a.method, at: new Date().toISOString() };
  if (note !== undefined) evidence['note'] = note;
  if (a.document !== undefined) evidence['document'] = a.document;
  await insertGuardianEvidence(client, ring, { applicationId: a.application, value: evidence });

  await client.query(
    `insert into application_event (application_id, kind) values ($1, 'guardian_recorded')`,
    [a.application],
  );
  await recordChange(client, {
    action: 'application.guardian_consent',
    entity: 'application',
    entityId: a.application,
  });
}
