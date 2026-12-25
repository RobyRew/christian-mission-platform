/**
 * What the second sign-in step opens for the staff roles that wait for it (docs/slices/P1-02.md, decision 20): the
 * money of their team to a role held for a team, the office's pages to any other, which start at the door
 * (docs/slices/P1-23.md, section 2). The home page says it beside the
 * way to the step and names it as the page to come back to, and the page of the step leads on there once the roles
 * are active, where nobody named another page, whether that page or the provider's event activated them.
 */
import type { Assignment } from '@platform/core/access/authorize';
import type { MessageKey } from '@platform/i18n';

import type { OwnRole } from '../../activation.ts';
import { DOOR_PATH } from '../door/paths.ts';
import { PORTAL_MONEY_PATH } from '../finance/paths.ts';

/** What the step opens, as the home page writes it, and its address. */
export interface StepOpens {
  path: string;
  text: MessageKey;
}

/** The roles that have begun: one that has not opens nothing yet, with or without the step. */
export function begunRoles(roles: readonly OwnRole[]): OwnRole[] {
  return roles.filter((role) => role.begins === undefined);
}

/** What roles held in places of the kinds `scopes` open, or undefined when there is none. */
function opensFrom(scopes: readonly string[]): StepOpens | undefined {
  if (scopes.length === 0) return undefined;
  return scopes.every((scope) => scope === 'team')
    ? { path: PORTAL_MONEY_PATH, text: 'portal.waiting.step.money' }
    : { path: DOOR_PATH, text: 'portal.waiting.step.panel' };
}

/** What the step opens for `roles`, or undefined when none of them has begun. */
export function stepOpens(roles: readonly OwnRole[]): StepOpens | undefined {
  return opensFrom(begunRoles(roles).map((role) => role.scope.type));
}

/** What the staff roles among `assignments` open, which an actor holds only once they are active and have begun. */
export function staffOpens(assignments: readonly Assignment[]): StepOpens | undefined {
  return opensFrom(assignments.filter((each) => each.staff).map((each) => each.scope.type));
}
