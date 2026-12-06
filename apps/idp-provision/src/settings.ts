import { LOG_LEVELS, type LogLevel } from '@platform/core/log';
import { isOrigin } from '@platform/core/origin';
import { type Environment, readSettings } from '@platform/core/settings';
import { z } from 'zod';

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

const origin = z
  .string()
  .refine(isOrigin)
  .transform((value) => new URL(value).origin);

/** An address over HTTPS that carries no user name or password. */
const httpsUrl = z.string().refine((value) => {
  const url = parseUrl(value);
  return url?.protocol === 'https:' && url.username === '' && url.password === '';
});

const text = z.string().trim().min(1);

/** A secret is taken as written: it may begin or end with a space. */
const secret = z.string().min(1);

const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const emailAddress = z
  .string()
  .trim()
  .regex(/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/);

/** The settings both modes read. */
const commonSchema = z.object({
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),

  IDP_ENDPOINT: origin,
  IDP_MANAGEMENT_APP_ID: text,
  IDP_MANAGEMENT_APP_SECRET: secret,
  IDP_MANAGEMENT_RESOURCE: text.default('https://default.logto.app/api'),

  APP_ORIGIN: origin,
  WEB_ORIGIN: origin,
  // Braces are how the provider marks a placeholder in an email template, and the name is written into
  // every template: a name with braces could put a placeholder, and so a code, into a subject.
  ORG_NAME: text.max(80).regex(/^[^{}]*$/),

  IDP_CREDENTIALS_FILE: text.optional(),
});

// Any value of IDP_INSTANCE but `shared` is read against this schema, so a value that is neither mode is
// refused by name here.
const ownSchema = commonSchema.extend({
  IDP_INSTANCE: z.literal('own').default('own'),

  IDP_LOGO_URL: httpsUrl.optional(),
  IDP_PRIMARY_COLOR: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  IDP_HIDE_PROVIDER_MARK: flag,

  IDP_SMTP_HOST: text,
  IDP_SMTP_PORT: z.coerce.number().int().min(1).max(65535),
  IDP_SMTP_SECURE: flag,
  IDP_SMTP_USER: text,
  IDP_SMTP_PASSWORD: secret,
  IDP_MAIL_FROM: emailAddress,
  IDP_MAIL_REPLY_TO: emailAddress.optional(),

  IDP_TURNSTILE_SITE_KEY: text,
  IDP_TURNSTILE_SECRET_KEY: secret,
});

// The SMTP, bot-check, logo, colour and mark settings are left out: shared mode neither reads nor writes
// the provider resources they configure, so they are not read here either.
const sharedSchema = commonSchema.extend({
  IDP_INSTANCE: z.literal('shared'),
});

/** What both modes hold. */
export interface CommonSettings {
  logLevel: LogLevel;
  provider: {
    /** Origin of the identity provider, for example `https://auth.example.org`. */
    endpoint: string;
    managementAppId: string;
    managementAppSecret: string;
    /** Resource indicator of the provider's Management API. */
    managementResource: string;
  };
  /** Origin of the `app` service. */
  appOrigin: string;
  /** Origin of the `web` service. */
  webOrigin: string;
  organisationName: string;
  /** Where to write the credentials the provider generated, or null to write none. */
  credentialsFile: string | null;
}

export interface OwnSettings extends CommonSettings {
  instance: 'own';
  branding: {
    logoUrl: string | null;
    /** `#rrggbb`. */
    primaryColor: string;
    /** Ask the provider to hide its own mark. A self-hosted provider refuses without a licence. */
    hideProviderMark: boolean;
  };
  smtp: {
    host: string;
    port: number;
    /** True for a connection that starts encrypted (port 465); false for STARTTLS. */
    secure: boolean;
    user: string;
    password: string;
    from: string;
    replyTo: string | null;
  };
  botCheck: {
    siteKey: string;
    secretKey: string;
  };
}

export interface SharedSettings extends CommonSettings {
  instance: 'shared';
}

/**
 * `own`: the provider serves this platform alone, and the script owns every resource it writes (P0-05).
 * `shared`: the provider also serves the owner's other applications; the script owns only its application
 * and its webhook, and writes an instance-wide field only when the owner approves it (P0-07, decision 14).
 */
export type Settings = OwnSettings | SharedSettings;

function common(parsed: z.output<typeof commonSchema>): CommonSettings {
  return {
    logLevel: parsed.LOG_LEVEL,
    provider: {
      endpoint: parsed.IDP_ENDPOINT,
      managementAppId: parsed.IDP_MANAGEMENT_APP_ID,
      managementAppSecret: parsed.IDP_MANAGEMENT_APP_SECRET,
      managementResource: parsed.IDP_MANAGEMENT_RESOURCE,
    },
    appOrigin: parsed.APP_ORIGIN,
    webOrigin: parsed.WEB_ORIGIN,
    organisationName: parsed.ORG_NAME,
    credentialsFile: parsed.IDP_CREDENTIALS_FILE ?? null,
  };
}

/**
 * Reads the script's settings. `IDP_INSTANCE` chooses the mode and with it the settings that are read.
 * Throws a `SettingsError` naming each setting it cannot use.
 */
export function loadSettings(env: Environment): Settings {
  if (env['IDP_INSTANCE'] === 'shared') {
    return { instance: 'shared', ...common(readSettings(sharedSchema, env)) };
  }
  const parsed = readSettings(ownSchema, env);
  return {
    instance: parsed.IDP_INSTANCE,
    ...common(parsed),
    branding: {
      logoUrl: parsed.IDP_LOGO_URL ?? null,
      primaryColor: parsed.IDP_PRIMARY_COLOR.toLowerCase(),
      hideProviderMark: parsed.IDP_HIDE_PROVIDER_MARK,
    },
    smtp: {
      host: parsed.IDP_SMTP_HOST,
      port: parsed.IDP_SMTP_PORT,
      secure: parsed.IDP_SMTP_SECURE,
      user: parsed.IDP_SMTP_USER,
      password: parsed.IDP_SMTP_PASSWORD,
      from: parsed.IDP_MAIL_FROM,
      replyTo: parsed.IDP_MAIL_REPLY_TO ?? null,
    },
    botCheck: {
      siteKey: parsed.IDP_TURNSTILE_SITE_KEY,
      secretKey: parsed.IDP_TURNSTILE_SECRET_KEY,
    },
  };
}
