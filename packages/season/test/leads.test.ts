// Who leads which team, as the list of whoever runs a season has it (docs/slices/P1-23.md, section 5): a leader is as
// secret as the team (docs/slices/P1-24.md, 2.3), so nobody is read, let alone named, for a team that is not out.
import { beforeEach, expect, test, vi } from 'vitest';

import type { Queryable } from '@platform/db/context';
import type * as Records from '@platform/db/records';
import { recordAccess } from '@platform/db/records';

import { leadersOf } from '../src/teams/leads.ts';
import type * as Order from '../src/teams/order.ts';
import { type TeamInOrder, teamsInOrder } from '../src/teams/order.ts';

vi.mock('@platform/db/records', async (importOriginal) => ({
  ...(await importOriginal<typeof Records>()),
  recordAccess: vi.fn(),
}));
vi.mock('../src/teams/order.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Order>()),
  teamsInOrder: vi.fn(),
}));

const SEASON = '5ca1e000-0000-4000-8000-00000000000a';
const team = (id: string, name: string, order: number, out: boolean): TeamInOrder => ({
  id,
  season: SEASON,
  name,
  order,
  out,
});
const leads = (id: string, person: string, givenName: string) => ({
  team: id,
  person,
  givenName,
  familyName: 'Exemplu',
});

/** Answers as the statement does: whoever leads one of the teams it asks for. */
const query = vi.fn((_text: string, [, asked]: [string, string[]]) =>
  Promise.resolve({
    rows: [leads('b', 'p2', 'Radu'), leads('a', 'p1', 'Iris'), leads('c', 'p3', 'Oana')].filter(
      (row) => asked.includes(row.team),
    ),
  }),
);
const client = { query } as unknown as Queryable;

beforeEach(() => {
  query.mockClear();
  vi.mocked(recordAccess).mockReset();
});

test('names whoever leads a team that is out, in the order of the teams, and leaves a record of the reading', async () => {
  vi.mocked(teamsInOrder).mockResolvedValue([
    team('a', 'Trei Fântâni', 0, true),
    team('b', 'Livada Veche', 1, true),
    team('c', 'Dealul Mare', 2, false),
  ]);
  expect(await leadersOf(client, SEASON)).toEqual([
    { person: 'p1', givenName: 'Iris', familyName: 'Exemplu', team: 'Trei Fântâni', order: 0 },
    { person: 'p2', givenName: 'Radu', familyName: 'Exemplu', team: 'Livada Veche', order: 1 },
  ]);
  expect(vi.mocked(recordAccess).mock.calls).toEqual([
    [
      client,
      { kind: 'read', subject: 'team_member', filter: { season_id: [SEASON] }, rowCount: 2 },
    ],
  ]);
});

test('reads nobody while every team is a secret', async () => {
  vi.mocked(teamsInOrder).mockResolvedValue([team('a', 'Trei Fântâni', 0, false)]);
  expect(await leadersOf(client, SEASON)).toEqual([]);
  expect(query).not.toHaveBeenCalled();
  expect(recordAccess).not.toHaveBeenCalled();
});
