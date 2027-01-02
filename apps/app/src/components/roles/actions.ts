/**
 * The posts of the roles screen (docs/slices/P1-02.md, part 2, rulings 17 to 20 and 25), each a form with an
 * `action` field: `grant`, `end` with the assignment's `id`, `revoke` with the assignment's `id`, and of an
 * open invitation `cancel` with its `id` and `resend` with its `id` and the address typed again. Each acts
 * through the functions of `packages/db/src/roles.ts` and `packages/db/src/invitations.ts` under the
 * actor's context for `roles.assign`; whatever else it reads is read in a transaction under that context too
 * (`asStaff`). The guard asks every one of them for a recent sign-in and the request's own origin.
 *
 * A grant reads its fields first, then whether the actor may grant that role in that place on this
 * screen, and only then takes a token of the lookup's limit and asks the provider for the account of the
 * email typed. The email is kept to the lookup and the message of a waiting role: no address, log line or
 * refusal carries it. Somebody chosen from the answers of the field (docs/slices/P1-23.md, section 5) is named by their
 * id, and the address they are found by at the sign-in service is read here and drawn nowhere.
 *
 * `grantRole`, `changeAssignmentEnd` and `revokeAssignment` open their own transactions (a connection in a
 * transaction is refused by them), so `role.waiting` is queued in a transaction of its own right after the
 * grant's commit. A message that could not be queued is logged by its name and code and said on the
 * screen; the grant stands.
 */
import { createHmac } from 'node:crypto';

import { type Actor } from '@platform/core/access/authorize';
import { isRoleKey, ROLES } from '@platform/core/access/catalogue';
import type { DefinedRole } from '@platform/core/access/grants';
import { normalId, type Scope, type ScopeType } from '@platform/core/access/scopes';
import type { Logger } from '@platform/core/log';
import type { Queryable } from '@platform/db/context';
import {
  createInvitation,
  InvitationError,
  resendInvitation,
  revokeInvitation,
} from '@platform/db/invitations';
import { changeAssignmentEnd, grantRole, revokeAssignment, RoleError } from '@platform/db/roles';
import { isMailAddress } from '@platform/email/message';
import type { Locale } from '@platform/i18n';
import type pg from 'pg';

import { failureFields } from '../../database.ts';
import type { FoundAccount } from '../../factors.ts';
import type { AppSettings } from '../../settings.ts';
import { asStaff } from '../../staff.ts';
import { mayUse } from '../applications/load.ts';
import { UnknownAction } from '../staff/form.ts';

import { endMoment, parseDay } from './dates.ts';
import {
  type GrantChoice,
  grantChoices,
  mayChoose,
  onScreen,
  PERMISSION,
  readAdded,
  readPlaces,
  zoneOf,
} from './load.ts';
import { LookupLimited, takeLookup } from './lookup.ts';
import { queueInvitation, queueWaiting } from './notice.ts';
import type { Screen } from './paths.ts';
import { NotOnScreen, type Posted, RoleFaults } from './refusal.ts';
import type { DoneAction, FaultCode } from './words.ts';

/** The most characters of a reason, as `role_assignment` checks it. */
export const REASON_MAX = 500;

/** What an action needs beside its form. */
export interface ActionInput {
  screen: Screen;
  actor: Actor;
  pool: pg.Pool;
  settings: AppSettings;
  log: Logger;
  /** Finds the account of an email: `findAccountByEmail` with the reader's settings. */
  findAccount: (email: string) => Promise<FoundAccount | null>;
  /** The language an invitation is written in: the one who invites works in it. English when absent. */
  locale?: Locale;
  /** The moment the fields are read at; the clock's when absent. The store decides at its own moment. */
  now?: Date;
  /** Takes a token of the lookup's limit for the actor; the process's bucket when absent. */
  takeToken?: (person: string) => { allowed: boolean; retryAfterSeconds: number };
}

/**
 * The key of an invitation's `address_mark` (migrations/0074_invitation_resend.sql), made of the session
 * secret for this one use, so the database never holds it. A new session secret leaves the invitations made
 * before it without a mark that matches: they are cancelled and granted again, not resent.
 */
