/**
 * Sending an application (docs/slices/P1-12.md, decisions 19, 20, 22 and 26).
 *
 * One transaction in the person's own context checks the season's window, the version of the questions,
 * the published texts the consents name and every step in `submit` mode, then sends the row, writes the
 * consents, copies the answers the person carries, writes the event and the audit entry and queues
 * `application.received`. A refusal anywhere rolls all of it back, the message included.
 *
 * For a minor, a second transaction under the context `guardian-consent` asks for the guardian's consent
 * (`requestGuardianConsent`): the applicant's own context never opens the guardian's details, and a context
 * holds for one whole transaction. A refusal of that second transaction leaves the application sent; it is
 * logged by its code and the application's id, never by a value.
 */
import { ownContext } from '@platform/core/access/authorize';
import { createLogger, type Logger } from '@platform/core/log';
import type { KeyRing } from '@platform/db/c3/core';
import { sensitiveAnswerKeys } from '@platform/db/c3/sensitive-answer';
import { type Pool, withContext } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import type { TemplateSettings } from '@platform/email/templates/render';
import type { Definition } from '@platform/forms/definition';
import { currentPublished } from '@platform/forms/store';
import { validateAnswers } from '@platform/forms/validate';

import {
  type ApplicationRow,
  type Client,
  copyToPerson,
  definitionOf,
  dependentsOf,
  namingAge,
  partsOf,
  personLocale,
  publishedRevision,
  readRow,
  requireIds,
  seasonAccepts,
  seasonStart,
  sendToApplicant,
  stepsOfRow,
  storedConsents,
} from './application.ts';
import { ageFault } from './age.ts';
import { APPLICANT_CONSENTS } from './consents.ts';
import { CORE_KEYS_OF, checkStep, type StepFacts } from './core.ts';
import { ApplyError } from './errors.ts';
import { requestGuardianConsent } from './guardian.ts';
import type { StepKey } from './steps.ts';

/** The settings of the two messages: the applicant's, and the guardian's, whose address is C3. */
export type SubmitSettings = TemplateSettings & { addressSecret: Uint8Array };

/** The steps whose input is rebuilt from `core` and checked again at sending. */
function storedInput(step: StepKey, core: Record<string, unknown>): Record<string, unknown> {
  if (step === 'health')
    return core['emergency'] === undefined ? {} : { emergency: core['emergency'] };
  if (step === 'consents') {
    const stored = storedConsents(core['consents']);
    const answers: Record<string, boolean> = {};
    for (const kind of APPLICANT_CONSENTS) {
      const answer = stored[kind];
      if (answer !== undefined) answers[kind] = answer;
    }
    return { consents: answers };
  }
  const input: Record<string, unknown> = {};
  for (const key of CORE_KEYS_OF[step]) {
    if (core[key] !== undefined) input[key] = core[key];
  }
  return input;
}

/**
 * The steps that do not pass `submit` mode (decision 19, step 4): each step's core answers checked again;
 * the medical, the pastor's and, for a minor, the guardian's group by the complete mark of their rows,
 * read through `application_part_state` without opening anything; the dependents; the answers to the
 * season's questions, and for a question marked sensitive and required, that an answer is stored. An answer
 * to a consent kept without the reference of its text was given to none, and is missing (ruling 67). Read
 * from the row as it stands, so that a sent application made a minor's by a save names `guardian` while
 * its guardian's part is not complete (ruling 18).
 */
