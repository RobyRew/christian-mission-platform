/**
 * The routing list (docs/slices/P1-09.md, decisions 3, 4 and 18, "The pieces", routes.ts; migration
 * 0018_contact.sql): the choices the contact form offers, each with its label in three languages and one
 * addressee, a person or a role.
 *
 * Every function runs as `app_rw` inside its caller's `withContext`, on the connection of that transaction,
 * and sends raw SQL with bound values only. The list is kept by those who hold `inbox.manage` plainly
 * (decision 18): a write under another context is `not_allowed`. An addressee must hold `inbox.manage` in
 * some way (decision 4): a person among those `contact_inbox_people()` gives, a role that `role_permission`
 * gives the permission. A write names the version the caller read; a new route names none. Each write
 * records one entry of the audit trail with the names of the fields, never a value.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import { type Translated, translatedSchema } from '@platform/forms/definition';

export interface Route {
  key: string;
  /** Null only for a built-in route, whose page words are `contact.route.<key>`. */
  label: Translated | null;
  addressedPerson: string | null;
  addressedRole: string | null;
  listed: boolean;
  position: number;
  builtIn: boolean;
  version: number;
}

export type RouteInput = Omit<Route, 'builtIn' | 'version'> & { expected?: number };

export type RouteErrorReason =
  | 'not_allowed'
  | 'invalid'
  | 'label'
  | 'addressee'
  | 'listed'
  | 'unlisted'
  | 'exists'
  | 'not_found'
  | 'stale'
  | 'built_in'
  | 'in_use';

const MESSAGES: Readonly<Record<RouteErrorReason, string>> = {
  not_allowed: 'The routes are kept by those who hold inbox.manage for the organisation',
  invalid: 'The route is out of form',
  label: 'A route that is not built in has a label with English',
  addressee: 'The addressee does not hold inbox.manage in any way',
  listed: 'The route location is never listed',
  unlisted: 'The route general is always listed',
  exists: 'A route with that key exists',
  not_found: 'There is no such route',
  stale: 'The route has changed since it was read',
  built_in: 'A built-in route is not removed',
  in_use: 'Messages name the route',
};

/**
 * What the routing list refuses. The message names the reason, and `field` the part out of form for
 * `invalid`; never a value.
 */
export class RouteError extends Error {
  readonly reason: RouteErrorReason;
  readonly field: string | undefined;

  constructor(reason: RouteErrorReason, field?: string) {
    super(field === undefined ? MESSAGES[reason] : `${MESSAGES[reason]}: ${field}`);
    this.name = 'RouteError';
    this.reason = reason;
    this.field = field;
  }
}

/** The key of a route, as the table's check has it. */
const ROUTE_KEY = /^[a-z][a-z0-9_]{0,39}$/;
/** The key of a role, as `role` has it. */
const ROLE_KEY = /^[a-z][a-z0-9_]{0,59}$/;
/** The longest label in one language, as the table's check has it. */
const LABEL_LONGEST = 60;
/** The route every proposal takes; never listed. */
const LOCATION = 'location';
/** The route a form that offers no choice sends to; always listed. */
const GENERAL = 'general';

const labelSchema = translatedSchema(LABEL_LONGEST, false);

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function rowCountOf(result: unknown): number {
  return (result as { rowCount: number | null }).rowCount ?? 0;
}

function idOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.toLowerCase();
  return isId(id) ? id : null;
}

function isVersion(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 2_147_483_647
  );
}

const ROUTE_COLUMNS =
  'key, label, addressed_person, addressed_role, listed, position, built_in, version';

interface RouteRow {
  key: string;
  label: Translated | null;
  addressed_person: string | null;
  addressed_role: string | null;
  listed: boolean;
  position: number;
  built_in: boolean;
  version: number;
}

function routeOf(row: RouteRow): Route {
  return {
    key: row.key,
    label: row.label,
    addressedPerson: row.addressed_person,
    addressedRole: row.addressed_role,
    listed: row.listed,
    position: row.position,
    builtIn: row.built_in,
    version: row.version,
  };
}

/** A label in one spelling, its languages in order, so that two readings of one value compare equal. */
function labelText(label: Translated | null): string {
  return label === null ? '' : JSON.stringify([label.en, label.ro ?? null, label.es ?? null]);
}

/** Every route, in the order of the form, then by key. */
export async function listRoutes(client: Queryable): Promise<Route[]> {
  const result = await client.query(
    `select ${ROUTE_COLUMNS} from contact_route order by position, key`,
  );
  return rowsOf<RouteRow>(result).map(routeOf);
}

/**
 * The roles a route may be addressed to: those `role_permission` gives `inbox.manage` in any way (decision
 * 4), which is what `saveRoute` checks, by key.
 */
