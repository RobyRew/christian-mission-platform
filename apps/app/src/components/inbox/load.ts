/**
 * What the inbox's pages read (docs/slices/P1-09.md, rulings 24 to 28; docs/slices/P1-23.md, section 10), each in one
 * transaction: the list with its numbers and the people it names; a message with its thread, the people it may be given
 * to and the route it came by, with the list beside it or without; and the routes with the addressees they may have.
 *
 * Every read of a message leaves an entry of access, so a page is drawn from one call of these functions.
 */
import {
  assignablePeople,
  countMessages,
  INBOX_PAGE_SIZE,
  type InboxCounts,
  type InboxRow,
  inboxPeople,
  listMessages,
  type MessageDetail,
  readMessage,
} from '@platform/contact/inbox';
import { listRoutes, type Route, routeRoles } from '@platform/contact/routes';
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import type { PermissionKey } from '@platform/core/access/catalogue';
import { ORGANISATION } from '@platform/core/access/scopes';
import type pg from 'pg';

import { asStaff, asStaffHolding } from '../../staff.ts';

import { filterOf, type ListView } from './filter.ts';

/** The permission of every read and change of the inbox and of its routes. */
const PERMISSION: PermissionKey = 'inbox.manage';

/**
 * Runs `work` in one transaction of the inbox (ruling 24): under `inbox.manage` held plainly, or else under
 * `addressed_to_actor`, the condition the manifest's guard of these pages holds.
 */
export async function asInbox<T>(
  pool: pg.Pool,
  actor: Actor,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  return asStaffHolding(pool, actor, PERMISSION, ['addressed_to_actor'], work);
}

/** Runs `work` in one transaction of those who keep the routes: `inbox.manage` held plainly (decision 18). */
export async function asKeeper<T>(
  pool: pg.Pool,
  actor: Actor,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  return asStaff(pool, actor, PERMISSION, work);
}

/** Whether the actor keeps the routes, as the guard of their page asks: the list then links to them. */
export function keepsRoutes(actor: Actor): boolean {
  return isPlain(authorize(actor, PERMISSION, ORGANISATION));
}

/** A person of the inbox, as a `select` offers them. */
export interface InboxPerson {
  person: string;
  name: string;
}

interface Named {
  person: string;
  givenName: string;
  familyName: string;
}

function peopleOf(rows: readonly Named[]): InboxPerson[] {
  return rows.map((row) => ({
    person: row.person,
    name: `${row.givenName} ${row.familyName}`.trim(),
  }));
}

/** The people of the inbox by id: whoever a page names and is not here holds the inbox no more. */
export interface InboxNames {
  /** Their whole names. */
  names: ReadonlyMap<string, string>;
  /** What a row of the list calls them: the given name, and the whole name where two people share one. */
  shorts: ReadonlyMap<string, string>;
}

async function readNames(client: pg.PoolClient): Promise<InboxNames> {
  const rows = await inboxPeople(client);
  const given = rows.map((row) => row.givenName);
  return {
    names: new Map(peopleOf(rows).map((each) => [each.person, each.name])),
    shorts: new Map(
      rows.map((row) => [
        row.person,
        given.filter((name) => name === row.givenName).length > 1
          ? `${row.givenName} ${row.familyName}`.trim()
          : row.givenName,
      ]),
    ),
  };
}

/** What the list draws. */
export interface InboxList extends InboxNames {
  view: ListView;
  rows: readonly InboxRow[];
  /** How many messages the chip holds in all, and the pages they fill. */
  total: number;
  pages: number;
  counts: InboxCounts;
}

async function listOf(
  client: pg.PoolClient,
  view: ListView,
  people: InboxNames,
): Promise<InboxList> {
  const { rows, total } = await listMessages(client, filterOf(view));
  return {
    ...people,
    view,
    rows,
    total,
    pages: Math.ceil(total / INBOX_PAGE_SIZE),
    counts: await countMessages(client),
  };
}

/** The page of the list the address names, its numbers and its people. */
export async function loadInbox(client: pg.PoolClient, view: ListView): Promise<InboxList> {
  return listOf(client, view, await readNames(client));
}

/** What an open message draws. */
export interface MessagePage extends InboxNames {
  message: MessageDetail;
  /** The people the message may be given to (decision 5). */
  assignable: readonly InboxPerson[];
  /** The route the message came by, when the list of routes holds it. */
  route: Route | undefined;
}

/**
 * The message with this id, `null` when the context does not see it (ruling 26), and beside it the list of `view`; no
 * list without one. The people are read once for both.
 */
export async function loadMessage(
  client: pg.PoolClient,
  id: string,
  view?: ListView,
): Promise<{ page: MessagePage; list: InboxList | undefined } | null> {
  const message = await readMessage(client, id);
  if (message === null) return null;
  const people = await readNames(client);
  const assignable = peopleOf(await assignablePeople(client, id));
  const route = (await listRoutes(client)).find((each) => each.key === message.route);
  return {
    page: { ...people, message, assignable, route },
    list: view === undefined ? undefined : await listOf(client, view, people),
  };
}

/** What the page of the routes draws. */
export interface RoutesPage {
  routes: readonly Route[];
  people: readonly InboxPerson[];
  /** The roles a route may be addressed to, by key. */
  roles: readonly string[];
}

/** The routes in the form's order, and the people and roles a route may be addressed to (ruling 28). */
export async function loadRoutes(client: pg.PoolClient): Promise<RoutesPage> {
  const routes = await listRoutes(client);
  const people = peopleOf(await inboxPeople(client));
  const roles = await routeRoles(client);
  return { routes, people, roles };
}