export function invitationKey(settings: Pick<AppSettings, 'sessionSecret'>): Uint8Array {
  return createHmac('sha256', settings.sessionSecret)
    .update('role_invitation.address_mark')
    .digest();
}

/** What a post that succeeded did, for its redirect: `?done=<action>` and the assignment's id. */
export interface ActionDone {
  done: DoneAction;
  id: string;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The form a post came from, or `UnknownAction` (400) for a post that names none of the three. */
export function postedOf(form: URLSearchParams): Posted {
  const action = form.get('action');
  if (action === 'grant') return { action };
  if (action === 'end' || action === 'revoke' || action === 'cancel' || action === 'resend') {
    // An id is compared in the one spelling ids are written in; a text that is no id names nothing.
    const text = form.get('id') ?? '';
    return { action, id: normalId(text) ?? text };
  }
  throw new UnknownAction();
}

/** Whether a text holds a character of U+0000 to U+001F or U+007F. */
function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** The place a `scope` field names, as the grant form writes it (`scopeValue`), or `undefined`. */
function scopeOfValue(text: string): Scope | undefined {
  if (text === 'org') return { type: 'org' };
  const colon = text.indexOf(':');
  const kind = text.slice(0, colon);
  const id = normalId(text.slice(colon + 1));
  if (colon < 0 || id === undefined) return undefined;
  if (kind === 'season' || kind === 'region') return { type: kind, id };
  return undefined;
}

/**
 * The end a field gives (ruling 19): `null` for an empty field, else the first moment of the day after the
 * day typed, in `timeZone`. A text that is no day is the fault `day`; a day whose end is not after `now`
 * the fault `end`.
 */
function endOf(
  text: string,
  timeZone: string,
  now: Date,
  faults: Map<string, FaultCode>,
): Date | null {
  const value = text.trim();
  if (value === '') return null;
  const day = parseDay(value);
  if (day === undefined) {
    faults.set('end', 'day');
    return null;
  }
  const end = endMoment(day, timeZone);
  if (!(end.getTime() > now.getTime())) faults.set('end', 'end');
  return end;
}

/** An address typed in a form: lower-cased as the outbox keeps one, unless it holds a letter outside ASCII. */
function typedAddress(form: URLSearchParams): string {
  const typed = (form.get('email') ?? '').trim();
  return /^[\x20-\x7e]*$/.test(typed) ? typed.toLowerCase() : typed;
}

/** How long a role is given for: in the season in hand alone, without an end, or until a day. */
export const LONG = ['season', 'always', 'day'] as const;
export type Long = (typeof LONG)[number];

/**
 * The questions the sheet asks of a role (docs/slices/P1-23.md, section 5), by the kinds of place the actor may give it
 * in: how long, of one that is given both for good and for a season; which region, of one that is given in a region;
 * neither of the others.
 */
export function asksOf(types: readonly ScopeType[]): { long: boolean; region: boolean } {
  return {
    long: types.includes('org') && types.includes('season'),
    region: types.includes('region'),
  };
}

const typesOf = (choice: GrantChoice | undefined): ScopeType[] =>
  (choice?.scopes ?? []).map((scope) => scope.type);

/** Whom a grant is for: somebody who was chosen, or whoever has the address typed. */
type Whom = { person: string } | { email: string };

/** The fields of a grant, read and checked against the actor's choices on this screen. */
interface GrantFields {
  whom: Whom;
  role: string;
  scope: Scope;
  endsAt: Date | null;
  reason: string | null;
}

/**
 * Whom the form names: the one chosen, else the address. A form that names neither is asked for somebody, and so is one
 * that names both, which the page can send without its script: neither is taken for the other.
 */
function whomOf(form: URLSearchParams, faults: Map<string, FaultCode>): Whom {
  const person = normalId(form.get('person') ?? '');
  // One with a letter outside ASCII is refused as it is.
  const email = typedAddress(form);
  if (person !== undefined) {
    if (email !== '') faults.set('person', 'who');
    return { person };
  }
  if (email === '' && form.has('person')) faults.set('person', 'who');
  else if (!isMailAddress(email)) faults.set('email', 'email');
  return { email };
}

/**
 * The place a role is given in, by what the sheet asked of it. A form of before, and one of a screen with a single
 * place, name it in `scope`. What was answered to a question the role is not asked is left aside: the sheet hides it
 * and the browser posts it all the same. A role that is asked how long is never given for good unless that was the
 * answer: without one, with a season that is gone, and with one region for one season alone the form is refused.
 */
function placeOf(
  form: URLSearchParams,
  role: string,
  choices: readonly GrantChoice[],
  added: ReadonlyMap<string, DefinedRole>,
  faults: Map<string, FaultCode>,
): Scope | undefined {
  const named = form.get('scope');
  if (named !== null) {
    const scope = scopeOfValue(named);
    const taken =
      scope !== undefined &&
      (faults.has('role')
        ? choices.some((choice) => mayChoose([choice], choice.role, scope))
        : mayChoose(choices, role, scope));
    if (!taken) faults.set('scope', 'scope');
    return scope;
  }
  if (faults.has('role')) return undefined;
  const choice = choices.find((each) => each.role === role);
  const types = typesOf(choice);
  const long = form.get('long');
  const answered = !asksOf(types).long || (LONG as readonly (string | null)[]).includes(long);
  const region = form.get('region') ?? '';
  if (types.includes('region') && (region !== '' || !types.includes('org'))) {
    const id = normalId(region);
    const scope: Scope | undefined = id === undefined ? undefined : { type: 'region', id };
    if (scope === undefined || !mayChoose(choices, role, scope)) faults.set('region', 'region');
    if (!answered) faults.set('long', 'long');
    else if (asksOf(types).long && long === 'season') faults.set('long', 'longRegion');
    return scope;
  }
  const inSeason = isRoleKey(role)
    ? (ROLES[role].scopes as readonly string[]).includes('season')
    : added.get(role)?.scopes.includes('season') === true;
  const season = choice?.scopes.find((scope) => scope.type === 'season');
  const wide: Scope | undefined = types.includes('org') ? { type: 'org' } : undefined;
  const scope = long === 'season' && inSeason ? season : (wide ?? season);
  if (scope === undefined || !answered) faults.set('long', 'long');
  return scope;
}

function readGrant(
  form: URLSearchParams,
  choices: readonly GrantChoice[],
  added: ReadonlyMap<string, DefinedRole>,
  zones: ReadonlyMap<string, string>,
  now: Date,
): GrantFields {
  const faults = new Map<string, FaultCode>();
  const whom = whomOf(form, faults);

  const role = form.get('role') ?? '';
  if (!choices.some((choice) => choice.role === role)) faults.set('role', 'role');
  const scope = placeOf(form, role, choices, added, faults);

  // A day is asked with "Until a day" alone, and has to be there then.
  const long = form.get('long');
  const untilDay =
    long === 'day' && asksOf(typesOf(choices.find((choice) => choice.role === role))).long;
  const last = long === null || untilDay ? (form.get('end') ?? '') : '';
  if (untilDay && last.trim() === '') faults.set('end', 'day');
  const endsAt = endOf(last, zoneOf(scope ?? { type: 'org' }, zones), now, faults);

  const given = (form.get('reason') ?? '').trim();
  if (hasControlCharacter(given) || Array.from(given).length > REASON_MAX) {
    faults.set('reason', 'reason');
  }
  if (faults.size > 0 || scope === undefined) throw new RoleFaults(faults);
  return { whom, role, scope, endsAt, reason: given === '' ? null : given };
}

/**
 * The address somebody chosen is looked for by at the sign-in service, and the account their row is linked to. It is
 * read under the permission of the list they were chosen from, so nobody out of the actor's reach is found by an id.
 * An address is theirs while it is proven, or as an import or the office wrote it while nobody else proved it: one that
 * was taken back belongs to somebody else by now, who would be sent the role.
 */
async function addressOf(
  { pool, actor }: ActionInput,
  person: string,
): Promise<{ email: string; account: string | null } | undefined> {
  if (!mayUse(actor, 'applications.read')) return undefined;
  const [row] = await asStaff(pool, actor, 'applications.read', async (client) =>
    rowsOf<{ email: string; account: string | null }>(
      await client.query(
        `select c.email, p.account_sub as account
           from person p join person_contact c on c.person_id = p.id
          where p.id = $1::uuid
            and (c.verified_at is not null
                 or (p.source <> 'self'
                     and not exists (select from person_contact o
                                      where o.email = c.email and o.person_id <> p.id
                                        and o.verified_at is not null)))`,
        [person],
      ),
    ),
  );
  return row;
}

/**
 * The person an account is linked to, or `undefined` for an account that never signed in here.
 * `person_of_account` (0032) gives nothing for a suspended person's account either, and that account was then
 * invited as one nobody here has. `account_person_suspended`
 * (packages/db/migrations/0078_address_by_link.sql) tells the two apart: the grant to a suspended person is
 * refused as `grantRole` refuses it, and nothing is sent.
 */
async function personOfAccount(client: Queryable, sub: string): Promise<string | undefined> {
  const [row] = rowsOf<{ id: string | null }>(
    await client.query('select person_of_account($1)::text as id', [sub]),
  );
  if (row !== undefined && row.id !== null) return row.id;
  const [asked] = rowsOf<{ suspended: boolean }>(
    await client.query('select account_person_suspended($1) as suspended', [sub]),
  );
  if (asked?.suspended === true) throw new RoleError('suspended');
  return undefined;
}

/**
 * Refuses the address of a suspended person who has no account, by name as the grant to one with an account:
 * no account leads to them, and their address was invited and mailed (`address_person_suspended`,
 * packages/db/migrations/0080_loose_ends.sql).
 */
async function refuseSuspended(client: Queryable, email: string): Promise<void> {
  const [asked] = rowsOf<{ suspended: boolean }>(
    await client.query('select address_person_suspended($1) as suspended', [email]),
  );
  if (asked?.suspended === true) throw new RoleError('suspended');
}

/**
 * Invites the address of a grant to its role. An invitation whose message cannot be queued is closed again,
 * and the post is refused beside the address: nobody waits for a message that never left.
 */
async function invite(fields: GrantFields, email: string, input: ActionInput): Promise<ActionDone> {
  const { pool, actor } = input;
  const { role, scope, endsAt, reason } = fields;
  await asStaff(pool, actor, PERMISSION, (client) => refuseSuspended(client, email));
  const made = await createInvitation(pool, actor, {
    role,
    scope,
    address: email,
    endsAt,
    reason,
    addressKey: invitationKey(input.settings),
  });
  try {
    await asStaff(pool, actor, PERMISSION, (client) =>
      queueInvitation(client, {
        inviter: actor.person,
        recipient: email,
        role,
        scope,
        token: made.token,
        locale: input.locale ?? 'en',
        settings: input.settings,
      }),
    );
  } catch (error) {
    input.log.error('role.invitation not queued', failureFields(error));
    await revokeInvitation(pool, actor, made.id);
    throw new RoleFaults(new Map([['email' in fields.whom ? 'email' : 'person', 'inviteUnsent']]));
  }
  return { done: 'invited', id: made.id };
}

async function grant(form: URLSearchParams, input: ActionInput): Promise<ActionDone> {
  const { pool, actor, screen } = input;
  const now = input.now ?? new Date();
  const { places, added } = await asStaff(pool, actor, PERMISSION, async (client) => ({
    places: await readPlaces(client, screen),
    added: await readAdded(client),
  }));
  // "Only this season" of Access: a season there is, by the id the sheet was drawn with.
  const season = normalId(form.get('season') ?? '');
  const one = season !== undefined && places.zones.has(season) ? season : undefined;
  const choices = grantChoices(actor, screen, places.regions, added, one);
  const fields = readGrant(form, choices, added, places.zones, now);

  const taken = (input.takeToken ?? takeLookup)(actor.person);
  if (!taken.allowed) throw new LookupLimited(taken.retryAfterSeconds);
  const chosen = 'person' in fields.whom ? fields.whom.person : undefined;
  const known = chosen === undefined ? undefined : await addressOf(input, chosen);
  const email = 'email' in fields.whom ? fields.whom.email : known?.email;
  if (email === undefined) throw new RoleFaults(new Map([['person', 'noAddress']]));
  const account = await input.findAccount(email);
  const person =
    account === null
      ? undefined
      : await asStaff(pool, actor, PERMISSION, (client) => personOfAccount(client, account.sub));
  // Somebody chosen signs in with another address than the one known here, or theirs is another person's: a role goes to
  // the one who was chosen and to nobody else.
  if (
    chosen !== undefined &&
    (person === undefined ? (known?.account ?? null) !== null : person !== chosen)
  ) {
    throw new RoleFaults(new Map([['person', 'noAddress']]));
  }
  // Nobody here uses the address: it is invited, and the role is given to whoever accepts by its link.
  if (account === null || person === undefined) return invite(fields, email, input);

  const granted = await grantRole(pool, actor, {
    role: fields.role,
    scope: fields.scope,
    to: person,
    endsAt: fields.endsAt,
    reason: fields.reason,
    secondFactor: account.secondFactor,
  });
  if (granted.active) return { done: 'grant', id: granted.id };
  try {
    await asStaff(pool, actor, PERMISSION, (client) =>
      queueWaiting(client, {
        person,
        recipient: email,
        role: fields.role,
        scope: fields.scope,
        settings: input.settings,
      }),
    );
    return { done: 'grantWaiting', id: granted.id };
  } catch (error) {
    // By the failure's name and code only (ruling 26, held by the lead's ruling 33): the assignment's id
    // stays out of the line, as every failure of the activation and of its messages leaves its ids out.
    input.log.error('role.waiting not queued', failureFields(error));
    return { done: 'grantUnsent', id: granted.id };
  }
}

/** The assignment a post names, when it lies on this screen; else `NotOnScreen` (404). */
async function assignmentOnScreen(
  input: ActionInput,
  text: string,
): Promise<{ id: string; zone: string }> {
  const id = normalId(text);
  if (id === undefined) throw new NotOnScreen();
  const { pool, actor, screen } = input;
  return asStaff(pool, actor, PERMISSION, async (client) => {
    const [row] = rowsOf<{
      scope_type: string;
      season_id: string | null;
      region_id: string | null;
    }>(
      await client.query(
        `select a.scope_type, a.season_id::text as season_id, a.region_id::text as region_id
           from role_assignment a where a.id = $1::uuid`,
        [id],
      ),
    );
    if (row === undefined) throw new NotOnScreen();
    const scope: Scope | undefined =
      row.scope_type === 'org'
        ? { type: 'org' }
        : row.scope_type === 'season' && row.season_id !== null
          ? { type: 'season', id: row.season_id }
          : row.scope_type === 'region' && row.region_id !== null
            ? { type: 'region', id: row.region_id }
            : undefined;
    if (scope === undefined || !onScreen(scope, screen)) throw new NotOnScreen();
    const places = await readPlaces(client, screen);
    return { id, zone: zoneOf(scope, places.zones) };
  });
}

async function end(form: URLSearchParams, id: string, input: ActionInput): Promise<ActionDone> {
  const found = await assignmentOnScreen(input, id);
  const faults = new Map<string, FaultCode>();
  const endsAt = endOf(form.get('end') ?? '', found.zone, input.now ?? new Date(), faults);
  if (faults.size > 0) throw new RoleFaults(faults);
  await changeAssignmentEnd(input.pool, input.actor, { id: found.id, endsAt });
  return { done: 'end', id: found.id };
}

async function revoke(id: string, input: ActionInput): Promise<ActionDone> {
  const found = await assignmentOnScreen(input, id);
  await revokeAssignment(input.pool, input.actor, { id: found.id });
  return { done: 'revoke', id: found.id };
}

/**
 * The invitation a post names, when it lies on this screen; else `InvitationError('closed')` (404): one the
 * context cannot read and one of another screen are told apart by no answer. Whether it is still open is
 * the store's to say, under the row's lock (`revokeInvitation`, `resendInvitation`): a second press of a
 * resend finds it ended by the first, and is told it came too soon.
 */
async function invitationOnScreen(input: ActionInput, text: string): Promise<string> {
  const id = normalId(text);
  if (id === undefined) throw new InvitationError('closed');
  const { pool, actor, screen } = input;
  const [row] = await asStaff(pool, actor, PERMISSION, async (client) =>
    rowsOf<{ scope_type: string; season_id: string | null; region_id: string | null }>(
      await client.query(
        `select i.scope_type, i.season_id::text as season_id, i.region_id::text as region_id
           from role_invitation i where i.id = $1::uuid`,
        [id],
      ),
    ),
  );
  const scope: Scope | undefined =
    row === undefined
      ? undefined
      : row.scope_type === 'org'
        ? { type: 'org' }
        : row.scope_type === 'season' && row.season_id !== null
          ? { type: 'season', id: row.season_id }
          : row.scope_type === 'region' && row.region_id !== null
            ? { type: 'region', id: row.region_id }
            : undefined;
  if (scope === undefined || !onScreen(scope, screen)) throw new InvitationError('closed');
  return id;
}

/** Cancels an open invitation of this screen: its link answers as an unknown one from then on. */
async function cancel(id: string, input: ActionInput): Promise<ActionDone> {
  const found = await invitationOnScreen(input, id);
  await revokeInvitation(input.pool, input.actor, found);
  return { done: 'inviteCancelled', id: found };
}

/**
 * Sends an open invitation of this screen again to the address typed, which must be the one it was sent to
 * (`resendInvitation`, which asks first whether the actor may grant its role); the message is queued in the
 * resend's transaction, so a message that cannot be queued leaves the old invitation open and nothing made.
 * The address goes into no redirect and no refusal. Whether it is a suspended person's is asked in that
 * transaction too, once it was found to be the invitation's.
 *
 * Each resend that reaches the store compares an address, so it takes a token of the granter's lookups
 * first, as a grant's lookup does: tries of addresses are limited to the lookups' 30 in ten minutes
 * (docs/hardening.md, review H6, P1-S5.3).
 */
async function resend(form: URLSearchParams, id: string, input: ActionInput): Promise<ActionDone> {
  const email = typedAddress(form);
  if (!isMailAddress(email)) throw new RoleFaults(new Map([['email', 'email']]));
  const found = await invitationOnScreen(input, id);
  const { pool, actor } = input;
  const taken = (input.takeToken ?? takeLookup)(actor.person);
  if (!taken.allowed) throw new LookupLimited(taken.retryAfterSeconds);
  const made = await resendInvitation(
    pool,
    actor,
    { id: found, address: email, addressKey: invitationKey(input.settings) },
    async (client, resent) => {
      await refuseSuspended(client, email);
      return queueInvitation(client, {
        inviter: actor.person,
        recipient: email,
        role: resent.role,
        scope: resent.scope,
        token: resent.token,
        locale: input.locale ?? 'en',
        settings: input.settings,
      });
    },
  );
  return { done: 'inviteResent', id: made.id };
}

/** Runs the action of a post. Its refusals are thrown, for `refusalOf` to draw. */
export async function act(
  form: URLSearchParams,
  posted: Posted,
  input: ActionInput,
): Promise<ActionDone> {
  switch (posted.action) {
    case 'grant':
      return grant(form, input);
    case 'end':
      return end(form, posted.id, input);
    case 'revoke':
      return revoke(posted.id, input);
    case 'cancel':
      return cancel(posted.id, input);
    case 'resend':
      return resend(form, posted.id, input);
  }
}