export async function routeRoles(client: Queryable): Promise<string[]> {
  return rowsOf<{ role: string }>(
    await client.query(
      `select distinct role from role_permission where permission = 'inbox.manage' order by role`,
    ),
  ).map((row) => row.role);
}

/** `not_allowed` unless the context holds `inbox.manage` plainly (decision 18). */
async function refuseUnlessKeeper(client: Queryable): Promise<void> {
  const [row] = rowsOf<{ allowed: boolean }>(
    await client.query(`select ctx_has('inbox.manage') as allowed`),
  );
  if (row?.allowed !== true) throw new RouteError('not_allowed');
}

/** A route's input as `checkInput` gives it back: checked, its label normalised. */
export interface Checked {
  key: string;
  /** The label normalised; null when the input gave none. */
  label: Translated | null;
  addressedPerson: string | null;
  addressedRole: string | null;
  listed: boolean;
  position: number;
  expected: number | undefined;
}

/**
 * The input checked before any statement: `invalid` with `key`, `listed` or `position`, `label`,
 * `addressee`, `listed`, `unlisted` or `stale`, thrown as a `RouteError`. It reads no database, so the
 * content tool's `check` applies it to a bundle's routes (docs/slices/P1-15.md, the lead's ruling 29).
 */
export function checkInput(input: RouteInput): Checked {
  const { key, label, addressedPerson, addressedRole, listed, position, expected } = input;
  if (typeof key !== 'string' || !ROUTE_KEY.test(key)) throw new RouteError('invalid', 'key');
  let normalised: Translated | null = null;
  if (label !== null) {
    const parsed = labelSchema.safeParse(label);
    if (!parsed.success) throw new RouteError('label');
    normalised = parsed.data;
  }
  const person = addressedPerson === null ? null : idOf(addressedPerson);
  if (addressedPerson !== null && person === null) throw new RouteError('addressee');
  if (
    addressedRole !== null &&
    (typeof addressedRole !== 'string' || !ROLE_KEY.test(addressedRole))
  ) {
    throw new RouteError('addressee');
  }
  if ((person === null) === (addressedRole === null)) throw new RouteError('addressee');
  if (typeof listed !== 'boolean') throw new RouteError('invalid', 'listed');
  if (key === LOCATION && listed) throw new RouteError('listed');
  if (key === GENERAL && !listed) throw new RouteError('unlisted');
  if (
    typeof position !== 'number' ||
    !Number.isInteger(position) ||
    position < 0 ||
    position > 99
  ) {
    throw new RouteError('invalid', 'position');
  }
  if (expected !== undefined && !isVersion(expected)) throw new RouteError('stale');
  return {
    key,
    label: normalised,
    addressedPerson: person,
    addressedRole,
    listed,
    position,
    expected,
  };
}

/**
 * `addressee` unless the addressee holds `inbox.manage` in some way: a person with a live assignment of
 * such a role that reaches the organisation (`contact_inbox_people()`; a Coordinator of one season holds
 * the permission for that season, and the inbox has none), or a role `role_permission` gives the
 * permission, plainly or under a condition (decision 4).
 */
async function refuseAddressee(client: Queryable, checked: Checked): Promise<void> {
  const result =
    checked.addressedPerson !== null
      ? await client.query(
          `select exists (select from contact_inbox_people() where person = $1::uuid) as found`,
          [checked.addressedPerson],
        )
      : await client.query(
          `select exists (
             select from role_permission where role = $1 and permission = 'inbox.manage'
           ) as found`,
          [checked.addressedRole],
        );
  const [row] = rowsOf<{ found: boolean }>(result);
  if (row?.found !== true) throw new RouteError('addressee');
}

/** The route with this key, locked for the transaction, or `null`. */
async function lockedRoute(client: Queryable, key: string): Promise<Route | null> {
  const [row] = rowsOf<RouteRow>(
    await client.query(`select ${ROUTE_COLUMNS} from contact_route where key = $1 for update`, [
      key,
    ]),
  );
  return row === undefined ? null : routeOf(row);
}

/** A refusal of the table's checks, its key or its foreign keys, as this module's error. */
function routeRefusal(error: unknown): RouteError | null {
  if (typeof error !== 'object' || error === null || error instanceof RouteError) return null;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  if (code === '23505') return new RouteError('exists');
  if (code === '23503') {
    return constraint === 'contact_route_addressed_person_fkey' ||
      constraint === 'contact_route_addressed_role_fkey'
      ? new RouteError('addressee')
      : new RouteError('in_use');
  }
  if (code === '23514') {
    if (constraint === 'contact_route_guard') return new RouteError('built_in');
    if (constraint === 'contact_route_label') return new RouteError('label');
    if (constraint === 'contact_route_location') return new RouteError('listed');
    if (constraint === 'contact_route_general') return new RouteError('unlisted');
    return new RouteError('invalid');
  }
  return null;
}

