// Rules of P1-18 (docs/hardening.md, "the control panel") for src/panel/overview.ts: which numbers the
// overview asks, a failed read told as such beside the others, the inbox count under addressed_to_actor,
// and the order of the seasons by state. The transaction is a stand-in that records the context and answers
// each statement by its table; no database is opened. Every name is invented.
import type { Actor, HeldGrant } from '@platform/core/access/authorize';
import { type Context, withContext } from '@platform/db/context';
import { SEASON_STATES } from '@platform/core/season/states';
import pg from 'pg';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { readOverview, seasonsByState } from '../src/panel/overview.ts';

vi.mock('@platform/db/context', () => ({ withContext: vi.fn() }));

const PERSON = '5eed0018-0000-4000-8000-000000000001';
const POOL = new pg.Pool({ max: 1 });

const PLAIN = (permission: string): HeldGrant => ({
  permission,
  conditions: [],
  reach: 'org',
});
const ADDRESSED: HeldGrant = {
  permission: 'inbox.manage',
  conditions: ['addressed_to_actor'],
  reach: 'org',
};

const ACTOR: Actor = {
  person: PERSON,
  secondFactor: true,
  assignments: [
    {
      role: 'director',
      staff: true,
      scope: { type: 'org' },
      grants: [PLAIN('seasons.manage'), PLAIN('content.manage')],
    },
    { role: 'treasurer', staff: true, scope: { type: 'org' }, grants: [ADDRESSED] },
  ],
};

interface Call {
  context: Context;
  statements: string[];
}

let calls: Call[];
let failing: string | undefined;

/** A client that answers `season` with two states out of order, and every other table with a count of 3. */
function clientOf(call: Call) {
  return {
    query(text: string): Promise<{ rows: unknown[] }> {
      call.statements.push(text);
      if (failing !== undefined && text.includes(failing)) return Promise.reject(new Error('down'));
      if (text.includes('from season')) {
        return Promise.resolve({
          rows: [
            { state: LAST_STATE, count: 2 },
            { state: SEASON_STATES[0], count: 1 },
          ],
        });
      }
      return Promise.resolve({ rows: [{ count: 3 }] });
    },
  };
}

beforeEach(() => {
  calls = [];
  failing = undefined;
  vi.mocked(withContext).mockReset();
  vi.mocked(withContext).mockImplementation((_pool, context, work) => {
    const call: Call = { context, statements: [] };
    calls.push(call);
    return Promise.resolve(work(clientOf(call) as never));
  });
});

const ALL = () => true;
const LAST_STATE = SEASON_STATES[SEASON_STATES.length - 1] ?? 'draft';

describe('readOverview', () => {
  test('asks a number only when its page is seen', async () => {
    const some = await readOverview(POOL, ACTOR, (pattern) => pattern === '/admin/inbox', 'r1');
    expect(some).toEqual({
      seasons: undefined,
      newMessages: 3,
      pageDrafts: undefined,
      unpublishedResources: undefined,
    });
    expect(calls).toHaveLength(1);
    calls = [];
    const none = await readOverview(POOL, ACTOR, () => false, 'r2');
    expect(none).toEqual({
      seasons: undefined,
      newMessages: undefined,
      pageDrafts: undefined,
      unpublishedResources: undefined,
    });
    expect(calls).toHaveLength(0);
    // The control: every page seen, every number read.
    const every = await readOverview(POOL, ACTOR, ALL, 'r3');
    expect(every.newMessages).toBe(3);
    expect(every.pageDrafts).toBe(3);
    expect(every.unpublishedResources).toBe(3);
    expect(calls).toHaveLength(4);
  });

  test('tells a failed read as failed while the others are still returned', async () => {
    failing = 'from resource';
    const numbers = await readOverview(POOL, ACTOR, ALL, 'r4');
    expect(numbers.unpublishedResources).toBe('failed');
    expect(numbers.newMessages).toBe(3);
    expect(numbers.pageDrafts).toBe(3);
    expect(numbers.seasons).toEqual([
      { state: SEASON_STATES[0], count: 1 },
      { state: LAST_STATE, count: 2 },
    ]);
  });

  test('counts the inbox under addressed_to_actor, and the other numbers plainly', async () => {
    await readOverview(POOL, ACTOR, ALL, 'r5');
    const inbox = calls.find((call) =>
      call.statements.some((text) => text.includes('contact_message')),
    );
    const pages = calls.find((call) =>
      call.statements.some((text) => text.includes('page_revision')),
    );
    if (inbox === undefined || pages === undefined) throw new Error('a number was not asked');
    const actorOf = (call: Call) => ('actor' in call.context ? call.context.actor : undefined);
    // The actor holds the inbox plainly nowhere: the only way is the one under the condition.
    expect(actorOf(inbox)).toMatchObject({
      permissions: ['inbox.manage'],
      conditions: ['addressed_to_actor'],
    });
    expect(actorOf(pages)).toMatchObject({ permissions: ['content.manage'], conditions: [] });
  });
});

describe('seasonsByState', () => {
  test('lists the states in the order of SEASON_STATES and leaves out a state with no season', async () => {
    const first = SEASON_STATES[0];
    const skipped = SEASON_STATES[1];
    const last = SEASON_STATES[SEASON_STATES.length - 1];
    const client = {
      query: () =>
        Promise.resolve({
          rows: [
            { state: last, count: 4 },
            { state: first, count: 1 },
          ],
        }),
    };
    const counts = await seasonsByState(client);
    expect(counts).toEqual([
      { state: first, count: 1 },
      { state: last, count: 4 },
    ]);
    expect(counts.map((entry) => entry.state)).not.toContain(skipped);
  });
});
