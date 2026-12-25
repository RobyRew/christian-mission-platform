/**
 * The settings `app` reads from its environment (docs/slices/P0-10.md; docs/slices/P0-02c.md, part 2,
 * decisions 25 and 32; docs/slices/P1-12.md, part 2). A missing or malformed one is an error that names the
 * setting and never its value; every setting at fault is named in one error.
 */
import { readKeySettings } from '@platform/apply/keys';
import { TURNSTILE_DEFAULT_ORIGIN } from '@platform/core/http/bot-check';
import { parseTrustedProxies, type TrustedProxySet } from '@platform/core/http/client-address';
import { isOrigin } from '@platform/core/origin';
import { type Environment, isSecret32, readSettings, SettingsError } from '@platform/core/settings';
import { addressProblem } from '@platform/db/address';
import type { MasterKey } from '@platform/db/c3/core';
import { isMailAddress } from '@platform/email/message';
import { z } from 'zod';

import { SITE_DOMAIN_SETTING, siteDomainIn, siteDomainProblem } from './site-domain.ts';

/** An origin, written without the slash a setting may end it with. */
const origin = z
  .string()
  .refine(isOrigin)
  .transform((value) => new URL(value).origin);

/** Printable ASCII, the space included: what a credential the provider generates is written in. */
function printable(max: number): z.ZodString {
  return z.string().regex(new RegExp(`^[\\x20-\\x7E]{1,${String(max)}}$`));
}

/** The resource indicator of the provider's Management API on a self-hosted instance. */
export const SELF_HOSTED_MANAGEMENT_RESOURCE = 'https://default.logto.app/api';

/**
 * A resource indicator: an absolute address over HTTP or HTTPS, without a fragment (RFC 8707) and without
 * a user name or password.
 */
function isResource(value: string): boolean {
  if (!URL.canParse(value) || value.includes('#')) return false;
  const url = new URL(value);
  return (
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    url.username === '' &&
    url.password === ''
  );
}

/** A key of the bot check, in the form `web` reads it. */
const turnstileKey = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

/** The schemes of an address the PostgreSQL driver connects to over the network or a socket. */
const POSTGRES_ADDRESS = /^postgres(?:ql)?:\/\//;

/**
 * A database address as the driver reads it (P-67): read with the driver's own reader, which refuses what
 * it cannot connect with. Nothing of the address is kept in the error.
 */
function isDatabaseAddress(value: string): boolean {
  return POSTGRES_ADDRESS.test(value) && addressProblem(value) === undefined;
}

/**
 * One account id of `APP_SIGNIN_ALLOWED_SUBS`: 1 to 128 letters, digits, hyphens or underscores, the
 * characters of the provider's ids (the lead's ruling 12 after the review of part 2).
 */
const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** The ids of `APP_SIGNIN_ALLOWED_SUBS`, or null when one is out of form (decision 32). */
function parseAllowedSubs(value: string): ReadonlySet<string> | null {
  const ids = value.split(',');
  if (!ids.every((id) => ACCOUNT_ID.test(id))) return null;
  return new Set(ids);
}

const schema = z.object({
  APP_ORIGIN: origin,
  // The identity provider: the sign-in leads to it, and a form of `app` may post to it.
  IDP_ENDPOINT: origin,
  // The chat service, which `app` shows in a frame.
  CHAT_ORIGIN: origin.optional(),
  // The key the helper seals a session row with (`sessionSecret`, at least 32 characters).
  APP_SESSION_SECRET: z.string().min(32),
  // The application `app` signs in as, from the provisioning script's credentials file.
  IDP_APP_ID: printable(128),
  IDP_APP_SECRET: printable(256),
  IDP_WEBHOOK_SIGNING_KEY: printable(256),
  // The reader of the second factors (decision 21): another application than the script's.
  IDP_READER_APP_ID: printable(128),
  IDP_READER_APP_SECRET: printable(256),
  IDP_MANAGEMENT_RESOURCE: z.string().refine(isResource).default(SELF_HOSTED_MANAGEMENT_RESOURCE),
  IDP_MANAGEMENT_ENDPOINT: origin.optional(),
  // Where `/` sends the browser, and where the sign-out's redirects end.
  WEB_ORIGIN: origin,
  // The address of the role app_rw.
  DATABASE_APP_URL: z.string().refine(isDatabaseAddress),
  // Addresses and CIDR ranges (docs/slices/P0-07.md, decision 12); a range of prefix 0 is refused.
  APP_TRUSTED_PROXIES: z
    .string()
    .refine((value) => parseTrustedProxies(value) !== null)
    .optional(),
  // The accounts this deployment admits (decision 32); unset, every account is.
  APP_SIGNIN_ALLOWED_SUBS: z
    .string()
    .refine((value) => parseAllowedSubs(value) !== null)
    .optional(),
  // The organisation's name, the frame's mark and footer line (docs/slices/P1-12.md, part 2). Required, as
  // the public site requires it (ruling 30 after the review of part 2): the frame names the organisation by
  // this setting and by nothing else. Written into every page as text, so one line of printable
  // characters, read with the public site's rule (apps/web/src/settings.ts).
  ORG_NAME: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\p{Cc}]+$/u),
  // The address a person's answer to an email goes to (P-192), in the form the outbox takes, as
  // `readTemplateSettings` of packages/email reads it.
  MAIL_REPLY_TO: z.string().refine(isMailAddress).optional(),
  // What applying needs (docs/slices/P1-12.md, ruling 53), each 32 bytes in base64: the key a step's form
  // token is signed with, the key the counters' keys are made with, and the key a guardian's address is
  // counted by. `app` starts without them, and the applicant's pages then answer 503.
  APP_FORM_SECRET: z.string().refine(isSecret32).optional(),
  RATE_COUNTER_SECRET: z.string().refine(isSecret32).optional(),
  MAIL_ADDRESS_SECRET: z.string().refine(isSecret32).optional(),
  // The bot check of the application's form (docs/slices/P1-19.md, rule 4), the keys of the public forms: asked
  // when both are set, before a code is sent.
  TURNSTILE_SITE_KEY: turnstileKey.optional(),
  TURNSTILE_SECRET_KEY: turnstileKey.optional(),
  TURNSTILE_ORIGIN: origin.optional(),
});

