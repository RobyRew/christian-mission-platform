/**
 * A post of the form (docs/slices/P1-19.md, "The flow" and rules 3 to 6, 10 and 11). The order, which is what
 * keeps the server from holding anything of an address that is not proven:
 *
 * 1. the guards (`guards.ts`): the token of this browser, the honeypot, the time, the limit;
 * 2. the season's window, then every answer (`checkOne`), the kind and the size of each file and the consents'
 *    texts, all of it without a person, so that what is refused for its form is refused before a code is used.
 *    Someone younger than the season takes is told at their birth date and nothing else, and none of what they
 *    typed, their address included, is kept (docs/slices/P1-22.md, P-297);
 * 3. the address: proven already by a pass or by the provider of the session, or else by a code. Without one, a
 *    code is asked for and the post ends there, with nothing kept but the code's marks;
 * 4. the person: the one of the pass or of the account, or the one `applicant_code_take` finds or makes;
 * 5. the files, stored for that person; then the application with its answers, made and sent in one transaction,
 *    or saved over the one that was sent.
 *
 * What exists is told only after 3: an address that has applied gets the same answer until its code is right.
 * A refusal is logged by its reason and a failure by its name and code: no line holds a value, an address or a
 * code.
 */
import { ageFault } from '@platform/apply/age';
import {
  NOTHING_GIVEN,
  birthDateOf,
  checkOne,
  checkTexts,
  editOne,
  type OneFile,
  sendOne,
} from '@platform/apply/one';
import type { FieldError } from '@platform/apply/core';
import { type ApplyError, isApplyError, SuspendedPersonError } from '@platform/apply/errors';
import { tieAccount } from '@platform/apply/pass';
import { claimPerson } from '@platform/apply/person';
import { readFormToken } from '@platform/apply/token';
import type { TakeResult } from '@platform/core/http/rate-limit';
import type { Definition } from '@platform/forms/definition';
import { deleteAsset } from '@platform/media/assets';
import { AssetError, UploadError } from '@platform/media/errors';
import { KINDS, SNIFF_BYTES, sniff } from '@platform/media/kinds';
import { acceptUpload } from '@platform/media/upload';

import { failureFields } from '../../database.ts';
import { appStores } from '../../stores.ts';
import { onConnection } from '../../upload.ts';
import { bringAddress } from '../application/address.ts';
import { failureStatus } from '../application/failure.ts';
import { statusAddress } from '../application/paths.ts';

import type { ApplyContext } from './contract.ts';
import { guardPost } from './guards.ts';
import { loadQuestions, type OwnRow } from './load.ts';
import { CODE_AGAIN, type OneFault, type OneNotice, QUESTIONS } from './one.ts';
import { inputOf, type Posted } from './posted.ts';
import { addressOf, askForCode, type ProofContext, tryPosted } from './proof.ts';
import { readTexts } from './texts.ts';

/** What a post of the form ends as. */
export type OneOutcome =
  | { state: 'faults'; errors: readonly OneFault[] }
  | { state: 'code'; email: string; minutes: number; again: number }
  | { state: 'code-fault'; email: string; code: 'wrong' | 'ended' }
  | { state: 'sent' | 'exists'; path: string }
  | { state: 'closed' }
  | { state: 'limited'; seconds: number }
  | { state: 'unavailable' }
  | { state: 'refused'; reason: OneNotice; status: 400 | 403 | 409 | 500 };

/** What a post needs of the request beside the season's context. */
export interface PostContext {
  apply: ApplyContext;
  proof: ProofContext;
  /** The person's application, when they are known and have one. */
  own: OwnRow | undefined;
  /** Called for a right code, with the pass it gives the browser; none for someone signed in. */
  proved: (pass: string | undefined) => void;
  /** What the limit per network address gave, taken before the body was read. */
  taken: TakeResult;
}

/** The seconds a limit of `packages/apply` holds at the most, when its refusal does not say. */
const AN_HOUR = 3600;

