/**
 * The settings `app` reads from its environment (docs/slices/P0-10.md; docs/slices/P0-02c.md, part 2,
 * decisions 25 and 32). A missing or malformed one is an error that names the setting and never its value.
 */
import { parseTrustedProxies, type TrustedProxySet } from '@platform/core/http/client-address';
import { isOrigin } from '@platform/core/origin';
import { type Environment, readSettings } from '@platform/core/settings';
import { addressProblem } from '@platform/db/address';
import { z } from 'zod';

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
});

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
  idp: IdentitySettings;
}

export function loadSettings(env: Environment): AppSettings {
  const settings = readSettings(schema, env);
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
