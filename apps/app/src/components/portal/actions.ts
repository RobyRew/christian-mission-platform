/**
 * What the portal's pages do on a post (docs/slices/P2-02.md), each inside the page's transaction and
 * context. A post names what it asks; a form the page does not take is `UnknownAction` (400), and a refusal
 * of the rules is a `PortalError` the page draws as a sentence.
 */
import { setLanguage } from '@platform/apply/portal/profile';
import {
  askRequest,
  closeRequest,
  type OwnRequest,
  withdrawRequest,
} from '@platform/apply/portal/requests';
import type { Locale } from '@platform/i18n';
import type pg from 'pg';

import type { AppAuth } from '../../session.ts';
import { UnknownAction } from '../staff/form.ts';

/** Saves the language the form names (`locale`) as the person's own. */
export function saveLanguage(
  client: pg.PoolClient,
  person: string,
  form: URLSearchParams,
): Promise<Locale> {
  return setLanguage(client, person, { locale: form.get('locale') });
}

/** What a post of the person's data page did. */
export type RequestDone = 'asked' | 'withdrawn';

/** An erasure asked for without the box of its confirmation ticked: nothing is asked, the step is drawn again. */
export class ErasureUnconfirmed extends Error {
  override readonly name = 'ErasureUnconfirmed';
}

/**
 * Asks for a request (`action=ask`, `kind`) or withdraws one (`action=withdraw`, `id`) of the person's own. The
 * erasure is asked for only with `confirm=yes`, the box of the step that names what is lost: it used to be one tap
 * on the page's brightest button, chosen beforehand once a copy had been asked for. A correction says what is wrong
 * (`words`).
 */
export async function actOnOwnRequest(
  client: pg.PoolClient,
  person: string,
  form: URLSearchParams,
): Promise<{ done: RequestDone; request: OwnRequest }> {
  const action = form.get('action');
  if (action === 'ask') {
    const kind = form.get('kind');
    if (kind === 'erasure' && form.get('confirm') !== 'yes') throw new ErasureUnconfirmed();
    const input = kind === 'correction' ? { kind, words: form.get('words') } : { kind };
    return { done: 'asked', request: await askRequest(client, person, input) };
  }
  if (action === 'withdraw') {
    return {
      done: 'withdrawn',
      request: await withdrawRequest(client, person, { id: form.get('id') }),
    };
  }
  throw new UnknownAction();
}

/** Marks the request the form names (`action=close`, `id`) done by the staff member `actor`. */
export async function closeStaffRequest(
  client: pg.PoolClient,
  actor: string,
  form: URLSearchParams,
): Promise<OwnRequest> {
  if (form.get('action') !== 'close') throw new UnknownAction();
  return closeRequest(client, actor, { id: form.get('id') });
}

/**
 * Ends every session of the account `sub` in this service (decision 7), this one included: the session
 * store drops each row of the account.
 */
export async function signOutEverywhere(
  auth: Pick<AppAuth, 'revokeUser'>,
  sub: string,
): Promise<void> {
  await auth.revokeUser(sub);
}