/** A refusal of `packages/apply` in the words of the contract; `undefined` for one no post can cause. */
function refusedWrite(error: ApplyError, definition: Definition): OneOutcome | undefined {
  const refused = (reason: OneNotice): OneOutcome => ({ state: 'refused', reason, status: 409 });
  switch (error.code) {
    case 'invalid':
      return { state: 'faults', errors: error.fields.map((fault) => asPosted(fault, definition)) };
    case 'closed':
      return { state: 'closed' };
    case 'stale':
      return refused('stale');
    case 'texts-changed':
      return refused('texts');
    case 'form-changed':
    case 'incomplete':
      return refused('changed');
    case 'not-editable':
      return refused('not-editable');
    case 'email-held':
      return refused('held');
    case 'limit':
      return { state: 'limited', seconds: error.retryAfterSeconds ?? AN_HOUR };
    default:
      return undefined;
  }
}

/** A fault of a question names its key: here it takes the name it was posted under. */
function asPosted(fault: FieldError, definition: Definition): OneFault {
  const asked = definition.questions.some(({ key }) => key === fault.field);
  return asked ? { ...fault, field: `${QUESTIONS}${fault.field}` } : fault;
}

/** Deletes files nothing names; one that still is stays, and a deletion that fails is logged by its id. */
async function discard(post: PostContext, assets: readonly string[]): Promise<void> {
  const { pool, log } = post.apply;
  for (const asset of assets) {
    try {
      await onConnection(pool, (client) => deleteAsset({ client, stores: appStores(), id: asset }));
    } catch (error) {
      if (error instanceof AssetError && error.code === 'in_use') continue;
      log.warn('apply file not deleted', { asset, ...failureFields(error) });
    }
  }
}

/**
 * Stores the files of the post for a person who is known, each as the kind its question takes, decided from its
 * bytes. A file that is refused is a fault of its field, and the ones stored before it are deleted.
 */
async function storeFiles(
  post: PostContext,
  person: string,
  definition: Definition,
  files: Posted['files'],
): Promise<{ files: OneFile[] } | { errors: OneFault[] }> {
  const stored: OneFile[] = [];
  for (const [question, file] of files) {
    const asked = definition.questions.find(({ key }) => key === question);
    if (asked?.type !== 'file') continue;
    try {
      const { id } = await onConnection(post.apply.pool, (client) =>
        acceptUpload({
          client,
          store: appStores().private,
          body: file.stream(),
          kinds: asked.kinds,
          // The person's name for it goes into the row that says whose it is, not beside the asset.
          name: null,
          uploadedBy: person,
        }),
      );
      stored.push({ question, asset: id, name: file.name });
    } catch (error) {
      await discard(
        post,
        stored.map(({ asset }) => asset),
      );
      if (!(error instanceof UploadError)) throw error;
      const code = error.code === 'too_large' ? 'too_long' : 'wrong_type';
      return { errors: [{ field: `${QUESTIONS}${question}`, code }] };
    }
  }
  return { files: stored };
}

/**
 * The faults of the files as their first bytes and their size say, before anyone is asked for: a file refused
 * after a right code left a person made for an application that was never sent.
 */
async function fileFaults(definition: Definition, files: Posted['files']): Promise<OneFault[]> {
  const faults: OneFault[] = [];
  for (const [question, file] of files) {
    const asked = definition.questions.find(({ key }) => key === question);
    if (asked?.type !== 'file') continue;
    const found = sniff(new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer()));
    const field = `${QUESTIONS}${question}`;
    if (found === null || !(asked.kinds as readonly string[]).includes(found.kind)) {
      faults.push({ field, code: 'wrong_type' });
    } else if (file.size > KINDS[found.kind].maxBytes) faults.push({ field, code: 'too_long' });
  }
  return faults;
}

/**
 * The person who applies once the address is proven, or how the proof ended. Someone signed in whose provider
 * holds no address proves it for their own account: for the person it has, or, for an account without one, for
 * the person of the address, who is tied to it here. Without that tie the browser would hold a pass beside a
 * session, and a session never acts as the person of a pass.
 */
