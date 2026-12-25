/**
 * How a route answers a field that completes (docs/slices/P1-23.md, sections 8 and 9; Complete.astro): what was typed
 * comes in the body of a post, in no address and no log, as the words of the search do, and the answer is a short list
 * in JSON that nobody stores.
 *
 * A route behind it is an entry of its own in routes.ts, under the guard of the list it is of, and reads in the context
 * that list is read in: an answer is a line the person could have scrolled to, and one that is missing is not explained.
 * A person asks as often as they may search, out of the same bucket (search/limit.ts), so that the field is no quicker
 * way to read names out than the search is.
 */
import type { APIContext } from 'astro';
import type { Actor } from '@platform/core/access/authorize';
import { foldText, searchWords } from '@platform/db/search';
import type { Locale, Translate } from '@platform/i18n';
import type pg from 'pg';

import { type FrameSeason, panelFrame } from '../../panel/season.ts';
import { FormRefusal, readForm, staffRequest } from '../../staff.ts';
import { takeSearch } from '../search/limit.ts';
import { WORDS_FIELD } from '../search/paths.ts';
import { failure } from '../staff/refusal.ts';
import { type Answer, LEAST_LETTERS } from './complete-shape.ts';

/** The most answers of one question. */
export const MOST_ANSWERS = 8;

/** The bytes of a question: a hundred characters, written escaped. */
const MOST_BYTES = 4096;

/** What a route is asked, once the person may ask it. */
export interface Asked {
  pool: pg.Pool;
  actor: Actor;
  locale: Locale;
  t: Translate;
  /** What was typed, folded. */
  words: readonly string[];
  seasons: readonly FrameSeason[];
  /** The season its page is in, as `?season=` of the address says, else the one of the frame. */
  season: FrameSeason | undefined;
}

function json(status: number, body: unknown, headers: Headers): Response {
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('cache-control', 'no-store');
  return new Response(JSON.stringify(body), { status, headers });
}

/** Answers one question of a field with what `read` gives; `pattern` is the route it reached. */
export async function answered(
  context: APIContext,
  pattern: string,
  read: (asked: Asked) => Promise<Answer[]>,
): Promise<Response> {
  const headers = new Headers();
  const { actor, locale, t } = staffRequest({
    locals: context.locals,
    url: context.url,
    cookies: context.cookies,
    request: context.request,
    response: { headers },
  });
  let typed: string;
  try {
    typed = (await readForm(context.request, MOST_BYTES)).get(WORDS_FIELD) ?? '';
  } catch (error) {
    if (!(error instanceof FormRefusal)) throw error;
    return json(error.status, { answers: [] }, headers);
  }
  const words = searchWords(typed);
  if (words.length === 0 || foldText(typed).length < LEAST_LETTERS) {
    return json(200, { answers: [] }, headers);
  }
  const { allowed, retryAfterSeconds } = takeSearch(actor.person);
  if (!allowed) {
    headers.set('Retry-After', String(retryAfterSeconds));
    return json(429, { answers: [] }, headers);
  }
  try {
    const frame = await panelFrame(context.locals, actor, { pattern, params: {} }, context.url);
    // The frame draws a page without its season when it could not be read, and has logged why. An answer without it
    // would say that nobody is called so, or that a place is free that is not.
    if (frame.name === undefined) return json(500, { answers: [] }, headers);
    const answers = await read({
      pool: context.locals.services().pool,
      actor,
      locale,
      t,
      words,
      seasons: frame.seasons,
      season: frame.season,
    });
    return json(200, { answers: answers.slice(0, MOST_ANSWERS) }, headers);
  } catch (error) {
    failure(error, 'answers of a field not read', {
      requestId: context.locals.requestId,
      page: pattern,
    });
    return json(500, { answers: [] }, headers);
  }
}
