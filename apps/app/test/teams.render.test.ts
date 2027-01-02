// The teams of a season and one of them as pages (apps/app/src/pages/teams, src/components/teams; P1-23, sections 4 and
// 8; P1-24, rules 5 and 8): the cards with their places, the two slots of who leads, whoever has no team, somebody in
// hand, what whoever only reads does not see, the sheet of a new team, what a move did and its Undo, the teams a list of
// people is given while they are a secret, and the addresses of before, which lead on. The rows come from
// support/teams-world.ts; every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { PLACES } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';
import { statsOf } from '@platform/season/teams/board';
import { TeamError } from '@platform/season/teams/errors';
import { MOST_MOVED } from '@platform/season/teams/move';

import type * as LeaderOf from '../src/components/leader/load.ts';
import { loadTeamDays } from '../src/components/leader/load.ts';
import type * as ActionsOf from '../src/components/teams/actions.ts';
import { performTeamsAction } from '../src/components/teams/actions.ts';
import type * as LoadOf from '../src/components/teams/load.ts';
import {
  loadMoveTargets,
  loadPlacesBefore,
  loadTeamPage,
  loadTeamsPage,
  loadTeamWork,
} from '../src/components/teams/load.ts';
import MoveDone from '../src/components/teams/MoveDone.astro';
import type * as MovingOf from '../src/components/teams/moving.ts';
import {
  movedAt,
  type MoveSaid,
  performMove,
  performUndo,
} from '../src/components/teams/moving.ts';
import MoveTo from '../src/components/teams/MoveTo.astro';
import SeasonTeam from '../src/pages/admin/seasons/[season]/teams/[team].astro';
import SeasonBoard from '../src/pages/admin/seasons/[season]/teams/board.astro';
import SeasonTeams from '../src/pages/admin/seasons/[season]/teams/index.astro';
import SeasonMove from '../src/pages/admin/seasons/[season]/teams/move.astro';
import SeasonShirts from '../src/pages/admin/seasons/[season]/tshirts/index.astro';
import TeamPage from '../src/pages/teams/[team].astro';
import TeamsPage from '../src/pages/teams/index.astro';
import type * as PersonOf from '../src/portal/person.ts';
import type * as StaffOf from '../src/staff.ts';
import {
  actorNamed,
  DIRECTOR,
  LEADER,
  personOf,
  shellLocals,
  type Someone,
  THIS_YEAR,
  LAST_YEAR,
} from './support/shell-world.ts';
import {
  ACT,
  boardOf,
  daysOf,
  movedOf,
  moveOf,
  NOW,
  openingOf,
  placeAt,
  someone,
  teamId,
  teamsPageOf,
} from './support/teams-world.ts';

const who = vi.hoisted(() => ({ reads: {} }));

vi.mock('../src/portal/person.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof PersonOf>()),
  portalPerson: () => Promise.resolve(who.reads),
}));
vi.mock('../src/components/teams/load.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof LoadOf>()),
  loadMoveTargets: vi.fn(),
  loadPlacesBefore: vi.fn(),
  loadTeamPage: vi.fn(),
  loadTeamsPage: vi.fn(),
  loadTeamWork: vi.fn(),
}));
vi.mock('../src/components/teams/actions.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof ActionsOf>()),
  performTeamsAction: vi.fn(),
}));
vi.mock('../src/components/leader/load.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof LeaderOf>()),
  loadTeamDays: vi.fn(),
}));
vi.mock('../src/components/teams/moving.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof MovingOf>()),
  movedAt: vi.fn(),
  performMove: vi.fn(),
  performUndo: vi.fn(),
}));
vi.mock('../src/staff.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof StaffOf>()),
  asStaff: (...given: unknown[]) =>
    Promise.resolve(
      (given.at(-1) as (client: unknown) => unknown)({ query: () => ({ rows: [] }) }),
    ),
}));

const t = translator('en');
const ORIGIN = 'https://app.example.org';
const SEASON = PLACES.seasonA;
const POSTS = `/admin/seasons/${SEASON}/teams`;

