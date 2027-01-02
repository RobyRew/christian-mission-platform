// Who has not opened their team, for whoever manages them (docs/slices/P1-24.md, section 4;
// src/components/teams/after.ts): read once the teams are out and for whoever holds teams.manage alone, the number to call
// for whoever may read it, and the reminder for whom it would reach. The stores are stand-ins; every name is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { AskedReminder } from '@platform/apply/staff/remind';
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import type * as OpeningModule from '@platform/season/teams/opening';
import type { OpeningOf, TeamOpening } from '@platform/season/teams/opening';
import { readOpenings } from '@platform/season/teams/opening';

import type * as RemindOf from '../src/components/applications/remind.ts';
import { askRemind } from '../src/components/applications/remind.ts';
import { loadAfter } from '../src/components/teams/after.ts';
import type * as StaffOf from '../src/staff.ts';
import { asStaff } from '../src/staff.ts';
import { boardOf, NOW, openingOf } from './support/teams-world.ts';

vi.mock('@platform/season/teams/opening', async (importOriginal) => ({
  ...(await importOriginal<typeof OpeningModule>()),
  readOpenings: vi.fn(),
}));
vi.mock('../src/components/applications/remind.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof RemindOf>()),
  askRemind: vi.fn(),
}));
vi.mock('../src/staff.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof StaffOf>()),
  asStaff: vi.fn(),
}));

const persona = (name: string): Actor => {
  const found = PERSONAS.find((each) => each.name === name);
  const actor = found === undefined ? undefined : actorOf(found);
  if (actor === undefined) throw new Error(`Nobody is ${name}`);
  return { ...actor, secondFactor: true };
};
const DIRECTOR = persona('director');
/** Whoever leads a team reads their own and manages none. */
const LEADER = persona('team leader of team A');
const board = boardOf();
const members = board.teams.flatMap((team) => team.members);
const DAY = 86_400_000;
const OUT: Partial<TeamOpening> = {
  way: 'hour',
  opensAt: new Date(NOW.getTime() - 3 * DAY),
  teamsOut: 6,
};

/** Everybody was told two days ago; the first `opened` of them have pressed. */
const openings = (opened: number): OpeningOf[] =>
  members.map((person, index) => ({
    member: person.member?.id ?? '',
    person: person.person,
    givenName: person.givenName,
    familyName: person.familyName,
    team: person.member?.team ?? '',
    function: person.member?.function ?? 'helper',
    state: index < opened ? 'open' : 'ready',
    openedAt: index < opened ? NOW : null,
    how: index < opened ? 'pressed' : null,
    toldAt: new Date(NOW.getTime() - 2 * DAY),
    knewAt: null,
  }));
const asked = (id: string, over: Partial<AskedReminder> = {}): AskedReminder => ({
  id,
  givenName: '',
  familyName: '',
  recipient: 'person',
  things: ['team'],
  left: null,
  remindedAt: null,
  ...over,
});
const load = (over: Partial<TeamOpening> = OUT, actor = DIRECTOR, of = board) =>
  loadAfter(
    { pool: {} as never, settings: {} as never },
    actor,
    { board: of, opening: openingOf(over) },
    'example-request',
  );
/** Under what each reading was made, in its order. */
const permissions = () => vi.mocked(asStaff).mock.calls.map((call) => call[2]);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(readOpenings).mockResolvedValue(openings(34));
  vi.mocked(askRemind).mockResolvedValue({ people: [], preview: null });
  vi.mocked(asStaff).mockImplementation((...given: unknown[]) => {
    const work = given.at(-1) as (client: unknown) => unknown;
    const rows = members.slice(34).map((person, index) => ({
      id: person.application,
      phone: index === 0 ? null : `+4070000010${String(index)}`,
    }));
    return Promise.resolve(
      work({
        query: (text: string) =>
          Promise.resolve({ rows: text.includes("core ->> 'phone'") ? rows : [], rowCount: 0 }),
      }),
    );
  });
});

describe('who has not opened theirs', () => {
  test('is read once the teams are open, by whoever manages them, and by nobody else', async () => {
    expect(await load({})).toBeUndefined();
    expect(await load({ ...OUT, participants: 'placed' })).toBeUndefined();
    const over = { ...board, season: { ...board.season, state: 'archived' as const } };
    expect(await load(OUT, DIRECTOR, over)).toBeUndefined();
    expect(await load(OUT, LEADER)).toBeUndefined();
    expect(readOpenings).not.toHaveBeenCalled();
  });

  test('is each of them by name with their team, and how many of each team have', async () => {
    const after = await load();
    expect(after?.unopened.map(({ person }) => person.givenName)).toEqual(
      members.slice(34).map((person) => person.givenName),
    );
    expect(after?.unopened[0]?.team).toBe(members[34]?.member?.team);
    expect([...(after?.opened.values() ?? [])]).toEqual([7, 8, 6, 5, 6, 2]);
  });

  test('is called by the number of their application, read under its own permission', async () => {
    const after = await load();
    expect(after?.unopened.map(({ call }) => call)).toEqual([
      undefined,
      'tel:+40700000101',
      'tel:+40700000102',
      'tel:+40700000103',
    ]);
    expect(permissions()).toEqual(['teams.manage', 'applications.read']);
  });
});

describe('the reminder', () => {
  // A button "Remind" for a leader was drawn where the server answered no such thing: the one there is now posts the
  // reminder of an application, which knows an unopened team (db/migrations/0096_team_clues.sql, `reminder_state`).
  test('is offered for a leader who has not opened theirs like for everybody of the team', async () => {
    const leader = board.teams[5]?.members[0];
    if (leader === undefined) throw new Error('No sixth leader');
    expect(leader.member?.function).toBe('leader');
    const shut = openings(members.length).map((each) =>
      each.person === leader.person ? { ...each, state: 'ready' as const, openedAt: null } : each,
    );
    vi.mocked(readOpenings).mockResolvedValue(shut);
    vi.mocked(askRemind).mockImplementation((_pool, _actor, _settings, ids) =>
      Promise.resolve({ people: ids.map((id) => asked(id)), preview: null }),
    );
    expect((await load())?.remind).toEqual([leader.application]);
  });

  test('is offered for those it reaches of the team, who were told a day ago or more', async () => {
    const told = openings(34).map((each, index) =>
      index === 35 ? { ...each, toldAt: new Date(NOW.getTime() - DAY / 2) } : each,
    );
    vi.mocked(readOpenings).mockResolvedValue(told);
    const [first, , third, fourth] = members.slice(34).map((person) => person.application);
    if (first === undefined || third === undefined || fourth === undefined) throw new Error('few');
    vi.mocked(askRemind).mockResolvedValue({
      people: [asked(first), asked(third, { left: 'today' }), asked(fourth, { things: ['rules'] })],
      preview: null,
    });
    const after = await load();
    // Whoever was told this morning is not asked about at all.
    expect(vi.mocked(askRemind).mock.calls[0]?.[3]).toEqual([first, third, fourth]);
    expect(after?.remind).toEqual([first]);
  });

  test('that cannot be read is not offered, and the names stand', async () => {
    vi.mocked(askRemind).mockRejectedValue(new Error('no'));
    const after = await load();
    expect(after?.remind).toEqual([]);
    expect(after?.unopened).toHaveLength(4);
  });
});
