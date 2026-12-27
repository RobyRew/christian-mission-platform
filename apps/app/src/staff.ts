/**
 * How a staff page of `app` acts (docs/slices/P1-01.md, part 2, rulings 25 and 26): the request's session,
 * actor and language; one transaction under the context of the permission its route was guarded by; the
 * body of a form read within a limit; and the redirect after a post, which the middleware writes from the
 * path a page leaves in `locals.seeOther` (docs/slices/P1-12.md, decision 14).
 *
 * A page never builds a database context itself: `asStaff` makes it from the actor with `plainContext`,
 * so a page acts where the actor holds the permission plainly and nowhere else. A route whose guard names a
 * condition it holds itself acts through `asStaffHolding`, which takes the same conditions.
 */
import type { AstroGlobal } from 'astro';
import { type Actor, contextsFor, plainContext } from '@platform/core/access/authorize';
import type { Condition, PermissionKey } from '@platform/core/access/catalogue';
import { type Context, withContext } from '@platform/db/context';
import { isLocale, LANGUAGE_COOKIE, type Locale, resolveLocale, translator } from '@platform/i18n';
import type pg from 'pg';

import type { Session } from './guard.ts';

/** The largest body of a form a staff page reads, in bytes (ruling 25). */
export const FORM_MAX_BYTES = 65_536;

/** What a staff page knows of its request once the guard has passed it. */
export interface StaffRequest {
  session: Session;
  actor: Actor;
  locale: Locale;
  t: ReturnType<typeof translator>;
}

/**
 * The language of a request to a staff page: the one `?lang=` asks for, then the one the person saved, which
 * the middleware read (`locals.savedLocale`), then the browser's. The panel came in the browser's language to
 * someone whose account said another, while the pages of their account came in theirs (docs/panel.md).
 */
export function staffLocale(
  astro: Pick<AstroGlobal, 'locals' | 'url' | 'cookies' | 'request'>,
): Locale {
  const parameter = astro.url.searchParams.get('lang');
  const { savedLocale } = astro.locals;
  return savedLocale !== undefined && !isLocale(parameter)
    ? savedLocale
    : resolveLocale({
        parameter,
        cookie: astro.cookies.get(LANGUAGE_COOKIE)?.value,
        acceptLanguage: astro.request.headers.get('accept-language'),
      });
}

/**
 * The session, the actor and the language of a request to a staff page, which the guard passed with a
 * permission and so with both; the answer is marked not to be stored or indexed. A page reached without
 * them is a fault of the manifest, and is thrown as one.
 */
export function staffRequest(
  astro: Pick<AstroGlobal, 'locals' | 'url' | 'cookies' | 'request' | 'response'>,
): StaffRequest {
  const { session, actor } = astro.locals.access;
  if (session === undefined || actor === undefined) {
    throw new Error('A staff page was reached without a session and an actor');
  }
  const locale = staffLocale(astro);
  astro.response.headers.set('Cache-Control', 'no-store');
  astro.response.headers.set('X-Robots-Tag', 'noindex');
  return { session, actor, locale, t: translator(locale) };
}

/**
 * The context of a transaction acting for `actor` with `permission`, where the actor holds it plainly
 * (`plainContext`): for a function that opens its own transactions and takes a context, such as
 * `changeState`. A page never builds one itself.
 */
export function staffContext(actor: Actor, permission: PermissionKey): Context {
  return { actor: plainContext(actor, permission) };
}

/**
 * Runs `work` in one transaction acting for `actor` with `permission`, where the actor holds it plainly,
 * on a connection of the driver, and commits; whatever `work` throws rolls it back and is thrown on.
 */
export async function asStaff<T>(
  pool: pg.Pool,
  actor: Actor,
  permission: PermissionKey,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  return withContext<T, pg.PoolClient>(pool, staffContext(actor, permission), work);
}

/**
 * Runs `work` in one transaction acting for `actor` with `permission`, plainly or under the conditions `holds`
 * names (the ones the route's guard holds itself), for the whole organisation where the actor holds it so, and
 * commits; whatever `work` throws rolls it back and is thrown on.
 *
 * The plain way is taken when the actor has one, since it opens all that a limited one does
 * (docs/slices/P1-09.md, decision 5). A way that reaches a season, a region or a team only comes after those: it
 * would come first for someone who also holds the permission for the organisation under a condition, and
 * open nothing of the organisation's. Whoever holds the permission in such a place alone acts there: without it a
 * reviewer of one season read how many expenses wait and none of them. With no way the context opens nothing.
 */
