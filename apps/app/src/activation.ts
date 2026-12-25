/**
 * The activation of the staff roles that wait for a second factor (docs/slices/P1-02.md, decision 7; part 2,
 * ruling 16; docs/slices/P0-02c.md, "Conflicts found in part 2", 1). Two callers use it:
 *
 * - the second-factor page (`/account/second-factor`), under the person's own context, once the session
 *   has a second factor (ruling 14): `waitingRoles` says what waits, `activateOwn` activates it and says
 *   which roles became active;
 * - the receiver of the provider's events, on `User.Data.Updated` (`eventActivation`), under the system
 *   context `idp-webhook`: for an account whose person holds a waiting staff assignment, it asks the
 *   factor list and activates when the list holds a factor. An account with no waiting assignment costs
 *   no call to the provider: the database is read first.
 *
 * The activation itself is `activateWaiting` of `@platform/db/roles`, which takes the lock of every change
 * of assignments and writes one audit entry per row. What this module reads beside it is read in its own
 * transactions, under the same contexts, with every value bound.
 *
 * After an activation commits, `announceActive` queues `role.active` of P1-14's catalogue to the person,
 * one message for each role that became active (ruling 26): `activateWaiting` opens its own transaction,
 * so the message cannot share it. The page sends to the session's verified email, the receiver to the
 * email of the provider's event; with neither, nothing is queued and that is logged. `role.activated` to
 * the granter is not queued here: neither context reads a granter. The activation notes each assignment
 * that turned active (`role_activation_notify` of 0059_owed_notices.sql), and the worker's
 * `delegation-notices` job emails its granter under `reminders` after the activation committed
 * (docs/slices/P4-08.md, choice 1).
 *
 * After it too, `recordOwnAddress` records the address the provider holds verified for the account as the
 * person's, through `claim_person`: someone given a role by their account alone, the first System Admin among
 * them (docs/slices/P1-20.md), had none here, so no email of the platform reached them. The second-factor page
 * asks again (`lacksAddress`) while such a person has none, whatever became of the first try.
 *
 * The message that follows an activation by the provider's event is a job that acts for the person
 * (docs/plan/03-data-and-permissions.md §3; P-244, the lead's ruling 32 after the review of part 2): the
 * provider sends the event because the person enrolled a factor, and the message is to them about their
 * own roles. `idp-webhook` reads no person, so the person's name and language and the roles the activation
 * gave, by their ids, are read under the person's own context, and only after the activation committed.
 * Nothing is written under that context: the activation and the messages are written under `idp-webhook`.
 * An account whose person waits for nothing opens no context of that person.
 */
import { claimPerson } from '@platform/apply/person';
import { ownContext } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import { IDENTITY_PATHS } from '@platform/core/identity';
import type { Logger } from '@platform/core/log';
import { type Context, withContext } from '@platform/db/context';
import { activateWaiting } from '@platform/db/roles';
import { sendTemplate } from '@platform/email/templates/render';
import { isLocale, type Locale, translator } from '@platform/i18n';
import type pg from 'pg';

import { templateSettings } from './mail.ts';
import { roleName } from './components/roles/words.ts';
import { failureFields } from './database.ts';
import type { FactorReader } from './factors.ts';
import type { AppSettings } from './settings.ts';
import { textIn } from './components/staff/words.ts';

/** A name in the languages of the platform, as `season.name` and `region.name` hold it. */
export interface ScopeName {
  en: string;
  ro?: string;
  es?: string;
}

/**
 * Where a role is held, with the name of its season or region, or of its team, whose one name stands in
 * `en` (docs/slices/P2-03.md), beside its season's.
 */
export type RoleScope =
  | { type: 'org' }
  | { type: 'season'; name: ScopeName }
  | { type: 'region'; name: ScopeName }
  | { type: 'team'; name: ScopeName; season: ScopeName };

/** One staff assignment of the person, as the second-factor page names it. */
export interface OwnRole {
  /** The assignment's id. */
  id: string;
  /** The role's key. */
  role: string;
  scope: RoleScope;
  /** When the role begins, for one that has not begun: active or not, it opens nothing before. */
  begins?: Date;
}

interface RoleRecord {
  id: string;
  role: string;
  begins_at: Date | null;
  scope_type: string;
  season_name: unknown;
  region_name: unknown;
  team_name: string | null;
}

/**
 * The condition of an assignment that waits for a second factor, as `activateWaiting` writes it: inactive,
 * not revoked, not ended. The role's being staff is the join on `role` of each statement below.
 */
const WAITS = `not a.active and a.revoked_at is null and (a.ends_at is null or a.ends_at > now())`;