const words = (html: string): string =>
  html
    .replace(/<(script|style|template)[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#39;/g, '’')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
/** The element that opens with `opening`, up to the first `</tag>` that closes it. */
function part(html: string, tag: string, opening: string): string {
  const start = html.search(new RegExp(`<${tag}\\b[^>]*${opening}`));
  if (start < 0) return '';
  let depth = 0;
  for (const found of html.slice(start).matchAll(new RegExp(`<(/?)${tag}\\b`, 'g'))) {
    depth += found[1] === '/' ? -1 : 1;
    if (depth === 0) return html.slice(start, start + found.index);
  }
  return html.slice(start);
}
const cardOf = (html: string, number: number): string =>
  part(html, 'section', `id="at-${teamId(number)}"`);

interface Drawn {
  status: number;
  html: string;
  text: string;
  to: string | undefined;
}

async function open(
  page: Parameters<AstroContainer['renderToResponse']>[0],
  path: string,
  options: {
    pattern?: string;
    params?: Record<string, string>;
    who?: Someone;
    form?: URLSearchParams;
    seasons?: readonly object[];
  } = {},
): Promise<Drawn> {
  const { pattern = '/teams', params = {}, form } = options;
  who.reads = personOf(options.who ?? DIRECTOR);
  const locals = shellLocals(
    options.who ?? DIRECTOR,
    options.seasons === undefined ? {} : { seasons: options.seasons },
  );
  const body = form?.toString();
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(
      new URL(path, ORIGIN),
      body === undefined
        ? {}
        : {
            method: 'POST',
            body,
            headers: {
              'content-type': 'application/x-www-form-urlencoded',
              'content-length': String(body.length),
            },
          },
    ),
    routePattern: pattern,
    params,
    locals,
    partial: false,
  } as Parameters<AstroContainer['renderToResponse']>[1]);
  const html = await response.text();
  return { status: response.status, html, text: words(html), to: locals.seeOther };
}
const teams = (search = '', options: Parameters<typeof open>[2] = {}) =>
  open(TeamsPage, `/teams${search}`, options);
const carmen = someone(boardOf(), 'Carmen');
const ilinca = someone(boardOf(), 'Ilinca');
const mihai = someone(boardOf(), 'Mihai');
/** Whoever reads the page. */
const reader = actorNamed(DIRECTOR.persona).person;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.mocked(loadTeamsPage).mockResolvedValue(teamsPageOf());
  vi.mocked(loadPlacesBefore).mockResolvedValue([]);
  vi.mocked(movedAt).mockResolvedValue(undefined);
  vi.mocked(loadTeamWork).mockResolvedValue({ tasks: undefined, cash: undefined });
});

