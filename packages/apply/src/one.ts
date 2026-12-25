/**
 * The application posted whole (docs/slices/P1-19.md, "The flow"): one post of the page is checked, and once
 * its person is known it is made and sent in one transaction, or saved over what was sent.
 *
 * `checkOne` holds the whole post in `submit` mode and writes nothing: it takes no person and reads none, so it
 * runs before an address is proven. `sendOne` and `editOne` act in the person's own context, through the
 * functions the steps had (`application.ts`, `submit.ts`), so the rules of sending, of a minor, of the consents
 * and of the sealed answers are theirs. A refusal is an `ApplyError`: codes and names of fields, never a value.
 */
import { ownContext } from '@platform/core/access/authorize';
import type { Logger } from '@platform/core/log';
import { sensitiveAnswerKeys } from '@platform/db/c3/sensitive-answer';
import { type Pool, withContext } from '@platform/db/context';
import { hitCounter } from '@platform/db/rate-counter';
import type { Definition } from '@platform/forms/definition';
import { currentPublished } from '@platform/forms/store';
import { validateAnswers } from '@platform/forms/validate';
import type { Locale } from '@platform/i18n';
import { isCountry } from '@platform/i18n/countries';
import { cleanName } from '@platform/media/upload';

import {
  answerFault,
  type Client,
  type ConsentRefs,
  consentRefs,
  minorWith,
  partsOf as partStates,
  readRow,
  requireIds,
  SAVE_LIMIT,
  SAVES_PER_HOUR,
  saveInTransaction,
  seasonAccepts,
  startApplication,
  type StepInput,
} from './application.ts';
import { APPLICANT_CONSENTS } from './consents.ts';
import { checkStep, type FieldError, type StepFacts, stepOfName } from './core.ts';
import { ApplyError } from './errors.ts';
import { KeyRingHolder, type RingSource } from './keys.ts';
import { countryOfPhone, toE164 } from './phone.ts';
import { STEP_KEYS, type StepKey } from './steps.ts';
import { askGuardian, sendInTransaction, type SubmitSettings } from './submit.ts';

/** What the names of the season's questions start with in a post, and in the faults given back. */
export const QUESTION_PREFIX = 'q.';

/** One post of the page, its control fields left out. */
export interface OneInput {
  /** The core fields by the names they were posted under. */
  fields: Readonly<Record<string, unknown>>;
  /** The answers to the season's questions by their keys, as `readAnswers` gives them; no file. */
  answers: Readonly<Record<string, unknown>>;
  /** The keys of the file questions the post brings a file for. */
  files: ReadonlySet<string>;
}

/** What a post is checked against. */
export interface OneFacts {
  /** The season's first day, `YYYY-MM-DD`, or an empty text. */
  startsOn: string;
  /** The season's questions; an application that was sent keeps the version it answered. */
  definition: Definition;
  /** What stands already, for someone who edits: the sealed groups, and the keys of the questions answered. */
  given: { pastor: boolean; guardian: boolean; answers: ReadonlySet<string> };
}

/** What someone who has applied nowhere has given: nothing. */
export const NOTHING_GIVEN: OneFacts['given'] = {
  pastor: false,
  guardian: false,
  answers: new Set(),
};

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The country of residence filled in when it was left empty: the one of the phone's selector, or of a number
 * typed with its `+` (APL-07).
 */
function withResidence(fields: Readonly<Record<string, unknown>>): Record<string, unknown> {
  if (textOf(fields['country']) !== '') return { ...fields };
  const picked = textOf(fields['phoneCountry']);
  const number = toE164(picked, textOf(fields['phone']));
  const country = number === undefined ? picked : (countryOfPhone(number, picked) ?? picked);
  return country === '' ? { ...fields } : { ...fields, country };
}

/** The post by the steps that hold its fields, and the names no step has. */
function byStep(input: OneInput): {
  steps: Map<StepKey, Record<string, unknown>>;
  unknown: string[];
} {
  const steps = new Map<StepKey, Record<string, unknown>>();
  const unknown: string[] = [];
  for (const [name, value] of Object.entries(withResidence(input.fields))) {
    const step = stepOfName(name);
    if (step === undefined) {
      unknown.push(name);
      continue;
    }
    const known = steps.get(step);
    if (known === undefined) steps.set(step, { [name]: value });
    else known[name] = value;
  }
  return { steps, unknown };
}

const REVIEW: StepKey = 'review';

/** How much of a name the form does not have is written back. */
const UNKNOWN_SHOWN = 100;

