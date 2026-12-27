/**
 * The context a staff page acts under when its route holds a condition itself (`asStaffHolding`;
 * docs/slices/P1-09.md, decision 5 and part 2): the plain way first, then a limited one whose conditions
 * the route holds, each where it reaches the whole organisation; with none of those, the place it is held in.
 */
import type { Actor, HeldGrant } from '@platform/core/access/authorize';
import type { Scope } from '@platform/core/access/scopes';
import { type Context, withContext } from '@platform/db/context';
import pg from 'pg';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { asStaffHolding } from '../src/staff.ts';

vi.mock('@platform/db/context', () => ({ withContext: vi.fn() }));

const PERSON = '5eed0001-0000-4000-8000-000000000001';
const SEASON = '5eed0002-0000-4000-8000-000000000001';
/** A pool that opens no connection: the transaction is the stand-in above. */
const POOL = new pg.Pool({ max: 1 });

const PLAIN: HeldGrant = { permission: 'inbox.manage', conditions: [], reach: 'scope' };
const ADDRESSED: HeldGrant = {
  permission: 'inbox.manage',
  conditions: ['addressed_to_actor'],
  reach: 'org',
};

/** An actor with a second factor who holds each role in its scope, with one grant. */
function actorOf(...held: readonly { role: string; scope: Scope; grant: HeldGrant }[]): Actor {
  return {
    person: PERSON,
    secondFactor: true,
    assignments: held.map(({ role, scope, grant }) => ({
      role,
      staff: true,
      scope,
      grants: [grant],
    })),
  };
}

/** The context `asStaffHolding` gave the database for the actor, with the condition held or not. */
async function contextOf(
  actor: Actor,
  holds: readonly 'addressed_to_actor'[] = ['addressed_to_actor'],
) {
  await asStaffHolding(POOL, actor, 'inbox.manage', holds, () => Promise.resolve());
  const [, context] = vi.mocked(withContext).mock.lastCall ?? [];
  return (context as Extract<Context, { actor: unknown }>).actor;
}

const ORG: Scope = { type: 'org' };
const OF_SEASON: Scope = { type: 'season', id: SEASON };

beforeEach(() => {
  vi.mocked(withContext).mockReset();
});

describe('asStaffHolding', () => {
  test('acts plainly for someone who holds the permission plainly and under the condition', async () => {
    const context = await contextOf(
      actorOf(
        { role: 'treasurer', scope: ORG, grant: ADDRESSED },
        { role: 'director', scope: ORG, grant: PLAIN },
      ),
    );
    expect(context).toMatchObject({
      person: PERSON,
      permissions: ['inbox.manage'],
      conditions: [],
    });
  });

  test('acts under the condition for someone who holds the permission only so', async () => {
    const context = await contextOf(actorOf({ role: 'treasurer', scope: ORG, grant: ADDRESSED }));
    expect(context).toMatchObject({
      person: PERSON,
      purpose: 'inbox.manage',
      permissions: ['inbox.manage'],
      conditions: ['addressed_to_actor'],
    });
  });

  test('passes over a plain way that reaches one season only', async () => {
    const context = await contextOf(
      actorOf(
        { role: 'coordinator', scope: OF_SEASON, grant: PLAIN },
        { role: 'treasurer', scope: ORG, grant: ADDRESSED },
      ),
    );
    expect(context).toMatchObject({
      permissions: ['inbox.manage'],
      seasons: [],
      conditions: ['addressed_to_actor'],
    });
  });

  test('acts in the one season of someone who holds the permission nowhere else', async () => {
    const context = await contextOf(
      actorOf({ role: 'coordinator', scope: OF_SEASON, grant: PLAIN }),
    );
    expect(context).toMatchObject({ permissions: [], seasons: [SEASON], conditions: [] });
  });

  test('opens nothing for a condition the route does not hold', async () => {
    const context = await contextOf(actorOf({ role: 'some', scope: ORG, grant: ADDRESSED }), []);
    expect(context).toMatchObject({
      person: PERSON,
      permissions: [],
      seasons: [],
      regions: [],
      teams: [],
    });
  });
});
