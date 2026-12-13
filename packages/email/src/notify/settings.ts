/**
 * The keys of web push, from the environment (docs/slices/P2-12.md, choice 9):
 *
 * - `PUSH_VAPID_PUBLIC_KEY`: the server's public key, the uncompressed P-256 point as base64url (65 bytes).
 *   `app` gives it to the browser that subscribes; the worker signs with its pair.
 * - `PUSH_VAPID_PRIVATE_KEY`: its private scalar as base64url (32 bytes). The worker's alone.
 * - `PUSH_VAPID_SUBJECT`: a `mailto:` or `https:` address of whoever runs the server, which the push
 *   services may write to.
 *
 * Without them push is off: `app` draws no button and says so, and the worker has no push job.
 */
import { createECDH } from 'node:crypto';

import { type Environment, SettingsError } from '@platform/core/settings';

import type { PushKeys } from './webpush.ts';

const NAMES = ['PUSH_VAPID_PUBLIC_KEY', 'PUSH_VAPID_PRIVATE_KEY', 'PUSH_VAPID_SUBJECT'] as const;

const SUBJECT = /^(?:mailto:[^\s@]+@[^\s@]+|https:\/\/[!-~]+)$/;

function valueOf(env: Environment, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value.trim() === '' ? undefined : value.trim();
}

/** The bytes of a base64url value of `length` bytes, or nothing. */
function bytesOf(value: string | undefined, length: number): Uint8Array | undefined {
  if (value === undefined || !/^[A-Za-z0-9_-]+$/.test(value)) return undefined;
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length === length ? new Uint8Array(bytes) : undefined;
}

function publicKeyOf(value: string | undefined): Uint8Array | undefined {
  const bytes = bytesOf(value, 65);
  return bytes?.[0] === 4 ? bytes : undefined;
}

/**
 * The public key `app` gives a browser, as base64url, when the setting holds one; nothing when it is unset
 * or out of form, and push is then off for the page. The worker reports a setting out of form.
 */
export function pushPublicKeyOf(env: Environment): string | undefined {
  const value = valueOf(env, 'PUSH_VAPID_PUBLIC_KEY');
  return publicKeyOf(value) === undefined ? undefined : value;
}

/**
 * The worker's keys: nothing when none of the three is set; `SettingsError` naming each one that is
 * missing or out of form when some are set, or when the private key is not the public key's pair.
 */
export function readPushSettings(env: Environment): PushKeys | undefined {
  const values = NAMES.map((name) => valueOf(env, name));
  if (values.every((value) => value === undefined)) return undefined;
  const [publicValue, privateValue, subject] = values;
  const publicKey = publicKeyOf(publicValue);
  const privateKey = bytesOf(privateValue, 32);
  const faults: string[] = [];
  if (publicKey === undefined) faults.push('PUSH_VAPID_PUBLIC_KEY');
  if (privateKey === undefined) faults.push('PUSH_VAPID_PRIVATE_KEY');
  if (subject === undefined || !SUBJECT.test(subject)) faults.push('PUSH_VAPID_SUBJECT');
  if (publicKey === undefined || privateKey === undefined || subject === undefined) {
    throw new SettingsError(faults);
  }
  if (faults.length > 0) throw new SettingsError(faults);
  let derived: Buffer;
  try {
    const pair = createECDH('prime256v1');
    pair.setPrivateKey(privateKey);
    derived = pair.getPublicKey();
  } catch {
    throw new SettingsError(['PUSH_VAPID_PRIVATE_KEY']);
  }
  if (!derived.equals(publicKey)) throw new SettingsError(['PUSH_VAPID_PRIVATE_KEY']);
  return { publicKey, privateKey, subject };
}
