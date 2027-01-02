/**
 * The moment an account was signed out on every device (docs/hardening.md, "Hardening review H7"), which the session
 * asks at each sign-in and at each read (./session.ts): an authentication older than it opens nothing here.
 *
 * It is kept under a mark of the account, an HMAC-SHA256 under a key made of the session secret, as the marks of a held
 * form are (./held-form.ts): the database holds no account's name beside it. A new session secret forgets the moments
 * with the sessions.
 */
import { createHmac, hkdfSync } from 'node:crypto';

import { forgetSignedOut, keepSignedOut, signedOutSince } from '@platform/db/signed-out';
import type { PostgresLike } from '@robyrew/astro-logto/postgres';

/** The moments of this deployment's accounts, each by the account's id at the sign-in service. */
export interface SignedOutMoments {
  /** Keeps that the account is signed out on every device from now on. */
  keep(account: string): Promise<void>;
  /**
   * Whether the account was signed out on every device after it authenticated at `authenticatedAt` (milliseconds), or
   * was so at all when that is not known.
   */
  since(account: string, authenticatedAt: number | null): Promise<boolean>;
  /** Forgets the moment: the account's person is erased. */
  forget(account: string): Promise<void>;
}

/** The mark an account's moment is kept under. */
export function signedOutMark(secret: string, account: string): Uint8Array {
  const key = Buffer.from(hkdfSync('sha256', secret, 'platform/signed-out', 'mark/v1', 32));
  return createHmac('sha256', key).update(`account\n${account}`).digest();
}

/** The moments in the database (packages/db/migrations/0111_signed_out_everywhere.sql). */
export function databaseMoments(pool: PostgresLike, secret: string): SignedOutMoments {
  return {
    keep: (account) => keepSignedOut(pool, signedOutMark(secret, account)),
    since: (account, at) => signedOutSince(pool, signedOutMark(secret, account), at),
    forget: (account) => forgetSignedOut(pool, signedOutMark(secret, account)),
  };
}

/** The moments in this process, beside a session store that is no database: for tests. */
export function memoryMoments(): SignedOutMoments {
  const moments = new Map<string, number>();
  return {
    keep: (account) => {
      moments.set(account, Math.floor(Date.now() / 1000) * 1000);
      return Promise.resolve();
    },
    since: (account, authenticatedAt) => {
      const at = moments.get(account);
      return Promise.resolve(
        at !== undefined && (authenticatedAt === null || authenticatedAt < at),
      );
    },
    forget: (account) => {
      moments.delete(account);
      return Promise.resolve();
    },
  };
}