/** The columns and the joins of a staff assignment with the names of its scope; a team is read with its season. */
const ROLE_SELECT = `select a.id::text as id, a.role, a.scope_type,
    case when a.starts_at > now() then a.starts_at end as begins_at, s.name as season_name,
    g.name as region_name, m.name as team_name
  from role_assignment a
  join role r on r.key = a.role and r.staff
  left join region g on g.id = a.region_id
  left join team m on m.id = a.team_id
  left join season s on s.id = coalesce(a.season_id, m.season_id)`;

/** The order the page lists roles in: the organisation first, then seasons, then regions; by role. */
const ROLE_ORDER = `order by case a.scope_type when 'org' then 0 when 'season' then 1 else 2 end,
  a.role, a.starts_at, a.id`;

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** A name read from a `jsonb` column, or undefined when it holds no English text. */
function nameOf(value: unknown): ScopeName | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { en, ro, es } = value as Record<string, unknown>;
  if (typeof en !== 'string') return undefined;
  return {
    en,
    ...(typeof ro === 'string' ? { ro } : {}),
    ...(typeof es === 'string' ? { es } : {}),
  };
}

/**
 * The scope of a row. The table holds the organisation, seasons, regions and teams, each with a name; any
 * other form is a fault of the schema, not a refusal.
 */
function scopeOf(record: RoleRecord): RoleScope {
  if (record.scope_type === 'org') return { type: 'org' };
  const season = nameOf(record.season_name);
  if (record.scope_type === 'team' && record.team_name !== null && season !== undefined) {
    return { type: 'team', name: { en: record.team_name }, season };
  }
  const name = nameOf(record.scope_type === 'season' ? record.season_name : record.region_name);
  if (name !== undefined && (record.scope_type === 'season' || record.scope_type === 'region')) {
    return { type: record.scope_type, name };
  }
  throw new TypeError('An assignment has a scope this code does not read');
}

/**
 * The roles of the rows. One of a team that is closed to the person is left out: the database gives them no
 * name of it (docs/slices/P1-24.md, rule 1), and the role is taken back with the opening it came with.
 */
function ownRolesOf(records: readonly RoleRecord[]): OwnRole[] {
  return records
    .filter((record) => record.scope_type !== 'team' || record.team_name !== null)
    .map(ownRoleOf);
}

function ownRoleOf(record: RoleRecord): OwnRole {
  const own: OwnRole = { id: record.id, role: record.role, scope: scopeOf(record) };
  return record.begins_at === null ? own : { ...own, begins: record.begins_at };
}

/** The context of the provider's event (decision 7). */
const EVENT_CONTEXT: Context = { system: 'idp-webhook' };

/** The person's own context: what is their own, and no permission. */
function ownOf(person: string): Context {
  return { actor: ownContext({ person }) };
}

/** The person's id as ids are compared; a text that is no id is a fault of the caller. */
function personId(person: string): string {
  const id = normalId(person);
  if (id === undefined) throw new TypeError('A person is named by no id');
  return id;
}

/** The person's staff assignments that wait for a second factor, read under their own context. */
export async function waitingRoles(pool: pg.Pool, person: string): Promise<OwnRole[]> {
  const id = personId(person);
  return withContext<OwnRole[], pg.PoolClient>(pool, ownOf(id), async (client) =>
    ownRolesOf(
      rowsOf<RoleRecord>(
        await client.query(
          `${ROLE_SELECT} where a.person_id = $1::uuid and ${WAITS} ${ROLE_ORDER}`,
          [id],
        ),
      ),
    ),
  );
}

/**
 * The person's staff assignments among `ids`, with the names of their scopes, read under their own context:
 * on the page, the person's own request; after an event, the job that acts for the person (P-244). It
 * reads and writes nothing else.
 */
async function ownRolesAmong(
  pool: pg.Pool,
  person: string,
  ids: readonly string[],
): Promise<OwnRole[]> {
  if (ids.length === 0) return [];
  return withContext<OwnRole[], pg.PoolClient>(pool, ownOf(person), async (client) =>
    ownRolesOf(
      rowsOf<RoleRecord>(
        await client.query(
          `${ROLE_SELECT} where a.person_id = $1::uuid and a.id = any ($2::uuid[]) ${ROLE_ORDER}`,
          [person, ids],
        ),
      ),
    ),
  );
}

/**
 * Activates the person's waiting staff assignments under their own context, and gives the roles that
 * became active. The caller has learnt that the session has a second factor (ruling 14): `activateWaiting`
 * does not ask.
 */
export async function activateOwn(pool: pg.Pool, person: string): Promise<OwnRole[]> {
  const id = personId(person);
  return ownRolesAmong(pool, id, await activateWaiting(pool, { person: id }));
}

