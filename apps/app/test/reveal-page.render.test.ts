/**
 * The page of the team in each of its states (src/pages/team/index.astro; docs/slices/P1-24.md, section 3), and the
 * address it had, where the press that opens a team is posted (src/pages/portal/team.astro; docs/slices/P1-23.md, 4). What the
 * person may read stands in place of the database: the rules of what is read are those of reveal.integration.test.ts.
 *
 * Before the press nothing of a team is on the page, wherever one looks: not its name, its village, its people, its ids
 * or its colour. The press is one post with the season alone. Every name is invented.
 */
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { type Locale, LOCALES, translator } from '@platform/i18n';
import { openOwnTeam } from '@platform/season/teams/opening';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { applicantRequest } from '../src/applicant.ts';
import { loadTeamDoor, type TeamPage } from '../src/components/reveal/load.ts';
import { unitText } from '../src/components/reveal/words.ts';
import type { AppServices } from '../src/middleware.ts';
import Before from '../src/pages/portal/team.astro';
import Page from '../src/pages/team/index.astro';
import type { AppSettings } from '../src/settings.ts';
import {
  door,
  MEETING,
  NOW,
  ROSTER,
  SEASON_ID,
  team,
  TEAM_ID,
  teamPage,
} from './reveal-seasons.ts';

vi.mock('../src/applicant.ts', async (original) => ({
  ...(await original<object>()),
  applicantRequest: vi.fn(),
  asOwn: vi.fn((_pool: unknown, _person: unknown, work: (client: unknown) => unknown) => work({})),
}));
vi.mock('../src/components/reveal/load.ts', async (original) => ({
  ...(await original<object>()),
  loadTeamDoor: vi.fn(),
}));
vi.mock('@platform/season/teams/opening', async (original) => ({
  ...(await original<object>()),
  openOwnTeam: vi.fn(),
}));

const persona = PERSONAS.find((each) => each.name === 'missionary of season A');
if (persona === undefined) throw new Error('The persona is not in the harness');
const ROLES = actorOf(persona);
vi.mock('../src/portal/actor.ts', () => ({ portalActor: () => Promise.resolve(ROLES) }));
vi.mock('../src/portal/person.ts', async (original) => ({
  ...(await original<object>()),
  portalPerson: () =>
    Promise.resolve({
      name: { given: 'Sara', family: 'Meadowe' },
      roles: ROLES,
      team: true,
      leads: [],
      teams: [],
    }),
}));

const ADDRESS = 'https://app.example.org/team';
/** The address the page had, which takes the press. */
const POSTED = 'https://app.example.org/portal/team';
const HOUR = 3_600_000;
/** What the page of the open team says of it, and the ids of its people, which no page of theirs says. */
const SECRETS = [
  'Trei',
  TEAM_ID,
  'Example County',
  'data-team=',
  ...ROSTER.filter((entry) => !entry.own).flatMap((entry) => [
    entry.givenName,
    entry.familyName,
    entry.phone ?? entry.givenName,
    entry.email ?? entry.givenName,
  ]),
];
const IDS = ROSTER.map((entry) => entry.person);

interface Drawn {
  status: number;
  headers: Headers;
  html: string;
  seeOther: string | undefined;
}

async function draw(
  page: TeamPage,
  {
    query = '',
    locale = 'en',
    post,
    old = post !== undefined,
  }: { query?: string; locale?: Locale; post?: URLSearchParams; old?: boolean } = {},
): Promise<Drawn> {
  vi.mocked(applicantRequest).mockResolvedValue({
    session: {} as never,
    person: 'be000000-0000-4000-8000-0000000000ff',
    email: undefined,
    locale,
    t: translator(locale),
  });
  vi.mocked(loadTeamDoor).mockResolvedValue(page);
  const container = await AstroContainer.create();
  const locals = {
    settings: { webOrigin: 'https://example.org', organisation: 'Example' } as AppSettings,
    requestId: 'req-example',
    access: {
      session: {
        sub: 'user-example',
        signedInAt: 0,
        handle: 'sara',
        verifiedEmail: undefined,
        authenticatedAt: 0,
        acr: undefined,
        amr: [],
      },
      person: 'be000000-0000-4000-8000-0000000000ff',
      actor: undefined,
      decision: undefined,
    },
    services: () => ({ pool: {} }) as unknown as AppServices,
  } as unknown as App.Locals;
  const answer = await container.renderToResponse(old ? Before : Page, {
    request: new Request(`${old ? POSTED : ADDRESS}${query}`, {
      ...(post === undefined
        ? {}
        : {
            method: 'POST',
            body: post,
            headers: { 'content-length': String(Buffer.byteLength(String(post))) },
          }),
    }),
    locals,
    partial: false,
  });
  return {
    status: answer.status,
    headers: answer.headers,
    html: await answer.text(),
    seeOther: locals.seeOther,
  };
}

