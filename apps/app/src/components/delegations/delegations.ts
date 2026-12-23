/**
 * What the delegation page reads and does (docs/slices/P2-11.md, choices 1 to 5): what the person may
 * delegate, the delegations they made and those made to them, a delegation, a revocation, and how a refusal
 * is drawn. Every read and change runs under the person's own context: a delegator acts on what is theirs
 * (`@platform/db/delegations`), and the database holds the rest.
 *
 * A delegation reads its fields first, then takes a token of the roles screen's limit of lookups and asks
 * the identity provider for the account of the email typed, as a grant does (components/roles/actions.ts).
 * The email is kept to the lookup: no address, log line or refusal carries it.
 */
import { type Actor, ownContext } from '@platform/core/access/authorize';
import { normalId, type Scope } from '@platform/core/access/scopes';
import { type Queryable, withContext } from '@platform/db/context';
import {
  delegate,
  DelegationError,
  type DelegationSource,
  type DelegationView,
  readDelegations,
  readDelegationSources,
  revokeDelegation,
} from '@platform/db/delegations';
import { isMailAddress } from '@platform/email/message';
import type { MessageKey } from '@platform/i18n';
import type pg from 'pg';

import type { FoundAccount } from '../../factors.ts';
import { endMoment, parseDay, startOf, UTC } from '../roles/dates.ts';
import { readPlaces, type ScreenPlaces, zoneOf } from '../roles/load.ts';
import { LookupLimited, takeLookup } from '../roles/lookup.ts';
import { type Faults, UnknownAction } from '../staff/form.ts';
import { failure, formRefusalOf } from '../staff/refusal.ts';

/** The path of the page. */
export const DELEGATIONS_PATH = '/admin/delegations';

/** What the page draws. */
export interface DelegationsPage {
  sources: DelegationSource[];
  by: DelegationView[];
  to: DelegationView[];
  places: ScreenPlaces;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** Everything the page draws, read in one transaction under the person's own context. */
export async function loadDelegations(pool: pg.Pool, actor: Actor): Promise<DelegationsPage> {
  return withContext<DelegationsPage, pg.PoolClient>(
    pool,
    { actor: ownContext(actor) },
    async (client) => {
      const sources = await readDelegationSources(client, actor);
      const { by, to } = await readDelegations(client);
      const places = await readPlaces(client, { kind: 'org' });
      return { sources, by, to, places };
    },
  );
}

/** The value of a choice of the field `what`: a source's id, and `:<permission>` for one permission. */
export function whatValue(source: string, permission: string | null): string {
  return permission === null ? source : `${source}:${permission}`;
}

/** The codes of the faults drawn beside a field. */
export type DelegationFault =
  'what' | 'email' | 'notFound' | 'personUnknown' | 'day' | 'start' | 'end';

/** A post refused before the store was called, or by its answer, with the faults of its fields. */
export class DelegationFaults extends Error {
  readonly faults: Faults<DelegationFault>;

