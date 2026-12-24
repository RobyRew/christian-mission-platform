/**
 * The code that proves an address, with no account first (docs/slices/P1-19.md, rules 3 to 6;
 * migrations/0081_one_page_application.sql): asked for, sent to the address, and tried.
 *
 * The database keeps keyed marks alone: of the address, of the browser that asked and of the code, under a key
 * the caller makes from the session secret (`codeKey`) and the database never holds. The address goes to the
 * message that carries the code and to `applicant_code_take`, which looks for its person once the code is
 * right; it is in no row of a code, no error and no log line. The code itself is in the message alone.
 *
 * Both run in a transaction of their own under the named context `applicant-code`. Asking reads no person, so
 * it does and answers the same whether the address is anyone's.
 */
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';

import { isId } from '@platform/core/access/scopes';
import { type Pool, withContext } from '@platform/db/context';
import { isMailAddress } from '@platform/email/message';
import { sendTemplate, type TemplateSettings } from '@platform/email/templates/render';
import type { Locale } from '@platform/i18n';

import type { Client } from './application.ts';
import { ApplyError } from './errors.ts';

export const CODE_DIGITS = 6;
/** How long a code can be used, how many wrong tries end it, and the wait before the page offers another. */
export const CODE_MINUTES = 15;
export const CODE_TRIES = 5;
export const CODE_AGAIN_SECONDS = 30;
/** The codes of one mailbox (rule 4), held by `applicant_code_ask` over the mark of `mailboxOf`. */
export const CODES_PER_HOUR = 3;
export const CODES_PER_DAY = 8;

/** The named context the functions of the code and of the pass answer under. */
export const APPLICANT_CONTEXT = { system: 'applicant-code' } as const;

/** What a code is for: sending the form of a season, or coming back to what was sent. */
export type CodeUse = { purpose: 'send'; season: string } | { purpose: 'enter' };

const CODE = /^[0-9]{6}$/;

/**
 * The key of the marks, made of the deployment's session secret for this one use, as the key of an invitation's
 * address is (`invitationKey`). A new session secret leaves the codes asked for before it unmatched.
 */
export function codeKey(sessionSecret: string): Uint8Array {
  return createHmac('sha256', sessionSecret).update('applicant_code.key').digest();
}

/**
 * An address as it is marked, kept and written to: trimmed, in lower case, in the form the outbox takes; or
 * `undefined`. A letter outside ASCII is not folded: lower-casing turns some into ASCII letters.
 */
export function codeAddress(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  const address = /\P{ASCII}/u.test(trimmed) ? trimmed : trimmed.toLowerCase();
  return isMailAddress(address) ? address : undefined;
}

/** The two domains of one provider, which reads an address without its dots. */
const DOTLESS: ReadonlySet<string> = new Set(['gmail.com', 'googlemail.com']);

/**
 * The mailbox an address reaches, as far as its text says: what follows a `+` before the `@` left out, and for
 * the provider that ignores dots its dots, under its one domain. The codes of an hour and of a day are counted
 * by it, so that `name+1@` and `name+2@` share one budget. The code and the message keep the address as it was
 * typed: only the count is by this.
 */
export function mailboxOf(address: string): string {
  const at = address.lastIndexOf('@');
  const domain = address.slice(at + 1);
  const typed = address.slice(0, at);
  // An address that begins with its `+` has nothing before it to be known by, and is counted as it stands.
  const [local = ''] = typed.startsWith('+') ? [typed] : typed.split('+');
  return DOTLESS.has(domain) ? `${local.replaceAll('.', '')}@gmail.com` : `${local}@${domain}`;
}

/** The six digits of a posted code, spaces and hyphens left out; `undefined` for anything else. */
export function codeDigits(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 40) return undefined;
  const digits = value.replace(/[\s-]/g, '');
  return CODE.test(digits) ? digits : undefined;
}

function mark(key: Uint8Array, label: string, parts: readonly string[]): Buffer {
  const mac = createHmac('sha256', key).update(label, 'utf8');
  for (const part of parts) mac.update('\n', 'utf8').update(part, 'utf8');
  return mac.digest();
}

function marksOf(
  key: Uint8Array,
  a: { use: CodeUse; address: string; browser: string; code: string },
): { season: string | null; address: Buffer; mailbox: Buffer; browser: Buffer; code: Buffer } {
  const season = a.use.purpose === 'send' ? a.use.season : null;
  if (season !== null && !isId(season)) throw new ApplyError('not-found');
  return {
    season,
    address: mark(key, 'address', [a.address]),
    mailbox: mark(key, 'mailbox', [mailboxOf(a.address)]),
    browser: mark(key, 'browser', [a.browser]),
    code: mark(key, 'code', [a.use.purpose, season ?? '', a.address, a.browser, a.code]),
  };
}

/**
 * Makes a code for `address`, keeps its marks, ends the one this browser asked for before and queues the message
 * that carries it, in one transaction. `sent`, or `limited` with the seconds until the mailbox may have another.
 * `browser` is the random value of the browser's own cookie: the code works in that browser alone.
 */