/** The steps a post is written as, in the order of the form: the guardian's for a minor alone. */
function partsOf(input: OneInput, minor: boolean): StepInput[] {
  const { steps } = byStep(input);
  return STEP_KEYS.flatMap((step): StepInput[] => {
    if (step === REVIEW || (step === 'guardian' && !minor)) return [];
    if (step === 'season') return [{ step, input: input.answers }];
    return [{ step, input: steps.get(step) ?? {} }];
  });
}

/** The answers to the questions as they stand for a check in `submit` mode, each fault under its posted name. */
function questionFaults(input: OneInput, facts: OneFacts): FieldError[] {
  const { definition, given } = facts;
  // A file travels beside the answers, and one marked sensitive is asked for nowhere (P1-12, decision 28).
  const files = definition.questions.filter(({ type }) => type === 'file');
  const written: Definition = {
    ...definition,
    questions: definition.questions.filter(({ type }) => type !== 'file'),
  };
  const checked = validateAnswers(written, { ...input.answers }, 'submit');
  const faults = checked.ok
    ? []
    : checked.errors.filter(
        ({ key, code }) =>
          // An edit that leaves a question out keeps its answer; one that empties it does not.
          !(code === 'required' && !Object.hasOwn(input.answers, key) && given.answers.has(key)),
      );
  const missing = files.filter(
    ({ key, required, class: kind }) =>
      required && kind !== 'C3' && !input.files.has(key) && !given.answers.has(key),
  );
  const strange = [...input.files]
    .filter((key) => !files.some((question) => question.key === key && question.class !== 'C3'))
    .slice(0, 1)
    .map((key) => key.slice(0, UNKNOWN_SHOWN));
  return [
    ...faults.map(answerFault),
    ...missing.map(({ key }): FieldError => ({ field: key, code: 'required' })),
    ...strange.map((field): FieldError => ({ field, code: 'unknown_field' })),
  ].map((fault) => ({ ...fault, field: `${QUESTION_PREFIX}${fault.field}` }));
}

/**
 * The birth date among the fields of the first step, or `undefined` for one that is missing or not right. A fault
 * elsewhere in the step does not hide it.
 */
function bornOf(about: Readonly<Record<string, unknown>>, facts: StepFacts): string | undefined {
  const born = checkStep(
    'about',
    Object.fromEntries(Object.entries(about).filter(([name]) => name.startsWith('birthDate'))),
    'draft',
    facts,
  );
  return born.ok ? born.values.core.birthDate : undefined;
}

/** The birth date a whole post gives, whatever else is wrong with it: what `ageFault` of ./age.ts is asked with. */
export function birthDateOf(input: OneInput, startsOn: string): string | undefined {
  return bornOf(byStep(input).steps.get('about') ?? {}, {
    startsOn,
    given: { pastor: false, guardian: false },
  });
}

/** What a post that passes says of its sender before anyone is looked for: the names that make a person. */
export interface OneChecked {
  givenName: string;
  familyName: string;
  minor: boolean;
}

/**
 * Checks a whole post as sending asks (rule 1): every step in `submit` mode, in the order of the form, the
 * guardian's when the birth date makes the person a minor on the season's first day, and the season's
 * questions. Every fault is given, one a field, the field named as it was posted; of the names the form does not
 * have, the first alone. Pure.
 */
export function checkOne(
  input: OneInput,
  facts: OneFacts,
): { ok: true; checked: OneChecked } | { ok: false; errors: FieldError[] } {
  const { steps, unknown } = byStep(input);
  // The names the form does not have are one fault, of the first, cut short: whoever posts them has proven
  // nothing, and each would be written back.
  const errors: FieldError[] = unknown
    .slice(0, 1)
    .map((field) => ({ field: field.slice(0, UNKNOWN_SHOWN), code: 'unknown_field' }));
  const step: StepFacts = {
    startsOn: facts.startsOn,
    given: { pastor: facts.given.pastor, guardian: facts.given.guardian },
  };
  let minor = false;
  let names = { givenName: '', familyName: '' };
  for (const key of STEP_KEYS) {
    if (key === REVIEW || (key === 'guardian' && !minor)) continue;
    if (key === 'season') {
      errors.push(...questionFaults(input, facts));
      continue;
    }
    const result = checkStep(key, steps.get(key) ?? {}, 'submit', step);
    if (!result.ok) {
      errors.push(...result.errors);
      // A fault of the applicant's own number leaves its country, in which the others' numbers are read.
      const picked = textOf(steps.get(key)?.['phoneCountry']);
      if (key === 'contact' && isCountry(picked)) step.ownCountry = picked;
      if (key !== 'about') continue;
      // A fault elsewhere in the first section leaves a birth date that is right, which the guardian's hangs on.
      minor = minorWith({ birthDate: bornOf(steps.get(key) ?? {}, step) }, facts.startsOn);
      continue;
    }
    const { core } = result.values;
    if (key === 'about') {
      minor = minorWith(core, facts.startsOn);
      names = { givenName: core.givenName ?? '', familyName: core.familyName ?? '' };
    }
    if (key === 'contact') {
      if (core.phone !== undefined) step.ownPhone = core.phone;
      if (core.phoneCountry !== undefined) step.ownCountry = core.phoneCountry;
    }
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, checked: { ...names, minor } };
}

