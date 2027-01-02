/**
 * The words of the roles screen (docs/slices/P1-02.md, part 2, rulings 20 to 22), from the messages
 * `roles.*`: a role's name, a place's name, a person's name, the line of `?done=`, and the sentence of each
 * refusal. No sentence names the email a granter typed.
 */
import { isRoleKey, type RoleKey } from '@platform/core/access/catalogue';
import type { Scope } from '@platform/core/access/scopes';
import type { RoleRefusal } from '@platform/db/roles';
import { type Locale, type MessageKey, type Translate } from '@platform/i18n';

import { isMessageKey, textIn } from '../staff/words.ts';

/** The message key of a role's name. */
function roleKey(role: RoleKey): MessageKey {
  return `roles.role.${role}`;
}

/**
 * A role's name in the language of `t`: `roles.role.<key>`, the one set of role names (ruling 26), used by
 * the roles screen, the second-factor page and the emails `role.waiting` and `role.active`. A key outside
 * the catalogue is a role a System Admin added (docs/slices/P2-11.md, choice 7): its name in `names`, the
 * one text it has, or its key as it is stored.
 */
export function roleName(t: Translate, role: string, names?: ReadonlyMap<string, string>): string {
  return isRoleKey(role) ? t(roleKey(role)) : (names?.get(role) ?? role);
}

/** A permission's name in the language of `t` (`roles.permission.<key>`), or its key outside the catalogue. */
export function permissionName(t: Translate, permission: string): string {
  const key = `roles.permission.${permission}`;
  return isMessageKey(key) ? t(key) : permission;
}

/** A name in three languages, as seasons and regions hold theirs. */
export interface PlaceName {
  en: string;
  ro?: string;
  es?: string;
}

/** The names of the places an assignment may lie in, by id. */
export interface Places {
  seasons: ReadonlyMap<string, PlaceName>;
  regions: ReadonlyMap<string, PlaceName>;
}

/** The place of an assignment in the page's language: the organisation, a season or a region. */
export function placeName(t: Translate, locale: Locale, places: Places, scope: Scope): string {
  if (scope.type === 'org') return t('roles.scope.org');
  const names = scope.type === 'season' ? places.seasons : places.regions;
  const name = names.get(scope.id);
  if (name === undefined) return t('roles.scope.unknown');
  return scope.type === 'season'
    ? t('roles.scope.season', { name: textIn(name, locale) })
    : t('roles.scope.region', { name: textIn(name, locale) });
}

/**
 * A person as the screen names them: the names `person` holds, and no handle (ruling 29). The store keeps
 * no handle of the provider's account, and the shared rule's fallback for one is made of the account's id,
 * which the screen does not show.
 */
export interface PersonName {
  name: string;
}

/** The name of a person row: given and family name. */
export function personName(row: { givenName: string; familyName: string }): PersonName {
  return { name: `${row.givenName} ${row.familyName}`.trim() };
}

/** A person's name as one line: the name, or "someone" for a person the context cannot read or name. */
export function personLine(t: Translate, person: PersonName | undefined): string {
  if (person === undefined || person.name === '') return t('roles.person.unknown');
  return person.name;
}

/** The actions whose success comes back as `?done=`. */
export const DONE_ACTIONS = [
  'grant',
  'grantWaiting',
  'grantUnsent',
  'invited',
  'end',
  'revoke',
  'inviteCancelled',
  'inviteResent',
] as const;

export type DoneAction = (typeof DONE_ACTIONS)[number];

/** The line of `?done=<action>`, or nothing for a value the screen does not name. */
export function doneLine(t: Translate, done: string | null): string | undefined {
  if (done === null || !(DONE_ACTIONS as readonly string[]).includes(done)) return undefined;
  const key = `roles.done.${done}`;
  return isMessageKey(key) ? t(key) : undefined;
}

/** The refusals of the rules drawn as one sentence above the screen (ruling 20). */
export type SentenceReason = Extract<
  RoleRefusal,
  | 'already-held'
  | 'last-system-admin'
  | 'ended'
  | 'revoked'
  | 'self'
  | 'automatic'
  | 'not-in-table'
  | 'scope-not-stored'
  | 'second-factor'
  | 'suspended'
>;

const SENTENCES: Readonly<Record<SentenceReason, MessageKey>> = {
  'already-held': 'roles.refused.alreadyHeld',
  'last-system-admin': 'roles.refused.lastSystemAdmin',
  ended: 'roles.refused.ended',
  revoked: 'roles.refused.ended',
  self: 'roles.refused.self',
  automatic: 'roles.refused.automatic',
  'not-in-table': 'roles.refused.notInTable',
  'scope-not-stored': 'roles.refused.scopeNotStored',
  'second-factor': 'roles.refused.secondFactor',
  suspended: 'roles.refused.suspended',
};

/** The sentence of a refusal of the rules. */
export function refusalSentence(t: Translate, reason: SentenceReason): string {
  return t(SENTENCES[reason]);
}

/**
 * Why a cancel or a resend of an invitation was refused, beside the rules: not open on this screen, sent
 * again too soon, or of a role whose last day is over.
 */
export type InvitationReason = 'closed' | 'soon' | 'ended';

const INVITATION_SENTENCES: Readonly<Record<InvitationReason, MessageKey>> = {
  closed: 'roles.refused.inviteClosed',
  soon: 'roles.refused.inviteSoon',
  ended: 'roles.refused.inviteEnded',
};

/** The sentence of a refused cancel or resend of an invitation. */
export function invitationSentence(t: Translate, reason: InvitationReason): string {
  return t(INVITATION_SENTENCES[reason]);
}

/** The codes of the faults drawn beside a field. */
export const FAULT_CODES = [
  'email',
  'notFound',
  'inviteUnsent',
  'inviteAddress',
  'personUnknown',
  'who',
  'noAddress',
  'role',
  'scope',
  'region',
  'long',
  'longRegion',
  'day',
  'end',
  'reason',
] as const;

export type FaultCode = (typeof FAULT_CODES)[number];

/** The sentence of a fault beside its field. */
export function faultText(t: Translate, code: FaultCode): string {
  return t(`roles.fault.${code}`);
}