export async function incompleteSteps(
  client: Client,
  row: ApplicationRow,
  definition: Definition,
): Promise<StepKey[]> {
  const startsOn = (await seasonStart(client, row.season)) ?? '';
  const parts = await partsOf(client, row.id);
  const facts: StepFacts = {
    startsOn,
    given: { pastor: parts.pastor?.complete === true, guardian: parts.guardian?.complete === true },
  };
  const ownPhone = row.core['phone'];
  if (typeof ownPhone === 'string') facts.ownPhone = ownPhone;

  const missing: StepKey[] = [];
  for (const step of stepsOfRow(row, definition)) {
    if (step === 'review') continue;
    if (step === 'season') {
      const plain = {
        ...definition,
        questions: definition.questions.filter((q) => q.class !== 'C3'),
      };
      const checked = validateAnswers(plain, row.extra, 'submit');
      const stored = new Set(await sensitiveAnswerKeys(client, row.id));
      const sensitiveMissing = definition.questions.some(
        (question) => question.class === 'C3' && question.required && !stored.has(question.key),
      );
      if (!checked.ok || sensitiveMissing) missing.push(step);
      continue;
    }
    let input = storedInput(step, row.core);
    if (step === 'dependents') {
      input = { ...input, dependents: await dependentsOf(client, row.id) };
    }
    const checked = checkStep(step, input, 'submit', facts);
    let faults = checked.ok ? [] : checked.errors;
    if (step === 'health') {
      // The medical answers are judged by their row's mark, not opened to be checked again.
      faults = faults.filter((fault) => !fault.field.startsWith('medical'));
      if (parts.medical?.complete !== true) faults.push({ field: 'medical', code: 'required' });
    }
    if (step === 'consents') {
      const { refs, ...answers } = storedConsents(row.core['consents']);
      for (const kind of APPLICANT_CONSENTS) {
        if (answers[kind] !== undefined && refs?.[kind] === undefined) {
          faults.push({ field: `consents.${kind}`, code: 'required' });
        }
      }
    }
    if (faults.length > 0) missing.push(step);
  }
  return missing;
}

/**
 * Sends the person's application (decision 19) with the submission id of the review's form token, which
 * becomes its `idempotency_key` (decision 20). The same submission again answers `already` and changes
 * nothing; another submission for an application already sent is refused as `already`.
 *
 * Refused, with everything rolled back: `not-found`; `stale` for a version that is not the row's; `closed`
 * when the season takes no applications today, or `privacy` or `rules` has no published revision for a
 * consent to name; `form-changed` when a later version of the questions was published; `incomplete` with
 * the steps that do not pass `submit` mode; `invalid` at the birth date for someone the season does not take
 * (./age.ts). A minor's guardian is then asked in a transaction of its own
 * (decision 22); its refusal is logged on `a.log` (a logger of `app` when none is given) and the
 * application stays sent.
 */
export async function submitApplication<C extends Client>(
  pool: Pool<C>,
  ring: KeyRing,
  a: {
    person: string;
    application: string;
    version: number;
    submission: string;
    settings: SubmitSettings;
    log?: Logger | undefined;
  },
): Promise<'submitted' | 'already'> {
  requireIds({ person: a.person, application: a.application, submission: a.submission });
  const sent = await withContext(pool, { actor: ownContext({ person: a.person }) }, (client) =>
    sendInTransaction(client, a),
  );
  if (sent === 'already') return 'already';

  if (sent.minor) await askGuardian(pool, ring, a);
  return 'submitted';
}

/**
 * Asks the guardian of the person's sent application, a minor's, for their consent (decision 22) in a
 * transaction of its own under `guardian-consent` (`requestGuardianConsent`): after sending, and after a
 * save of a sent application that completes the guardian's part (ruling 18). A refusal is logged on `a.log`
 * (a logger of `app` when none is given) by its code and the application's id, never by a value; the
 * application stays as its own transaction left it.
 */
export async function askGuardian<C extends Client>(
  pool: Pool<C>,
  ring: KeyRing,
  a: { person: string; application: string; settings: SubmitSettings; log?: Logger | undefined },
): Promise<void> {
  try {
    await withContext(pool, { system: 'guardian-consent' }, (client) =>
      requestGuardianConsent(client, ring, {
        person: a.person,
        application: a.application,
        settings: a.settings,
      }),
    );
  } catch (error) {
    const log = a.log ?? createLogger({ service: 'app' });
    log.warn('guardian request refused', {
      reason: refusalCode(error),
      application: a.application,
    });
  }
}