/**
 * Whether the texts the page showed are the ones that stand, and each is published: `closed` when a page a
 * consent names has no published revision, `texts-changed` when the page drew another. Read of pages alone.
 */
export async function checkTexts(
  client: Client,
  a: { locale: Locale; drawn: ConsentRefs | undefined },
): Promise<void> {
  const refs = await consentRefs(client, a.locale);
  if (APPLICANT_CONSENTS.some((kind) => refs[kind] === undefined)) throw new ApplyError('closed');
  if (a.drawn === undefined || APPLICANT_CONSENTS.some((kind) => a.drawn?.[kind] !== refs[kind])) {
    throw new ApplyError('texts-changed');
  }
}

/** A file of the post, stored already as a private asset. */
export interface OneFile {
  question: string;
  asset: string;
  /** As it was uploaded; cleaned here. */
  name: string;
}

/** What `sendOne` and `editOne` take beside the pool and the ring. */
export interface OneWrite {
  person: string;
  /** The season's id. */
  season: string;
  input: OneInput;
  files: readonly OneFile[];
  /** The language the consents' texts were drawn in, and their references. */
  shown: Locale;
  texts: ConsentRefs | undefined;
  settings: SubmitSettings;
  log?: Logger | undefined;
}

/** What an application holds already, as a check of a whole post takes it. No value is opened. */
export async function givenOf(
  client: Client,
  row: { id: string; extra: Readonly<Record<string, unknown>> },
): Promise<OneFacts['given']> {
  const parts = await partStates(client, row.id);
  const sealed = await sensitiveAnswerKeys(client, row.id);
  return {
    pastor: parts.pastor?.complete === true,
    guardian: parts.guardian?.complete === true,
    answers: new Set([...Object.keys(row.extra), ...sealed]),
  };
}

/** The rows that say whose the files are; gives the assets the questions named before. */
async function writeFiles(
  client: Client,
  a: { person: string; application: string; files: readonly OneFile[] },
): Promise<string[]> {
  const replaced: string[] = [];
  for (const { question, asset, name } of a.files) {
    const { rows } = await client.query(
      `delete from document where application_id = $1 and question_key = $2
       returning asset_id::text as asset`,
      [a.application, question],
    );
    replaced.push(...(rows as { asset: string }[]).map((held) => held.asset));
    await client.query(
      `insert into document (application_id, question_key, asset_id, uploaded_by, name)
       values ($1, $2, $3, $4, $5)`,
      [a.application, question, asset, a.person, cleanName(name)],
    );
  }
  return replaced;
}

function assetsOf(files: readonly OneFile[]): Record<string, string> {
  return Object.fromEntries(files.map(({ question, asset }) => [question, asset]));
}

/** What a sending gave: `sent` with the application, or `exists`, the one the person had sent already. */
export interface OneSent {
  state: 'sent' | 'exists';
  application: string;
  /** The assets of files a draft held before, which nothing names any more. */
  replaced: string[];
}

/**
 * Makes the person's application for the season and sends it, in one transaction in their own context: the row,
 * its answers, the files' rows, the consents, the event, the audit and the confirmation, or none of them. The
 * person was found by their account or by a code (rule 6). A draft of an earlier form is written over and sent.
 * With an application sent already nothing changes: `sent` for this same `submission`, `exists` otherwise.
 *
 * Refused: `closed`, `texts-changed`, `form-changed` when the season's questions are not the ones the post was
 * checked against (`definition`, their version's id), `invalid` with the fields. A minor's guardian is asked
 * after, as after every sending.
 */