describe('the teams', () => {
  test('are cards with their languages, how many of how many, two slots of who leads and then the people', async () => {
    const { status, html } = await teams();
    expect(status).toBe(200);
    expect(html.match(/<section[^>]*class="tm-card/g)).toHaveLength(6);
    const first = words(cardOf(html, 1));
    expect(first).toMatch(/Trei Izvoare 7 of 8 Romanian, English, French/);
    expect(first).toMatch(/Iris Padurean .*Leader .*Miriam Sandu .*Assistant .*Andrei Lazar/);
    // A team nobody gave a number says how many are in it.
    expect(words(cardOf(html, 6))).toContain('6 people');
    expect(words(cardOf(html, 5))).toContain(t('panel.today.noLeader'));
    // Whoever is young has their age beside the name, and nobody else.
    expect(words(cardOf(html, 2))).toContain('Ion Vladu , 17');
    expect(words(cardOf(html, 2))).not.toContain('Emil Rothe , 27');
  });

  test('whoever has no team stands beside them, with the one thing that matters', async () => {
    const { html } = await teams();
    const pool = words(part(html, 'section', 'class="tm-pool"'));
    expect(pool).toMatch(/^\s*No team yet 5 /);
    expect(pool).toContain('Carmen Encina 42, with Vera');
    expect(pool).toContain('Mihai Dobrin 17, parent agreed');
  });

  test('there is no view called Board and no link to one', async () => {
    const { html } = await teams();
    expect(html).not.toContain(`${POSTS}/board"`);
    expect(part(html, 'h1', '')).toContain('Teams');
  });

  test('the bar of whoever is ticked knows how many one press moves', async () => {
    const { html } = await teams();
    expect(html).toMatch(new RegExp(`<[^>]*data-most="${String(MOST_MOVED)}"`));
    expect(words(html)).toContain(t('pick.most', { count: String(MOST_MOVED) }));
  });

  test('whoever reads them without managing them moves nobody and is offered nothing to do', async () => {
    vi.mocked(loadTeamsPage).mockResolvedValue(teamsPageOf({ manage: false }));
    const { status, html, text } = await teams(
      `?person=${carmen.person}&add=team&tick=${carmen.person}`,
    );
    expect(status).toBe(200);
    expect(text).toContain('Carmen Encina');
    for (const absent of [
      'name="team"',
      'type="checkbox"',
      'data-drag=',
      'team-new',
      'teams-open',
    ]) {
      expect(html, absent).not.toContain(absent);
    }
    expect(movedAt).not.toHaveBeenCalled();
  });

  test('nobody has a box or a grip for themselves, nor for somebody under 18 whose parent has not agreed', async () => {
    const board = boardOf();
    const unassigned = board.unassigned.map((person) =>
      person.person === mihai.person
        ? { ...person, consentMissing: true }
        : person.person === carmen.person
          ? { ...person, person: reader }
          : person,
    );
    vi.mocked(loadTeamsPage).mockResolvedValue(teamsPageOf({ board: { ...board, unassigned } }));
    const { html } = await teams();
    const box = (person: string) =>
      new RegExp(`<input[^>]*value="${person}:-"[^>]*>`).exec(html)?.[0];
    expect(box(reader)).toMatch(/\sdisabled/);
    expect(box(mihai.person)).toMatch(/\sdisabled/);
    expect(box(ilinca.person)).not.toMatch(/\sdisabled/);
    expect(html).not.toContain(`data-drag="${mihai.person}"`);
    expect(html).toContain(`data-drag="${ilinca.person}"`);
  });

  test('a season without a team offers the places of the season before', async () => {
    vi.mocked(loadTeamsPage).mockResolvedValue(teamsPageOf({ board: boardOf({ teams: [] }) }));
    vi.mocked(loadPlacesBefore).mockResolvedValue([{ id: placeAt(1), name: 'Trei Izvoare' }]);
    const { html } = await teams();
    expect(html).toMatch(new RegExp(`<button[^>]*name="location"[^>]*value="${placeAt(1)}"`));
  });

  test('whoever reads one team alone is led on to their own', async () => {
    const drawn = await teams('', { who: LEADER });
    expect(drawn.to).toBe('/team');
    expect(loadTeamsPage).not.toHaveBeenCalled();
  });
});

describe('somebody in hand', () => {
  test('the team their wish leads to has the one orange button, and every other takes them in one press', async () => {
    const { html } = await teams(`?person=${carmen.person}`);
    const button = (number: number) =>
      /<button[^>]*form="tm-hand"[^>]*value="[^":]*"[^>]*>[\s\S]*?<\/button>/.exec(
        cardOf(html, number),
      )?.[0] ?? '';
    expect(button(3)).toContain('rw-btn--primary');
    expect(words(button(3)).trim()).toBe('Place with Vera');
    for (const other of [1, 2, 4, 5, 6]) {
      expect(button(other)).toContain(`value="${teamId(other)}"`);
      expect(button(other)).not.toContain('rw-btn--primary');
    }
    expect(/<button[^>]*popovertarget="team-new"[^>]*>/.exec(html)?.[0]).not.toContain('primary');
  });

  test('each card says what matters for them, and theirs what they wished and why it leads nowhere', async () => {
    const { html, text } = await teams(`?person=${carmen.person}`);
    expect(words(cardOf(html, 3))).toMatch(/Vera is here 5 speak Spanish/);
    expect(words(cardOf(html, 1))).toContain('Nobody speaks Spanish');
    expect(text).toContain('Wants to go to Dealul Verde No team goes there.');
    expect(text).toContain('Then Ilinca');
    // Placing them leads on to who comes next.
    expect(html).toMatch(new RegExp(`<input[^>]*name="next"[^>]*value="${ilinca.person}"`));
  });

  test('is found by their application too, and never whoever reads', async () => {
    expect((await teams(`?person=${carmen.application}`)).html).toContain('id="tm-hand-name"');
    const board = boardOf();
    const unassigned = board.unassigned.map((person) =>
      person.person === carmen.person ? { ...person, person: reader } : person,
    );
    vi.mocked(loadTeamsPage).mockResolvedValue(teamsPageOf({ board: { ...board, unassigned } }));
    expect((await teams(`?person=${reader}`)).html).not.toContain('id="tm-hand-name"');
  });
});

