/**
 * The applicant's pass (docs/slices/P1-19.md, rules 7 and 8; migrations/0081_one_page_application.sql): what a
 * browser holds for a day after a right code (`takeCode` of `code.ts`). It names one person and nothing else: no
 * account, no role and no permission. Whoever reads it acts in that person's own context (`ownContext`), which
 * is made for no permission whoever the person is.
 *
 * Each function runs in a transaction of its own under the named context `applicant-code`; the database keeps
 * the SHA-256 of the token alone.
 */
import { createHash } from 'node:crypto';

import { type Pool, withContext } from '@platform/db/context';

import type { Client } from './application.ts';
import { APPLICANT_CONTEXT } from './code.ts';

/** How long a pass is good for, in seconds: the life of its cookie. */
export const PASS_SECONDS = 86_400;

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

function hashOf(token: string): Buffer | undefined {
  return TOKEN.test(token) ? createHash('sha256').update(token, 'ascii').digest() : undefined;
}

/** The person of a live pass, or `undefined` for a token out of form or a pass that ended. */
export async function passPerson<C extends Client>(
  pool: Pool<C>,
  token: string,
): Promise<string | undefined> {
  const hash = hashOf(token);
  if (hash === undefined) return undefined;
  return withContext<string | undefined, C>(pool, APPLICANT_CONTEXT, async (client) => {
    const { rows } = await client.query(`select applicant_pass_person($1)::text as person`, [hash]);
    return (rows as { person: string | null }[])[0]?.person ?? undefined;
  });
}

/** "Leave this device": ends the pass; one that ended already stays as it is. */
export async function leavePass<C extends Client>(pool: Pool<C>, token: string): Promise<void> {
  const hash = hashOf(token);
  if (hash === undefined) return;
  await withContext<undefined, C>(pool, APPLICANT_CONTEXT, async (client) => {
    await client.query(`select applicant_pass_leave($1)`, [hash]);
    return undefined;
  });
}

/**
 * What tying gave: `tied`; `closed`, the pass is not live; `has-account`, the person has an account;
 * `other-person`, the account is another person's who is suspended or has records (`person_has_records`).
 */
export type Tied = 'tied' | 'closed' | 'has-account' | 'other-person';

const TIED: ReadonlySet<string> = new Set<Tied>(['tied', 'closed', 'has-account', 'other-person']);

/**
 * Ties the person of the pass to the account `sub`, which the caller read from a fresh sign-in of the same
 * browser, and ends every pass of theirs (`applicant_pass_tie` of 0081).
 */
export async function tieAccount<C extends Client>(
  pool: Pool<C>,
  a: { pass: string; sub: string },
): Promise<Tied> {
  const hash = hashOf(a.pass);
  if (hash === undefined) return 'closed';
  return withContext<Tied, C>(pool, APPLICANT_CONTEXT, async (client) => {
    const { rows } = await client.query(`select applicant_pass_tie($1, $2) as tied`, [hash, a.sub]);
    const tied = (rows as { tied: string }[])[0]?.tied ?? '';
    if (!TIED.has(tied)) throw new TypeError('The database gave no outcome of a tie');
    return tied as Tied;
  });
}
