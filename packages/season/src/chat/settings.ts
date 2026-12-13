/**
 * The settings of the chat service, from the environment (docs/slices/P2-14.md, choice 3):
 *
 * - `CHAT_ORIGIN`: the service's origin. `app` reads it with its own settings, for its content policy and the
 *   frame; the worker reads it here.
 * - `CHAT_SERVICE_SECRET`: the credential both services carry as `Authorization: Bearer`, 32 to 256 token
 *   characters (RFC 6750 `b64token`).
 *
 * Without both the chat is off: the Chat tab says it is not available yet, the ticket's hook answers 503 and
 * the worker has no provisioning job.
 */
import { timingSafeEqual, createHash } from 'node:crypto';

import { isOrigin } from '@platform/core/origin';
import { type Environment, SettingsError } from '@platform/core/settings';

/** What both services need to speak to each other. */
export interface ChatService {
  /** The service's origin, without a trailing slash. */
  origin: string;
  secret: string;
}

const SECRET = /^[A-Za-z0-9._~+/=-]{32,256}$/;

function valueOf(env: Environment, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value.trim() === '' ? undefined : value.trim();
}

/** The secret, when the setting holds one in form; nothing otherwise. */
export function chatSecretOf(env: Environment): string | undefined {
  const value = valueOf(env, 'CHAT_SERVICE_SECRET');
  return value !== undefined && SECRET.test(value) ? value : undefined;
}

/**
 * What `app` needs of the chat: its origin from `app`'s own settings and the secret from the environment;
 * nothing when either is missing or out of form.
 */
export function chatServiceOf(
  origin: string | undefined,
  env: Environment,
): ChatService | undefined {
  const secret = chatSecretOf(env);
  if (origin === undefined || secret === undefined) return undefined;
  return { origin, secret };
}

/**
 * The worker's settings: nothing when neither is set; `SettingsError` naming each one that is missing or out
 * of form when one is set.
 */
export function readChatSettings(env: Environment): ChatService | undefined {
  const origin = valueOf(env, 'CHAT_ORIGIN');
  const secret = valueOf(env, 'CHAT_SERVICE_SECRET');
  if (origin === undefined && secret === undefined) return undefined;
  const faults: string[] = [];
  if (origin === undefined || !isOrigin(origin)) faults.push('CHAT_ORIGIN');
  if (secret === undefined || !SECRET.test(secret)) faults.push('CHAT_SERVICE_SECRET');
  if (faults.length > 0 || origin === undefined || secret === undefined) {
    throw new SettingsError(faults);
  }
  return { origin: new URL(origin).origin, secret };
}

/** The value of the `Authorization` header the service's calls carry. */
export function bearerOf(service: ChatService): string {
  return `Bearer ${service.secret}`;
}

/**
 * Whether an `Authorization` header carries the service's credential. Both sides are compared as SHA-256
 * digests, so the comparison takes the same time whatever the header holds.
 */
export function carriesCredential(header: string | null, service: ChatService): boolean {
  if (header === null) return false;
  const given = createHash('sha256').update(header, 'utf8').digest();
  const wanted = createHash('sha256').update(bearerOf(service), 'utf8').digest();
  return timingSafeEqual(given, wanted);
}