describe('a new team', () => {
  test('is asked its place alone, of those that have no team, and takes along whom it is made for', async () => {
    const search = `?add=team&with=${ilinca.person}:-&back=${encodeURIComponent('/people')}`;
    const { html } = await teams(search);
    const sheet = part(html, 'dialog', 'id="team-new"');
    expect(sheet).toMatch(/^<dialog[^>]*\sopen/);
    expect(sheet).toContain('value="team.add"');
    expect(sheet).toMatch(new RegExp(`<input[^>]*name="with"[^>]*value="${ilinca.person}:-"`));
    expect(sheet).toContain('Dealul Verde');
    expect(sheet).not.toContain(`value="${placeAt(1)}"`);
    expect(sheet).toMatch(/<input[^>]*name="back"[^>]*value="\/people"/);
  });

  test('with a name that is taken says so and leads to the team that has it', async () => {
    vi.mocked(performTeamsAction).mockRejectedValue(new TeamError('taken', ['name']));
    const refused = await open(SeasonTeams, POSTS, {
      pattern: '/admin/seasons/[season]/teams',
      params: { season: SEASON },
      form: new URLSearchParams([
        ['action', 'team.add'],
        ['new-place', '  livada MARE '],
      ]),
    });
    expect(refused.status).toBe(409);
    const sheet = part(refused.html, 'dialog', 'id="team-new"');
    expect(sheet).toMatch(/^<dialog[^>]*\sopen/);
    const fault = part(sheet, 'p', 'id="team-place-fault"');
    expect(words(fault)).toContain(t('teams.fault.taken'));
    expect(/<a[^>]*href="([^"]*)"/.exec(fault)?.[1]).toBe(`/teams/${teamId(2)}`);
    expect(words(fault)).toContain('Open Livada Mare');
    // What was typed stands in the field again, with the script (Complete.astro) and in the plain field without it.
    const again = [...sheet.matchAll(/<input[^>]*name="new-place"[^>]*>/g)].map(([field]) => field);
    expect(again).toHaveLength(2);
    for (const field of again) expect(field).toMatch(/value="\s*livada MARE\s*"/);
  });
});

describe('the experience of people', () => {
  /** The people of the second team with these levels, the others with none written down. */
  const levelled = (...levels: (1 | 2 | 3)[]) => {
    const board = boardOf();
    const teams = board.teams.map((team, index) => {
      if (index !== 1) return team;
      const members = team.members.map((person, at) => ({ ...person, level: levels[at] ?? null }));
      return { ...team, members, stats: statsOf(members) };
    });
    return { ...board, teams };
  };

  test('is chosen in words for somebody in hand, and the one they have is pressed', async () => {
    const { html } = await teams(`?person=${someone(boardOf(), 'Victor').person}`);
    const choices = [...html.matchAll(/<button[^>]*name="level"[^>]*>[\s\S]*?<\/button>/g)].map(
      ([button]) => `${words(button).trim()}${button.includes('aria-pressed="true"') ? ' *' : ''}`,
    );
    expect(choices).toEqual(['None', 'Some *', 'A lot']);
  });

  test.each([
    ['en', 'Experience', '2 with none, 1 with some, 1 with a lot'],
    ['ro', 'Experiență', '2 fără, 1 cu puțină, 1 cu multă'],
    ['es', 'Experiencia', '2 sin experiencia, 1 con alguna, 1 con mucha'],
  ])('of a team says in words how many have how much (%s)', async (lang, name, line) => {
    const board = levelled(1, 2, 1, 3);
    const [, team] = board.teams;
    if (team === undefined) throw new Error('No second team');
    vi.mocked(loadTeamPage).mockResolvedValue({
      board,
      team,
      opening: openingOf(),
      days: daysOf(),
      locations: [],
      manage: true,
    });
    const { text } = await open(TeamPage, `/teams/${teamId(2)}?lang=${lang}`, {
      pattern: '/teams/[team]',
      params: { team: teamId(2) },
    });
    expect(text).toContain(`${name} ${line}`);
    // "Experience 1: 4" said a number that only the organisation's papers explain.
    expect(text).not.toMatch(new RegExp(`${name} \\d:`));
  });
});

