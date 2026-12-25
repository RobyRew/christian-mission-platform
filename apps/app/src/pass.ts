/**
 * The two cookies of someone who applies without an account (docs/slices/P1-19.md, rules 4 and 7): the pass a
 * right code gives, kept in the database as its hash (`packages/apply/src/pass.ts`), and the random value of the
 * browser, which the form's token and a code are bound to.
 *
 * Both are host-only, `HttpOnly`, `SameSite=Lax` and, on an https origin, secure under the prefix `__Host-`,
 * which a browser takes only so; on http, for development, they have no prefix, as the session's has none.
 */
import { randomBytes } from 'node:crypto';

import { leavePass, PASS_SECONDS } from '@platform/apply/pass';
import { createLogger } from '@platform/core/log';
import type { AstroCookies } from 'astro';
import type pg from 'pg';

import { failureFields } from './database.ts';
import type { AppSettings } from './settings.ts';

const PASS_COOKIE = 'applicant-pass';
const BROWSER_COOKIE = 'applicant-browser';

/** 32 random bytes in base64url. */
const VALUE = /^[A-Za-z0-9_-]{43}$/;

type Cookies = Pick<AstroCookies, 'get' | 'set' | 'delete'>;
type Origin = Pick<AppSettings, 'secure'>;

function nameOf(name: string, settings: Origin): string {
  return settings.secure ? `__Host-${name}` : name;
}

function attributes(settings: Origin): {
  path: string;
  httpOnly: boolean;
  sameSite: 'lax';
  secure: boolean;
} {
  return { path: '/', httpOnly: true, sameSite: 'lax', secure: settings.secure };
}

function read(cookies: Pick<Cookies, 'get'>, name: string, settings: Origin): string | undefined {
  const value = cookies.get(nameOf(name, settings))?.value;
  return value !== undefined && VALUE.test(value) ? value : undefined;
}

/** The token of the pass the browser holds, in form or none; whether it is live is the database's to say. */
export function passToken(cookies: Pick<Cookies, 'get'>, settings: Origin): string | undefined {
  return read(cookies, PASS_COOKIE, settings);
}

/** Gives the browser a pass for as long as the database keeps it. */
export function givePass(cookies: Cookies, settings: Origin, token: string): void {
  cookies.set(nameOf(PASS_COOKIE, settings), token, {
    ...attributes(settings),
    maxAge: PASS_SECONDS,
  });
}

/** Takes the pass and the browser's value away: what is asked for next is asked for as someone new. */
export function dropPass(cookies: Cookies, settings: Origin): void {
  cookies.delete(nameOf(PASS_COOKIE, settings), attributes(settings));
  cookies.delete(nameOf(BROWSER_COOKIE, settings), attributes(settings));
}

/**
 * Ends the pass this browser holds, if any, together with the session somebody signs out of (docs/slices/P1-23.md,
 * section 2). `/` draws the application of a pass, so a browser that held both stood at an application, answers and
 * all, after the sign-out, and not at the card. A pass the database could not end is taken from the browser all the
 * same, and is over by itself within its day.
 */
export async function endPass(
  cookies: Cookies,
  settings: Origin,
  pool: () => pg.Pool,
): Promise<void> {
  const token = passToken(cookies, settings);
  if (token === undefined) return;
  dropPass(cookies, settings);
  try {
    await leavePass(pool(), token);
  } catch (failure) {
    createLogger({ service: 'app' }).error('pass not ended', failureFields(failure));
  }
}

/** The random value of this browser, or none before a page of the applicant's was drawn in it. */
export function browserValue(cookies: Pick<Cookies, 'get'>, settings: Origin): string | undefined {
  return read(cookies, BROWSER_COOKIE, settings);
}

/** The random value of this browser, made when it has none, and kept for a day from now. */
export function keepBrowser(cookies: Cookies, settings: Origin): string {
  const value = browserValue(cookies, settings) ?? randomBytes(32).toString('base64url');
  cookies.set(nameOf(BROWSER_COOKIE, settings), value, {
    ...attributes(settings),
    maxAge: PASS_SECONDS,
  });
  return value;
}
