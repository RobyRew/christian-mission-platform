/**
 * How a page of an applicant acts (docs/slices/P1-12.md, part 3, rulings 39, 40 and 53; docs/slices/P1-19.md):
 * the request's session or pass, its person and its language; one transaction in the person's own context; and
 * what applying needs of the deployment, which answers 503 without it.
 *
 * A page never builds a database context itself and never takes the account, the address or the person from
 * the payload: `applicantRequest`, for a page behind the session, and `applicantVisit`, for the pages of an
 * application, read them from what the guard passed, and `asOwn` makes the context from the person.
 */
import { createHmac, randomUUID } from 'node:crypto';

import { personLocale } from '@platform/apply/application';
import type { KeyRingHolder } from '@platform/apply/keys';
import { claimPerson } from '@platform/apply/person';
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
 * The language the person saved (their account's, docs/slices/P1-18.md), read in their own context: what a page
 * is drawn in when its address names none. `undefined` when it cannot be read, so that a page falls back on the
 * browser's: what the page reads next says whether the database answers.
 */
export async function savedLocale(pool: pg.Pool, person: string): Promise<Locale | undefined> {
  try {
    return await asOwn(pool, person, (client) => personLocale(client, person));
  } catch {
    return undefined;
  }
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
  const { session } = astro.locals.access;
  if (session === undefined) throw new Error("An applicant's page was reached without a session");
  const person = await ownPerson(astro);
  const { locale, t } = await dressed(astro, person);
  return { session, person, email: session.verifiedEmail, locale, t };
}

/**
 * The person of the session's account; for an account without one, the person its provider's verified address
 * belongs to, linked now: someone who applied with a code and then opened an account, or an imported person
 * (docs/slices/P1-19.md, "The flow", point 6). No name is given, so nobody is made. A refusal or a failure
 * leaves the account without a person, as it was.
 */
async function ownPerson(astro: Pick<AstroGlobal, 'locals'>): Promise<string | undefined> {
  const { access } = astro.locals;
  const { session } = access;
  if (access.person !== undefined || session?.verifiedEmail === undefined) return access.person;
  try {
    const found = await claimPerson(astro.locals.services().pool, {
      sub: session.sub,
      email: session.verifiedEmail,
      locale: 'en',
    });
    if (found === null) return undefined;
    astro.locals.access = { ...access, person: found };
    return found;
  } catch {
    return undefined;
  }
}

/** Marks the answer not to be stored or indexed, and gives the language of the page. */
async function dressed(
  astro: Pick<AstroGlobal, 'locals' | 'url' | 'cookies' | 'request' | 'response'>,
  person: string | undefined,
): Promise<{ locale: Locale; t: ReturnType<typeof translator> }> {
  astro.response.headers.set('Cache-Control', 'no-store');
  astro.response.headers.set('X-Robots-Tag', 'noindex');
  const parameter = astro.url.searchParams.get('lang');
  const asked = resolveLocale({
    parameter,
    cookie: astro.cookies.get(LANGUAGE_COOKIE)?.value,
    acceptLanguage: astro.request.headers.get('accept-language'),
  });
  const saved =
    person === undefined || isLocale(parameter)
      ? undefined
      : await savedLocale(astro.locals.services().pool, person);
  const locale = saved ?? asked;
  return { locale, t: translator(locale) };
}

/** What a page of an application knows of its request: anyone's, once the guard has passed it. */
export interface ApplicantVisit {
  session: Session | undefined;
  /**
   * The person who acts: with a session its own, or none while its account has none, whatever pass the browser
   * holds; the one of the pass without a session.
   */
  person: string | undefined;
  /** The person of the live pass the browser holds, whoever acts. */
  pass: string | undefined;
  /**
   * The address that is proven: the one the session's provider holds verified, else the person's own, verified by
   * the provider or by a code. None for someone who has yet to prove one.
   */
  email: string | undefined;
  locale: Locale;
  t: ReturnType<typeof translator>;
}

/** The person's address, proven by the provider or by a code; one a link alone verified is asked for again. */
async function provenAddress(pool: pg.Pool, person: string): Promise<string | undefined> {
  return asOwn(pool, person, async (client) => {
    const { rows } = await client.query<{ email: string }>(
      `select email from person_contact
        where person_id = $1 and verified_at is not null and verified_by <> 'link'`,
      [person],
    );
    return rows[0]?.email;
  });
}

/**
 * The visitor of a page of an application (docs/slices/P1-19.md, rule 7): the session, the pass, the person who
 * acts and the address that is proven, each when there is one. A failure of the database is thrown.
 */
export async function applicantVisit(
  astro: Pick<AstroGlobal, 'locals' | 'url' | 'cookies' | 'request' | 'response'>,
): Promise<ApplicantVisit> {
  const person = await ownPerson(astro);
  const { session, pass } = astro.locals.access;
  const { locale, t } = await dressed(astro, person);
  const email =
    session?.verifiedEmail ??
    (person === undefined ? undefined : await provenAddress(astro.locals.services().pool, person));
  return { session, person, pass, email, locale, t };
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
 * that does not load is found only when it is used. `sub` is the account of the session; `browser`, for the form
 * of someone who may have none, the random value of the browser's cookie (docs/slices/P1-19.md, rule 4).
 */
export function applyServices(
  settings: AppSettings,
  sub: string,
  browser = '',
): ApplyServices | undefined {
  const ring = appKeyRing(settings);
  const secrets = settings.applySecrets;
  if (ring === undefined || secrets === undefined) return undefined;
  return {
    ring,
    secrets: { ...secrets, form: formKey(secrets.form, sub, browser) },
    mail: { ...templateSettings(settings), addressSecret: secrets.address },
  };
}

/**
 * The key the form tokens of one account in one browser are signed with, made from the deployment's: a token
 * drawn in another browser, or fetched by another site for a form of its own, fails its signature.
 */
function formKey(secret: Uint8Array, sub: string, browser: string): Uint8Array {
  return new Uint8Array(
    createHmac('sha256', secret).update(`apply-form-account\n${sub}\n${browser}`, 'utf8').digest(),
  );
}

/** A submission id for the form token of one drawing (decision 20). */
export function submissionId(): string {
  return randomUUID();
}