export async function askCode<C extends Client>(
  pool: Pool<C>,
  a: {
    key: Uint8Array;
    use: CodeUse;
    /** As `codeAddress` gave it. */
    address: string;
    browser: string;
    locale: Locale;
    settings: TemplateSettings;
  },
): Promise<{ state: 'sent' } | { state: 'limited'; seconds: number }> {
  const code = String(randomInt(0, 10 ** CODE_DIGITS)).padStart(CODE_DIGITS, '0');
  const marks = marksOf(a.key, { ...a, code });
  return withContext<{ state: 'sent' } | { state: 'limited'; seconds: number }, C>(
    pool,
    APPLICANT_CONTEXT,
    async (client) => {
      const { rows } = await client.query(
        `select applicant_code_ask($1, $2::uuid, $3, $4, $5, $6) as seconds`,
        [a.use.purpose, marks.season, marks.address, marks.mailbox, marks.browser, marks.code],
      );
      const seconds = (rows as { seconds: number }[])[0]?.seconds ?? 0;
      if (seconds > 0) return { state: 'limited', seconds };
      await sendTemplate(
        client,
        {
          key: 'applicant.code',
          recipient: a.address,
          locale: a.locale,
          values: { code, organisation: a.settings.orgName },
        },
        a.settings,
      );
      return { state: 'sent' };
    },
  );
}

/**
 * Whether this browser asked for a code of this address and use at all: a try of one it never asked for is
 * wrong without a try, and takes nothing from the budget everyone shares.
 */
export async function codeAsked<C extends Client>(
  pool: Pool<C>,
  a: { key: Uint8Array; use: CodeUse; address: string; browser: string },
): Promise<boolean> {
  const marks = marksOf(a.key, { ...a, code: '' });
  return withContext<boolean, C>(pool, APPLICANT_CONTEXT, async (client) => {
    const { rows } = await client.query(
      `select applicant_code_asked($1, $2::uuid, $3, $4) as asked`,
      [a.use.purpose, marks.season, marks.address, marks.browser],
    );
    return (rows as { asked: boolean }[])[0]?.asked === true;
  });
}

/**
 * What a tried code gave. `right` carries the person the address belongs to, found or made, and the token of
 * the pass the browser keeps (`pass.ts`), which nothing gives again; a person signed in keeps no pass.
 */
export type Taken =
  | { outcome: 'wrong' | 'ended' | 'suspended' | 'held' | 'none' }
  | { outcome: 'right'; person: string; pass: string | undefined };

const REFUSED: ReadonlySet<string> = new Set(['wrong', 'ended', 'suspended', 'held', 'none']);

function isHeld(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === '23505' && constraint === 'person_contact_verified_email';
}

/**
 * Tries a code (`applicant_code_take` of 0081). A right one is used up, the person of the address is found or,
 * with the two names of a `send`, made without an account, and a pass of theirs is kept: all in one
 * transaction. A wrong one is counted and committed. An address that another request verified for someone else
 * at the same moment is refused as `email-held`, an `ApplyError` that holds no address.
 */
export async function takeCode<C extends Client>(
  pool: Pool<C>,
  a: {
    key: Uint8Array;
    use: CodeUse;
    address: string;
    browser: string;
    /** As `codeDigits` gave it. */
    code: string;
    givenName?: string | undefined;
    familyName?: string | undefined;
    locale: Locale;
    /** The person of the account that is signed in, when its provider holds no verified address. */
    own?: string | undefined;
  },
): Promise<Taken> {
  const marks = marksOf(a.key, a);
  const pass = newPass();
  let rows: unknown[];
  try {
    ({ rows } = await withContext<{ rows: unknown[] }, C>(pool, APPLICANT_CONTEXT, (client) =>
      client.query(
        `select outcome, person::text as person
           from applicant_code_take($1, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11::uuid)`,
        [
          a.use.purpose,
          marks.season,
          a.address,
          marks.address,
          marks.browser,
          marks.code,
          a.givenName ?? null,
          a.familyName ?? null,
          a.locale,
          pass.hash,
          a.own ?? null,
        ],
      ),
    ));
  } catch (error) {
    if (isHeld(error)) throw new ApplyError('email-held');
    throw error;
  }
  const [row] = rows as { outcome: string; person: string | null }[];
  if (row?.outcome === 'right' && row.person !== null) {
    return {
      outcome: 'right',
      person: row.person,
      pass: a.own === undefined ? pass.token : undefined,
    };
  }
  if (row === undefined || !REFUSED.has(row.outcome)) {
    throw new TypeError('The database gave no outcome of a code');
  }
  return { outcome: row.outcome as Exclude<Taken, { outcome: 'right' }>['outcome'] };
}

/** A pass's token: 32 random bytes in base64url, and the SHA-256 the database keeps. */
function newPass(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: createHash('sha256').update(token, 'ascii').digest() };
}