async function personOf(
  post: PostContext,
  posted: Posted,
  names: { givenName: string; familyName: string },
  submission: string,
): Promise<{ person: string } | OneOutcome> {
  const { apply, proof } = post;
  const { request, season, pool } = apply;
  const { session, person, email } = request;
  if (email !== undefined) {
    if (person === undefined && session !== undefined) {
      let made: string | null;
      try {
        made = await claimPerson(pool, {
          sub: session.sub,
          email,
          ...names,
          locale: request.locale,
        });
      } catch (error) {
        // A suspended person's account, or the address of one without an account (0081).
        if (!(error instanceof SuspendedPersonError)) throw error;
        return { state: 'refused', reason: 'suspended', status: 403 };
      }
      if (made === null) throw new TypeError('An account with both names was given no person');
      return { person: made };
    }
    if (person !== undefined) {
      await bringAddress(pool, request);
      return { person };
    }
  }

  const read = addressOf(posted.email);
  if ('fault' in read) return { state: 'faults', errors: [read.fault] };
  const { address } = read;
  const use = { purpose: 'send', season: season.id } as const;
  if (posted.code === undefined || posted.action === CODE_AGAIN) {
    const asked = await askForCode(proof, {
      use,
      address,
      challenge: posted.challenge,
      submission,
    });
    switch (asked.state) {
      case 'code':
        return { ...asked, email: address };
      case 'challenge':
        return { state: 'refused', reason: 'challenge', status: 400 };
      default:
        return asked;
    }
  }
  const tried = await tryPosted(proof, {
    use,
    address,
    code: posted.code,
    ...names,
    own: session === undefined ? undefined : person,
  });
  switch (tried.outcome) {
    case 'right': {
      if (session === undefined || tried.pass === undefined) {
        post.proved(tried.pass);
        return { person: tried.person };
      }
      const tied = await tieAccount(pool, { pass: tried.pass, sub: session.sub });
      apply.log.info('account tie', { outcome: tied });
      // The person of the address has another account.
      if (tied !== 'tied') return { state: 'refused', reason: 'held', status: 409 };
      post.proved(undefined);
      return { person: tried.person };
    }
    case 'wrong':
    case 'ended':
      return { state: 'code-fault', email: address, code: tried.outcome };
    case 'suspended':
      return { state: 'refused', reason: 'suspended', status: 403 };
    case 'held':
      return { state: 'refused', reason: 'held', status: 409 };
    case 'limited':
      return { state: 'limited', seconds: tried.seconds };
    case 'none':
      throw new TypeError('A code of a sending found no person');
  }
}

