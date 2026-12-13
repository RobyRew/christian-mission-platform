import type { APIRoute } from 'astro';

import { redeemFromHook } from '../../../components/chat/actions.ts';
import { chatServiceFor } from '../../../components/chat/load.ts';
import { failure } from '../../../components/staff/refusal.ts';

export const prerender = false;

/**
 * Where the chat service redeems a ticket of the sign-in hand-off (docs/slices/P2-14.md, "The wire"). Its
 * guard reads no session: the route checks the service's credential itself. A failure is logged by its name
 * and code and answered 500.
 */
export const POST = (async (context) => {
  try {
    return await redeemFromHook(
      context.request,
      context.locals.services().pool,
      chatServiceFor(context.locals.settings.chatOrigin),
    );
  } catch (error) {
    failure(error, 'chat ticket failed', {
      requestId: context.locals.requestId,
      page: 'hooks.chat.ticket',
    });
    return new Response(JSON.stringify({ error: 'failed' }), {
      status: 500,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }
}) satisfies APIRoute;
