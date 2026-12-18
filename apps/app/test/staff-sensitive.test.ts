/**
 * The context a sensitive group of an application is opened under (`asStaffSensitive`; docs/slices/P1-13.md,
 * decisions 14, 15 and 18; hardening review H1, P1-13.2): with the person's live reason, the context made
 * with it, which fits the application whatever its season, even for someone who also holds the permission
 * plainly in another season; without one, the plain context.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { RoleKey } from '@platform/core/access/catalogue';
import { ROLES } from '@platform/core/access/catalogue';
import { ROLE_GRANTS } from '@platform/core/access/matrix';
import type { Scope } from '@platform/core/access/scopes';
import { type Context, withContext } from '@platform/db/context';
import pg from 'pg';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { asStaffSensitive } from '../src/staff.ts';

vi.mock('@platform/db/context', () => ({ withContext: vi.fn() }));

const PERSON = '5eed0001-0000-4000-8000-0000000000e1';
const SEASON_A = '5eed0002-0000-4000-8000-0000000000e1';
const REASON = '5eed0003-0000-4000-8000-0000000000e1';
/** A pool that opens no connection: the transaction is the stand-in above. */
const POOL = new pg.Pool({ max: 1 });

/** An actor with a second factor who holds each role in its scope, with the grants of the matrix. */
function actorOf(...held: readonly { role: RoleKey; scope: Scope }[]): Actor {
  return {
    person: PERSON,
    secondFactor: true,
    assignments: held.map(({ role, scope }) => ({
      role,
      staff: ROLES[role].staff,
      scope,
      grants: ROLE_GRANTS[role],
    })),
  };
}

/** The context `asStaffSensitive` gave the database for the notes, with or without a reason. */
async function contextOf(actor: Actor, reason: string | undefined) {
  await asStaffSensitive(POOL, actor, 'applications.notes', { holds: [], reason }, () =>
    Promise.resolve(),
  );
  const [, context] = vi.mocked(withContext).mock.lastCall ?? [];
  return (context as Extract<Context, { actor: unknown }>).actor;
}

/** A System Admin of the organisation who is also Coordinator of season A. */
const ADMIN_AND_COORDINATOR = actorOf(
  { role: 'system_admin', scope: { type: 'org' } },
  { role: 'coordinator', scope: { type: 'season', id: SEASON_A } },
);

beforeEach(() => {
  vi.mocked(withContext).mockReset();
});

describe('asStaffSensitive', () => {
  test('acts with the reason for someone who also holds the permission plainly in another season', async () => {
    const context = await contextOf(ADMIN_AND_COORDINATOR, REASON);
    expect(context).toMatchObject({
      person: PERSON,
      reason: REASON,
      permissions: ['applications.notes'],
      conditions: [],
    });
  });

  test('acts plainly, in the season held, without a reason', async () => {
    const context = await contextOf(ADMIN_AND_COORDINATOR, undefined);
    expect(context.reason).toBeUndefined();
    expect(context).toMatchObject({ seasons: [SEASON_A], permissions: [], conditions: [] });
  });

  test('acts plainly for someone with no way through a reason, a reason given or not', async () => {
    const director = actorOf({ role: 'director', scope: { type: 'org' } });
    const context = await contextOf(director, REASON);
    expect(context.reason).toBeUndefined();
    expect(context).toMatchObject({ permissions: ['applications.notes'], conditions: [] });
  });
});