async function refused<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const refusal = routeRefusal(error);
    if (refusal !== null) throw refusal;
    throw error;
  }
}

/**
 * Adds a route (no `expected`) or changes one (the version read). Refused: a key out of form, a label that
 * is not in form or lacks English where the route is not built in (`label`), an addressee that is not
 * exactly one person or one role holding `inbox.manage` in some way (`addressee`), listing `location`
 * (`listed`), unlisting `general` (`unlisted`: a form that offers no choice sends to it), a key already
 * taken (`exists`), a route gone (`not_found`) or changed since it was read (`stale`). A built-in route
 * keeps its key and stays built in.
 */
export async function saveRoute(client: Queryable, input: RouteInput): Promise<Route> {
  const checked = checkInput(input);
  await refuseUnlessKeeper(client);

  if (checked.expected === undefined) {
    if (checked.label === null) throw new RouteError('label');
    const [taken] = rowsOf<{ found: boolean }>(
      await client.query(`select exists (select from contact_route where key = $1) as found`, [
        checked.key,
      ]),
    );
    if (taken?.found === true) throw new RouteError('exists');
    await refuseAddressee(client, checked);
    const [row] = rowsOf<RouteRow>(
      await refused(() =>
        client.query(
          `insert into contact_route
             (key, label, addressed_person, addressed_role, listed, position, updated_by)
           values ($1, $2::jsonb, $3::uuid, $4, $5, $6, ctx_person())
           returning ${ROUTE_COLUMNS}`,
          [
            checked.key,
            JSON.stringify(checked.label),
            checked.addressedPerson,
            checked.addressedRole,
            checked.listed,
            checked.position,
          ],
        ),
      ),
    );
    if (row === undefined) throw new RouteError('not_found');
    await recordChange(client, {
      action: 'contact_route.create',
      entity: 'contact_route',
      entityId: checked.key,
      fields: ['label', 'addressed_person', 'addressed_role', 'listed', 'position'],
    });
    return routeOf(row);
  }

  const before = await lockedRoute(client, checked.key);
  if (before === null) throw new RouteError('not_found');
  if (before.version !== checked.expected) throw new RouteError('stale');
  if (checked.label === null && !before.builtIn) throw new RouteError('label');
  await refuseAddressee(client, checked);
  const result = await refused(() =>
    client.query(
      `update contact_route
          set label = $3::jsonb, addressed_person = $4::uuid, addressed_role = $5, listed = $6,
              position = $7, version = version + 1, updated_by = ctx_person(), updated_at = now()
        where key = $1 and version = $2
        returning ${ROUTE_COLUMNS}`,
      [
        checked.key,
        before.version,
        checked.label === null ? null : JSON.stringify(checked.label),
        checked.addressedPerson,
        checked.addressedRole,
        checked.listed,
        checked.position,
      ],
    ),
  );
  const [row] = rowsOf<RouteRow>(result);
  if (rowCountOf(result) !== 1 || row === undefined) throw new RouteError('stale');
  const fields: string[] = [];
  if (labelText(before.label) !== labelText(checked.label)) fields.push('label');
  if (before.addressedPerson !== checked.addressedPerson) fields.push('addressed_person');
  if (before.addressedRole !== checked.addressedRole) fields.push('addressed_role');
  if (before.listed !== checked.listed) fields.push('listed');
  if (before.position !== checked.position) fields.push('position');
  await recordChange(client, {
    action: 'contact_route.update',
    entity: 'contact_route',
    entityId: checked.key,
    fields,
  });
  return routeOf(row);
}

/**
 * Removes a route that is not built in (`built_in` otherwise), named with the version read. A route that
 * stored messages name stays (`in_use`): a message keeps the route it was sent by.
 */
export async function removeRoute(
  client: Queryable,
  input: { key: string; expected: number },
): Promise<void> {
  if (typeof input.key !== 'string' || !ROUTE_KEY.test(input.key)) {
    throw new RouteError('not_found');
  }
  if (!isVersion(input.expected)) throw new RouteError('stale');
  await refuseUnlessKeeper(client);
  const route = await lockedRoute(client, input.key);
  if (route === null) throw new RouteError('not_found');
  if (route.version !== input.expected) throw new RouteError('stale');
  if (route.builtIn) throw new RouteError('built_in');
  const result = await refused(() =>
    client.query(`delete from contact_route where key = $1 and version = $2`, [
      route.key,
      route.version,
    ]),
  );
  if (rowCountOf(result) !== 1) throw new RouteError('stale');
  await recordChange(client, {
    action: 'contact_route.remove',
    entity: 'contact_route',
    entityId: route.key,
  });
}
