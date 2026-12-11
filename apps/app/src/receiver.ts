/**
 * The receiver of the identity provider's webhook (docs/slices/P0-02c.md, part 2, decision 23; the lead's
 * rulings 1 and 6, and ruling 9 after the review).
 *
 * It is the session helper's handler with the webhook's signing key: the signature is checked in constant
 * time, an event older than 15 minutes is refused, and a delivery id handled before in this process is
 * acknowledged without its callbacks. Before the helper reads the body, a request without
 * `Content-Length` is answered 411 and one that declares more than 64 KiB 413: the helper reads the whole
 * body before it compares its size when no length is declared.
 *
 * `User.Deleted` and a suspension drop every session of the account; those two and `User.Data.Updated`
 * forget the account's second-factor answer. The receiver itself opens no context: it touches
 * `app_session` (C1) and the process's answers. On `User.Data.Updated` it then calls `activate`, when it is
 * given, with the account and the email the event carries, which opens the context `idp-webhook`
 * (docs/slices/P1-02.md, part 2, rulings 16 and 26).
 *
 * When the deployment lists its accounts (decision 32; the lead's ruling 9 after the review), an event
 * about an account it does not list is dropped before any of the helper's checks, a stale or badly signed
 * one included: it is not handed to the helper, so neither its delivery id nor anything of it is kept, no
 * line is written of it, and it is answered as the helper acknowledges an event it handled. The account
 * is read from the body as the helper reads it (`data.id`, else `params.userId`); a body that is no JSON
 * object or names no account goes on to the helper, which answers it as without a list.
 */
import type { Logger } from '@platform/core/log';
import {
  createLogtoWebhookHandler,
  type LogtoUserEntity,
  type LogtoWebhookEvent,
  webhookUserId,
} from '@robyrew/astro-logto/webhook';

import { type AppAuth, helperLogger } from './session.ts';

/** The largest body the receiver takes. */
export const WEBHOOK_MAX_BYTES = 65_536;

export interface ReceiverOptions {
  /** The key the provider signs its events with. */
  signingKey: string;
  /** The session helper: its `revokeUser` drops every session of an account. */
  auth: Pick<AppAuth, 'revokeUser'>;
  /** The second-factor answers of the process. */
  factors: { forget(sub: string): void };
  logger: Logger;
  /**
   * On `User.Data.Updated`, after the account's kept answer is forgotten: activates the staff roles its
   * person waits for, when the provider's factor list holds a factor, and queues `role.active` to `email`,
   * the event's primary email, undefined when it carries none (docs/slices/P1-02.md, part 2, rulings 16
   * and 26; `eventActivation` of src/activation.ts). A rejection makes the helper answer 500, and the
   * provider sends the event again.
   */
  activate?: (sub: string, email: string | undefined) => Promise<void>;
  /** Whether the deployment admits an account (decision 32). */
  admits?: (sub: string) => boolean;
  /**
   * The accounts the deployment admits (`allowedSubs` of the settings), read when `admits` is not given.
   * Without either, every account is admitted.
   */
  allowedSubs?: ReadonlySet<string> | undefined;
}

function answer(status: number, body: Record<string, string | boolean>): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/**
 * The answer to a dropped event: the helper's acknowledgement of an event it handled, byte for byte and
 * header for header, so that a dropped event cannot be told from a handled one.
 */
function acknowledged(): Response {
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/**
 * The body of a copy of the request, read up to `WEBHOOK_MAX_BYTES`. Undefined when it holds more than
 * that, whatever length was declared; null when it cannot be read.
 */
async function bodyOf(request: Request): Promise<Uint8Array | null | undefined> {
  const stream = request.clone().body;
  if (stream === null) return new Uint8Array();
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > WEBHOOK_MAX_BYTES) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  return Buffer.concat(chunks);
}

/**
 * The account an event's body is about, read as the helper reads it, or null when the body is no JSON
 * object or names no account. Nothing of the body is checked or trusted here: the account is only looked
 * up in the deployment's list.
 */
function accountOf(body: Uint8Array): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  return webhookUserId(parsed as LogtoWebhookEvent);
}

/** The event's primary email, or undefined when it carries none as a text. */
function emailOf(user: LogtoUserEntity): string | undefined {
  const email = user.primaryEmail;
  return typeof email === 'string' && email.trim() !== '' ? email.trim() : undefined;
}

/** The declared length of a body, or undefined when none is declared in form. */
function declaredLength(request: Request): number | undefined {
  const value = request.headers.get('content-length');
  if (value === null || !/^\d{1,15}$/.test(value.trim())) return undefined;
  return Number(value.trim());
}

export function idpReceiver(options: ReceiverOptions): (request: Request) => Promise<Response> {
  const { signingKey, auth, factors, logger } = options;
  const allowed = options.allowedSubs;
  const admits =
    options.admits ?? (allowed === undefined ? undefined : (sub: string) => allowed.has(sub));
  const handler = createLogtoWebhookHandler({
    signingKey,
    revokeUser: (id) => auth.revokeUser(id),
    onUserDataUpdated: async (user) => {
      factors.forget(user.id);
      await options.activate?.(user.id, emailOf(user));
    },
    onUserDeleted: (id) => {
      factors.forget(id);
    },
    onUserSuspensionUpdated: (id) => {
      factors.forget(id);
    },
    maxBytes: WEBHOOK_MAX_BYTES,
    logger: helperLogger(logger),
  });

  return async (request) => {
    const length = declaredLength(request);
    if (length === undefined) return answer(411, { error: 'length_required' });
    if (length > WEBHOOK_MAX_BYTES) return answer(413, { error: 'body_too_large' });
    if (admits !== undefined) {
      const body = await bodyOf(request);
      // More bytes than declared and than the receiver takes: refused as a declared excess is.
      if (body === undefined) return answer(413, { error: 'body_too_large' });
      const about = body === null ? null : accountOf(body);
      if (about !== null && !admits(about)) return acknowledged();
    }
    return handler(request);
  };
}
