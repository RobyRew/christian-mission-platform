/**
 * The actions of the set lists (docs/slices/P2-05.md, choice 6; POR-03): `add`, `move` and `remove`, each a
 * form of its own that posts `action`, `season` and `resource` (and `direction` for a move). `parseSetlistAction`
 * refuses a field out of its form before any connection is taken; the store then acts
 * (`@platform/resources/setlist`) in one transaction of the person under `content.manage`.
 */
import type { Actor } from '@platform/core/access/authorize';
import { addToSetlist, moveInSetlist, removeFromSetlist } from '@platform/resources/setlist';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { PERMISSION } from '../resource-editor/change.ts';
import { FieldFaults, UnknownAction } from '../staff/form.ts';

const ACTION_FIELDS = {
  add: ['season', 'resource'],
  move: ['season', 'resource', 'direction'],
  remove: ['season', 'resource'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

export type SetlistAction = keyof typeof ACTION_FIELDS;

function isSetlistAction(value: string | null): value is SetlistAction {
  return value !== null && Object.hasOwn(ACTION_FIELDS, value);
}

export type ParsedSetlistAction =
  | { action: 'add' | 'remove'; season: string; resource: string }
  | { action: 'move'; season: string; resource: string; direction: 'up' | 'down' };

/**
 * The action a form of the set lists posts. Throws `UnknownAction` for a post that names none, and
 * `FieldFaults` for a field its action does not take or a direction out of its form; the ids are the store's
 * to check.
 */
export function parseSetlistAction(form: URLSearchParams): ParsedSetlistAction {
  const action = form.get('action');
  if (!isSetlistAction(action)) throw new UnknownAction();
  const allowed = new Set<string>(['action', ...ACTION_FIELDS[action]]);
  const others = [...form.keys()].filter((name) => !allowed.has(name));
  if (others.length > 0) throw new FieldFaults(new Map(others.map((name) => [name, 'format'])));
  const season = form.get('season') ?? '';
  const resource = form.get('resource') ?? '';
  if (action !== 'move') return { action, season, resource };
  const direction = form.get('direction');
  if (direction !== 'up' && direction !== 'down') {
    throw new FieldFaults(new Map([['direction', 'format']]));
  }
  return { action, season, resource, direction };
}

/** Runs one action of the set lists. */
export async function performSetlistAction(
  pool: pg.Pool,
  options: { actor: Actor; action: ParsedSetlistAction },
): Promise<SetlistAction> {
  const { actor, action } = options;
  await asStaff(pool, actor, PERMISSION, async (client) => {
    switch (action.action) {
      case 'add':
        await addToSetlist(client, action);
        break;
      case 'move':
        await moveInSetlist(client, action);
        break;
      case 'remove':
        await removeFromSetlist(client, action);
        break;
    }
  });
  return action.action;
}
