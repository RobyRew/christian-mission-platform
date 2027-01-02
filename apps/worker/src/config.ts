import { LOG_LEVELS, type LogLevel } from '@platform/core/log';
import { isOrigin } from '@platform/core/origin';
import { type Environment, readSettings, SettingsError } from '@platform/core/settings';
import { readPushSettings } from '@platform/email/notify/settings';
import type { PushKeys } from '@platform/email/notify/webpush';
import { readTemplateSettings, type TemplateSettings } from '@platform/email/settings';
import { readPrivateDir, readPublicDir } from '@platform/media/settings';
import { type ChatService, readChatSettings } from '@platform/season/chat/settings';
import { type ReaderService, readReaderService } from '@platform/season/finance/reader-service';
import { type RateSourceSettings, readRateSourceSettings } from '@platform/season/finance/source';
import { z } from 'zod';

import { type MailConfig, type MailSettings, readMailConfig } from './mail/config.ts';
import type { PicturesConfig } from './queue/season-pictures.ts';

/** The scheme of an address the PostgreSQL driver connects to. */
const POSTGRES_ADDRESS = /^postgres(?:ql)?:\/\//;

const settings = z.object({
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  DATABASE_WORKER_URL: z.string().regex(POSTGRES_ADDRESS).optional(),
  // Digits only: `Number` would also take ` 5`, `5e0` or `0x5`.
  QUEUE_POLL_SECONDS: z
    .string()
    .regex(/^[0-9]{1,2}$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(60))
    .optional(),
});

/** What a picture says and where its code leads, of the form `app` and `web` read them in. */
const pictureSettings = z.object({
  ORG_NAME: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\p{Cc}]+$/u),
  WEB_ORIGIN: z
    .string()
    .refine(isOrigin)
    .transform((value) => new URL(value).origin),
});

/** Seconds the queue's loop waits, when no job is due, before it looks again, when not set. */
const DEFAULT_POLL_SECONDS = 5;

/**
 * The job queue of docs/slices/P0-09.md: the worker's database address, and how long its loop waits when
 * no job is due.
 */
export interface QueueConfig {
  databaseUrl: string;
  pollSeconds: number;
}

/**
 * The image processing of docs/slices/P1-03.md: the private file store's directory. With it, the
 * `media-processing` handler and its schedule run on the queue.
 */
export interface MediaConfig {
  privateDir: string;
}

export interface WorkerConfig {
  logLevel: LogLevel;
  /** Absent when the database address is not set. */
  queue?: QueueConfig;
  /** Present only with `queue` and the private directory. */
  media?: MediaConfig;
  /**
   * The public file store's directory, from which the erasures delete the copies of what they removed
   * (docs/hardening.md, "Hardening review H7"): present with `queue` and the setting, whatever else is set.
   */
  publicDir?: string;
  /**
   * What the two staff notices are written from (docs/slices/P1-14.md, decision 24 and ruling 16). Present
   * only with `queue`, `ORG_NAME`, `APP_ORIGIN` and `WEB_ORIGIN`, and with `mail`: without the lane the
   * notices would stay in the outbox and all go out, out of date, the day it starts.
   */
  notices?: TemplateSettings;
  /** Absent when `MAIL_SMTP_HOST` is not set. */
  mail?: MailConfig;
  /** The keys of web push (docs/slices/P2-12.md); present only with `queue` and the three settings. */
  push?: PushKeys;
  /**
   * The chat service (docs/slices/P2-14.md): `CHAT_ORIGIN` and `CHAT_SERVICE_SECRET`; present only with
   * `queue` and both settings.
   */
  chat?: ChatService;
  /**
   * The source of the daily exchange rates (docs/slices/P3-03.md): `FX_RATES_URL`; present only with `queue`
   * and the setting.
   */
  rates?: RateSourceSettings;
  /**
   * The service that reads a photographed receipt (docs/slices/P3-02.md): `RECEIPT_READER` with its account
   * and token; present only with `queue`, the private directory and a reader that is on.
   */
  reader?: ReaderService;
  /**
   * The pictures people share (docs/slices/P1-21.md): present only with `queue`, both directories, `ORG_NAME` and
   * `WEB_ORIGIN`.
   */
  pictures?: PicturesConfig;
}

