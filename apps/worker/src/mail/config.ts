/**
 * The mail lane's settings (docs/slices/P0-08.md, decisions 13 to 16). The lane runs only when
 * `MAIL_SMTP_HOST` is set; then the sender, the organisation's name and the worker's database address are
 * required, and every setting out of form is named in one `SettingsError`, never with its value.
 *
 * `MAIL_ADDRESS_SECRET` (docs/slices/P1-12.md, decision 21) is the secret the keys of addresses are made
 * under, the same as `app`'s: with it, the lane counts a C2 message's address with the messages to that
 * address whose address the database emptied. Optional: a C3 row carries its own key, which the lane
 * counts without it.
 */
import { type Environment, SettingsError } from '@platform/core/settings';
import type { SmtpOptions } from '@platform/email/mailer';
import { MAIL_ADDRESS } from '@platform/email/message';
import { z } from 'zod';

export interface MailSettings {
  smtp: SmtpOptions;
  /** The sender: `ORG_NAME` as the name, `MAIL_FROM` as the address. */
  from: { name: string; address: string };
  /** The provider's daily cap; `undefined` means no cap (decision 13). */
  dailyCap: number | undefined;
  /** Messages a day left for the identity provider's sign-in codes when there is a cap. */
  signinReserve: number;
  /** The lane's sends a minute, spread as an even gap (decision 14). */
  ratePerMinute: number;
  /** `MAIL_ADDRESS_SECRET`, 32 bytes, when set. Never written to a log line or an error. */
  addressSecret?: Uint8Array;
}

/** The settings with the address of the database the lane reads the outbox from. */
export type MailConfig = MailSettings & { databaseUrl: string };

const DEFAULT_PORT = 587;
const DEFAULT_SIGNIN_RESERVE = 20;
const DEFAULT_RATE_PER_MINUTE = 60;
/** The bytes of `MAIL_ADDRESS_SECRET`: those of the HMAC's own output. */
const ADDRESS_SECRET_BYTES = 32;

/**
 * Whether a value is 32 bytes in base64, in its one canonical spelling with its padding, as
 * `openssl rand -base64 32` writes it.
 */
function isSecret(value: string): boolean {
  const bytes = Buffer.from(value, 'base64');
  return bytes.length === ADDRESS_SECRET_BYTES && bytes.toString('base64') === value;
}

/**
 * A whole number written in digits only, from `min` to `max`: `Number` alone would also take ` 5`, `5e0`
 * or `0x5`.
 */
function digits(most: number, min: number, max: number) {
  return z
    .string()
    .regex(new RegExp(`^[0-9]{1,${String(most)}}$`))
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));
}

const SCHEMAS = {
  MAIL_SMTP_HOST: z.string().regex(/^[A-Za-z0-9.:-]{1,253}$/),
  MAIL_SMTP_PORT: digits(5, 1, 65_535),
  MAIL_SMTP_SECURE: z.enum(['true', 'false']),
  MAIL_SMTP_USER: z.string(),
  MAIL_SMTP_PASSWORD: z.string(),
  MAIL_FROM: z.string().regex(MAIL_ADDRESS),
  // Read as apps/web reads it: one line of printable characters, the name the messages are signed with.
  ORG_NAME: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\p{Cc}]+$/u),
  DATABASE_WORKER_URL: z.string(),
  MAIL_DAILY_CAP: digits(7, 1, 1_000_000),
  MAIL_SIGNIN_RESERVE: digits(6, 0, 100_000),
  MAIL_RATE_PER_MINUTE: digits(3, 1, 600),
  MAIL_ADDRESS_SECRET: z
    .string()
    .refine(isSecret)
    .transform((value) => new Uint8Array(Buffer.from(value, 'base64'))),
} as const;

type Name = keyof typeof SCHEMAS;

/** A setting left empty, as `NAME=` in an environment file, counts as not set, as `readSettings` counts it. */
function valueOf(env: Environment, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value === '' ? undefined : value;
}

/**
 * Reads the mail lane's settings. `undefined` when `MAIL_SMTP_HOST` is not set: the lane is off and no
 * other mail setting is read. Otherwise throws a `SettingsError` naming every setting at fault: one out of
 * form, a required one that is absent (`MAIL_FROM`, `ORG_NAME`, `DATABASE_WORKER_URL`), the missing one of
 * `MAIL_SMTP_USER` and `MAIL_SMTP_PASSWORD`, and both `MAIL_SIGNIN_RESERVE` and `MAIL_DAILY_CAP` when the
 * reserve leaves nothing of the cap, and `MAIL_ADDRESS_SECRET` when it is not 32 bytes in base64.
 */
export function readMailConfig(env: Environment): MailSettings | undefined {
  if (valueOf(env, 'MAIL_SMTP_HOST') === undefined) return undefined;

  const faults = new Set<string>();
  // Each setting is parsed on its own, so that one out of form does not hide another.
  function read<N extends Name>(
    name: N,
    required: boolean,
  ): z.output<(typeof SCHEMAS)[N]> | undefined {
    const raw = valueOf(env, name);
    if (raw === undefined) {
      if (required) faults.add(name);
      return undefined;
    }
    const parsed = SCHEMAS[name].safeParse(raw);
    if (!parsed.success) {
      faults.add(name);
      return undefined;
    }
    return parsed.data as z.output<(typeof SCHEMAS)[N]>;
  }

  const host = read('MAIL_SMTP_HOST', true);
  const port = read('MAIL_SMTP_PORT', false) ?? DEFAULT_PORT;
  const secure = read('MAIL_SMTP_SECURE', false) ?? 'false';
  const user = read('MAIL_SMTP_USER', false);
  const password = read('MAIL_SMTP_PASSWORD', false);
  // Both or neither: an account without its password, or a password without its account, cannot sign in.
  if (user !== undefined && password === undefined) faults.add('MAIL_SMTP_PASSWORD');
  if (password !== undefined && user === undefined) faults.add('MAIL_SMTP_USER');
  const address = read('MAIL_FROM', true);
  const name = read('ORG_NAME', true);
  read('DATABASE_WORKER_URL', true);
  const dailyCap = read('MAIL_DAILY_CAP', false);
  const signinReserve = read('MAIL_SIGNIN_RESERVE', false) ?? DEFAULT_SIGNIN_RESERVE;
  const ratePerMinute = read('MAIL_RATE_PER_MINUTE', false) ?? DEFAULT_RATE_PER_MINUTE;
  const addressSecret = read('MAIL_ADDRESS_SECRET', false);
  // A reserve that takes the whole cap would leave the lane nothing to send, ever.
  if (dailyCap !== undefined && signinReserve >= dailyCap) {
    faults.add('MAIL_SIGNIN_RESERVE');
    faults.add('MAIL_DAILY_CAP');
  }

  if (faults.size > 0 || host === undefined || address === undefined || name === undefined) {
    throw new SettingsError([...faults].sort());
  }
  return {
    smtp: {
      host,
      port,
      secure: secure === 'true',
      ...(user !== undefined && password !== undefined ? { user, password } : {}),
    },
    from: { name, address },
    dailyCap,
    signinReserve,
    ratePerMinute,
    ...(addressSecret === undefined ? {} : { addressSecret }),
  };
}