/** The settings of the master key of the sensitive kinds (docs/slices/P1-12.md, decision 17). */
const KEY_SETTINGS = ['C3_MASTER_KEY', 'C3_MASTER_KEY_ID'] as const;

/**
 * The master key of the sensitive kinds, read through `readKeySettings`, or `undefined` when neither of its
 * two settings is set: `app` starts without it, and the guardian's page answers 503 (part 2). One of the
 * two set without the other is a fault of the missing one. An empty value counts as not set, as
 * `readSettings` counts it.
 */
function masterKeyOf(env: Environment): MasterKey | undefined {
  const set = KEY_SETTINGS.some((name) => {
    const value = env[name];
    return value !== undefined && value !== '';
  });
  return set ? readKeySettings(env) : undefined;
}

/** The reader of the provider's Management API (decision 21). */
export interface ReaderSettings {
  /** The origin the Management API is reached at: `IDP_MANAGEMENT_ENDPOINT`, or the provider's own. */
  endpoint: string;
  appId: string;
  appSecret: string;
  /** The Management API's resource indicator. */
  resource: string;
}

/** The identity provider's settings of `app`. */
export interface IdentitySettings {
  /** The provider's origin, the one the browser is sent to. */
  endpoint: string;
  appId: string;
  appSecret: string;
  /** The key the provider signs its webhook's events with. */
  webhookSigningKey: string;
  reader: ReaderSettings;
}

export interface AppSettings {
  /** The public origin of the service, without a trailing slash. */
  origin: string;
  /** Whether the service is served over HTTPS. */
  secure: boolean;
  /** The identity provider's origin, for the content policy: the same value as `idp.endpoint`. */
  identityOrigin: string;
  /** The chat service's origin, when the deployment has one. */
  chatOrigin: string | undefined;
  /** The key a session row is sealed with. */
  sessionSecret: string;
  /** The public site's origin, without a trailing slash. */
  webOrigin: string;
  /** The address of the database, as the role `app_rw`. */
  database: string;
  /** The reverse proxies whose `X-Forwarded-For` names the client; empty, none is trusted. */
  trustedProxies: TrustedProxySet;
  /** The accounts this deployment admits, by the provider's id; `undefined` admits every account. */
  allowedSubs: ReadonlySet<string> | undefined;
  /** The organisation's name (`ORG_NAME`), the frame's mark and footer line. */
  organisation: string;
  /** The address a person's answer to an email goes to (`MAIL_REPLY_TO`); `undefined` without the setting. */
  replyTo: string | undefined;
  /**
   * The master key the ring of data keys is opened with (`src/keys.ts`); `undefined` when the deployment
   * sets none, and then no page reads or writes a sensitive value.
   */
  masterKey: MasterKey | undefined;
  /**
   * The three secrets of applying (ruling 53), as bytes; `undefined` when the deployment lacks one of them,
   * and then the applicant's pages answer 503.
   */
  applySecrets: ApplySecrets | undefined;
  /** The bot check of the application's form; `undefined` when the deployment has no keys of it. */
  botCheck: BotCheckSettings | undefined;
  /**
   * The domain the app and the public site share (`SITE_COOKIE_DOMAIN`), for which the word the site's header reads is
   * set (./site-word.ts); `undefined` when the deployment names none, and then no word is set.
   */
  siteCookieDomain: string | undefined;
  idp: IdentitySettings;
}

