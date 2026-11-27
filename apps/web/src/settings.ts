/**
 * The settings the public site reads from its environment (docs/slices/P1-05.md). A missing or malformed
 * one is an error that names the setting and never its value.
 */
import { isOrigin, isScriptAddress } from '@platform/core/origin';
import { type Environment, readSettings } from '@platform/core/settings';
import { z } from 'zod';

const schema = z
  .object({
    WEB_ORIGIN: z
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
}

export function loadSettings(env: Environment): WebSettings {
  const settings = readSettings(schema, env);
  const analytics =
    settings.ANALYTICS_SCRIPT_URL !== undefined && settings.ANALYTICS_WEBSITE_ID !== undefined
      ? { script: settings.ANALYTICS_SCRIPT_URL, websiteId: settings.ANALYTICS_WEBSITE_ID }
      : undefined;
  return {
    origin: settings.WEB_ORIGIN,
    secure: settings.WEB_ORIGIN.startsWith('https://'),
    organisation: settings.ORG_NAME,
    indexed: settings.WEB_ROBOTS === 'index',
    analytics,
    preview: settings.WEB_PREVIEW === 'on',
    donate:
      settings.DONATE_PAYPAL_BUTTON_ID === undefined
        ? undefined
        : { paypalButtonId: settings.DONATE_PAYPAL_BUTTON_ID },
  };
}
