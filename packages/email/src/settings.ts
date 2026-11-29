/**
 * The settings a sender of templates reads from its environment (docs/slices/P1-14.md, decision 10 and "The
 * pieces"): the organisation's name for the wordmark, the origins a link may point to, the origin of the
 * staff application for the notices' links, and the optional reply-to address. `app` and the worker read
 * them through `readTemplateSettings`. A missing or malformed one is a `SettingsError` that names the setting
 * and never its value.
 */
import { isOrigin } from '@platform/core/origin';
import { type Environment, readSettings } from '@platform/core/settings';
import { z } from 'zod';

import { isMailAddress } from './message.ts';

export interface TemplateSettings {
  /** The organisation's name: the wordmark and the `{organisation}` of a text. */
  orgName: string;
  /** `APP_ORIGIN` and `WEB_ORIGIN`, each as `URL.origin` gives it: the only origins a link may point to. */
  allowedOrigins: readonly string[];
  /** `APP_ORIGIN` as `URL.origin` gives it: the staff application, where the notices' links lie. */
  appOrigin: string;
  /** `MAIL_REPLY_TO`, set on the messages whose entry asks for it; absent when the setting is not set. */
  replyTo?: string;
}

const origin = z
  .string()
  .refine(isOrigin)
  .transform((value) => new URL(value).origin);

const schema = z.object({
  // As apps/web reads it: rendered as text in every message, so one line of printable characters.
  ORG_NAME: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\p{Cc}]+$/u),
  APP_ORIGIN: origin,
  WEB_ORIGIN: origin,
  // The form of the outbox's addresses, as written: the outbox would otherwise refuse every message that
  // carries it.
  MAIL_REPLY_TO: z.string().refine(isMailAddress).optional(),
});

/** The template settings, or a `SettingsError` naming every setting at fault. */
export function readTemplateSettings(env: Environment): TemplateSettings {
  const settings = readSettings(schema, env);
  return {
    orgName: settings.ORG_NAME,
    allowedOrigins: [settings.APP_ORIGIN, settings.WEB_ORIGIN],
    appOrigin: settings.APP_ORIGIN,
    ...(settings.MAIL_REPLY_TO === undefined ? {} : { replyTo: settings.MAIL_REPLY_TO }),
  };
}
