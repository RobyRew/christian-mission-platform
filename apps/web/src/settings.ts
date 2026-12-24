/**
 * The settings the public site reads from its environment (docs/slices/P1-05.md, docs/slices/P1-04.md
 * decisions 16 and 17, docs/slices/P1-06.md decision 6, docs/slices/P1-10.md, docs/slices/P1-15.md
 * decision 16). A missing or
 * malformed one is an error that names the setting and never its value.
 */
import { parseTrustedProxies, type TrustedProxySet } from '@platform/core/http/client-address';
import { isOrigin, isScriptAddress } from '@platform/core/origin';
import { type Environment, isSecret32, readSettings, SettingsError } from '@platform/core/settings';
import { readPublicDir } from '@platform/media/settings';
import { z } from 'zod';

import { TURNSTILE_DEFAULT_ORIGIN } from '@platform/core/http/bot-check';

/** The scheme of an address the PostgreSQL driver connects to. */
const POSTGRES_ADDRESS = /^postgres(?:ql)?:\/\//;

/** The hosts of each network the footer links to (docs/slices/P1-15.md, decision 16). */
const SOCIAL_HOSTS = {
  instagram: ['instagram.com', 'www.instagram.com'],
  facebook: ['facebook.com', 'www.facebook.com'],
} as const;

/**
 * Whether a value is an address of the organisation's page on a network: `https:` on one of `hosts`, with
 * no port written, no user name or password, no query and no fragment, and nothing a parser would drop or
 * rewrite (a space, a control character, a backslash).
 *
 * The authority is read as written, between `https://` and the next `/`: the parser drops a written
 * default port (`:443`, `:0443`, an empty `:`), so its parsed `port` would not show one (ruling 28).
 */
function isSocialAddress(value: string, hosts: readonly string[]): boolean {
  if (/[^\x21-\x7e]|[\\?#]/.test(value)) return false;
  const written = /^https:\/\/([^/]*)/i.exec(value)?.[1];
  if (written === undefined || /[:@]/.test(written)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    hosts.includes(url.hostname) &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === ''
  );
}

/** A setting holding an address on one network's hosts, taken in the form the URL parser writes it. */
function socialAddress(hosts: readonly string[]) {
  return z
    .string()
    .refine((value) => isSocialAddress(value, hosts))
    .transform((value) => new URL(value).href)
    .optional();
}

const schema = z
  .object({
    WEB_ORIGIN: z
      .string()
      .refine(isOrigin)
      .transform((value) => new URL(value).origin),
    // The origin of `app`, the same value `app` reads: the apply action and the sign-in of the home page
    // lead there (docs/slices/P1-06.md, decision 6).
    APP_ORIGIN: z
      .string()
      .refine(isOrigin)
      .transform((value) => new URL(value).origin),
    // Rendered as text in every page, so one line of printable characters.
    ORG_NAME: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[^\p{Cc}]+$/u),
    WEB_ROBOTS: z.enum(['index', 'noindex']).default('noindex'),
    ANALYTICS_SCRIPT_URL: z.string().refine(isScriptAddress).optional(),
    // The statistics service names a site by a UUID.
    ANALYTICS_WEBSITE_ID: z
      .string()
      .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
      .optional(),
    WEB_PREVIEW: z.string().optional(),
    // The id the payment provider gave the organisation's hosted donate button; it is posted as it is.
    DONATE_PAYPAL_BUTTON_ID: z
      .string()
      .regex(/^[A-Z0-9]{8,20}$/)
      .optional(),
    // The address of the role web_ro, which reads the published views and nothing else.
    DATABASE_WEB_URL: z.string().regex(POSTGRES_ADDRESS).optional(),
    // P1-09: the bot check of the two forms, the key of the form token and the trusted proxies
    // (docs/slices/P1-09.md, decisions 8 to 10). The keys are written into a page and posted as they are.
    TURNSTILE_SITE_KEY: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,128}$/)
      .optional(),
    TURNSTILE_SECRET_KEY: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,128}$/)
      .optional(),
    TURNSTILE_ORIGIN: z
      .string()
      .refine(isOrigin)
      .transform((value) => new URL(value).origin)
      .optional(),
    WEB_FORM_SECRET: z.string().refine(isSecret32).optional(),
    // Addresses and CIDR ranges (docs/slices/P0-07.md, decision 12); a range of prefix 0 is refused.
    WEB_TRUSTED_PROXIES: z
      .string()
      .refine((value) => parseTrustedProxies(value) !== null)
      .transform((value): TrustedProxySet => parseTrustedProxies(value) ?? new Set<string>())
      .optional(),
    // The request header a trusted proxy writes the visitor's country in, for the counter of the donate
    // action (docs/slices/P1-10.md, part 2, 3).
    WEB_COUNTRY_HEADER: z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/)
      .optional(),
    // P1-15: the organisation's pages on two networks, shown as text links in the footer
    // (docs/slices/P1-15.md, decision 16).
    SOCIAL_INSTAGRAM_URL: socialAddress(SOCIAL_HOSTS.instagram),
    SOCIAL_FACEBOOK_URL: socialAddress(SOCIAL_HOSTS.facebook),
  })
  .superRefine((settings, context) => {
    // The script without the identifier counts nothing, and the identifier alone loads nothing.
    for (const [given, missing] of [
      ['ANALYTICS_SCRIPT_URL', 'ANALYTICS_WEBSITE_ID'],
      ['ANALYTICS_WEBSITE_ID', 'ANALYTICS_SCRIPT_URL'],
      // A site key draws a widget whose token nothing checks; a secret alone checks a widget never drawn.
      ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'],
      ['TURNSTILE_SECRET_KEY', 'TURNSTILE_SITE_KEY'],
    ] as const) {
      if (settings[given] !== undefined && settings[missing] === undefined) {
        context.addIssue({ code: 'custom', path: [missing], message: 'required with the other' });
      }
    }
  });