export async function asStaffHolding<T>(
  pool: pg.Pool,
  actor: Actor,
  permission: PermissionKey,
  holds: readonly Condition[],
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const held: readonly string[] = holds;
  const ways = contextsFor(actor, permission).filter((way) =>
    way.conditions.every((condition) => held.includes(condition)),
  );
  const context = ways.find((way) => way.permissions.includes(permission)) ?? ways[0];
  return withContext<T, pg.PoolClient>(
    pool,
    { actor: context ?? plainContext({ ...actor, assignments: [] }, permission) },
    work,
  );
}

/**
 * Runs `work` in one transaction acting for `actor` with a permission of a sensitive group of an application
 * (docs/slices/P1-13.md, part 2, decisions 14 and 15), under the first context of `contextsFor` whose
 * conditions `holds` names. With `reason`, the id of the person's live reason for the application `work`
 * acts on, that is the context made with the reason, when the actor has a way through it; else, and without
 * a reason, the one made without it. With neither, a context that opens nothing. It commits; whatever `work`
 * throws rolls it back and is thrown on.
 *
 * The context with the reason fits the application whatever its season: it holds the reason, which the
 * database takes for that one application, and the ways of the same conditions that need none. The plain
 * context came first before, and one that reached only another season was then taken for a System Admin
 * who also held the permission plainly there: the reason was never used, the groups drew shut and the
 * notes said there were none (hardening review H1, P1-13.2).
 *
 * The ring of keys a group is opened with is the caller's to load before this is called (P1-12 ruling 31):
 * nothing here waits on the key holder while a connection is held.
 */
export async function asStaffSensitive<T>(
  pool: pg.Pool,
  actor: Actor,
  permission: PermissionKey,
  options: { holds: readonly Condition[]; reason?: string | undefined },
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const held: readonly string[] = options.holds;
  const fits = (candidate: ReturnType<typeof contextsFor>[number]): boolean =>
    candidate.conditions.every((condition) => held.includes(condition));
  const context =
    (options.reason === undefined
      ? undefined
      : contextsFor(actor, permission, { reason: options.reason }).find(
          (candidate) => candidate.reason !== undefined && fits(candidate),
        )) ?? contextsFor(actor, permission).find(fits);
  return withContext<T, pg.PoolClient>(
    pool,
    { actor: context ?? plainContext({ ...actor, assignments: [] }, permission) },
    work,
  );
}

/** A body a staff page does not read: its status says why. */
export class FormRefusal extends Error {
  readonly status: 400 | 413 | 415;

  constructor(status: 400 | 413 | 415) {
    super(`The form was refused with ${String(status)}`);
    this.name = 'FormRefusal';
    this.status = status;
  }
}

/**
 * The fields of a form posted as `application/x-www-form-urlencoded`. Refused before anything is read: a
 * body of another type (415), or one without `Content-Length` or with one above `maxBytes` (413). The body
 * is then read through a counter that stops at `maxBytes`, whatever the header said (413), and decoded as
 * UTF-8, a malformed sequence refused (400).
 */
export async function readForm(
  request: Request,
  maxBytes: number = FORM_MAX_BYTES,
): Promise<URLSearchParams> {
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded') throw new FormRefusal(415);
  const declared = request.headers.get('content-length');
  if (declared === null || !/^[0-9]{1,15}$/.test(declared) || Number(declared) > maxBytes) {
    throw new FormRefusal(413);
  }
  const body = request.body;
  if (body === null) return new URLSearchParams();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new FormRefusal(413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new FormRefusal(400);
  }
  return new URLSearchParams(text);
}

/**
 * Whether a value is a path of this service a redirect may name: it begins with one `/`, holds no
 * backslash and no control character. `//host` and `/\host` would lead a browser to another host.
 */
export function isOwnPath(value: string): boolean {
  if (!value.startsWith('/') || value.startsWith('//')) return false;
  if (value.includes('\\')) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  return true;
}

/**
 * The answer after a post that changed something (ruling 26): 303 to a path of this service, stored by
 * no one. A path of any other form is a fault of the page that named it, and is thrown as one.
 */
export function seeOther(path: string): Response {
  if (!isOwnPath(path)) throw new Error('A redirect after a post must name a path of this service');
  return new Response(null, {
    status: 303,
    headers: { Location: path, 'Cache-Control': 'no-store' },
  });
}
