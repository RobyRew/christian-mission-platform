/**
 * What "Write to us" reads beside the state of its two forms (docs/slices/P1-22.md, 3.14), for About us, which draws
 * them, and for the two addresses they post to, which draw them again with what is to be corrected: the routes a
 * message may name, and the countries an offer lists first.
 *
 * Either reading may fail without taking the form away, since a visitor who wrote would lose what was typed: a
 * message then goes to `general`, and the list of countries has no first ones. Each failure is logged by its name
 * and code.
 */
import { type PublicRoute, readRoutes } from '@platform/contact/submit';

import { failureFields, webDatabase } from '../database.ts';
import { regions, SeasonReadError } from '../season.ts';
import type { FormState } from './post.ts';

/** The most countries listed before the others. */
const NEAR = 6;

/** The routes a message may name, in their order; none without a database, or when they could not be read. */
export async function listedRoutes(): Promise<PublicRoute[]> {
  const database = webDatabase();
  try {
    const pool = database.pool?.();
    return pool === undefined ? [] : await readRoutes(pool);
  } catch (failure) {
    database.log.error('contact routes failed', failureFields(failure));
    return [];
  }
}

/** The countries of the organisation's regions, each once, in the order of the regions. */
export async function nearCountries(): Promise<string[]> {
  try {
    return [...new Set((await regions()).flatMap((region) => region.countries))].slice(0, NEAR);
  } catch (failure) {
    // The reader has logged it by its name and code.
    if (failure instanceof SeasonReadError) return [];
    throw failure;
  }
}

/**
 * The answer of a page that draws a form: the status of its state, and `Retry-After` with a refusal of the limit.
 * It is never kept: it holds a form token made for one drawing, and after a post what the visitor typed.
 */
export function answerWith(
  response: { status?: number; headers: Headers },
  state: FormState,
): void {
  response.status = state.status;
  response.headers.set('Cache-Control', 'no-store');
  if (state.retryAfter !== undefined) {
    response.headers.set('Retry-After', String(state.retryAfter));
  }
}