  constructor(faults: Faults<DelegationFault>) {
    super('The post has faults in its fields');
    this.name = 'DelegationFaults';
    this.faults = faults;
  }
}

/** A post made without a recent sign-in with a second factor: the guard of `staff` does not ask one. */
export class NotRecent extends Error {
  constructor() {
    super('A delegation is changed only after a recent sign-in');
    this.name = 'NotRecent';
  }
}

/** How a refused post is drawn. */
export type DelegationRefusalView =
  | { kind: 'invalid'; status: 422; faults: Faults<DelegationFault> }
  | { kind: 'sentence'; status: 403 | 404 | 409; key: MessageKey }
  | { kind: 'form'; status: 400 | 413 | 415 }
  | { kind: 'failed'; status: 500 };

function invalid(name: string, code: DelegationFault): DelegationRefusalView {
  return { kind: 'invalid', status: 422, faults: new Map([[name, code]]) };
}

/** How `error`, thrown by a post of the page, is drawn; a failure that is no refusal is logged here. */
export function delegationRefusalOf(
  error: unknown,
  where: { requestId: string; page: string },
): DelegationRefusalView {
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  if (error instanceof DelegationFaults)
    return { kind: 'invalid', status: 422, faults: error.faults };
  if (error instanceof NotRecent) {
    return { kind: 'sentence', status: 403, key: 'delegations.refused.recent' };
  }
  if (error instanceof DelegationError) {
    switch (error.reason) {
      case 'not-yours':
      case 'not-delegated':
      case 'delegation':
      case 'not-standing':
      case 'unknown-role':
        return { kind: 'sentence', status: 409, key: 'delegations.refused.source' };
      case 'self':
        return { kind: 'sentence', status: 403, key: 'delegations.refused.self' };
      case 'second-factor':
        return { kind: 'sentence', status: 403, key: 'roles.refused.secondFactor' };
      case 'already-held':
        return { kind: 'sentence', status: 409, key: 'delegations.refused.alreadyHeld' };
      case 'suspended':
        return { kind: 'sentence', status: 409, key: 'delegations.refused.suspended' };
      case 'not-found':
        return { kind: 'sentence', status: 404, key: 'delegations.refused.notFound' };
      case 'revoked':
      case 'ended':
        return { kind: 'sentence', status: 409, key: 'delegations.refused.ended' };
      case 'person':
        return invalid('email', 'email');
      case 'person-unknown':
        return invalid('email', 'personUnknown');
      case 'permission':
        return invalid('what', 'what');
      case 'start':
        return invalid('start', 'start');
      case 'end':
        return invalid('end', 'end');
    }
  }
  return failure(error, 'delegations page failure', where);
}

/** What a post needs beside its form. */
export interface DelegationInput {
  actor: Actor;
  pool: pg.Pool;
  /** Whether the session signed in recently with a second factor. */
  recent: boolean;
  /** Finds the account of an email: `findAccountByEmail` with the reader's settings. */
  findAccount: (email: string) => Promise<FoundAccount | null>;
  /** The moment the fields are read at; the clock's when absent. */
  now?: Date;
  /** Takes a token of the lookup's limit for the person; the process's bucket when absent. */
  takeToken?: (person: string) => { allowed: boolean; retryAfterSeconds: number };
}

/** What a post that succeeded did, for its redirect. */
export type DelegationDone = 'delegate' | 'delegateWaiting' | 'revoke';

/** The zone a day of a delegation in `scope` is read in: its season's, or UTC. */
function zoneIn(scope: Scope, places: ScreenPlaces): string {
  return scope.type === 'season' ? zoneOf(scope, places.zones) : UTC;
}

/** The fields of a delegation, read and checked against what the person may delegate. */
interface DelegateFields {
  source: DelegationSource;
  permission: string | null;
  email: string;
  startsAt: Date | null;
  endsAt: Date | null;
}

function readDelegate(
  form: URLSearchParams,
  page: Pick<DelegationsPage, 'sources' | 'places'>,
  now: Date,
): DelegateFields {
  const faults = new Map<string, DelegationFault>();
  const what = form.get('what') ?? '';
  const colon = what.indexOf(':');
  const id = normalId(colon < 0 ? what : what.slice(0, colon));
  const permission = colon < 0 ? null : what.slice(colon + 1);
  const source = page.sources.find((each) => each.id === id);
  if (source === undefined || (permission !== null && !source.permissions.includes(permission))) {
    faults.set('what', 'what');
  }

  const typed = (form.get('email') ?? '').trim();
  const email = /^[\x20-\x7e]*$/.test(typed) ? typed.toLowerCase() : typed;
  if (!isMailAddress(email)) faults.set('email', 'email');

  const zone = source === undefined ? UTC : zoneIn(source.scope, page.places);
  let startsAt: Date | null = null;
  const startText = (form.get('start') ?? '').trim();
  if (startText !== '') {
    const day = parseDay(startText);
    if (day === undefined) faults.set('start', 'day');
    else if (!(endMoment(day, zone).getTime() > now.getTime())) faults.set('start', 'start');
    // A first day that has begun starts the delegation now.
    else if (startOf(day, zone).getTime() > now.getTime()) startsAt = startOf(day, zone);
  }
  let endsAt: Date | null = null;
  const endText = (form.get('end') ?? '').trim();
  if (endText !== '') {
    const day = parseDay(endText);
    if (day === undefined) faults.set('end', 'day');
    else {
      endsAt = endMoment(day, zone);
      if (!(endsAt.getTime() > now.getTime())) faults.set('end', 'end');
    }
  }
  if (faults.size > 0 || source === undefined) throw new DelegationFaults(faults);
  return { source, permission, email, startsAt, endsAt };
}

/** The person an account is linked to, or `undefined` for an account that never signed in here. */
async function personOfAccount(client: Queryable, sub: string): Promise<string | undefined> {
  const [row] = rowsOf<{ id: string | null }>(
    await client.query('select person_of_account($1)::text as id', [sub]),
  );
  return row?.id ?? undefined;
}

async function delegateAction(
  form: URLSearchParams,
  input: DelegationInput,
): Promise<DelegationDone> {
  const { pool, actor } = input;
  const now = input.now ?? new Date();
  const page = await withContext<Pick<DelegationsPage, 'sources' | 'places'>, pg.PoolClient>(
    pool,
    { actor: ownContext(actor) },
    async (client) => ({
      sources: await readDelegationSources(client, actor),
      places: await readPlaces(client, { kind: 'org' }),
    }),
  );
  const fields = readDelegate(form, page, now);

  const taken = (input.takeToken ?? takeLookup)(actor.person);
  if (!taken.allowed) throw new LookupLimited(taken.retryAfterSeconds);
  const account = await input.findAccount(fields.email);
  if (account === null) throw new DelegationFaults(new Map([['email', 'notFound']]));
  const person = await withContext<string | undefined, pg.PoolClient>(
    pool,
    { actor: ownContext(actor) },
    (client) => personOfAccount(client, account.sub),
  );
  if (person === undefined) throw new DelegationError('person-unknown');

  const made = await delegate(pool, actor, {
    source: fields.source.id,
    to: person,
    permission: fields.permission,
    startsAt: fields.startsAt,
    endsAt: fields.endsAt,
    secondFactor: account.secondFactor,
  });
  return made.active ? 'delegate' : 'delegateWaiting';
}

/** Runs the post of the page: `action=delegate`, or `action=revoke` with the delegation's `id`. */
export async function actOnDelegation(
  form: URLSearchParams,
  input: DelegationInput,
): Promise<DelegationDone> {
  const action = form.get('action');
  if (action !== 'delegate' && action !== 'revoke') throw new UnknownAction();
  if (!input.recent) throw new NotRecent();
  if (action === 'delegate') return delegateAction(form, input);
  await revokeDelegation(input.pool, input.actor, { id: form.get('id') ?? '' });
  return 'revoke';
}