/** Runs a post whose guards have passed. */
async function run(
  post: PostContext,
  posted: Posted,
  claim: { application?: string; submission: string },
): Promise<OneOutcome> {
  const { apply, own } = post;
  const { season, url, request, services, log, pool } = apply;
  const editing = own !== undefined && own.row.status !== 'draft';
  // The form of a new application, posted by someone who has sent one: a second tab, or a second press.
  if (editing && claim.application === undefined) {
    const again = own.row.idempotencyKey === claim.submission;
    return again
      ? { state: 'sent', path: statusAddress(season.slug, url, 'sent') }
      : { state: 'exists', path: statusAddress(season.slug, url) };
  }
  if (editing && own.row.status !== 'submitted') {
    return { state: 'refused', reason: 'not-editable', status: 409 };
  }
  if (editing && (posted.expected === undefined || posted.expected !== own.row.toldVersion)) {
    return { state: 'refused', reason: 'stale', status: 409 };
  }
  if (!editing && !season.accepts) return { state: 'closed' };

  const questions =
    own === undefined
      ? await loadQuestions(apply)
      : { id: own.version, definition: own.definition };
  if (questions === undefined) return { state: 'closed' };
  const { definition } = questions;
  const input = inputOf(definition, posted);
  const birthDate = birthDateOf(input, season.startsOn ?? '');
  // Whoever corrects what they sent, and leaves the day alone, is not asked again.
  if (!editing || own.row.core['birthDate'] !== birthDate) {
    const young = await ageFault(pool, { season: season.id, birthDate });
    if (young !== undefined) return { state: 'faults', errors: [young] };
  }
  const checked = checkOne(input, {
    startsOn: season.startsOn ?? '',
    definition,
    given: own?.given ?? NOTHING_GIVEN,
  });
  // The address stands among the first fields, and its fault among theirs.
  const typed = request.email === undefined ? addressOf(posted.email) : { address: '' };
  const refusedFiles = await fileFaults(definition, posted.files);
  if (!checked.ok || 'fault' in typed || refusedFiles.length > 0) {
    const errors = [
      ...('fault' in typed ? [typed.fault] : []),
      ...(checked.ok ? [] : checked.errors),
      ...refusedFiles,
    ];
    return { state: 'faults', errors };
  }
  const texts = readTexts(posted.texts);
  await checkTexts(pool, { locale: request.locale, drawn: texts });

  const { givenName, familyName } = checked.checked;
  const known = await personOf(post, posted, { givenName, familyName }, claim.submission);
  if ('state' in known) return known;
  const { person } = known;

  const stored = await storeFiles(post, person, definition, posted.files);
  if ('errors' in stored) return { state: 'faults', errors: stored.errors };
  const write = {
    person,
    season: season.id,
    input,
    files: stored.files,
    shown: request.locale,
    texts,
    settings: services.mail,
    log,
  };
  try {
    if (editing) {
      const { replaced } = await editOne(pool, services.ring, {
        ...write,
        application: own.row.id,
        version: own.row.version,
        secret: services.secrets.counter,
      });
      await discard(post, replaced);
      return { state: 'sent', path: statusAddress(season.slug, url, 'saved') };
    }
    const sent = await sendOne(pool, services.ring, {
      ...write,
      submission: claim.submission,
      definition: questions.id,
    });
    // An application that stands already takes none of the files of this post.
    const unused = sent.state === 'exists' ? stored.files.map(({ asset }) => asset) : [];
    await discard(post, [...sent.replaced, ...unused]);
    return {
      state: sent.state,
      path: statusAddress(season.slug, url, sent.state === 'sent' ? 'sent' : undefined),
    };
  } catch (error) {
    await discard(
      post,
      stored.files.map(({ asset }) => asset),
    );
    throw error;
  }
}

/** Answers a post of the form. The origin and the body were held before. */
export async function performOne(post: PostContext, posted: Posted): Promise<OneOutcome> {
  const { apply, own } = post;
  const { log, season, services, url, request } = apply;
  const refuse = (outcome: OneOutcome, reason: string): OneOutcome => {
    log.info('application refused', { reason });
    return outcome;
  };
  const guarded = guardPost({
    token: readFormToken(services.secrets.form, posted.token, Date.now()),
    season: season.slug,
    application: own?.row.id,
    honeypot: posted.honeypot,
    take: () => post.taken,
  });
  if (!guarded.pass) {
    switch (guarded.reason) {
      case 'honeypot': {
        // Answered as what it looks like: the code's part, or the page of what was sent. Nothing is done.
        const outcome: OneOutcome =
          request.email === undefined
            ? { state: 'code', email: posted.email.trim(), minutes: 15, again: 30 }
            : { state: 'sent', path: statusAddress(season.slug, url) };
        return refuse(outcome, 'honeypot');
      }
      case 'limit':
        return refuse({ state: 'limited', seconds: guarded.retryAfter }, 'limit');
      default: {
        const reason = guarded.reason === 'token' ? 'foreign' : guarded.reason;
        return refuse(
          { state: 'refused', reason: reason === 'old' ? 'again' : reason, status: 400 },
          reason,
        );
      }
    }
  }
  const definition: Definition = own?.definition ?? { questions: [] };
  try {
    const outcome = await run(post, posted, guarded.claim);
    if (outcome.state === 'sent') log.info('application action', { action: 'send' });
    else log.info('application answered', { state: outcome.state });
    return outcome;
  } catch (error) {
    const refused = isApplyError(error) ? refusedWrite(error, definition) : undefined;
    if (refused !== undefined) return refuse(refused, isApplyError(error) ? error.code : 'refused');
    const status = failureStatus(error);
    log.error('application post failed', { status, ...failureFields(error) });
    return status === 503
      ? { state: 'unavailable' }
      : { state: 'refused', reason: 'failed', status: 500 };
  }
}
