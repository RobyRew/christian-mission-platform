/**
 * The words of the events' pages (docs/slices/P2-07.md): a kind, an audience, a role, a refusal, a field and
 * the line after an action, each a message key of `@platform/i18n`.
 */
import type { RoleKey } from '@platform/core/access/catalogue';
import type { EventErrorCode } from '@platform/season/events/errors';
import type { MessageKey, Translate } from '@platform/i18n';

export { AUDIENCE_WORDS, KIND_WORDS } from '@platform/season/events/view';

/** The name of a role, as the roles screen writes it. */
export const ROLE_WORDS: Readonly<Record<RoleKey, MessageKey>> = {
  system_admin: 'roles.role.system_admin',
  director: 'roles.role.director',
  coordinator: 'roles.role.coordinator',
  treasurer: 'roles.role.treasurer',
  regional_coordinator: 'roles.role.regional_coordinator',
  editor: 'roles.role.editor',
  team_leader: 'roles.role.team_leader',
  assistant_leader: 'roles.role.assistant_leader',
  missionary: 'roles.role.missionary',
  alumni: 'roles.role.alumni',
  applicant: 'roles.role.applicant',
};

/** The sentence of each refusal; `form` is a post the page did not read, `failed` anything else. */
const REFUSALS: Readonly<Record<EventErrorCode | 'form' | 'failed', MessageKey>> = {
  not_found: 'events.refused.not_found',
  invalid: 'events.refused.invalid',
  stale: 'events.refused.stale',
  no_person: 'events.refused.no_person',
  not_public: 'events.refused.not_public',
  form: 'events.refused.form',
  failed: 'error.server.text',
};

export function refusalText(t: Translate, code: EventErrorCode | 'form' | 'failed'): string {
  return t(REFUSALS[code]);
}

/** The name of each field a refusal may name. */
const FIELDS: Readonly<Record<string, MessageKey>> = {
  kind: 'events.field.kind',
  visibility: 'events.field.audience',
  season: 'events.field.season',
  region: 'events.field.region',
  team: 'events.field.team',
  role: 'events.field.role',
  title: 'events.field.title',
  description: 'events.field.description',
  place: 'events.field.place',
  startsOn: 'events.field.startsOn',
  endsOn: 'events.field.endsOn',
  startTime: 'events.field.startTime',
  endTime: 'events.field.endTime',
  timeZone: 'events.field.timeZone',
  expected: 'events.field.expected',
};

/** The fields of a refusal in words, the unknown ones left out. */
export function fieldsText(t: Translate, fields: readonly string[]): string {
  return fields
    .map((field) => FIELDS[field])
    .filter((key): key is MessageKey => key !== undefined)
    .map((key) => t(key))
    .join(', ');
}

/** What each action did, as the line `?done=` shows. */
const DONE: Readonly<Record<string, MessageKey>> = {
  'event.add': 'events.done.add',
  'event.save': 'events.done.save',
  'event.cancel': 'events.done.cancel',
  'event.restore': 'events.done.restore',
  'event.remove': 'events.done.remove',
  'event.newsletter': 'events.done.newsletter',
  'event.newsletterBefore': 'events.done.newsletterBefore',
};

/** The line of `?done=`, or nothing for a value that names no action. */
export function doneText(t: Translate, value: string | null): string | undefined {
  if (value === null || !Object.hasOwn(DONE, value)) return undefined;
  const key = DONE[value];
  return key === undefined ? undefined : t(key);
}
