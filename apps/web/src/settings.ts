/**
 * The settings the public site reads from its environment (docs/slices/P1-05.md, docs/slices/P1-04.md
 * decisions 16 and 17, docs/slices/P1-06.md decision 6). A missing or malformed one is an error that names the setting and never its value.
 */
import { isOrigin, isScriptAddress } from '@platform/core/origin';
import { type Environment, readSettings, SettingsError } from '@platform/core/settings';
import { readPublicDir } from '@platform/media/settings';
import { z } from 'zod';

/** The scheme of an address the PostgreSQL driver connects to. */
const POSTGRES_ADDRESS = /^postgres(?:ql)?:\/\//;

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
  })
  .superRefine((settings, context) => {
    // The script without the identifier counts nothing, and the identifier alone loads nothing.
    for (const [given, missing] of [
      ['ANALYTICS_SCRIPT_URL', 'ANALYTICS_WEBSITE_ID'],
      ['ANALYTICS_WEBSITE_ID', 'ANALYTICS_SCRIPT_URL'],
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
  };
}
