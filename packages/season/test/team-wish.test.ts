// What a person wished for, read against the teams of the season (packages/season/src/teams/wish.ts; P1-22, 3.5): the
// words are compared with the accepted people and the teams, whole words without case and accents, words that fit two
// people name nobody, and a wish that is met already leads nowhere.
import { foldText } from '@platform/db/search';
import { describe, expect, test, vi } from 'vitest';

import { type BoardTeam, type Candidate, statsOf } from '../src/teams/board.ts';
import { wishesOf } from '../src/teams/wish.ts';

vi.mock('@platform/db/search', async (importOriginal) => {
  const real = await importOriginal<{ foldText: typeof foldText }>();
  return { ...real, foldText: vi.fn(real.foldText) };
});

const person = (name: string, team: string | null, over: Partial<Candidate> = {}): Candidate => {
  const [givenName = '', familyName = ''] = name.split(' ');
  return {
    person: name,
    application: name,
    givenName,
    familyName,
    age: 30,
    minor: false,
    consentMissing: false,
    languages: [],
    otherLanguage: null,
    region: null,
    level: null,
    serveWith: null,
    preferredLocation: null,
    returning: false,
    member: team === null ? null : { id: name, team, function: 'helper', told: false },
    ...over,
  };
};

const team = (id: string, name: string, locationName: string, members: Candidate[]): BoardTeam => ({
  id,
  name,
  location: id,
  locationName,
  locationPlace: null,
  expectedChildren: null,
  ageGroups: [],
  albumUrl: null,
  places: null,
  order: 0,
  version: 1,
  counts: { leader: 0, assistant_leader: 0, teacher: 0, helper: members.length, other: 0 },
  members,
  stats: statsOf(members),
});

const board = {
  teams: [
    team('izvoare', 'Trei Izvoare', 'Trei Izvoare', [
      person('Ștefan Exemplu', 'izvoare'),
      person('Ana Dragulin', 'izvoare'),
    ]),
    team('mare', 'Echipa mare', 'Livada Mare', [person('Ana Bradu', 'mare')]),
  ],
  unassigned: [person('Noah Lindquist', null)],
};
const wants = (serveWith: string | null, preferredLocation: string | null = null) =>
  wishesOf(board, person('Vera Arroyo', null, { serveWith, preferredLocation }));

describe('whom they want to be with', () => {
  test('is found without case and accents, by both names in any order', () => {
    expect(wants('cu EXEMPLU, stefan')).toMatchObject({
      with: { person: { person: 'Ștefan Exemplu' }, several: false },
      team: 'izvoare',
    });
  });

  test('is found by a given name that one person has', () => {
    expect(wants('Stefan, please').team).toBe('izvoare');
  });

  test('a name that two have names nobody, and both names tell them apart', () => {
    expect(wants('Ana')).toMatchObject({ with: { person: null, several: true }, team: null });
    expect(wants('Ana Bradu')).toMatchObject({ with: { several: false }, team: 'mare' });
  });

  test('a part of a word is no name', () => {
    expect(wants('Anabela').with).toMatchObject({ person: null, several: false });
  });

  test('a person without a team leads to none', () => {
    expect(wants('Noah')).toMatchObject({
      with: { person: { person: 'Noah Lindquist' } },
      team: null,
    });
  });

  test('nobody is found by their own name', () => {
    const self = person('Zoe Hartley', null, { serveWith: 'Zoe Hartley' });
    expect(wishesOf({ ...board, unassigned: [self] }, self).with?.person).toBeNull();
  });
});

describe('where they want to go', () => {
  test('is the team of the place, by its name or the name of the place', () => {
    expect(wants(null, 'livada mare').team).toBe('mare');
    expect(wants(null, 'trei izvoare or anywhere').team).toBe('izvoare');
  });

  test('a place without a team, and two places at once, lead nowhere', () => {
    expect(wants(null, 'Dealul Verde')).toMatchObject({ place: { team: null }, team: null });
    expect(wants(null, 'Livada Mare or Trei Izvoare')).toMatchObject({ team: null });
  });

  test('weighs less than the person they want to be with', () => {
    expect(wants('Ana Bradu', 'Trei Izvoare')).toMatchObject({
      place: { team: 'izvoare' },
      team: 'mare',
    });
  });
});

test('the names of a season are folded once, however many wishes are read against them', () => {
  const folded = vi.mocked(foldText).mock.calls;
  const everybody = Array.from({ length: 40 }, (_, index) =>
    person(`Given${String(index)} Family${String(index)}`, null, {
      serveWith: `Given${String((index + 1) % 40)}`,
    }),
  );
  const season = { teams: [], unassigned: everybody };
  const before = folded.length;
  expect(everybody.map((each) => wishesOf(season, each).with?.person?.givenName)).toEqual(
    everybody.map((_, index) => `Given${String((index + 1) % 40)}`),
  );
  // Two names of each, and the words of each wish.
  expect(folded.length - before).toBe(3 * everybody.length);
});

test('who is where they wished has no wish left', () => {
  const placed = person('Vera Arroyo', 'mare', { serveWith: 'Ana Bradu' });
  expect(wishesOf(board, placed).team).toBeNull();
  expect(wishesOf(board, person('Vera Arroyo', null))).toEqual({
    with: null,
    place: null,
    team: null,
  });
});