/**
 * Records `email`, the address the provider holds verified for the account `sub`, as the address of the
 * account's person, once roles of theirs were activated. The claim is `claim_person`'s own, with its rules on
 * an address another person holds and on a suspended account, and passes no names: it makes nobody. It runs
 * after the activation committed and throws nothing: a refusal is logged by its code and changes no role.
 */
export async function recordOwnAddress(
  pool: pg.Pool,
  account: { sub: string; email: string | undefined },
  logger: Logger,
): Promise<void> {
  const { sub, email } = account;
  if (email === undefined) return;
  try {
    // In lower case, as `claim_person` keeps an address; the language is that of a person it would make.
    await claimPerson(pool, { sub, email: email.trim().toLowerCase(), locale: 'en' });
  } catch (refused) {
    logger.warn('address of an activated person not recorded', failureFields(refused));
  }
}

/**
 * Whether the person holds an active staff role and has no verified address here: the claim after the
 * activation was refused or failed, or the provider's event carried no email. Read under their own context.
 */
export async function lacksAddress(pool: pg.Pool, person: string): Promise<boolean> {
  const id = personId(person);
  return withContext<boolean, pg.PoolClient>(pool, ownOf(id), async (client) => {
    const [row] = rowsOf<{ lacks: boolean }>(
      await client.query(
        `select exists (
           select 1 from role_assignment a join role r on r.key = a.role and r.staff
            where a.person_id = $1::uuid and a.active and a.revoked_at is null
              and (a.ends_at is null or a.ends_at > now())
         ) and not exists (
           select 1 from person_contact c where c.person_id = $1::uuid and c.verified_at is not null
         ) as lacks`,
        [id],
      ),
    );
    return row?.lacks === true;
  });
}

/** What `role.active` needs of the person: their given name and their language. */
interface Addressee {
  givenName: string;
  locale: Locale;
}

/**
 * The person's given name and language, read under their own context: the context of the provider's event
 * reads no person, and the message after an event is a job that acts for the person (P-244). It writes
 * nothing. A person the context cannot read is a fault, thrown as one.
 */
async function addresseeOf(pool: pg.Pool, person: string): Promise<Addressee> {
  return withContext<Addressee, pg.PoolClient>(pool, ownOf(person), async (client) => {
    const [row] = rowsOf<{ given_name: string; locale: string }>(
      await client.query('select given_name, locale from person where id = $1::uuid', [person]),
    );
    if (row === undefined) throw new TypeError('The person of an activation could not be read');
    return { givenName: row.given_name, locale: isLocale(row.locale) ? row.locale : 'en' };
  });
}

/**
 * Where a role is held, as `role.active` names it: the organisation's name, a season's or a region's. A role of a
 * team is named by its season: no email names a team that was a secret (docs/slices/P1-24.md, section 5).
 */
function placeIn(scope: RoleScope, locale: Locale, organisation: string): string {
  if (scope.type === 'org') return organisation;
  return textIn(scope.type === 'team' ? scope.season : scope.name, locale);
}

export interface ActiveNotice {
  pool: pg.Pool;
  /** The person whose roles became active. */
  person: string;
  /** The roles that became active, as `activateOwn` gives them. */
  roles: readonly OwnRole[];
  /**
   * The address to send to: the session's verified email on the page, the event's email in the receiver;
   * undefined when there is none.
   */
  recipient: string | undefined;
  /**
   * The context the messages are queued in, which the outbox records: the person's own on the page, the
   * provider's event in the receiver. The person's name and language are read under the person's own
   * context in both cases (P-244); only the writing of the messages follows this.
   */
  queuedBy: 'person' | 'idp-webhook';
  settings: AppSettings;
  logger: Logger;
}

/**
 * Queues `role.active` to the person, one message for each role that became active, in their language,
 * with a button to the sign-in (ruling 26). It runs after the activation committed and throws nothing: the
 * roles are active whether or not the messages are queued. Without an address nothing is queued; a failure
 * queues none of the messages. Both are logged by a count and, for a failure, its name and code, never an
 * address or an id. It gives the number of messages queued.
 */