/** The bot check of the application's form (docs/slices/P1-19.md, rule 4). */
export interface BotCheckSettings {
  /** Written into the page. */
  siteKey: string;
  /** Posted to the vendor's verification. */
  secret: string;
  /** The origin of the widget's script and of the verification: `TURNSTILE_ORIGIN` or the vendor's. */
  origin: string;
}

/**
 * The bot check's settings, when both keys are set. A site key alone would draw a widget whose token nothing
 * checks, and a secret alone check one that is never drawn: the missing one is a fault.
 */
function botCheckOf(settings: z.infer<typeof schema>): BotCheckSettings | undefined {
  const { TURNSTILE_SITE_KEY: siteKey, TURNSTILE_SECRET_KEY: secret } = settings;
  if (siteKey === undefined && secret === undefined) return undefined;
  if (siteKey === undefined) throw new SettingsError(['TURNSTILE_SITE_KEY']);
  if (secret === undefined) throw new SettingsError(['TURNSTILE_SECRET_KEY']);
  return { siteKey, secret, origin: settings.TURNSTILE_ORIGIN ?? TURNSTILE_DEFAULT_ORIGIN };
}

/** The secrets the applicant's pages act with (docs/slices/P1-12.md, ruling 53), 32 bytes each. */
export interface ApplySecrets {
  /** `APP_FORM_SECRET`: signs the form token of a step. */
  form: Uint8Array;
  /** `RATE_COUNTER_SECRET`: keys the counter of a person's saves. */
  counter: Uint8Array;
  /** `MAIL_ADDRESS_SECRET`, the worker's own value: keys a guardian's address in the outbox. */
  address: Uint8Array;
}

/** The three secrets, when the deployment sets all of them. */
function applySecretsOf(settings: z.infer<typeof schema>): ApplySecrets | undefined {
  const { APP_FORM_SECRET: form, RATE_COUNTER_SECRET: counter } = settings;
  const address = settings.MAIL_ADDRESS_SECRET;
  if (form === undefined || counter === undefined || address === undefined) return undefined;
  const bytes = (secret: string): Uint8Array => new Uint8Array(Buffer.from(secret, 'base64'));
  return { form: bytes(form), counter: bytes(counter), address: bytes(address) };
}

/**
 * Runs `read`, and adds the names of a `SettingsError` it throws to `faults`; any other error is thrown on.
 */
function collect<T>(faults: string[], read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error;
    faults.push(...error.settings);
    return undefined;
  }
}

export function loadSettings(env: Environment): AppSettings {
  const faults: string[] = [];
  const settings = collect(faults, () => readSettings(schema, env));
  const masterKey = collect(faults, () => masterKeyOf(env));
  const botCheck = settings === undefined ? undefined : collect(faults, () => botCheckOf(settings));
  const domainProblem = siteDomainProblem(env);
  if (domainProblem !== undefined) faults.push(SITE_DOMAIN_SETTING);
  if (settings === undefined || faults.length > 0) {
    const error = new SettingsError([...new Set(faults)].sort());
    // The one setting whose fault stands between it and two others: its name alone would not say what to change.
    if (domainProblem !== undefined) error.message += `. ${domainProblem}`;
    throw error;
  }
  const trusted = parseTrustedProxies(settings.APP_TRUSTED_PROXIES ?? '');
  const allowed =
    settings.APP_SIGNIN_ALLOWED_SUBS === undefined
      ? undefined
      : parseAllowedSubs(settings.APP_SIGNIN_ALLOWED_SUBS);
  return {
    origin: settings.APP_ORIGIN,
    secure: settings.APP_ORIGIN.startsWith('https://'),
    identityOrigin: settings.IDP_ENDPOINT,
    chatOrigin: settings.CHAT_ORIGIN,
    sessionSecret: settings.APP_SESSION_SECRET,
    webOrigin: settings.WEB_ORIGIN,
    database: settings.DATABASE_APP_URL,
    // Both were checked by the schema; the fallbacks are what an empty setting gives.
    trustedProxies: trusted ?? new Set<string>(),
    allowedSubs: allowed ?? undefined,
    organisation: settings.ORG_NAME,
    replyTo: settings.MAIL_REPLY_TO,
    masterKey,
    applySecrets: applySecretsOf(settings),
    botCheck,
    siteCookieDomain: siteDomainIn(env),
    idp: {
      endpoint: settings.IDP_ENDPOINT,
      appId: settings.IDP_APP_ID,
      appSecret: settings.IDP_APP_SECRET,
      webhookSigningKey: settings.IDP_WEBHOOK_SIGNING_KEY,
      reader: {
        endpoint: settings.IDP_MANAGEMENT_ENDPOINT ?? settings.IDP_ENDPOINT,
        appId: settings.IDP_READER_APP_ID,
        appSecret: settings.IDP_READER_APP_SECRET,
        resource: settings.IDP_MANAGEMENT_RESOURCE,
      },
    },
  };
}