export async function sendOne<C extends Client>(
  pool: Pool<C>,
  ring: RingSource,
  a: OneWrite & { submission: string; definition: string },
): Promise<OneSent> {
  requireIds({ person: a.person, season: a.season, submission: a.submission });
  // The ring before the transaction takes its connection, so that a load never waits for the one held here.
  const keys = ring instanceof KeyRingHolder ? await ring.ring() : ring;
  const done = await withContext<OneSent & { minor: boolean }, C>(
    pool,
    { actor: ownContext({ person: a.person }) },
    async (client) => {
      const own = await readRow(client, a.person, { season: a.season }, true);
      if (own !== undefined && own.status !== 'draft') {
        const state = own.idempotencyKey === a.submission ? 'sent' : 'exists';
        return { state, application: own.id, replaced: [], minor: false };
      }
      if (!(await seasonAccepts(client, a.season))) throw new ApplyError('closed');
      const current = await currentPublished(client, a.season, 'application');
      if (current === null) throw new ApplyError('closed');
      if (current.id !== a.definition) throw new ApplyError('form-changed');

      const about = byStep(a.input).steps.get('about') ?? {};
      const row =
        own ??
        (await startApplication(client, keys, { person: a.person, season: a.season, about }));
      const replaced = await writeFiles(client, {
        person: a.person,
        application: row.id,
        files: a.files,
      });
      // The birth date decides whether the guardian's part is written, as it decided its check.
      const facts: OneFacts = {
        startsOn: await startOf(client, a.season),
        definition: current.definition,
        given: own === undefined ? NOTHING_GIVEN : await givenOf(client, own),
      };
      const checked = checkOne(a.input, facts);
      if (!checked.ok) throw new ApplyError('invalid', { fields: checked.errors });
      const saved = await saveInTransaction(client, ring, {
        person: a.person,
        application: row.id,
        version: row.version,
        parts: partsOf(a.input, checked.checked.minor),
        shown: a.shown,
        texts: a.texts ?? {},
        files: assetsOf(a.files),
      });
      const sent = await sendInTransaction(client, {
        person: a.person,
        application: row.id,
        version: saved.application.version,
        submission: a.submission,
        settings: a.settings,
      });
      return {
        state: 'sent',
        application: row.id,
        replaced,
        minor: sent !== 'already' && sent.minor,
      };
    },
  );
  if (done.minor) {
    await askGuardian(pool, keys, {
      person: a.person,
      application: done.application,
      settings: a.settings,
      log: a.log,
    });
  }
  return { state: done.state, application: done.application, replaced: done.replaced };
}

async function startOf(client: Client, season: string): Promise<string> {
  const { rows } = await client.query(
    `select starts_on::text as starts_on from season where id = $1`,
    [season],
  );
  return (rows as { starts_on: string | null }[])[0]?.starts_on ?? '';
}

/**
 * Saves a whole post over what the person sent, until the review starts (rule 11): one write, one event with the
 * names of what changed, one audit entry. A sealed group left empty keeps what stands; so does a question the
 * post leaves out. Counted under the limit of saves of `saveStep`, whether or not it is refused.
 *
 * Refused as `saveStep` refuses: `not-found`, `stale`, `not-editable`, `texts-changed`, `limit`, `invalid`.
 */
export async function editOne<C extends Client>(
  pool: Pool<C>,
  ring: RingSource,
  a: OneWrite & { application: string; version: number; secret: Uint8Array },
): Promise<{ replaced: string[] }> {
  requireIds({ person: a.person, season: a.season, application: a.application });
  const own = { actor: ownContext({ person: a.person }) };
  const hit = await withContext(pool, own, (client) =>
    hitCounter(client, {
      name: SAVE_LIMIT,
      key: a.person,
      windowSeconds: 3600,
      limit: SAVES_PER_HOUR,
      secret: a.secret,
    }),
  );
  if (!hit.allowed) throw new ApplyError('limit', { retryAfterSeconds: hit.retryAfterSeconds });
  const keys = ring instanceof KeyRingHolder ? await ring.ring() : ring;

  const saved = await withContext<{ replaced: string[]; ask: boolean }, C>(
    pool,
    own,
    async (client) => {
      const row = await readRow(client, a.person, { application: a.application }, true);
      if (row?.season !== a.season) throw new ApplyError('not-found');
      // A draft is sent, not edited; an application in review, or after it, is closed to its applicant.
      if (row.status !== 'submitted') throw new ApplyError('not-editable');
      if (row.version !== a.version) throw new ApplyError('stale');
      const about = byStep(a.input).steps.get('about') ?? {};
      const startsOn = await startOf(client, a.season);
      const born = checkStep('about', about, 'draft', {
        startsOn,
        given: { pastor: true, guardian: true },
      });
      const minor = born.ok && minorWith(born.values.core, startsOn);
      const replaced = await writeFiles(client, {
        person: a.person,
        application: row.id,
        files: a.files,
      });
      const written = await saveInTransaction(client, ring, {
        person: a.person,
        application: row.id,
        version: row.version,
        parts: partsOf(a.input, minor),
        shown: a.shown,
        texts: a.texts ?? {},
        files: assetsOf(a.files),
      });
      return { replaced, ask: written.askGuardian };
    },
  );
  if (saved.ask) {
    await askGuardian(pool, keys, {
      person: a.person,
      application: a.application,
      settings: a.settings,
      log: a.log,
    });
  }
  return { replaced: saved.replaced };
}