export async function announceActive(notice: ActiveNotice): Promise<number> {
  const { pool, roles, recipient, settings, logger } = notice;
  if (roles.length === 0) return 0;
  if (recipient === undefined) {
    logger.warn('role.active not queued', { reason: 'no-address', count: roles.length });
    return 0;
  }
  try {
    const person = personId(notice.person);
    const { givenName, locale } = await addresseeOf(pool, person);
    const t = translator(locale);
    const context = notice.queuedBy === 'person' ? ownOf(person) : EVENT_CONTEXT;
    const action = { href: new URL(IDENTITY_PATHS.signIn, settings.origin).href };
    return await withContext<number, pg.PoolClient>(pool, context, async (client) => {
      const queued: string[] = [];
      for (const role of roles) {
        const id = await sendTemplate(
          client,
          {
            key: 'role.active',
            recipient,
            locale,
            values: {
              givenName,
              role: roleName(t, role.role),
              scope: placeIn(role.scope, locale, settings.organisation),
            },
            action,
          },
          templateSettings(settings),
        );
        queued.push(id);
      }
      return queued.length;
    });
  } catch (failure) {
    logger.error('role.active not queued', { ...failureFields(failure), count: roles.length });
    return 0;
  }
}

/**
 * The person an account is linked to, when that person holds a staff assignment that waits; read under the
 * event's context, which reads the assignments that are not revoked and no person. The person is found
 * through `person_of_account`, which gives an id and nothing else.
 */
async function waitingPersonOf(pool: pg.Pool, sub: string): Promise<string | undefined> {
  return withContext<string | undefined, pg.PoolClient>(pool, EVENT_CONTEXT, async (client) => {
    const [linked] = rowsOf<{ person: string | null }>(
      await client.query('select person_of_account($1)::text as person', [sub]),
    );
    const person = linked?.person ?? null;
    if (person === null) return undefined;
    const [found] = rowsOf<{ waits: boolean }>(
      await client.query(
        `select exists (
           select 1 from role_assignment a join role r on r.key = a.role and r.staff
           where a.person_id = $1::uuid and ${WAITS}
         ) as waits`,
        [person],
      ),
    );
    return found?.waits === true ? person : undefined;
  });
}

export interface EventActivationOptions {
  pool: pg.Pool;
  /** The factor list of the provider (src/factors.ts): a TOTP or a passkey counts, backup codes do not. */
  reader: FactorReader;
  logger: Logger;
  /**
   * The settings of `app`, whose organisation's name and origin `role.active` is written with. Without
   * them the roles are activated and no message is queued, which is logged.
   */
  settings?: AppSettings | undefined;
}

/**
 * The activation of the receiver (ruling 16), for the account an event of `User.Data.Updated` is about,
 * with the email the event carries. The receiver forgets the account's kept answer before it calls this.
 * For an account whose person holds a waiting staff assignment, the provider's factor list is asked, and
 * the assignments are activated under `idp-webhook` when it holds a factor. An account linked to no person,
 * or whose person waits for nothing, is answered without a call to the provider.
 *
 * After the activation commits, `role.active` is queued to the event's email under `idp-webhook` (ruling
 * 26). The person's name and language and the names of the roles activated, by their ids, are read under
 * the person's own context: the message is a job that acts for the person (P-244), and those reads are
 * the only work of that context here, all after the commit; an account that activated nothing opens it
 * not at all. A message that cannot be queued is logged and does not fail the event: the roles are
 * active, and the event sent again would find nothing waiting.
 *
 * A failure of the activation, of the database or of the provider, is logged by its name and code and
 * thrown on: the receiver then answers 500, and the provider sends the event again under the same delivery
 * id.
 */
export function eventActivation(
  options: EventActivationOptions,
): (sub: string, email?: string) => Promise<void> {
  const { pool, reader, logger, settings } = options;
  /** The person and the assignments activated for the account, or undefined when none were. */
  async function activate(sub: string): Promise<{ person: string; ids: string[] } | undefined> {
    try {
      const person = await waitingPersonOf(pool, sub);
      if (person === undefined) return undefined;
      if ((await reader.enrolledSince(sub)) === null) return undefined;
      const ids = await activateWaiting(pool, { system: 'idp-webhook', person });
      return ids.length === 0 ? undefined : { person, ids };
    } catch (failure) {
      logger.error('activation by the provider event failed', failureFields(failure));
      throw failure;
    }
  }

  return async (sub, email) => {
    const activated = await activate(sub);
    if (activated === undefined) return;
    const { person, ids } = activated;
    // A count, never the account's or the person's id.
    logger.info('roles activated by the provider event', { count: ids.length });
    await recordOwnAddress(pool, { sub, email }, logger);
    if (settings === undefined) {
      logger.warn('role.active not queued', { reason: 'no-settings', count: ids.length });
      return;
    }
    let roles: OwnRole[];
    try {
      roles = await ownRolesAmong(pool, person, ids);
    } catch (failure) {
      logger.error('role.active not queued', { ...failureFields(failure), count: ids.length });
      return;
    }
    await announceActive({
      pool,
      person,
      roles,
      recipient: email,
      queuedBy: 'idp-webhook',
      settings,
      logger,
    });
  };
}