export interface WebSettings {
  /** The public origin of the site, without a trailing slash. */
  origin: string;
  /** The public origin of `app`, without a trailing slash: where a visitor applies and signs in. */
  appOrigin: string;
  /** Whether the site is served over HTTPS. */
  secure: boolean;
  /** The organisation's name. */
  organisation: string;
  /** Whether search engines may index the site. */
  indexed: boolean;
  /** The statistics script and the site's identifier there, when the deployment has them. */
  analytics: { script: string; websiteId: string } | undefined;
  /** Whether the preview pages are answered. */
  preview: boolean;
  /** The organisation's hosted donate button, when the site has a donate action. */
  donate: { paypalButtonId: string } | undefined;
  /** The database address the published pages are read through; without it no page has content. */
  database: string | undefined;
  /** The directory of the public file store; without it every file address is answered 404. */
  publicDir: string | undefined;
  /**
   * The contact form and the form to propose a location (docs/slices/P1-09.md): set only when both keys of
   * the bot check, the form secret and the database are set. Without it the pages say the form is not
   * available, and a post answers 503.
   */
  forms: WebForms | undefined;
  /**
   * The reverse proxies, addresses and ranges, whose `X-Forwarded-For` names the client
   * (`WEB_TRUSTED_PROXIES`); `undefined` when none is set, and then no proxy is trusted.
   */
  trustedProxies: TrustedProxySet | undefined;
  /**
   * The header in which a trusted proxy names the visitor's country (`WEB_COUNTRY_HEADER`); without it, or
   * from any other sender, the country of a click is not known.
   */
  countryHeader: string | undefined;
  /**
   * The organisation's pages on the networks the footer links to (docs/slices/P1-15.md, decision 16);
   * `undefined` when neither is set, and then the footer shows no such group.
   */
  social: SocialLinks | undefined;
}

