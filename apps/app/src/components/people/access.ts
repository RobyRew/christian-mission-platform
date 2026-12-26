/**
 * What the office does with a person's account and record rather than with their application (docs/slices/P1-22.md, 3.4,
 * "The three dots", Access): merge two records, suspend, reset the chat, erase. They are rare, stand behind the three
 * dots of the record under everything else, and each is asked of its own guard, the one the route it posts to has: a row
 * the reader may not use is not drawn.
 *
 * A row is a link to the same page with `?access=<what>`: the server draws the sheet of that one over the record
 * (AccessSheet.astro) and reads what it needs then, not before. The erasure has a page of its own.
 */
import type { Actor } from '@platform/core/access/authorize';
import { ORGANISATION } from '@platform/core/access/scopes';

import type { Authentication } from '../../step-up.ts';
import { mayUse } from '../applications/load.ts';
import { mayErase } from '../lifecycle/load.ts';
import { personRights, type PersonRights } from './load.ts';

/** The parameter that names what is asked for. */
export const ACCESS = 'access';

export const ACCESS_SHEETS = ['merge', 'suspend', 'chat'] as const;
export type AccessSheetName = (typeof ACCESS_SHEETS)[number];

export interface AccessRights extends PersonRights {
  chat: boolean;
  erase: boolean;
}

export function accessRights(
  actor: Actor,
  person: string,
  session: Authentication,
  now: number,
): AccessRights {
  return {
    ...personRights(actor, person, session, now),
    chat: actor.person !== person && mayUse(actor, 'chat.reset_access', ORGANISATION),
    erase: mayErase(actor, person),
  };
}

/** Whether the three dots hold any of it. */
export function hasAccess(rights: AccessRights): boolean {
  return rights.merge || rights.suspend || rights.chat || rights.erase;
}

/** The sheet the address asks for, when the reader may open it. */
export function accessAsked(url: URL, rights: AccessRights): AccessSheetName | undefined {
  const asked = url.searchParams.get(ACCESS);
  return ACCESS_SHEETS.find((name) => name === asked && rights[name]);
}

/** `address` with a sheet over it. */
export function accessAddress(address: string, sheet: AccessSheetName): string {
  const [path = '', fragment] = address.split('#', 2);
  return `${path}${path.includes('?') ? '&' : '?'}${ACCESS}=${sheet}${fragment === undefined ? '' : `#${fragment}`}`;
}