describe('what a move did', () => {
  const said = (over: Partial<MoveSaid> = {}, people = [movedOf(ilinca)]): MoveSaid => ({
    move: moveOf(people),
    team: { name: 'Trei Izvoare', has: 8, of: 8, leaders: 2 },
    out: false,
    ...over,
  });
  const line = async (props: Record<string, unknown>, search = '') => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(MoveDone, {
      request: new Request(new URL(`/teams${search}`, ORIGIN)),
      props: { locale: 'en', back: '/teams', home: true, ...props },
      locals: shellLocals(DIRECTOR),
    });
    return { html, text: words(html) };
  };

  test('is one line with one Undo for everybody it moved', async () => {
    const { html, text } = await line({ said: said({}, [movedOf(ilinca), movedOf(carmen)]) });
    expect(text).toContain(t('teams.moved.many.other', { count: '2', team: 'Trei Izvoare' }));
    expect(html.match(/value="undo"/g)).toHaveLength(1);
    expect(html).toContain(`value="${ACT}"`);
  });

  test('says who is told, and what is taken with a word: too many, a third who leads, cash in hand', async () => {
    const people = [
      movedOf(ilinca, {
        told: true,
        cash: true,
        function: 'leader',
        from: { id: teamId(2), name: 'Livada Mare' },
      }),
    ];
    const { text } = await line({
      said: said({ team: { name: 'Trei Izvoare', has: 9, of: 8, leaders: 3 } }, people),
    });
    expect(text).toContain(t('teams.moved.full', { count: '9', of: '8' }));
    expect(text).toContain(t('teams.moved.leaders.other', { count: '3' }));
    expect(text).toContain(t('teams.moved.cash', { name: 'Ilinca Bradu', team: 'Livada Mare' }));
    expect(text).toContain(t('teams.moved.told', { names: 'Ilinca Bradu' }));
  });

  test('of whoever stayed it says each by name with the reason', async () => {
    const people = [movedOf(ilinca), movedOf(mihai, { outcome: 'consent' })];
    const { text } = await line({ said: said({}, people) });
    expect(text).toContain(t('teams.stay.title.one', { count: '1' }));
    expect(text).toContain(`Mihai Dobrin : ${t('teams.stay.consent')}`);
  });

  test('has no Undo once its seconds are over', async () => {
    const { html, text } = await line({
      said: said({ move: moveOf([movedOf(ilinca)], { left: 3 }) }),
    });
    expect(text).toContain('Ilinca Bradu');
    expect(html).not.toContain('value="undo"');
  });

  test('on the list of people names no team while they are a secret, and names it once they are out', async () => {
    const people = [movedOf(ilinca, { cash: true, from: { id: '1', name: 'Livada Mare' } })];
    const secret = await line({ said: said({}, people), home: false });
    expect(secret.text).not.toContain('Trei Izvoare');
    expect(secret.text).not.toContain('Livada Mare');
    expect(secret.html).toContain('value="undo"');
    const out = await line({ said: said({ out: true }, people), home: false });
    expect(out.text).toContain('Trei Izvoare');
  });

  test('after an Undo says what became of it', async () => {
    expect((await line({}, '?undo=undone')).text).toContain(t('teams.undo.undone'));
    expect((await line({}, '?undo=late')).text).toContain(t('teams.undo.late'));
    expect((await line({}, '?undo=changed')).text).toContain(t('teams.undo.changed'));
  });
});

