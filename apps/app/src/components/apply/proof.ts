/**
 * The proof of an address on the pages of an application (docs/slices/P1-19.md, rules 4 to 6): a code asked for
 * and tried, with the limits of the network and the bot check around the functions of `packages/apply`. The form
 * (`save.ts`) and the page of coming back (`enter.ts`) share it.
 *
 * What it answers to an address is the same whether it is anyone's: nothing here reads a person before a code is
 * right, and the order of its work does not hang on one. No line of the log holds an address or a code.
 */
import {
  askCode,
  CODE_AGAIN_SECONDS,
  CODE_MINUTES,
  codeAddress,
  codeAsked,
  codeDigits,
  codeKey,
  type CodeUse,
  type Taken,
  takeCode as tryCode,
} from '@platform/apply/code';
import { verifyChallenge } from '@platform/core/http/bot-check';
import type { Logger } from '@platform/core/log';
import type { Locale } from '@platform/i18n';
import type pg from 'pg';

import type { ApplyServices } from '../../applicant.ts';
import {
  type CodeBuckets,
  type CodeTake,
  type LimitContext,
  takeAsk,
  takeTry,
  takeTryOfAll,
} from '../../limit.ts';
import type { AppSettings } from '../../settings.ts';

import { BOT_CHECK_ACTION, EMAIL, type OneFault } from './one.ts';

/** What a proof needs of the request. */
export interface ProofContext {
  pool: pg.Pool;
  settings: AppSettings;
  services: ApplyServices;
  log: Logger;
  locale: Locale;
  /** The random value of the browser's cookie. */
  browser: string;
  from: LimitContext;
  buckets?: CodeBuckets | undefined;
}

/** What asking for a code gave. */
export type Asked =
  | { state: 'code'; minutes: number; again: number }
  | { state: 'limited'; seconds: number }
  | { state: 'challenge' }
  | { state: 'unavailable' };

/** The least time between two lines of the log about one budget, in milliseconds. */
const TOLD_EVERY_MS = 600_000;
const told = new Map<string, number>();

/**
 * Logs that the budget everyone shares is empty: from then on nobody proves an address, whoever emptied it, and
 * the operator is the one who can tell why. At most a line in ten minutes for each budget.
 */
function tellEmpty(taken: CodeTake, budget: 'ask' | 'try', log: Logger): void {
  const now = Date.now();
  if (taken.all !== true || now - (told.get(budget) ?? 0) < TOLD_EVERY_MS) return;
  told.set(budget, now);
  log.error('code budget of everyone is empty', { budget, seconds: taken.retryAfterSeconds });
}

/** The address of a post, or its fault. */
export function addressOf(typed: string): { address: string } | { fault: OneFault } {
  if (typed.trim() === '') return { fault: { field: EMAIL, code: 'required' } };
  const address = codeAddress(typed);
  return address === undefined ? { fault: { field: EMAIL, code: 'not_an_email' } } : { address };
}

/**
 * Asks for a code to `address`: the bot check when the deployment has its keys (without them, on an https origin,
 * the log says so), the limits by network address and in all, then the mailbox's own and the message, in one
 * transaction of the database.
 */
export async function askForCode(
  context: ProofContext,
  a: { use: CodeUse; address: string; challenge: string; submission: string },
): Promise<Asked> {
  const { settings, log, services } = context;
  const { botCheck } = settings;
  if (botCheck !== undefined) {
    const checked = await verifyChallenge(a.challenge, {
      secret: botCheck.secret,
      origin: botCheck.origin,
      action: BOT_CHECK_ACTION,
      hostname: new URL(settings.origin).hostname,
      idempotencyKey: a.submission,
      log,
    });
    if (checked === 'fail') return { state: 'challenge' };
    if (checked === 'unavailable') return { state: 'unavailable' };
  } else if (settings.secure && !told.has('bot-check')) {
    told.set('bot-check', Date.now());
    log.warn('codes are asked for without a bot check', { settings: 'TURNSTILE_SITE_KEY' });
  }
  const taken = takeAsk(context.from, settings.trustedProxies, context.buckets);
  tellEmpty(taken, 'ask', log);
  if (!taken.allowed) return { state: 'limited', seconds: Math.max(1, taken.retryAfterSeconds) };
  const asked = await askCode(context.pool, {
    key: codeKey(settings.sessionSecret),
    use: a.use,
    address: a.address,
    browser: context.browser,
    locale: context.locale,
    settings: services.mail,
  });
  if (asked.state === 'limited') return asked;
  return { state: 'code', minutes: CODE_MINUTES, again: CODE_AGAIN_SECONDS };
}

/** What trying a code gave: an outcome of `Taken`, or the limit. */
export type Tried = Taken | { outcome: 'limited'; seconds: number };

/**
 * Tries the code of a post. One that is not six digits is wrong, and so is one in a browser that asked for none:
 * neither is one of the five tries, nor takes from the budget everyone shares.
 */
export async function tryPosted(
  context: ProofContext,
  a: {
    use: CodeUse;
    address: string;
    code: string;
    givenName?: string;
    familyName?: string;
    own?: string | undefined;
  },
): Promise<Tried> {
  const limited = (taken: CodeTake): Tried => ({
    outcome: 'limited',
    seconds: Math.max(1, taken.retryAfterSeconds),
  });
  const taken = takeTry(context.from, context.settings.trustedProxies, context.buckets);
  if (!taken.allowed) return limited(taken);
  const digits = codeDigits(a.code);
  if (digits === undefined) return { outcome: 'wrong' };
  const named = {
    key: codeKey(context.settings.sessionSecret),
    use: a.use,
    address: a.address,
    browser: context.browser,
  };
  if (!(await codeAsked(context.pool, named))) return { outcome: 'wrong' };
  const ofAll = takeTryOfAll(context.buckets);
  tellEmpty(ofAll, 'try', context.log);
  if (!ofAll.allowed) return limited(ofAll);
  return tryCode(context.pool, {
    ...named,
    code: digits,
    givenName: a.givenName,
    familyName: a.familyName,
    locale: context.locale,
    own: a.own,
  });
}
