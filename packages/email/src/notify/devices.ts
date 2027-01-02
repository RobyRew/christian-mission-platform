/**
 * A person's own devices for web push (OFF-04; docs/slices/P2-12.md). Every function runs under the person's
 * own context: the policy of `push_subscription` gives a person their own rows alone, and `push_subscribe`
 * adds a device for the context's person and no one else. Every value is bound.
 */
import type { Queryable } from '@platform/db/context';
import type { Locale } from '@platform/i18n';

import { NotifyError } from './errors.ts';
import { isId } from './store.ts';
import { type PushService, pushServiceOf, type PushTarget } from './webpush.ts';

/** A device as the settings list it: the push service it goes through, when it was added and last sent to. */
export interface Device {
  id: string;
  service: PushService | undefined;
  createdAt: Date;
  sentAt: Date | null;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * The device a form posts (the fields `endpoint`, `p256dh` and `auth`, as the browser's subscription gives
 * them): `NotifyError('invalid')` for a field missing or out of form, `unknown_service` for an endpoint
 * that is not a push service's (choice 7).
 */
export function deviceOf(form: URLSearchParams): PushTarget {
  const endpoint = form.get('endpoint')?.trim() ?? '';
  const p256dh = form.get('p256dh')?.trim() ?? '';
  const auth = form.get('auth')?.trim() ?? '';
  if (
    endpoint.length === 0 ||
    endpoint.length > 1000 ||
    !/^[A-Za-z0-9_-]{87}$/.test(p256dh) ||
    !/^[A-Za-z0-9_-]{22}$/.test(auth)
  ) {
    throw new NotifyError('invalid');
  }
  if (pushServiceOf(endpoint) === undefined) throw new NotifyError('unknown_service');
  return { endpoint, p256dh, auth };
}

/** Adds the device for the context's person, its payloads written in `locale`, and gives its id. */
export async function addDevice(
  client: Queryable,
  device: PushTarget,
  locale: Locale,
): Promise<string> {
  const [row] = rowsOf<{ id: string }>(
    await client.query(`select push_subscribe($1, $2, $3, $4)::text as id`, [
      device.endpoint,
      device.p256dh,
      device.auth,
      locale,
    ]),
  );
  if (row === undefined) throw new NotifyError('invalid');
  return row.id;
}

/** The person's devices, the newest first. */
export async function listDevices(client: Queryable): Promise<Device[]> {
  const rows = rowsOf<{ id: string; endpoint: string; created_at: Date; sent_at: Date | null }>(
    await client.query(
      `select id::text as id, endpoint, created_at, sent_at
         from push_subscription
        where person_id = ctx_person()
        order by created_at desc, id`,
    ),
  );
  return rows.map((row) => ({
    id: row.id,
    service: pushServiceOf(row.endpoint),
    createdAt: row.created_at,
    sentAt: row.sent_at,
  }));
}

/**
 * Removes every device of the context's person: they signed out on all of them, and one that is not in their hands is
 * told nothing more (docs/hardening.md, "Hardening review H7").
 */
export async function removeDevices(client: Queryable): Promise<void> {
  await client.query('delete from push_subscription where person_id = ctx_person()');
}

/** Removes one of the person's devices; `NotifyError('not_found')` for one that is not theirs. */
export async function removeDevice(client: Queryable, id: string): Promise<void> {
  if (!isId(id)) throw new NotifyError('not_found');
  const result = (await client.query(
    `delete from push_subscription where id = $1 and person_id = ctx_person()`,
    [id],
  )) as { rowCount?: number | null };
  if ((result.rowCount ?? 0) === 0) throw new NotifyError('not_found');
}
