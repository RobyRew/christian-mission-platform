// What the cards of the teams say of people (apps/app/src/components/teams/cards.ts; P1-23, sections 4 and 8): the one
// line under somebody without a team, the languages and the number of a team, what matters in each team for the person in
// hand, why a wish leads nowhere yet, and who comes next. And the field that finds a team (find-team.ts).
import { describe, expect, test } from 'vitest';

import { translator } from '@platform/i18n';
import { wishesOf } from '@platform/season/teams/wish';

import {
  countOf,
  factsOf,
  languagesOf,
  mattersIn,
  nextAfter,
  placeable,
  rarestLanguage,
  teamLanguages,
  wishLines,
} from '../src/components/teams/cards.ts';
import { fits } from '../src/components/teams/find-team.ts';
import { boardOf, personAt, someone } from './support/teams-world.ts';

const en = translator('en');
const ro = translator('ro');
const board = boardOf();
const facts = (name: string, over = {}): string => {
  const person = { ...someone(board, name), ...over };
  return factsOf(en, 'en', person, wishesOf(board, person));
};
const teamAt = (index: number) => {
  const team = board.teams[index];
  if (team === undefined) throw new Error('No such team');
  return team;
};

describe('the line under somebody without a team', () => {
  test('says their age and the one thing that weighs most', () => {
    expect(facts('Carmen')).toBe('42, with Vera');
    expect(facts('Victor')).toBe('34, Russian');
    expect(facts('Noah')).toBe('31, first time');
  });

  test('of whoever is under 18 it says what their parent said, before any wish', () => {
    expect(facts('Mihai')).toBe('17, parent agreed');
    expect(facts('Mihai', { consentMissing: true, serveWith: 'Vera' })).toBe(
      '17, no parent agreed yet',
    );
  });

  test('of a parent it says nothing to whoever only reads the teams, and says what comes next', () => {
    expect(facts('Mihai', { consentMissing: null, serveWith: 'Vera' })).toBe('17, with Vera');
  });

  test('is a list by commas in Spanish too', () => {
    const person = someone(board, 'Carmen');
    expect(factsOf(translator('es'), 'es', person, wishesOf(board, person))).toBe('42, con Vera');
  });

  test('a wish that names nobody of the season stands as it was typed', () => {
    expect(facts('Noah', { serveWith: 'my cousin' })).toBe('31, with my cousin');
  });
});

describe('a team', () => {
  test('shows its languages, the most spoken first, small inside a Romanian line', () => {
    expect(teamLanguages(en, 'en', teamAt(0))).toBe('Romanian, English, French');
    expect(teamLanguages(ro, 'ro', teamAt(0))).toBe('Română, engleză, franceză');
    expect(languagesOf(ro, 'ro', someone(board, 'Carmen'))).toEqual(['spaniolă', 'engleză']);
  });

  test('says how many of how many, or how many there are where nobody gave a number', () => {
    expect(countOf(en, 'en', teamAt(0))).toBe('7 of 8');
    expect(countOf(en, 'en', teamAt(5))).toBe('6 people');
  });
});

describe('with somebody in hand', () => {
  const carmen = someone(board, 'Carmen');
  const hand = (over = {}) => {
    const person = { ...carmen, ...over };
    return { person, wishes: wishesOf(board, person), language: rarestLanguage(board, person) };
  };

  test('the language that counts is the one the fewest speak', () => {
    expect(rarestLanguage(board, carmen)).toBe('es');
    expect(rarestLanguage(board, { ...carmen, languages: ['other'] })).toBeUndefined();
  });

  test('each team says whether the wish is there and how many speak their language', () => {
    expect(mattersIn(en, 'en', teamAt(2), hand())).toEqual(['Vera is here', '5 speak Spanish']);
    expect(mattersIn(en, 'en', teamAt(0), hand())).toEqual(['Nobody speaks Spanish']);
  });

  test('the place they asked for is said on its team, unless whom they asked for is there', () => {
    const wants = hand({ preferredLocation: 'Livada Mare' });
    expect(mattersIn(en, 'en', teamAt(1), wants)[0]).toBe('Carmen wants to come here');
    expect(mattersIn(en, 'en', teamAt(2), wants)[0]).toBe('Vera is here');
  });

  test('a wish that leads nowhere is answered in words', () => {
    const lines = (over = {}) => wishLines(en, hand(over).wishes);
    expect(lines()).toEqual([
      { text: 'Wants to be with Vera Arroyo', why: undefined },
      { text: 'Wants to go to Dealul Verde', why: 'No team goes there.' },
    ]);
    const why = (serveWith: string) => lines({ serveWith, preferredLocation: null })[0]?.why;
    expect(why('Noah')).toBe(en('teams.wish.unplaced', { name: 'Noah' }));
    expect(why('nobody known')).toBe(en('teams.wish.nobody'));
  });

  test('next comes who waits after them, past whoever may not be placed, round to the first', () => {
    const waiting = board.unassigned.map((person) =>
      person.givenName === 'Mihai' ? { ...person, consentMissing: true } : person,
    );
    const after = (name: string, reader = 'nobody') =>
      nextAfter(waiting, someone(board, name).person, reader)?.givenName;
    expect(after('Carmen')).toBe('Ilinca');
    expect(after('Ilinca')).toBe('Victor');
    expect(after('Noah')).toBe('Carmen');
    expect(after('Carmen', someone(board, 'Ilinca').person)).toBe('Victor');
    expect(nextAfter(waiting.slice(0, 1), carmen.person, 'nobody')).toBeUndefined();
    // Somebody of a team is in hand: the first who waits comes next.
    expect(nextAfter(waiting, personAt(1), 'nobody')?.givenName).toBe('Carmen');
  });

  test('nobody places themselves, nor anybody under 18 whose parent has not agreed', () => {
    expect(placeable(carmen, carmen.person)).toBe(false);
    expect(placeable({ ...carmen, consentMissing: true }, 'other')).toBe(false);
    expect(placeable(carmen, 'other')).toBe(true);
  });
});

test('the field over the teams finds the words a name begins with, without accents', () => {
  expect(fits('Fântâna Nouă', 'fantana')).toBe(true);
  expect(fits('Trei Izvoare', 'izv trei')).toBe(true);
  expect(fits('Trei Izvoare', 'voare')).toBe(false);
  expect(fits('Trei Izvoare', '')).toBe(true);
});