/** A setting left empty, as `NAME=` in an environment file, counts as not set, as `readSettings` counts it. */
function isSet(env: Environment, name: string): boolean {
  const value = env[name];
  return value !== undefined && value !== '';
}

/**
 * What `read` gives, or `undefined` when a setting it needs is not set. One that is set and out of form is a fault,
 * named whether or not the others are there.
 */
function whenSet<T>(env: Environment, read: (env: Environment) => T): T | undefined {
  try {
    return read(env);
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error;
    const outOfForm = error.settings.filter((name) => isSet(env, name));
    if (outOfForm.length > 0) throw new SettingsError(outOfForm);
    return undefined;
  }
}

/**
 * Reads the worker's settings. Throws a `SettingsError` naming every setting it cannot use: one that is
 * out of form, or `DATABASE_WORKER_URL` when `FILES_PRIVATE_DIR` is set without it. It also reads the mail
 * settings of `mail/config.ts` and, when the queue is on, those of the staff notices and of the pictures, whose
 * faults are named even when the mail lane is off and the notices with it.
 */
export function loadConfig(env: Environment): WorkerConfig {
  const faults = new Set<string>();
  const collect = (error: unknown): void => {
    if (!(error instanceof SettingsError)) throw error;
    for (const name of error.settings) faults.add(name);
  };

  let parsed: z.output<typeof settings> | undefined;
  try {
    parsed = readSettings(settings, env);
  } catch (error) {
    collect(error);
  }

  const hasDatabase = isSet(env, 'DATABASE_WORKER_URL');
  const hasDirectory = isSet(env, 'FILES_PRIVATE_DIR');
  let privateDir: string | undefined;
  if (hasDirectory && !hasDatabase) faults.add('DATABASE_WORKER_URL');
  if (hasDirectory) {
    try {
      privateDir = readPrivateDir(env);
    } catch (error) {
      collect(error);
    }
  }

  let mail: MailSettings | undefined;
  try {
    mail = readMailConfig(env);
  } catch (error) {
    collect(error);
  }

  let notices: TemplateSettings | undefined;
  if (hasDatabase) {
    try {
      notices = whenSet(env, readTemplateSettings);
    } catch (error) {
      collect(error);
    }
  }

  let publicDir: string | undefined;
  let words: z.output<typeof pictureSettings> | undefined;
  if (hasDatabase) {
    try {
      publicDir = whenSet(env, readPublicDir);
    } catch (error) {
      collect(error);
    }
    try {
      words = whenSet(env, (from) => readSettings(pictureSettings, from));
    } catch (error) {
      collect(error);
    }
  }

  let push: PushKeys | undefined;
  try {
    push = readPushSettings(env);
  } catch (error) {
    collect(error);
  }

  let chat: ChatService | undefined;
  try {
    chat = readChatSettings(env);
  } catch (error) {
    collect(error);
  }

  let rates: RateSourceSettings | undefined;
  try {
    rates = readRateSourceSettings(env);
  } catch (error) {
    collect(error);
  }

  let reader: ReaderService | undefined;
  try {
    reader = readReaderService(env);
  } catch (error) {
    collect(error);
  }

  if (faults.size > 0 || parsed === undefined) throw new SettingsError([...faults].sort());

  const config: WorkerConfig = { logLevel: parsed.LOG_LEVEL };
  if (parsed.DATABASE_WORKER_URL !== undefined) {
    config.queue = {
      databaseUrl: parsed.DATABASE_WORKER_URL,
      pollSeconds: parsed.QUEUE_POLL_SECONDS ?? DEFAULT_POLL_SECONDS,
    };
    if (privateDir !== undefined) config.media = { privateDir };
    if (publicDir !== undefined) config.publicDir = publicDir;
    if (mail !== undefined) {
      config.mail = { ...mail, databaseUrl: parsed.DATABASE_WORKER_URL };
      if (notices !== undefined) config.notices = notices;
    }
    if (push !== undefined) config.push = push;
    if (chat !== undefined) config.chat = chat;
    if (rates !== undefined) config.rates = rates;
    if (reader !== undefined && privateDir !== undefined) config.reader = reader;
    if (privateDir !== undefined && publicDir !== undefined && words !== undefined) {
      const { ORG_NAME: organisation, WEB_ORIGIN: origin } = words;
      config.pictures = { privateDir, publicDir, organisation, origin };
    }
  }
  return config;
}
