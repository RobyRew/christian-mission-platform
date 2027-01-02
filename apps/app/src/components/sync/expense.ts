/**
 * The post of the expense kept for offline writing (docs/slices/P3-06.md, choice 5): one multipart form with
 * the expense's fields and, when chosen, the photograph of its receipt. Received in the order of the captures
 * of P3-02 (components/finance/receipts.ts): the body's cap and type, the person's uploads, the form; then the
 * photograph is stored as a private file of the person, and the expense is written once for its key with the
 * photograph joined (`teamExpenseWrite`). A photograph stored for a write that did not take it is deleted
 * again.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { APIContext } from 'astro';

import { FormRefusal } from '../../staff.ts';
import { photoOf, store, uploadForm } from '../finance/receipts.ts';
import { discardAsset } from '../tasks/attachment.ts';

import { type SyncPost, teamExpenseWrite } from './actions.ts';

/** What a post of the kept expense came to. */
export type KeptExpenseOutcome =
  | { kind: 'done'; id: string; done: string }
  /** The key was remembered already: nothing was written. */
  | { kind: 'seen' }
  /** Refused: `error` is drawn as the money pages draw a refusal, with the fields that were posted. */
  | { kind: 'refused'; error: unknown; form: URLSearchParams | undefined }
  /** The photograph was not taken: of a type not kept, not stored, one upload too many, or no room for it now. */
  | { kind: 'photo'; code: 'type' | 'failed' | 'busy'; form: URLSearchParams | undefined };

/** The text fields of a multipart form. */
function fieldsOf(body: FormData): URLSearchParams {
  const form = new URLSearchParams();
  for (const [name, value] of body) if (typeof value === 'string') form.append(name, value);
  return form;
}

/** Receives the post of `actor` for `team`. */
export async function receiveKeptExpense(
  context: Pick<APIContext, 'request' | 'locals'> & SyncPost,
  actor: Actor,
  team: string,
  route: string,
): Promise<KeptExpenseOutcome> {
  const body = await uploadForm(context, actor.person);
  if (body instanceof Response) {
    if (body.status === 429 || body.status === 503) {
      return { kind: 'photo', code: 'busy', form: undefined };
    }
    const status = body.status === 413 || body.status === 415 ? body.status : 400;
    return { kind: 'refused', error: new FormRefusal(status), form: undefined };
  }
  const form = fieldsOf(body);
  const where = { route, requestId: context.locals.requestId };
  const photo = photoOf(body);
  let asset: string | undefined;
  if (photo !== undefined) {
    const stored = await store(context, photo, actor.person, route);
    if (stored instanceof Response) {
      return { kind: 'refused', error: new FormRefusal(413), form };
    }
    if ('refused' in stored) return { kind: 'photo', code: stored.refused, form };
    asset = stored.id;
  }
  const { pool } = context.locals.services();
  try {
    const made = await teamExpenseWrite(pool, actor, team, form, context, asset);
    if (made === undefined) {
      await discardAsset(pool, asset, where);
      return { kind: 'seen' };
    }
    return { kind: 'done', ...made };
  } catch (error) {
    await discardAsset(pool, asset, where);
    return { kind: 'refused', error, form };
  }
}
