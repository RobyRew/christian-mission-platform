// The post that moves people between the teams (apps/app/src/components/teams/moving.ts; P1-23, section 8): whom and
// where to it names, from the list of people and from the teams, and the page it leads back to, with whoever could not go
// ticked still and with nothing an address of a form says beyond the pages it may name.
import { describe, expect, test } from 'vitest';

import { TeamError } from '@platform/season/teams/errors';

import {
  askedOf,
  carriedForm,
  carriedOf,
  movedAddress,
  NEW,
  newTeamAddress,
  undoneAddress,
  undoneAt,
} from '../src/components/teams/moving.ts';
import { backOf } from '../src/components/teams/paths.ts';
import {
  ACT,
  applicationAt,
  boardOf,
  movedOf,
  moveOf,
  personAt,
  someone,
  teamId,
} from './support/teams-world.ts';

const form = (...fields: [string, string][]) => new URLSearchParams(fields);
const at = (address = '/admin/seasons/x/teams/move') => new URL(address, 'https://app.example.org');
const board = boardOf();

describe('what a post asks for', () => {
  test('people by their application, as the list posts them, and by themselves with the team they stood in', () => {
    const asked = askedOf(
      form(
        ['item', `${applicationAt(40)}:3`],
        ['person', `${personAt(1)}:${teamId(1)}`],
        ['person', `${personAt(2)}:-`],
        ['person', personAt(3)],
        ['team', teamId(2)],
      ),
    );
    expect(asked).toEqual({
      team: teamId(2),
      function: undefined,
      items: [
        { application: applicationAt(40) },
        { person: personAt(1), seen: teamId(1) },
        { person: personAt(2), seen: null },
        { person: personAt(3) },
      ],
    });
  });

  test('a place of its leaders, a function chosen for one, out of the teams, and a team that is still to be made', () => {
    const team = (value: string, ...more: [string, string][]) => {
      const asked = askedOf(form(['person', personAt(1)], ['team', value], ...more));
      return [asked.team, asked.function];
    };
    expect(team(`${teamId(5)}:leader`, ['function', 'helper'])).toEqual([teamId(5), 'leader']);
    expect(team(teamId(5), ['function', 'teacher'])).toEqual([teamId(5), 'teacher']);
    expect(team('out', ['function', 'teacher'])).toEqual([null, undefined]);
    expect(team('new')).toEqual([NEW, undefined]);
  });

  test('nobody, no team and a function there is none of are no answer', () => {
    for (const wrong of [
      form(['team', teamId(1)]),
      form(['person', personAt(1)]),
      form(['person', 'nobody'], ['team', teamId(1)]),
      form(['person', personAt(1)], ['team', `${teamId(1)}:captain`]),
    ]) {
      expect(() => askedOf(wrong)).toThrow(TeamError);
    }
  });
});

describe('where it leads', () => {
  const [ilinca, noah] = [someone(board, 'Ilinca'), someone(board, 'Noah')];
  const move = moveOf([movedOf(ilinca), movedOf(noah, { outcome: 'consent' })]);

  test('back to the page that sent it, with the act, and with whoever could not go ticked still', () => {
    expect(movedAddress(form(['back', '/teams?season=x&tick=old&moved=old']), at(), move)).toBe(
      `/teams?season=x&moved=${ACT}&tick=${noah.person}`,
    );
  });

  test('the list of people ticks by application, and keeps its filters', () => {
    expect(movedAddress(form(['back', '/people?status=accepted']), at(), move)).toBe(
      `/people?status=accepted&moved=${ACT}&tick=${noah.application}`,
    );
  });

  test('from somebody in hand to who comes next, and back to them when they could not go', () => {
    const fields: [string, string][] = [
      ['back', `/teams?person=${ilinca.person}`],
      ['next', noah.person],
    ];
    const went = moveOf([movedOf(ilinca)]);
    const kept = moveOf([movedOf(ilinca, { outcome: 'changed' })]);
    expect(movedAddress(form(...fields), at(), went)).toContain(`person=${noah.person}`);
    expect(movedAddress(form(...fields), at(), kept)).toContain(`person=${ilinca.person}`);
    expect(movedAddress(form(['back', '/teams'], ['next', '']), at(), went)).not.toContain(
      'person=',
    );
  });

  test('to no page but the people, the teams and one of them', () => {
    for (const other of [
      'https://elsewhere.example/teams',
      '//elsewhere.example/teams',
      '/teams.evil',
      '/teams/../admin/roles',
      '/admin/roles',
      'javascript:alert(1)',
      'http://[',
    ]) {
      const back = backOf(other, at());
      expect([back.origin, back.pathname], other).toEqual(['https://app.example.org', '/teams']);
    }
    expect(backOf(`/teams/${teamId(1)}`, at()).pathname).toBe(`/teams/${teamId(1)}`);
    expect(backOf('/people', at()).pathname).toBe('/people');
  });

  test('a button of another form names the page in its address', () => {
    expect(movedAddress(form(), at('/x?back=%2Fpeople'), moveOf([]))).toBe(`/people?moved=${ACT}`);
  });

  test('an Undo leads there with what became of it', () => {
    expect(undoneAddress(form(['back', `/teams?moved=${ACT}`]), at(), 'late')).toBe(
      '/teams?undo=late',
    );
    expect(undoneAt(at('/teams?undo=late'))).toBe('late');
    expect(undoneAt(at('/teams?undo=anything'))).toBeUndefined();
  });

  test('a team that is still to be made takes the same people along', () => {
    const posted = form(['person', `${personAt(2)}:-`], ['item', `${applicationAt(3)}:1`]);
    const address = newTeamAddress(posted, at(), {});
    const query = at(address).searchParams;
    expect(address).toMatch(/^\/teams\?add=team&.*#team-new$/);
    expect(
      askedOf(new URLSearchParams([...carriedForm(query), ['team', teamId(1)]])).items,
    ).toEqual(askedOf(new URLSearchParams([...posted, ['team', teamId(1)]])).items);
    expect(carriedOf(posted)).toEqual([
      ['item', `${applicationAt(3)}:1`],
      ['with', `${personAt(2)}:-`],
    ]);
  });
});
