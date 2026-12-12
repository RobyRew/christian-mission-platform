/**
 * How a page of an applicant acts (docs/slices/P1-12.md, part 3, rulings 39, 40 and 53): the request's
 * session, person and language; one transaction in the person's own context; and what applying needs of the
 * deployment, which answers 503 without it.
 *
 * A page never builds a database context itself and never takes the account, the address or the person from
 * the payload: `applicantRequest` reads them from the session the guard passed, and `asOwn` makes the
 * context from the person.
 */
import { createHmac, randomUUID } from 'node:crypto';

import { personLocale } from '@platform/apply/application';
import type { KeyRingHolder } from '@platform/apply/keys';
import { ownContext } from '@platform/core/access/authorize';
import { withContext } from '@platform/db/context';
import type { SendSettings } from '@platform/email/templates/render';
import { isLocale, LANGUAGE_COOKIE, type Locale, resolveLocale, translator } from '@platform/i18n';
import type { AstroGlobal } from 'astro';
import type pg from 'pg';

import type { Session } from './guard.ts';
import { appKeyRing } from './keys.ts';
import { templateSettings } from './mail.ts';
import type { AppSettings, ApplySecrets } from './settings.ts';

/** What a page of an applicant knows of its request once the guard has passed its session. */
export interface ApplicantRequest {
  session: Session;
  /** The person linked to the account; none before the first step is saved (decision 2). */
  person: string | undefined;
  /**
   * The account's email, only when the provider says it is verified. Without one the page says so and draws
   * no form (ruling 40).
   */
  email: string | undefined;
  locale: Locale;
  t: ReturnType<typeof translator>;
}

/**
 * Runs `work` in one transaction in the person's own context, which is made for no permission (decision 6),
 * and commits; whatever `work` throws rolls it back and is thrown on.
 */
export async function asOwn<T>(
  pool: pg.Pool,
  person: string,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  return withContext<T, pg.PoolClient>(pool, { actor: ownContext({ person }) }, work);
}

/**
 * The session, the person, the verified address and the language of a request to a page of an applicant,
 * which the guard passed with a session; the answer is marked not to be stored or indexed. The language is
 * that of `?lang=`, then the person's own (decision 30), then the one the browser asks for, which is also
 * taken when the person's cannot be read: what the page reads next says whether the database answers. A page
 * reached without a session is a fault of the manifest, and is thrown as one.
 */
export async function applicantRequest(
  astro: Pick<AstroGlobal, 'locals' | 'url' | 'cookies' | 'request' | 'response'>,
): Promise<ApplicantRequest> {
  const { session, person } = astro.locals.access;
  if (session === undefined) throw new Error("An applicant's page was reached without a session");
  astro.response.headers.set('Cache-Control', 'no-store');
  astro.response.headers.set('X-Robots-Tag', 'noindex');
  const parameter = astro.url.searchParams.get('lang');
  const asked = resolveLocale({
    parameter,
    cookie: astro.cookies.get(LANGUAGE_COOKIE)?.value,
    acceptLanguage: astro.request.headers.get('accept-language'),
  });
  let locale = asked;
  if (person !== undefined && !isLocale(parameter)) {
    try {
      locale = await asOwn(astro.locals.services().pool, person, (client) =>
        personLocale(client, person),
      );
    } catch {
      locale = asked;
    }
  }
  return { session, person, email: session.verifiedEmail, locale, t: translator(locale) };
}

/** What applying needs of the deployment, all of it there. */
export interface ApplyServices {
  ring: KeyRingHolder;
  /**
   * The secrets of ruling 53, the form's one made for the account (ruling 68): a token signed for another
   * account fails its signature here, so a form opened by one person of a family is never read as another's.
   */
  secrets: ApplySecrets;
  /** The settings of the emails applying sends, the key of a guardian's address among them. */
  mail: SendSettings & { addressSecret: Uint8Array };
}

/**
 * What applying needs of the deployment (ruling 53): the ring of data keys, the three secrets and the email
 * settings; `undefined` when the deployment lacks one, and the page then answers 503 with a sentence. A ring
 * that does not load is found only when it is used. `sub` is the account of the session.
 */
export function applyServices(settings: AppSettings, sub: string): ApplyServices | undefined {
  const ring = appKeyRing(settings);
  const secrets = settings.applySecrets;
  if (ring === undefined || secrets === undefined) return undefined;
  return {
    ring,
    secrets: { ...secrets, form: accountKey(secrets.form, sub) },
    mail: { ...templateSettings(settings), addressSecret: secrets.address },
  };
}

/** The key the form tokens of one account are signed with, made from the deployment's. */
function accountKey(secret: Uint8Array, sub: string): Uint8Array {
  return new Uint8Array(
    createHmac('sha256', secret).update(`apply-form-account\n${sub}`, 'utf8').digest(),
  );
}

/** A submission id for the form token of one drawing (decision 20). */
export function submissionId(): string {
  return randomUUID();
}