describe('the teams a list of people moves to', () => {
  const targets = async (over: Partial<Awaited<ReturnType<typeof loadMoveTargets>>> = {}) => {
    const board = boardOf();
    vi.mocked(loadMoveTargets).mockResolvedValue({
      teams: board.teams,
      leaders: new Map(),
      out: false,
      archived: false,
      ...over,
    });
    const container = await AstroContainer.create();
    return container.renderToString(MoveTo, {
      request: new Request(new URL('/people', ORIGIN)),
      props: { locale: 'en', season: SEASON, form: 'people', back: '/people?status=accepted' },
      locals: shellLocals(DIRECTOR),
    });
  };

  test('are one button each, that says how many places are taken and posts the ticked to the move', async () => {
    const html = await targets();
    const button = part(html, 'button', `[^>]*value="${teamId(1)}"`);
    expect(button).toContain('form="people"');
    expect(button).toContain(`formaction="${POSTS}/move?back=%2Fpeople%3Fstatus%3Daccepted"`);
    expect(words(button)).toContain('7 of 8');
    expect(words(html)).toMatch(/New team .*$/);
  });

  test('name nobody while the teams are a secret, and say that a leader is missing', async () => {
    const text = words(await targets());
    expect(text).not.toContain('Iris');
    expect(text).toContain(t('panel.today.noLeader'));
    const out = words(
      await targets({ out: true, leaders: new Map([[teamId(1), ['Iris Padurean']]]) }),
    );
    expect(out).toContain(t('teams.card.leads', { name: 'Iris Padurean' }));
  });
});

describe('the post of a move', () => {
  const PATTERN = '/admin/seasons/[season]/teams/move';
  const post = (...fields: [string, string][]) =>
    open(SeasonMove, `${POSTS}/move`, {
      pattern: PATTERN,
      params: { season: SEASON },
      form: new URLSearchParams([['back', '/teams'], ...fields]),
    });

  test('moves whom it names and leads back with the act', async () => {
    vi.mocked(performMove).mockResolvedValue(moveOf([movedOf(ilinca)]));
    const { to } = await post(['person', `${ilinca.person}:-`], ['team', `${teamId(5)}:leader`]);
    expect(vi.mocked(performMove).mock.calls[0]?.[1]).toMatchObject({
      season: SEASON,
      asked: {
        team: teamId(5),
        function: 'leader',
        items: [{ person: ilinca.person, seen: null }],
      },
    });
    expect(to).toBe(`/teams?moved=${ACT}`);
  });

  test('a new team leads to its sheet with whom it takes, and moves nobody yet', async () => {
    const { to } = await post(['person', `${ilinca.person}:-`], ['team', 'new']);
    expect(performMove).not.toHaveBeenCalled();
    expect(new URL(to ?? '', ORIGIN).searchParams.getAll('with')).toEqual([`${ilinca.person}:-`]);
  });

  test('an Undo says on the page it came from what became of it', async () => {
    vi.mocked(performUndo).mockResolvedValue('undone');
    expect((await post(['action', 'undo'], ['act', ACT])).to).toBe('/teams?undo=undone');
  });

  // The page of a browser without the script of the bar, which says it before the press.
  test('one of more people than it moves says how many it takes', async () => {
    vi.mocked(performMove).mockRejectedValue(new TeamError('invalid', ['most']));
    const { status, html } = await post(
      ['person', `${ilinca.person}:-`],
      ['team', `${teamId(5)}:helper`],
    );
    expect(status).toBe(422);
    expect(words(part(html, 'div', 'role="alert"'))).toContain('No more than 100 at once');
  });

  test('one that names no team draws the teams again, with whoever was ticked still ticked', async () => {
    const { status, html, to } = await post(['person', `${ilinca.person}:-`]);
    expect(status).toBe(422);
    expect(to).toBeUndefined();
    expect(html).toMatch(new RegExp(`<input[^>]*value="${ilinca.person}:-"[^>]*\\schecked`));
    expect(html).not.toMatch(new RegExp(`<input[^>]*value="${carmen.person}:-"[^>]*\\schecked`));
  });
});

