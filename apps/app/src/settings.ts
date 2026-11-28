/**
 * The settings `app` reads from its environment (docs/slices/P0-10.md). A missing or malformed one is an
 * error that names the setting and never its value. The settings of the session and of the identity
 * provider's account come with the sign-in (docs/slices/P0-02c.md, part 2).
 */
import { isOrigin } from '@platform/core/origin';
import { type Environment, readSettings } from '@platform/core/settings';
import { z } from 'zod';

/** An origin, written without the slash a setting may end it with. */
const origin = z
  .string()
  .refine(isOrigin)
  .transform((value) => new URL(value).origin);

const schema = z.object({
  APP_ORIGIN: origin,
  // The identity provider: a form of `app` may post to it, and be sent on to it.
  IDP_ENDPOINT: origin.optional(),
  // The chat service, which `app` shows in a frame.
  CHAT_ORIGIN: origin.optional(),
});

export interface AppSettings {
  /** The public origin of the service, without a trailing slash. */
  origin: string;
  /** Whether the service is served over HTTPS. */
  secure: boolean;
  /** The identity provider's origin, when the deployment has one. */
  identityOrigin: string | undefined;
  /** The chat service's origin, when the deployment has one. */
  chatOrigin: string | undefined;
}

export function loadSettings(env: Environment): AppSettings {
  const settings = readSettings(schema, env);
  return {
    origin: settings.APP_ORIGIN,
    secure: settings.APP_ORIGIN.startsWith('https://'),
    identityOrigin: settings.IDP_ENDPOINT,
    chatOrigin: settings.CHAT_ORIGIN,
  };
}
