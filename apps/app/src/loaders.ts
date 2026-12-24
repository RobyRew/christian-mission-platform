/**
 * What the guard of a request reads with (docs/slices/P0-02c.md, part 2, decision 24): the session, the
 * person of its account, the person's actor and the session's second factor. Each is read only when the
 * guard asks for it, at most once per request, and its answer is kept for the rest of the request.
 *
 * A read of the database that fails is logged by its name and code and answered with an error of this
 * module that holds no cause (decision 28, P-185): the driver's message can quote a statement, a value or
 * the database's address. No line names the account, its handle or its email.
 */
import { passPerson } from '@platform/apply/pass';
import type { Actor } from '@platform/core/access/authorize';
import { createLogger, type Logger } from '@platform/core/log';
import { findPerson, loadActor } from '@platform/db/actor';
import type pg from 'pg';

import { failureFields } from './database.ts';
import type { Loaders, Session } from './guard.ts';
import { type AppAuth, readSession } from './session.ts';

/** What the loaders ask of the second-factor answers of the process (`factorCache` of factors.ts). */
export interface SecondFactors {
  hasSecondFactor(session: Session): Promise<boolean | 'unknown'>;
}

/** A read of a loader that failed. It names the read and nothing of what was read. */
export class LoaderError extends Error {
  constructor(read: 'person' | 'actor' | 'pass') {
    super(`The ${read} could not be read`);
    this.name = 'LoaderError';
  }
}

export interface RequestLoadersInput {
  request: Request;
  auth: Pick<AppAuth, 'getSession'>;
  pool: pg.Pool;
  factors: SecondFactors;
  /** Reads the token of the applicant's pass the browser holds, if any (src/pass.ts). */
  passToken?: () => string | undefined;
  /**
   * Whether the deployment admits an account (decision 32): a session of an account it does not admit is
   * read as none. Every account is admitted without it.
   */
  admits?: (sub: string) => boolean;
  log?: Logger;
}

/** A function of one argument whose first answer is kept and given again. */
function once<A, R>(read: (argument: A) => Promise<R>): (argument: A) => Promise<R> {
  let kept: Promise<R> | undefined;
  return (argument) => {
    kept ??= read(argument);
    return kept;
  };
}

let defaultLog: Logger | undefined;

/** The loaders of one request. */
export function requestLoaders(input: RequestLoadersInput): Loaders {
  const { request, auth, pool, factors, admits } = input;
  const log = input.log ?? (defaultLog ??= createLogger({ service: 'app' }));

  const session = once(async (): Promise<Session | undefined> => {
    const read = await readSession(auth, request);
    if (read === undefined) return undefined;
    // A session made before the deployment listed its accounts, of an account the list leaves out.
    if (admits !== undefined && !admits(read.sub)) return undefined;
    return read;
  });

  const person = once(async (sub: string): Promise<string | undefined> => {
    try {
      return await findPerson(pool, sub);
    } catch (failure) {
      log.error('person lookup failed', failureFields(failure));
      throw new LoaderError('person');
    }
  });

  const actor = once(async (id: string): Promise<Actor | undefined> => {
    try {
      // As without a second factor: the guard sets it from the session's own (part 1).
      return await loadActor(pool, id, { secondFactor: false });
    } catch (failure) {
      log.error('actor lookup failed', failureFields(failure));
      throw new LoaderError('actor');
    }
  });

  const pass = once(async (token: string | undefined): Promise<string | undefined> => {
    if (token === undefined) return undefined;
    try {
      return await passPerson(pool, token);
    } catch (failure) {
      log.error('pass lookup failed', failureFields(failure));
      throw new LoaderError('pass');
    }
  });

  const secondFactor = once((given: Session) => factors.hasSecondFactor(given));

  return {
    session: () => session(undefined),
    person,
    pass: () => pass(input.passToken?.()),
    actor,
    secondFactor,
  };
}
