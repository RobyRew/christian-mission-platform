// The opening of the teams on the page of the office (docs/slices/P1-24.md, section 4; the drawings 52-open-the-teams and
// 53-opened): the line at the title, the sheet with what is not ready and how many are told, what its posts do, the hour
// that is moved and taken back, who has not opened theirs and Remind, and that whoever only reads is offered none of it.
// The stores are stand-ins; the people come from support/teams-world.ts and every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { PLACES } from '@platform/core/access/harness';
import { type Locale, translator } from '@platform/i18n';
import { TeamError } from '@platform/season/teams/errors';
import {
  closeOpening,
  planOpening,
  readOpening,
  type TeamOpening,
} from '@platform/season/teams/opening';
import type * as OpeningModule from '@platform/season/teams/opening';
import type * as WhenOf from '@platform/season/teams/when';
import { momentIn } from '@platform/season/teams/when';

import type * as AfterOf from '../src/components/teams/after.ts';
import { loadAfter } from '../src/components/teams/after.ts';
import type * as LoadOf from '../src/components/teams/load.ts';
import {
  loadPlacesBefore,
  loadTeamPage,
  loadTeamsPage,
  loadTeamWork,
} from '../src/components/teams/load.ts';
import SeasonTeams from '../src/pages/admin/seasons/[season]/teams/index.astro';
import TeamPage from '../src/pages/teams/[team].astro';
import TeamsPage from '../src/pages/teams/index.astro';
import type * as PersonOf from '../src/portal/person.ts';
import type * as StaffOf from '../src/staff.ts';
import { DIRECTOR, personOf, shellLocals } from './support/shell-world.ts';
import {
  afterOf,
  applicationAt,
  boardOf,
  daysOf,
  memberAt,
  NOW,
  openingOf,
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
  loadPlacesBefore: vi.fn(),
  loadTeamPage: vi.fn(),
  loadTeamsPage: vi.fn(),
  loadTeamWork: vi.fn(),
}));
vi.mock('../src/components/teams/after.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof AfterOf>()),
  loadAfter: vi.fn(),
}));
vi.mock('@platform/season/teams/opening', async (importOriginal) => ({
  ...(await importOriginal<typeof OpeningModule>()),
  closeOpening: vi.fn(),
  planOpening: vi.fn(),
  readOpening: vi.fn(),
}));
vi.mock('@platform/season/teams/when', async (importOriginal) => ({
  ...(await importOriginal<typeof WhenOf>()),
  momentIn: vi.fn(),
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
const at = (iso: string): Date => new Date(iso);

const PLANNED: Partial<TeamOpening> = {
  way: 'hour',
  opensAt: at('2027-07-10T13:00:00Z'),
  countdown: true,
  closable: true,
  version: 5,
};
const OUT: Partial<TeamOpening> = {
  way: 'hour',
  opensAt: at('2027-05-05T13:00:00Z'),
  opened: 26,
  told: 38,
  teamsOut: 6,
  closable: false,
};

const words = (html: string): string =>
  html
    .replace(/<(script|style|template)[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#39;/g, '’')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
/** The element that opens with `opening`, up to the `</tag>` that closes it. */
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
const tag = (html: string, pattern: string): string =>
  new RegExp(`<[a-z]+[^>]*${pattern}[^>]*>`).exec(html)?.[0] ?? '';
const sheetOf = (html: string): string => part(html, 'dialog', 'id="teams-open"');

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
    params?: Record<string, string>;
    pattern?: string;
    form?: Record<string, string>;
    locale?: Locale;
  } = {},
): Promise<Drawn> {
  who.reads = personOf(DIRECTOR);
  const { params = {}, pattern = '/teams', form, locale = 'en' } = options;
  const locals = shellLocals(DIRECTOR);
  const body = form === undefined ? undefined : new URLSearchParams(form).toString();
  const url = new URL(path, ORIGIN);
  if (locale !== 'en') url.searchParams.set('lang', locale);
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(
      url,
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
const teams = (search = '') => open(TeamsPage, `/teams${search}`);
const post = (form: Record<string, string>) =>
  open(SeasonTeams, POSTS, {
    pattern: '/admin/seasons/[season]/teams',
    params: { season: SEASON },
    form,
  });
const given = (over: Partial<TeamOpening>, page: Partial<LoadOf.TeamsPage> = {}) => {
  const opening = openingOf(over);
  vi.mocked(loadTeamsPage).mockResolvedValue(teamsPageOf({ opening, ...page }));
  vi.mocked(readOpening).mockResolvedValue(opening);
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  given({});
  vi.mocked(loadPlacesBefore).mockResolvedValue([]);
  vi.mocked(loadAfter).mockResolvedValue(undefined);
  vi.mocked(loadTeamWork).mockResolvedValue({ tasks: undefined, cash: undefined });
  vi.mocked(planOpening).mockResolvedValue(5);
  vi.mocked(closeOpening).mockResolvedValue([]);
  vi.mocked(momentIn).mockImplementation((_client, _season, { day, hour }) =>
    Promise.resolve(day === '' || hour === '' ? null : at(`${day}T${hour}:00+03:00`)),
  );
});

describe('the title', () => {
  test('stands on the night while they are a secret, with one main button', async () => {
    const { html, text } = await teams();
    expect(text).toContain('Still a secret. Nobody has been told yet.');
    expect(html).toContain('data-sky="night"');
    const button = tag(html, 'popovertarget="teams-open"');
    expect(button).toContain('rw-btn--primary');
    expect(tag(html, 'popovertarget="team-new"')).not.toContain('rw-btn--primary');
    // The old button and its words are gone.
    expect(text).not.toMatch(/Publish|Tell \d+ people/);
  });

  test('stands on the morning once they are out, and offers no opening any more', async () => {
    given(OUT);
    const { html, text } = await teams();
    expect(text).toContain('26 of 38 have opened theirs, since Wednesday at 16:00');
    expect(html).toContain('data-sky="morning"');
    expect(html).not.toContain('teams-open');
  });

  test('has no opening for a season without people in teams, without a secret, or over', async () => {
    given({ people: 0 });
    expect((await teams('?opening=open')).html).not.toContain('teams-open');
    given({ participants: 'placed' });
    const placed = await teams('?opening=open');
    expect(placed.html).not.toContain('teams-open');
    expect(placed.text).toContain(t('teams.secret.none'));
    const board = boardOf();
    given({}, { board: { ...board, season: { ...board.season, state: 'archived' } } });
    const over = await teams('?opening=open');
    expect(over.html).not.toContain('teams-open');
    expect(over.html).not.toContain('data-sky');
  });

  test('of whoever reads them without managing them has the line and nothing to do', async () => {
    given({}, { manage: false });
    const secret = await teams('?opening=open');
    expect(secret.text).toContain('Still a secret.');
    expect(secret.html).not.toContain('teams-open');
    given(OUT, { manage: false });
    const { html, text } = await teams();
    expect(text).toContain('26 of 38 have opened theirs');
    expect(html).not.toContain('data-unopened');
    expect(html).not.toContain('id="tm-remind"');
  });

  test('a paper of one team begins with the secret, and says nothing of it once they are open', async () => {
    const board = boardOf();
    const [team] = board.teams;
    if (team === undefined) throw new Error('No team');
    const one = (opening: TeamOpening) => {
      const page = { board, team, opening, days: daysOf(), locations: [], manage: true };
      vi.mocked(loadTeamPage).mockResolvedValue(page);
      return open(TeamPage, `/teams/${team.id}`, {
        pattern: '/teams/[team]',
        params: { team: team.id },
      });
    };
    const secret = await one(openingOf(PLANNED));
    expect(part(secret.html, 'p', 'class="tm-paper"')).toContain(
      'A secret until 10 July at 16:00.',
    );
    expect((await one(openingOf(OUT))).html).not.toContain('class="tm-paper"');
  });
});

describe('the sheet', () => {
  test('has when, the countdown and who knows first, and no further choice', async () => {
    const { html } = await teams();
    const sheet = sheetOf(html);
    // The browser opens it; the button of the title is its own.
    expect(/<dialog[^>]*>/.exec(sheet)?.[0]).toMatch(/popover="auto"/);
    expect([...sheet.matchAll(/name="way" value="([^"]*)"/g)].map(([, way]) => way)).toEqual([
      'hour',
      'now',
    ]);
    expect(tag(sheet, 'name="day"')).toContain('value="2027-07-10"');
    expect(tag(sheet, 'name="hour"')).toContain('value="16:00"');
    expect(tag(sheet, 'name="countdown"')).toMatch(/role="switch".*\schecked/);
    expect(tag(sheet, 'name="leaders"')).not.toMatch(/\schecked/);
    expect(
      new Set([...sheet.matchAll(/<input[^>]*name="([^"]*)"/g)].map(([, name]) => name)),
    ).toEqual(
      new Set([
        ...['action', 'version', 'way', 'day', 'hour'],
        ...['countdown', 'leaders', 'leadersDay', 'leadersHour'],
      ]),
    );
    expect(words(sheet)).toContain('The training day is 10 July, from 10:00.');
  });

  test('says what is not ready, each with where it is put right, and that the first who opens knows a team', async () => {
    given({ leaderless: [teamId(5)], unreachable: [memberAt(1)] });
    const { html } = await teams();
    const sheet = sheetOf(html);
    const text = words(part(sheet, 'section', 'class="tm-before-open"'));
    expect(text).toContain('5 people have no team');
    expect(text).toContain('Moara Noua has no leader');
    expect(text).toContain('6 people would open a team that nobody leads.');
    expect(text).toContain('1 person has no verified email');
    expect(text).toContain('Only the app tells them: Iris Padurean.');
    expect(text).toContain(t('teams.open.first'));
    const carmen = someone(boardOf(), 'Carmen');
    expect(tag(sheet, 'data-unready="waiting"')).toContain(`person=${carmen.person}`);
    expect(tag(sheet, `data-unready="${teamId(5)}"`)).toContain(`/teams/${teamId(5)}`);
  });

  test('names nothing that is ready, and no team that nobody is in', async () => {
    const board = boardOf({ unassigned: [] });
    const [first, second, ...rest] = board.teams;
    if (first === undefined || second === undefined) throw new Error('Few teams');
    const empty = { ...first, members: [] };
    given({ leaderless: [first.id] }, { board: { ...board, teams: [empty, second, ...rest] } });
    const { html } = await teams();
    const before = part(sheetOf(html), 'section', 'class="tm-before-open"');
    expect(before).not.toContain('class="tm-unready"');
    expect(words(before)).toContain(t('teams.open.first'));
  });

  test('says how many are told and when, also where no script writes the day that is chosen', async () => {
    const { html } = await teams();
    const foot = tag(html, 'data-open-told');
    expect(foot).toContain('data-text="38 people are told on [day] at [time]."');
    const text = words(sheetOf(html));
    expect(text).toContain('38 people are told at that hour.');
    expect(text).toContain('38 people are told in thirty seconds.');
  });

  test('counts the leaders out of those told at the hour once they know first, or already', async () => {
    const lines = async (): Promise<[string, string][]> => {
      const sheet = sheetOf((await teams()).html);
      return [
        ...sheet.matchAll(/<span class="(tm-leaders-\w+)"[^>]*data-open-told[^>]*>([^<]*)</g),
      ].map(([, is = '', said = '']) => [is, said.trim()]);
    };
    // The sheet's own rules draw one of the two, as the switch stands.
    expect(await lines()).toEqual([
      ['tm-leaders-off', '38 people are told at that hour.'],
      ['tm-leaders-on', '27 people are told at that hour.'],
    ]);
    given({ ...PLANNED, leaders: 'before', leadersAt: at('2027-05-06T15:00:00Z') });
    expect(await lines()).toEqual([['tm-leaders-off', '27 people are told at that hour.']]);
    expect(words(sheetOf((await teams()).html))).toContain('27 people are told in thirty seconds.');
  });

  test('leaves what is not right to the server, also a day half typed under the other way', async () => {
    const sheet = sheetOf((await teams()).html);
    expect(tag(sheet, 'data-open-teams')).toMatch(/<form[^>]*\snovalidate/);
    expect(tag(sheet, 'data-open-teams')).toContain('data-year="2027"');
  });

  test('is drawn open by its address, with a cross that leads back', async () => {
    const { html } = await teams('?opening=open');
    const sheet = sheetOf(html);
    expect(/<dialog[^>]*>/.exec(sheet)?.[0]).toMatch(/\sopen/);
    expect(tag(sheet, 'class="tm-open-close"')).toMatch(/href="\/teams(\?[^"]*)?"/);
    expect(tag(sheet, 'class="tm-open-close"')).not.toContain('opening');
    // Shut by Enter where no script runs, it is drawn again by the button of the title.
    expect(tag(html, 'tm-open-open')).toContain('opening=open"');
  });

  test('begins its form with a button that sends nothing, for Enter in a field', async () => {
    const sheet = sheetOf((await teams()).html);
    expect(/<button\b[^>]*>/.exec(sheet.slice(sheet.indexOf('<form')))?.[0]).toMatch(
      /formmethod="dialog"/,
    );
  });
});

describe('a post of the sheet', () => {
  const FORM = { action: 'open', version: '4', way: 'hour', day: '2027-07-10', hour: '16:00' };

  test('sets the hour at once and leads back to the teams', async () => {
    const { to } = await post({ ...FORM, countdown: 'yes' });
    expect(vi.mocked(planOpening).mock.calls[0]?.[1]).toEqual({
      season: SEASON,
      way: 'hour',
      opensAt: at('2027-07-10T13:00:00Z'),
      countdown: true,
      leadersAt: null,
      version: 4,
    });
    expect(to).toBe('/teams?done=plan');
  });

  test('opens now, and then has Undo for the thirty seconds', async () => {
    expect((await post({ ...FORM, way: 'now' })).to).toBe('/teams?done=open');
    const until = new Date(NOW.getTime() + 28_000);
    given({ way: 'now', opensAt: until, undoUntil: until, closable: true, version: 5 });
    const { html, text } = await teams('?done=open');
    expect(text).toContain(t('teams.done.open'));
    expect(html).toMatch(/name="action" value="close"[^>]*>\s*<input[^>]*name="version" value="5"/);
    expect(text).toContain('Undo');
  });

  test('says "in thirty seconds" no longer than that when the page is loaded again', async () => {
    given({
      way: 'now',
      opensAt: at('2027-05-07T08:55:00Z'),
      teamsOut: 6,
      closable: true,
      version: 5,
    });
    const { text } = await teams('?done=open');
    expect(text).not.toContain(t('teams.done.open'));
    expect(text).toContain('0 of 38 have opened theirs, since today at 11:55');
    // A plan has no such end, and its word stays.
    given(PLANNED);
    expect((await teams('?done=plan')).text).toContain(t('teams.done.plan'));
  });

  test('that is refused draws the sheet again with what was typed and why, under its field', async () => {
    const { status, html, text } = await post({ ...FORM, day: '2027-05-01', leaders: 'yes' });
    expect(status).toBe(422);
    expect(planOpening).not.toHaveBeenCalled();
    const sheet = sheetOf(html);
    expect(/<dialog[^>]*>/.exec(sheet)?.[0]).toMatch(/\sopen/);
    expect(tag(sheet, 'name="day"')).toMatch(/value="2027-05-01"/);
    expect(tag(sheet, 'name="day"')).toMatch(/aria-invalid="true"/);
    expect(tag(sheet, 'name="leaders"')).toMatch(/\schecked/);
    expect(tag(sheet, 'name="leadersDay"')).not.toMatch(/aria-invalid/);
    expect(words(sheet)).toContain(t('teams.open.fault.hour'));
    // Said once, where it is put right.
    expect(text.split(t('teams.open.fault.hour'))).toHaveLength(2);
  });

  test('of a plan that a colleague changed opens nothing and says so', async () => {
    vi.mocked(planOpening).mockRejectedValue(new TeamError('stale'));
    const { status, html, text } = await post(FORM);
    expect(status).toBe(409);
    expect(text).toContain(t('teams.refused.stale').replace(/'/g, '’'));
    expect(/<dialog[^>]*>/.exec(sheetOf(html))?.[0]).toMatch(/popover="auto"/);
  });
});

describe('an hour that is set', () => {
  test('is moved and removed on the same sheet while nobody has opened theirs', async () => {
    given(PLANNED);
    const { html, text } = await teams();
    expect(text).toContain('A secret until 10 July at 16:00.');
    const button = tag(html, 'popovertarget="teams-open"');
    expect(button).not.toContain('rw-btn--primary');
    const sheet = sheetOf(html);
    expect(words(sheet)).toContain(t('teams.open.change'));
    expect(words(sheet)).toContain(t('teams.open.remove'));
    const remove = part(sheet, 'form', 'id="teams-open-remove"');
    expect(remove).toMatch(/name="action" value="close"/);
    expect(remove).toMatch(/name="version" value="5"/);
  });

  test('is removed by a post of the plan the page was drawn from alone', async () => {
    given(PLANNED);
    expect((await post({ action: 'close', version: '4' })).status).toBe(409);
    expect(closeOpening).not.toHaveBeenCalled();
    vi.mocked(readOpening)
      .mockResolvedValueOnce(openingOf(PLANNED))
      .mockResolvedValueOnce(openingOf({ version: 6 }));
    expect((await post({ action: 'close', version: '5' })).to).toBe('/teams?done=close');
    expect(closeOpening).toHaveBeenCalledWith(expect.anything(), { season: SEASON });
  });

  test('stays as it is when somebody opened theirs before it was removed', async () => {
    given({ ...OUT, closable: false, version: 5 });
    vi.mocked(closeOpening).mockRejectedValue(new TeamError('known'));
    const { status, html, text } = await post({ action: 'close', version: '5' });
    expect(status).toBe(409);
    expect(text).toContain(t('teams.refused.known').replace(/'/g, '’'));
    expect(html).not.toMatch(/value="(close|open)"/);
  });

  test('leaves the leaders their own once it has come, and asks for it no more', async () => {
    given({ ...PLANNED, leadersAt: at('2027-05-06T15:00:00Z') });
    const sheet = sheetOf((await teams()).html);
    expect(sheet).not.toContain('name="leaders"');
    expect(words(sheet)).toContain('They found out on 6 May at 18:00.');
  });
});

describe('once they are open', () => {
  const board = boardOf({ unassigned: [] });

  test('whoever has not opened theirs stands beside the teams with the button that calls them', async () => {
    given(OUT, { board });
    vi.mocked(loadAfter).mockResolvedValue(afterOf(board, 26));
    const { html, text } = await teams();
    expect(html.match(/data-unopened=/g)).toHaveLength(12);
    const list = part(html, 'section', 'aria-labelledby="tm-unopened"');
    expect(words(list)).toMatch(/Not opened yet 12 .*Lucian Ferrero Moara Noua/);
    expect(list).toMatch(/href="tel:\+40700001000"/);
    // The first seven are in sight and the others behind one line.
    expect(part(list, 'details', '').match(/data-unopened=/g)).toHaveLength(5);
    expect(words(list)).toContain('Opens by itself on 3 August.');
    expect(text).toContain('7 of 7 have opened it');
    expect(text).toContain('0 of 6 have opened it');
  });

  test('Remind posts those it reaches to the reminder there is, which leads back here', async () => {
    given(OUT, { board });
    vi.mocked(loadAfter).mockResolvedValue(afterOf(board, 26, 9));
    const { html, text } = await teams();
    expect(text).toContain('Remind 9');
    expect(tag(html, 'form="tm-remind"')).toContain('rw-btn--primary');
    const form = part(html, 'form', 'id="tm-remind"');
    expect(form).toMatch(/action="\/admin\/applications\/remind/);
    expect(form).toMatch(/name="from" value="\/teams/);
    expect(form.match(/name="item"/g)).toHaveLength(9);
    expect(form).toContain(`value="${applicationAt(27)}"`);
    // Nobody to remind, no button.
    vi.mocked(loadAfter).mockResolvedValue(afterOf(board, 26));
    expect((await teams()).html).not.toContain('tm-remind');
  });

  test('the page says how many reminders left when the answer led back to it', async () => {
    given(OUT, { board });
    expect((await teams('?done=remind&count=9')).text).toContain('9 reminders are on their way');
  });
});