/** A refusal named by its code: an `ApplyError`'s, the database's SQLSTATE, or the error's name. */
function refusalCode(error: unknown): string {
  if (error instanceof ApplyError) return error.code;
  if (typeof error === 'object' && error !== null) {
    const { code, name } = error as { code?: unknown; name?: unknown };
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    if (typeof name === 'string' && /^[A-Za-z]{1,40}$/.test(name)) return name;
  }
  return 'error';
}

/**
 * The first transaction, on a connection in the person's own context: the checks, the row sent, the consents,
 * the copy, the records, the message. The one page sends in the transaction that made the draft (`one.ts`).
 */
export async function sendInTransaction(
  client: Client,
  a: {
    person: string;
    application: string;
    version: number;
    submission: string;
    settings: SubmitSettings;
  },
): Promise<'already' | { minor: boolean }> {
  // 1. The row, locked: two sends at once take turns.
  const row = await readRow(client, a.person, { application: a.application }, true);
  if (row === undefined) throw new ApplyError('not-found');
  if (row.status !== 'draft') {
    if (row.idempotencyKey === a.submission) return 'already';
    throw new ApplyError('already');
  }
  if (row.version !== a.version) throw new ApplyError('stale');

  // 2. The season's window, in its own time zone.
  if (!(await seasonAccepts(client, row.season))) throw new ApplyError('closed');

  // 3. The version is the current one; the consents' texts are published.
  const current = await currentPublished(client, row.season, 'application');
  if (current === null) throw new ApplyError('closed');
  if (current.id !== row.formDefinitionId) throw new ApplyError('form-changed');
  const privacy = await publishedRevision(client, 'privacy');
  const rules = await publishedRevision(client, 'rules');
  if (privacy === undefined || rules === undefined) throw new ApplyError('closed');

  // 4. Every step in `submit` mode.
  const definition = await definitionOf(client, row.formDefinitionId);
  const missing = await incompleteSteps(client, row, definition);
  if (missing.length > 0) throw new ApplyError('incomplete', { steps: missing });

  // 5. The age on the season's first day, asked for a draft of any age: the season's may be younger than it.
  const young = await ageFault(client, { season: row.season, birthDate: row.core['birthDate'] });
  if (young !== undefined) throw new ApplyError('invalid', { fields: [young] });

  // 6. The row sent.
  const { rows } = await namingAge(() =>
    client.query(
      `update application
          set status = 'submitted', submitted_at = now(), idempotency_key = $3,
              version = version + 1, updated_at = now()
        where id = $1 and version = $2
        returning minor`,
      [row.id, row.version, a.submission],
    ),
  );
  const [updated] = rows as { minor: boolean }[];
  if (updated === undefined) throw new ApplyError('stale');

  // 7. The consents as given, each with the text it was given to; the copy to the person. No reference is
  // filled in here: an answer without one was refused above, and a question never answered under any text
  // (the newsletter's alone may be) leaves no row.
  const consents = storedConsents(row.core['consents']);
  const locale = consents.locale ?? (await personLocale(client, a.person));
  for (const kind of APPLICANT_CONSENTS) {
    const ref = consents.refs?.[kind];
    if (ref === undefined) continue;
    await client.query(
      `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by)
       values ($1, $2, $3, $4, $5, $6, 'self')`,
      [a.person, row.id, kind, ref, locale, consents[kind] ?? false],
    );
  }
  await copyToPerson(client, row);

  // 8. The event and the audit entry: no field, no value.
  await client.query(
    `insert into application_event (application_id, kind, from_status, to_status)
     values ($1, 'submitted', 'draft', 'submitted')`,
    [row.id],
  );
  await recordChange(client, {
    action: 'application.submit',
    entity: 'application',
    entityId: row.id,
  });

  // 9. The confirmation, queued with the rest.
  await sendToApplicant(client, row, 'application.received', a.settings);
  return { minor: updated.minor };
}
