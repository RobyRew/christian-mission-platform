/**
 * What was typed in a form whose act asks a fresh sign-in, while the person is at the sign-in service
 * (docs/slices/P1-22.md, 3.1, "The second step"). A post refused for its old sign-in lost the whole form: the answer
 * was one word, and the page came back empty after the step. Now:
 *
 * 1. the middleware holds the fields (`holdForm`) and answers the post with the form's own page, as a read of it:
 *    the form as it was typed, and over it the question "Confirm it is you" (components/step-up/SecondStep.astro);
 * 2. the question leads to the step (`/auth/step-up`), which comes back to the address of the form;
 * 3. the page takes what is held (`heldForm`) and draws the form with it. Nothing is done by itself: the person
 *    presses the button again, and the guard asks the same of that post as of any other.
 *
 * What is held is a row of `held_form` (packages/db/src/held-forms.ts) for `HELD_SECONDS`, given once. It is bound to
 * the account, to the browser and to the address of the form, and sealed with AES-256-GCM under a key made of the
 * session secret; the three are in the seal and in the mark the row is found by, so another account, another browser
 * or another page finds nothing. The browser's part is a value of its own in a cookie, given with the first form it
 * holds: the step ends one session and begins another, so the id of a session cannot stand for both sides of it.
 *
 * Only the fields named in `HELD_FORMS` are held, of the pages named there. A page whose post is a tick or a button
 * alone names none: it asks for the step the same way, and nothing is kept for it. The post of a page that is not in
 * the list is answered as before, and a password, a token, a code or a file has no place in it.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

import { createLogger } from '@platform/core/log';
import { keepHeldForm, takeHeldForm } from '@platform/db/held-forms';
import type { APIContext } from 'astro';

import { EXPORT_FIELDS } from './components/finance/closing/paths.ts';
import { failureFields } from './database.ts';
import { readForm } from './staff.ts';

/** How long a form is held, in seconds: the database holds no row longer (0087_held_form.sql). */
export const HELD_SECONDS = 15 * 60;

/** The grant of a role, the new last day of one, and the address of an invitation sent again. */
const ROLES = [
  'action',
  'id',
  'person',
  'email',
  'role',
  'long',
  'season',
  'region',
  'scope',
  'end',
  'reason',
] as const;

/** The pages that ask for the step over their form, by the pattern of their route, and the fields each one holds. */
export const HELD_FORMS: Readonly<Record<string, readonly string[]>> = {
  '/admin/roles': ROLES,
  '/admin/seasons/[season]/roles': ROLES,
  '/admin/roles/definitions': ['action', 'name', 'scope'],
  '/admin/roles/definitions/[role]': ['action', 'permission'],
  '/admin/delegations': ['action', 'id', 'what', 'email', 'start', 'end'],
  // Nothing is typed on these.
  '/admin/requests': [],
  '/admin/requests/[request]': [],
  '/admin/people/[person]/erase': [],
  '/admin/lifecycle/seasons/[season]': [],
  // The sheet of the export (components/finance/closing/sheet.ts), whose way back opens it with what was chosen.
  '/admin/money/export/packs': EXPORT_FIELDS,
};

/** What a page draws its form with. */
export interface HeldForm {
  /** The fields as they were typed; none when they could not be read. */
  fields: URLSearchParams;
  /**
   * Whether this answers the post itself, so that the page asks for the step over the form; else the person is back
   * from it, or chose "Not now".
   */
  asks: boolean;
  /** Whether the fields are held for the step: the question promises it only then. */
  kept: boolean;
}

/** Whether a held form has more than the act and the record it was for: a revocation has nothing typed in it. */
export function hasTyped(held: HeldForm): boolean {
  return [...held.fields].some(
    ([name, value]) => name !== 'action' && name !== 'id' && value !== '',
  );
}

/** Who a form is held for, and the page it stands on. */
export interface Holder {
  /** The account's id at the sign-in service. */
  account: string;
  /** The value of the browser. */
  browser: string;
  /** The path of the form, without its query: the same form under `?lang=` or `?all=`. */
  address: string;
}

/** The most bytes of the fields held: those of a form `readForm` reads. */
const MOST_BYTES = 65_536;
/** The form of a seal: this byte, the nonce, the fields, the tag. */
const VERSION = 1;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const ALGORITHM = 'aes-256-gcm';

const COOKIE = 'held-form';
/** 32 random bytes in base64url. */
const BROWSER_VALUE = /^[A-Za-z0-9_-]{43}$/;

const log = createLogger({ service: 'app' });

/** A key of its own use, made of the deployment's session secret. */
function keyOf(secret: string, use: 'seal' | 'mark'): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, 'platform/held-form', `${use}/v1`, 32));
}

/** The holder as one text that no other holder gives. */
function nameOf(holder: Holder): string {
  return JSON.stringify([holder.account, holder.browser, holder.address]);
}

/** The mark a held form is found by. */
export function markOf(secret: string, holder: Holder): Uint8Array {
  return createHmac('sha256', keyOf(secret, 'mark'))
    .update(`form\n${nameOf(holder)}`)
    .digest();
}

/** The mark an account's held forms are counted by. */
export function accountMarkOf(secret: string, account: string): Uint8Array {
  return createHmac('sha256', keyOf(secret, 'mark')).update(`account\n${account}`).digest();
}