const textOf = (html: string): string =>
  html
    .replace(/<(script|style|template)\b[^>]*>[^]*?<\/\1>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

/** Everything an answer says, where somebody may look: the page as it is, and its headers. */
const allOf = ({ html, headers }: Drawn): string => `${JSON.stringify([...headers])}\n${html}`;

const CLOSED = teamPage(door({ opensAt: new Date(NOW.getTime() + 19 * HOUR + 1) }));
const READY = teamPage(door({ state: 'ready' }));
const NONE = teamPage(door({ state: 'none' }));
const OPEN = teamPage(door({ state: 'open' }), { meeting: MEETING });

beforeEach(() => {
  vi.mocked(openOwnTeam).mockReset();
  vi.mocked(loadTeamDoor).mockClear();
});

describe('before the press', () => {
  test.each([
    ['closed', CLOSED],
    ['closed without an hour', teamPage(door())],
    ['ready', READY],
    ['none', NONE],
  ])('%s: nothing of a team is in the answer', async (_, page) => {
    for (const query of ['', '?see=sunrise', '?early=1', '?see=sunrise&lang=ro']) {
      const drawn = await draw(page, { query });
      expect(drawn.status).toBe(200);
      const all = allOf(drawn);
      for (const secret of [...SECRETS, ...IDS]) {
        expect(all, `${query} ${secret}`).not.toContain(secret);
      }
      // The village and its flags are drawn in the morning alone.
      expect(all).not.toMatch(/rv-item|rv-flags|rv-behind/);
    }
  });

  test('the control: the same words are on the page of the open team', async () => {
    const all = allOf(await draw(OPEN));
    for (const secret of SECRETS) expect(all).toContain(secret);
  });

  test('closed: the time that is left is the server’s text, with what its script counts from', async () => {
    for (const locale of LOCALES) {
      const t = translator(locale);
      const { html } = await draw(CLOSED, { locale });
      expect(textOf(html)).toMatch(new RegExp(`19\\s+${unitText(locale, 'hour', 19)}`));
      expect(html).toContain(`data-now="${String(NOW.getTime())}"`);
      expect(textOf(html)).toContain(t('reveal.secret'));
    }
  });

  test('closed without an hour: no number, and that we will write', async () => {
    const { html } = await draw(teamPage(door()));
    expect(html).not.toContain('data-rv-clock');
    expect(textOf(html)).toContain(translator('en')('reveal.opens.unsaid'));
  });

  test('none: that we are still choosing, and the way to the office', async () => {
    const t = translator('en');
    const { html } = await draw(NONE);
    expect(textOf(html)).toContain(t('reveal.choosing'));
    expect(textOf(html)).toContain(t('reveal.choosing.text'));
    expect(html).toMatch(/href="https:\/\/example\.org\/about[^"]*#write"/);
  });

  test('ready: a form with the season and nothing more, which needs no script', async () => {
    const { html } = await draw(READY);
    const forms = [...html.matchAll(/<form\b[^>]*data-rv-form[^>]*>([^]*?)<\/form>/g)];
    expect(forms).toHaveLength(1);
    expect(forms[0]?.[0]).toMatch(/method="post"/);
    expect(forms[0]?.[0]).toContain('action="/portal/team"');
    const fields = [...(forms[0]?.[1] ?? '').matchAll(/<input\b[^>]*>/g)].map(([field]) => field);
    expect(fields).toHaveLength(1);
    expect(fields[0]).toContain('name="season"');
    expect(fields[0]).toContain(`value="${SEASON_ID}"`);
    // The control of the sun is there for a script, and out of the way without one.
    expect(html).toMatch(/data-rv-reach[^>]*hidden|hidden[^>]*data-rv-reach/);
    expect(textOf(html)).toContain('It is time, Sara');
  });
});

describe('the press', () => {
  const press = (query = '') =>
    draw(READY, { query, post: new URLSearchParams({ season: SEASON_ID }) });

  test('opens the team of the season it names, and leads to the morning without drawing anything', async () => {
    vi.mocked(openOwnTeam).mockResolvedValue(true);
    const drawn = await press('?season=example-summer&lang=ro');
    expect(vi.mocked(openOwnTeam).mock.calls.map(([, season]) => season)).toEqual([SEASON_ID]);
    expect(loadTeamDoor).not.toHaveBeenCalled();
    const to = new URL(drawn.seeOther ?? '', ADDRESS);
    expect(to.pathname).toBe('/team');
    expect(Object.fromEntries(to.searchParams)).toEqual({
      season: 'example-summer',
      lang: 'ro',
      see: 'sunrise',
    });
    expect(textOf(drawn.html).trim()).toBe('');
  });

  test('too early, without a team or for another season: one answer, which says "Not yet"', async () => {
    vi.mocked(openOwnTeam).mockResolvedValue(false);
    const drawn = await press();
    expect(drawn.seeOther).toBe('/team?early=1');
    expect(textOf((await draw(CLOSED, { query: '?early=1' })).html)).toContain(
      translator('en')('reveal.notYet'),
    );
  });

  test('a database that does not answer is said in words, with nothing of a team', async () => {
    vi.mocked(openOwnTeam).mockRejectedValue(new Error('Example'));
    const drawn = await press();
    expect(drawn.status).toBeGreaterThanOrEqual(500);
    expect(drawn.seeOther).toBeUndefined();
    const all = allOf(drawn);
    for (const secret of SECRETS) expect(all).not.toContain(secret);
  });
});

describe('the address before', () => {
  test('leads on in one step with what it asked for, and reads nothing', async () => {
    for (const [query, to] of [
      ['', '/team'],
      ['?early=1', '/team?early=1'],
      [
        '?see=sunrise&season=example-summer&lang=ro',
        '/team?season=example-summer&see=sunrise&lang=ro',
      ],
    ] as const) {
      const drawn = await draw(OPEN, { query, old: true });
      expect(drawn.seeOther).toBe(to);
      const all = allOf(drawn);
      for (const secret of SECRETS) expect(all).not.toContain(secret);
    }
    expect(loadTeamDoor).not.toHaveBeenCalled();
    expect(openOwnTeam).not.toHaveBeenCalled();
  });
});

describe('once it is open', () => {
  test('the morning: the village, the days, whom one goes with, and the way to the page', async () => {
    const { html } = await draw(OPEN, { query: '?see=sunrise' });
    const text = textOf(html);
    expect(text).toContain('Trei Fântâni');
    expect(text).toContain('Your village, from 2 to 13 August.');
    expect(text).toContain('You go with Iris Pădure, who leads, and 6 more.');
    expect(html).toMatch(/href="\/team"/);
    // What the page of the team has beside it is not read for the morning.
    expect(vi.mocked(loadTeamDoor).mock.lastCall?.[3]).toEqual({ more: false });
  });

  test('the page: the village as its heading, whom to call, the others, and the next meeting', async () => {
    const { html } = await draw(OPEN);
    expect(/<h1[^>]*>\s*([^<]*?)\s*</.exec(html)?.[1]).toBe('Trei Fântâni');
    // The title of the tab, which the browser's history keeps on a shared phone, names no village.
    expect(/<title>([^<]*)</.exec(html)?.[1]).not.toContain('Trei');
    expect(html).toContain('href="tel:+40700000000"');
    expect(html).toContain('aria-label="Call Iris Pădure, +40700000000"');
    expect(textOf(html)).toContain('Your first meeting');
    expect(textOf(html)).toContain('Tuesday, 19:00, online');
    // The morning again, asked of nobody: it is kept in a template, and the link leads to it without a script.
    expect(html).toContain('data-rv-morning');
    expect(html).toContain('href="/team?see=sunrise"');
  });

  test('the morning again: it stands in a template, and the script that plays it stands outside of it', async () => {
    const { html } = await draw(OPEN);
    expect(html).toContain('<template data-rv-morning');
    const run = html.replace(/<template\b[\s\S]*?<\/template>/g, '');
    expect(run).toMatch(/<script\b[^>]*reveal\/Open\.astro/);
  });

  test('the village hangs from the page under it, after the name, which may take several lines', async () => {
    const { html } = await draw(OPEN);
    const at = [
      'class="rv-line-of"',
      'class="rv-scene"',
      'class="rv rv--day rv--hero"',
      'class="rv-paper"',
    ].map((part) => html.indexOf(part));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((one, other) => one - other));
  });

  test('whoever knows first reads that it is a secret, how many go, and no way to the others', async () => {
    const early = team({
      secret: true,
      function: 'leader',
      numbers: { people: 8, ages: { '19': 5 }, languages: { ro: 7 }, shirts: { l: 1, m: 4 } },
      roster: ROSTER.slice(0, 2).map((entry, index) => ({ ...entry, own: index === 0 })),
    });
    const t = translator('en');
    const { html } = await draw(teamPage(door({ state: 'open' }), { teams: [early] }));
    const text = textOf(html);
    expect(text).toContain(t('reveal.early'));
    expect(text).toContain(t('reveal.ask'));
    expect(text).toMatch(/T-shirts\s+M\s+4\s+L\s+1/);
    expect(html).not.toContain('/team/tasks');
    // The control: the tasks of a team that is out.
    expect((await draw(OPEN)).html).toContain('/team/tasks');
  });
});