/** The addresses of the organisation's pages on the networks, each when it is set. */
export interface SocialLinks {
  instagram: string | undefined;
  facebook: string | undefined;
}

/** What the two public forms need (docs/slices/P1-09.md, decisions 8 and 10). */
export interface WebForms {
  /** The bot check's site key, drawn into the widget's element. */
  siteKey: string;
  /** The bot check's secret key, posted to the vendor's verification. */
  secret: string;
  /** The origin of the widget's script and of the verification: `TURNSTILE_ORIGIN` or the vendor's. */
  botCheckOrigin: string;
  /** `WEB_FORM_SECRET` as it is set: the key the form token is signed with. */
  formSecret: string;
}

/**
 * `FILES_PUBLIC_DIR` as the media package reads it, or `undefined` when it is not set. An empty value counts
 * as not set, as it does for every other setting.
 */
function readOptionalPublicDir(env: Environment): string | undefined {
  const value = env['FILES_PUBLIC_DIR'];
  return value === undefined || value === '' ? undefined : readPublicDir(env);
}

/** Runs `read`, and gives the names a `SettingsError` it throws holds instead of throwing it. */
function attempt<T>(read: () => T): { value: T } | { faults: readonly string[] } {
  try {
    return { value: read() };
  } catch (error) {
    if (error instanceof SettingsError) return { faults: error.settings };
    throw error;
  }
}

export function loadSettings(env: Environment): WebSettings {
  // Both are read before either fault is thrown, so that one error names every setting at fault.
  const read = attempt(() => readSettings(schema, env));
  const publicDir = attempt(() => readOptionalPublicDir(env));
  if ('faults' in read || 'faults' in publicDir) {
    const faults = [
      ...('faults' in read ? read.faults : []),
      ...('faults' in publicDir ? publicDir.faults : []),
    ];
    throw new SettingsError([...new Set(faults)].sort());
  }
  const settings = read.value;
  const analytics =
    settings.ANALYTICS_SCRIPT_URL !== undefined && settings.ANALYTICS_WEBSITE_ID !== undefined
      ? { script: settings.ANALYTICS_SCRIPT_URL, websiteId: settings.ANALYTICS_WEBSITE_ID }
      : undefined;
  return {
    origin: settings.WEB_ORIGIN,
    appOrigin: settings.APP_ORIGIN,
    secure: settings.WEB_ORIGIN.startsWith('https://'),
    organisation: settings.ORG_NAME,
    indexed: settings.WEB_ROBOTS === 'index',
    analytics,
    preview: settings.WEB_PREVIEW === 'on',
    donate:
      settings.DONATE_PAYPAL_BUTTON_ID === undefined
        ? undefined
        : { paypalButtonId: settings.DONATE_PAYPAL_BUTTON_ID },
    database: settings.DATABASE_WEB_URL,
    publicDir: publicDir.value,
    forms:
      settings.TURNSTILE_SITE_KEY !== undefined &&
      settings.TURNSTILE_SECRET_KEY !== undefined &&
      settings.WEB_FORM_SECRET !== undefined &&
      settings.DATABASE_WEB_URL !== undefined
        ? {
            siteKey: settings.TURNSTILE_SITE_KEY,
            secret: settings.TURNSTILE_SECRET_KEY,
            botCheckOrigin: settings.TURNSTILE_ORIGIN ?? TURNSTILE_DEFAULT_ORIGIN,
            formSecret: settings.WEB_FORM_SECRET,
          }
        : undefined,
    trustedProxies: settings.WEB_TRUSTED_PROXIES,
    countryHeader: settings.WEB_COUNTRY_HEADER,
    social:
      settings.SOCIAL_INSTAGRAM_URL === undefined && settings.SOCIAL_FACEBOOK_URL === undefined
        ? undefined
        : { instagram: settings.SOCIAL_INSTAGRAM_URL, facebook: settings.SOCIAL_FACEBOOK_URL },
  };
}