describe('one team', () => {
  const TASK = {
    id: '5eed0b4f-0000-4000-8000-000000000001',
    team: teamId(2),
    teamName: 'Livada Mare',
    season: SEASON,
    title: 'Agree the programme with the host',
    dueOn: '2027-05-09',
    state: 'todo',
    version: 1,
    overdue: false,
    dueToday: false,
    assignees: [],
    namesPeople: true,
    checks: { done: 0, all: 0 },
    mine: false,
    attachment: false,
    group: 'week',
    days: 2,
    shared: null,
  };
  const one = (search = '', manage = true) => {
    const board = boardOf();
    const [, team] = board.teams;
    if (team === undefined) throw new Error('No second team');
    vi.mocked(loadTeamPage).mockResolvedValue({
      board,
      team,
      opening: openingOf(),
      days: daysOf(),
      locations: [],
      manage,
    });
    return open(TeamPage, `/teams/${teamId(2)}${search}`, {
      pattern: '/teams/[team]',
      params: { team: teamId(2) },
    });
  };

  test('has its people with what they do in it, and each part of its work only where it was read', async () => {
    const alone = await one();
    expect(alone.status).toBe(200);
    expect(alone.text).toMatch(/People 8 of 8/);
    expect(alone.text).toContain('Radu Campeanu Leader, 22');
    expect(alone.html).not.toContain('id="team-tasks"');
    expect(alone.html).not.toContain('class="tm-cash"');

    vi.mocked(loadTeamWork).mockResolvedValue({
      tasks: [TASK] as never,
      cash: {
        lines: [
          {
            currency: 'EUR',
            handedMinor: 80000,
            spentMinor: 12000,
            acceptedMinor: 0,
            leftMinor: 68000,
          },
        ] as never,
        holders: [someone(boardOf(), 'Radu').person],
      },
    });
    const { text } = await one();
    expect(text).toContain('Agree the programme with the host');
    expect(text).toMatch(/Radu Campeanu .*€680/);
  });

  // docs/slices/P1-22.md, 3.11: the note a leader writes of a day is read by the coordinators where they see the team.
  test('says how the days went, in the words of whoever leads, and has no such part without a note', async () => {
    expect((await one()).html).not.toContain('id="team-days"');

    const at = new Date('2027-08-04T17:14:00Z');
    vi.mocked(loadTeamDays).mockResolvedValue([
      { day: '2027-08-04', mood: 'hard', words: 'Rain <all> afternoon.', version: 2, at },
      { day: '2027-08-03', mood: 'good', words: null, version: 1, at },
    ]);
    const { html, text } = await one('', false);
    expect(text).toMatch(
      /How the days went Wednesday 4 August Hard Rain &lt;all&gt; afternoon\. Tuesday 3 August Good/,
    );
    // It is read here and written by the leader alone.
    expect(html).not.toContain('action="/team/day');
    expect(vi.mocked(loadTeamDays).mock.lastCall?.[2]).toBe(teamId(2));
  });

  test('whoever does not manage it changes nothing on it', async () => {
    const { html, text } = await one('', false);
    expect(text).toContain('Radu Campeanu');
    for (const absent of ['team-edit', 'type="checkbox"', 'name="team"', '>Change<']) {
      expect(html, absent).not.toContain(absent);
    }
  });

  test('is changed in a sheet, with how many places it has', async () => {
    const { html } = await one();
    expect(html).toMatch(/<button[^>]*popovertarget="team-edit"/);
    expect(html).toMatch(/<input[^>]*name="places"[^>]*value="8"/);
  });
});

describe('the addresses of before', () => {
  const lead = async (
    page: Parameters<typeof open>[0],
    tail: string,
    params: Record<string, string> = {},
    season: string = SEASON,
  ) => {
    const [path = ''] = tail.split('?');
    const drawn = await open(page, `/admin/seasons/${season}${tail}`, {
      pattern: `/admin/seasons/[season]${path.replace(teamId(2), '[team]')}`,
      params: { season, ...params },
      seasons: [THIS_YEAR, LAST_YEAR],
    });
    return drawn.to;
  };

  test('lead on in one step, with what they asked for', async () => {
    expect(await lead(SeasonTeams, '/teams?lang=ro')).toBe('/teams?lang=ro');
    expect(await lead(SeasonTeams, '/teams?add=team')).toBe('/teams?add=team');
    expect(await lead(SeasonBoard, `/teams/board?person=${carmen.person}`)).toBe(
      `/teams?person=${carmen.person}`,
    );
    expect(await lead(SeasonTeam, `/teams/${teamId(2)}`, { team: teamId(2) })).toBe(
      `/teams/${teamId(2)}`,
    );
    expect(await lead(SeasonShirts, '/tshirts')).toBe('/teams?export=tshirts');
    expect(loadTeamsPage).not.toHaveBeenCalled();
  });

  test('of another season than the one that stands say which', async () => {
    expect(await lead(SeasonTeams, '/teams', {}, PLACES.seasonB)).toBe(
      `/teams?season=${PLACES.seasonB}`,
    );
  });
});