/** The fields sealed for their holder; `undefined` when they are more than a form holds. */
export function sealFields(
  secret: string,
  holder: Holder,
  fields: URLSearchParams,
): Uint8Array | undefined {
  const plain = Buffer.from(fields.toString(), 'utf8');
  if (plain.length > MOST_BYTES) return undefined;
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, keyOf(secret, 'seal'), nonce, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(nameOf(holder), 'utf8'));
  return Buffer.concat([
    Buffer.of(VERSION),
    nonce,
    cipher.update(plain),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

/** The fields of a seal, for the holder they were sealed for and no other. */
export function openFields(
  secret: string,
  holder: Holder,
  sealed: Uint8Array,
): URLSearchParams | undefined {
  if (sealed.length < 1 + NONCE_BYTES + TAG_BYTES || sealed[0] !== VERSION) return undefined;
  const body = 1 + NONCE_BYTES;
  const end = sealed.length - TAG_BYTES;
  try {
    const decipher = createDecipheriv(ALGORITHM, keyOf(secret, 'seal'), sealed.subarray(1, body), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(nameOf(holder), 'utf8'));
    decipher.setAuthTag(sealed.subarray(end));
    const plain = Buffer.concat([decipher.update(sealed.subarray(body, end)), decipher.final()]);
    return new URLSearchParams(plain.toString('utf8'));
  } catch {
    return undefined;
  }
}

/** The fields of a post that the page of `pattern` holds, in their order, and no other. */
export function heldFields(pattern: string, form: URLSearchParams): URLSearchParams {
  const names = Object.hasOwn(HELD_FORMS, pattern) ? (HELD_FORMS[pattern] ?? []) : [];
  return new URLSearchParams([...form].filter(([name]) => names.includes(name)));
}

/**
 * Whether a post refused for its old sign-in is answered with its own page, asking for the step: one of a browser,
 * which asks for a page, to a page of `HELD_FORMS`. Any other keeps the one word of the refusal.
 */
export function asksOverPage(request: Request, pattern: string): boolean {
  return (
    request.method === 'POST' &&
    Object.hasOwn(HELD_FORMS, pattern) &&
    (request.headers.get('accept') ?? '').toLowerCase().includes('text/html')
  );
}

type Context = Pick<APIContext, 'cookies' | 'locals' | 'request' | 'routePattern' | 'url'>;

function cookieName(secure: boolean): string {
  return secure ? `__Host-${COOKIE}` : COOKIE;
}

/** The value of this browser, in form or none. */
function browserOf(context: Pick<Context, 'cookies' | 'locals'>): string | undefined {
  const value = context.cookies.get(cookieName(context.locals.settings.secure))?.value;
  return value !== undefined && BROWSER_VALUE.test(value) ? value : undefined;
}

function addressOf(url: URL): string {
  return url.pathname.replace(/(?<=.)\/$/, '');
}

/**
 * Holds the fields of the post `context` carries for the account `account`, and gives what its page draws in answer.
 * The body is read here, so a page that already read it hands its form over. A body that cannot be read, or a
 * database that does not answer, holds nothing: the page then asks for the step without promising the text.
 */
export async function holdForm(
  context: Context,
  account: string,
  posted?: URLSearchParams,
): Promise<HeldForm> {
  let fields = new URLSearchParams();
  try {
    fields = heldFields(context.routePattern, posted ?? (await readForm(context.request)));
    const { sessionSecret, secure } = context.locals.settings;
    const browser = browserOf(context) ?? randomBytes(32).toString('base64url');
    const holder: Holder = { account, browser, address: addressOf(context.url) };
    const sealed = sealFields(sessionSecret, holder, fields);
    if (sealed === undefined || fields.size === 0) return { fields, asks: true, kept: false };
    await keepHeldForm(context.locals.services().pool, {
      mark: markOf(sessionSecret, holder),
      holderMark: accountMarkOf(sessionSecret, account),
      sealed,
    });
    // `Lax`, since the browser comes back from another site; as long as what is held.
    context.cookies.set(cookieName(secure), browser, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure,
      maxAge: HELD_SECONDS,
    });
    return { fields, asks: true, kept: true };
  } catch (failure) {
    log.warn('form not held', {
      requestId: context.locals.requestId,
      page: context.routePattern,
      ...failureFields(failure),
    });
    return { fields, asks: true, kept: false };
  }
}

/**
 * What a page of `HELD_FORMS` draws its form with, or nothing: the fields of the post this answers, else what is held
 * for this account, browser and page, which is removed as it is given. Asked by the page once it is to draw the form,
 * on a read alone; a browser that holds no value of its own costs no question to the database.
 */
export async function heldForm(context: Context): Promise<HeldForm | undefined> {
  const { locals } = context;
  if (locals.held !== undefined) return locals.held;
  const account = locals.access.session?.sub;
  const browser = browserOf(context);
  if (context.request.method !== 'GET' || account === undefined || browser === undefined) {
    return undefined;
  }
  const { sessionSecret } = locals.settings;
  const holder: Holder = { account, browser, address: addressOf(context.url) };
  try {
    const sealed = await takeHeldForm(locals.services().pool, markOf(sessionSecret, holder));
    const fields = sealed === undefined ? undefined : openFields(sessionSecret, holder, sealed);
    if (fields === undefined) return undefined;
    // Left for the line that says it (components/step-up/StepDone.astro).
    locals.held = {
      fields: heldFields(context.routePattern, fields),
      asks: false,
      kept: false,
    };
    return locals.held;
  } catch (failure) {
    log.warn('held form not read', {
      requestId: locals.requestId,
      page: context.routePattern,
      ...failureFields(failure),
    });
    return undefined;
  }
}
