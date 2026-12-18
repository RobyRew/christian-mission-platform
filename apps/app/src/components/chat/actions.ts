/**
 * What the pages of the chat do (docs/slices/P2-14.md): the panel's search of the people the chat serves and
 * its request to reset a person's chat access, under `chat.reset_access`, and the hook where the chat
 * service redeems a ticket, under `chat-service`.
 */
import type { Actor } from '@platform/core/access/authorize';
import { withContext } from '@platform/db/context';
import { ChatError, type ChatErrorCode } from '@platform/season/chat/errors';
import { type ChatService, carriesCredential } from '@platform/season/chat/settings';
import { type Redemption, redeemTicket, requestReset } from '@platform/season/chat/store';
import type pg from 'pg';

import { UnknownAction } from '../staff/form.ts';
import { asStaff } from '../../staff.ts';

/** What a refusal of the panel's form answers with. */
export const RESET_REFUSAL_STATUS: Readonly<Record<ChatErrorCode, 400 | 404 | 409>> = {
  invalid: 400,
  outside_chat: 404,
  waiting: 409,
};

export function isChatError(error: unknown): error is ChatError {
  return error instanceof ChatError;
}

/**
 * The text of the panel's search when the post is one (`action=search`, the text in `q`), or nothing for any
 * other post. The search is posted, as `/admin/people`'s is, so that the name typed never enters an address
 * (04 §7 item 3; P1-13 ruling 8): it was a `GET` before, and the name went into the address, the browser's
 * history and any log in front of `app` (hardening review H1, P2-14.1).
 */
export function searchOf(form: URLSearchParams): string | undefined {
  return form.get('action') === 'search' ? (form.get('q') ?? '') : undefined;
}

/**
 * The panel's post: `action=reset` with the person's id asks for a reset of their chat access. Another action
 * is the form's fault (`UnknownAction`, 400).
 */
export async function performReset(
  pool: pg.Pool,
  actor: Actor,
  form: URLSearchParams,
): Promise<string> {
  if (form.get('action') !== 'reset') throw new UnknownAction();
  const person = form.get('person') ?? '';
  return asStaff(pool, actor, 'chat.reset_access', (client) => requestReset(client, person));
}

/** The most bytes the hook reads of a body: a ticket and its key. */
const MOST_HOOK_BYTES = 1024;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

/** The ticket of a hook's body, or nothing when the body is not a small JSON object that holds one. */
async function ticketOf(request: Request): Promise<unknown> {
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') return undefined;
  const text = await request.text().catch(() => '');
  if (text.length === 0 || text.length > MOST_HOOK_BYTES) return undefined;
  try {
    const body: unknown = JSON.parse(text);
    return typeof body === 'object' && body !== null && 'ticket' in body ? body.ticket : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The hook of the sign-in hand-off (06 §3.1, "The wire"): 503 without the service's settings, 401 without its
 * credential, 400 for a body without a ticket, 404 for a ticket unknown, used or past its end, and 200 with
 * the ticket's person once it is marked used.
 */
export async function redeemFromHook(
  request: Request,
  pool: pg.Pool,
  service: ChatService | undefined,
): Promise<Response> {
  if (service === undefined) return json(503, { error: 'unavailable' });
  if (!carriesCredential(request.headers.get('authorization'), service)) {
    return json(401, { error: 'credential' });
  }
  const ticket = await ticketOf(request);
  if (ticket === undefined) return json(400, { error: 'form' });
  const redeemed = await withContext<Redemption, pg.PoolClient>(
    pool,
    { system: 'chat-service' },
    (client) => redeemTicket(client, ticket),
  );
  return redeemed.kind === 'redeemed'
    ? json(200, { person: redeemed.person })
    : json(404, { error: 'unknown' });
}
