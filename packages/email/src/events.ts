/**
 * Bounce handling (docs/slices/P0-08.md, decision 11): what a provider reports, or the lane sees, about an
 * address puts it on the suppression list, and marks the message the report names.
 *
 * One provider-neutral function. The lane calls it for a refusal of the recipient it saw over SMTP; the
 * webhook receiver of P0-08b will call it with what it reads from the provider's payload. It runs under
 * the system context `mail-webhook`, the only context that may write `email_suppression`
 * (migrations/0010_email.sql). Every value is bound, never written into a statement's text.
 *
 * A guardian's address is C3 (docs/slices/P1-12.md, decision 21) and never enters the suppression list:
 * an event about a message to a C3 address marks that message and writes no address. The lane does not
 * call this function for a C3 row it saw refused; it marks the row `bounced` itself.
 */
import { type Pool, type Queryable, withContext } from '@platform/db/context';

import { EmailError } from './errors.ts';
import { normalizeAddress } from './message.ts';
import { addressKey, isAddressSecret } from './outbox.ts';

/** What happened to a message or an address, as a provider or the lane reports it. */
export type MailEvent = ({ kind: 'bounce'; bounce: 'hard' | 'soft' } | { kind: 'complaint' }) & {
  address: string;
  /** The provider's id of the message, when the report names one: the outbox's `provider_id`. */
  providerId?: string;
  /** `smtp`: the lane saw the refusal. `webhook`: a provider reported it. */
  source: 'smtp' | 'webhook';
};

/** What `applyMailEvent` takes beside the event. */
export interface MailEventOptions {
  /**
   * `MAIL_ADDRESS_SECRET`, 32 bytes. With it, an event that names no provider id writes no address that is
   * the key of a C3 row; without it, only the provider id tells a C3 row.
   */
  addressSecret?: Uint8Array | undefined;
}

/** The longest provider id the outbox keeps. */
const MOST_PROVIDER_ID = 200;

interface Applied {
  address: string;
  reason: 'hard_bounce' | 'complaint';
  state: 'bounced' | 'complained';
  source: 'smtp' | 'webhook';
  providerId: string | undefined;
}

/**
 * Reads an event at run time too: a receiver builds it from a provider's payload. A fault throws
 * `EmailError('invalid', <field>)` naming the field, never its value. `undefined` for a soft bounce, which
 * is not kept.
 */
function readEvent(event: MailEvent): Applied | undefined {
  const { kind, source, providerId } = event as {
    kind?: unknown;
    source?: unknown;
    providerId?: unknown;
  };
  if (kind !== 'bounce' && kind !== 'complaint') throw new EmailError('invalid', 'kind');
  if (kind === 'bounce') {
    const { bounce } = event as { bounce?: unknown };
    if (bounce !== 'hard' && bounce !== 'soft') throw new EmailError('invalid', 'bounce');
  }
  if (source !== 'smtp' && source !== 'webhook') throw new EmailError('invalid', 'source');
  if (
    providerId !== undefined &&
    (typeof providerId !== 'string' ||
      providerId.length < 1 ||
      providerId.length > MOST_PROVIDER_ID)
  ) {
    throw new EmailError('invalid', 'providerId');
  }
  let address: string;
  try {
    address = normalizeAddress(typeof event.address === 'string' ? event.address : '');
  } catch {
    throw new EmailError('invalid', 'address');
  }
  if (event.kind === 'bounce' && event.bounce === 'soft') return undefined;
  const complaint = event.kind === 'complaint';
  return {
    address,
    reason: complaint ? 'complaint' : 'hard_bounce',
    state: complaint ? 'complained' : 'bounced',
    source,
    providerId,
  };
}

/**
 * Whether the event is about a C3 address: a row of the provider id is C3, or, with the secret, a C3 row
 * carries the key of the address. Read under `mail-webhook`, which reads the rows a provider has an id
 * for; a C3 row that was never sent has none, and the lane handles its refusal without this function.
 */
async function aboutC3(
  client: Queryable,
  applied: Applied,
  secret: Uint8Array | undefined,
): Promise<boolean> {
  const key = isAddressSecret(secret) ? addressKey(secret, applied.address) : null;
  if (applied.providerId === undefined && key === null) return false;
  const result = (await client.query(
    `select exists (
       select 1 from email_outbox
       where recipient_class = 'C3'
         and (provider_id = $1 or recipient_key = $2::bytea)
     ) as found`,
    [applied.providerId ?? null, key],
  )) as { rows: { found: boolean }[] };
  return result.rows[0]?.found === true;
}

/**
 * Applies an event in one transaction under `{ system: 'mail-webhook' }`. A soft bounce writes nothing.
 * Otherwise the address, trimmed and in lower case, goes on the suppression list with `on conflict do
 * nothing`, so the first reason stays; and with a provider id, the `sent` row of that id becomes `bounced`
 * or `complained`. A provider id no row holds, or a row that is no longer `sent`, changes no row.
 *
 * An event about a C3 address (the row of its provider id is C3, or with `options.addressSecret` a C3
 * row carries the key of its address) writes no address to the suppression list: only the row's state
 * changes (docs/slices/P1-12.md, decision 21).
 *
 * An event out of form throws `EmailError('invalid', <field>)` before anything is sent to the database.
 */
export async function applyMailEvent(
  pool: Queryable | Pool<Queryable>,
  event: MailEvent,
  options: MailEventOptions = {},
): Promise<void> {
  const applied = readEvent(event);
  if (applied === undefined) return;
  await withContext(pool, { system: 'mail-webhook' }, async (client: Queryable) => {
    if (!(await aboutC3(client, applied, options.addressSecret))) {
      await client.query(
        `insert into email_suppression (address, reason, source) values ($1, $2, $3)
         on conflict (address) do nothing`,
        [applied.address, applied.reason, applied.source],
      );
    }
    if (applied.providerId !== undefined) {
      await client.query(
        `update email_outbox set state = $2 where provider_id = $1 and state = 'sent'`,
        [applied.providerId, applied.state],
      );
    }
  });
}
