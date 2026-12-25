// The one frame of the app as somebody who goes has it (src/layouts/One.astro; docs/slices/P1-23.md, section 3), drawn
// at the address of every page of their own. The reads of the actor and of who the person is are stand-ins that give a
// persona of the access harness; portal-places.test.ts holds the rules of the places themselves, and
// panel-frame.render.test.ts the frame of the office. Every id and name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { readActor } from '@platform/db/actor';
import { translator } from '@platform/i18n';

import Portal from '../src/layouts/Portal.astro';
import type { AppServices } from '../src/middleware.ts';
import { backOf, type NavContext, pathOf } from '../src/panel/nav.ts';
import { ownPages, PORTAL_PAGES } from '../src/portal/nav.ts';
import { ledTeams, portalPerson, type PortalPerson } from '../src/portal/person.ts';
import type { AppSettings } from '../src/settings.ts';
import { LAST_YEAR, NEXT_YEAR, THIS_YEAR } from './support/shell-world.ts';

vi.mock('@platform/db/actor', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readActor: vi.fn() };
});

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, portalPerson: vi.fn() };
});

function persona(name: string): Actor {
  const found = PERSONAS.find((each) => each.name === name);
  const actor = found === undefined ? undefined : actorOf(found);
  if (actor === undefined) throw new Error(`No persona ${name}`);
  return actor;
}

/** A Team Leader, who is a missionary of the season as every leader is, in a session without a second factor. */
const LEADER: Actor = {
  ...persona('team leader of team A'),
  secondFactor: false,
  assignments: [
    ...persona('team leader of team A').assignments,
    ...persona('missionary of season A').assignments,
  ],
};

const MISSIONARY = persona('missionary of season A');
const APPLICANT = persona('applicant of season A');

/** The reads of the layout answer for `actor`, in a session with the second step or without it. */
function reads(actor: Actor, secondFactor = false): void {
  vi.mocked(readActor).mockResolvedValue({ ...actor, secondFactor });
  const roles = { ...actor, secondFactor: true };
  vi.mocked(portalPerson).mockResolvedValue({
    name: { given: 'Nadia', family: 'Example' },
    roles,
    team: actor !== APPLICANT,
    leads: ledTeams(roles, [PLACES.teamA]),
  } satisfies PortalPerson);
}

// The layout reads the actor itself when a page gives it none (src/portal/actor.ts): fourteen pages gave none, and
// the tab bar went from five tabs to three from one page to the next.
describe('the app draws one menu for one person, whatever the page', () => {
  /** A pool that knows `seasons` and nothing else: what is not read, in the notices and in the chat, is then none. */
  const poolWith = (seasons: readonly object[]) => {
    const client = {
      query: (statement: string | { text: string }) => {
        const text = typeof statement === 'string' ? statement : statement.text;
        const rows = /from season\s+order by featured/.test(text) ? seasons : [];
        return Promise.resolve({ rows, rowCount: rows.length });
      },
      release: () => undefined,
    };
    return { connect: () => Promise.resolve(client), query: client.query };
  };
  let pool = poolWith([THIS_YEAR, NEXT_YEAR, LAST_YEAR]);
  beforeEach(() => {
    pool = poolWith([THIS_YEAR, NEXT_YEAR, LAST_YEAR]);
  });

  const ID = '5ca1e0ff-0000-4000-8000-000000000009';

  /** The page at `path` in the frame, given no actor, as the pages of the account give none. */
  async function draw(path: string, props: Record<string, unknown> = {}): Promise<string> {
    const container = await AstroContainer.create();
    const answer = await container.renderToResponse(Portal, {
      request: new Request(new URL(path, 'https://app.example.org')),
      locals: {
        settings: {
          webOrigin: 'https://example.org',
          organisation: 'Lantern Fellowship',
        } as AppSettings,
        requestId: 'example-request-id',
        access: {
          session: {
            sub: 'user-example',
            signedInAt: 1_800_000_000_000,
            handle: 'example-handle',
            verifiedEmail: undefined,
          },
          person: LEADER.person,
          actor: undefined,
          decision: undefined,
        },
        services: () => ({ pool }) as unknown as AppServices,
      },
      props: { title: 'Example page', locale: 'en', ...props },
      slots: { default: '<p>Example</p>' },
      partial: false,
    });
    return answer.text();
  }

  function linksOf(markup: string, start: string): string[] {
    const from = markup.indexOf(start);
    const nav = markup.slice(from, markup.indexOf('</nav>', from));
    return [...nav.matchAll(/href="([^"]*)"/g)].map(([, href]) => href ?? '');
  }
  const tabsOf = (markup: string) => linksOf(markup, '<nav class="pn-tabbar');
  const sideOf = (markup: string) => linksOf(markup, '<nav class="pn-nav"');

  const MESSAGES = '/notifications';
  const BAR_OF_A_LEADER = ['/', '/portal/team', '/portal/money', '/portal/resources', MESSAGES];
  const SIDE_OF_A_LEADER = [
    '/',
    MESSAGES,
    '/trip',
    '/portal/team',
    '/portal/money',
    '/portal/resources',
  ];

  test('a leader is drawn the same places on every page, My trip in the side bar alone', async () => {
    reads(LEADER);
    for (const pattern of Object.keys(PORTAL_PAGES)) {
      const names = [...pattern.matchAll(/\[(\w+)\]/g)].map(([, name]) => name ?? '');
      const path = pathOf(pattern, Object.fromEntries(names.map((name) => [name, ID])));
      const page = await draw(path ?? '');
      expect(tabsOf(page), pattern).toEqual(BAR_OF_A_LEADER);
      expect(sideOf(page), pattern).toEqual(SIDE_OF_A_LEADER);
    }
  });

  test('a missionary has My trip in the bar, and neither a page called More nor Menu', async () => {
    reads(MISSIONARY);
    const home = await draw('/home');
    expect(tabsOf(home)).toEqual(['/', '/trip', '/portal/team', '/portal/resources', MESSAGES]);
    expect(home).not.toContain('href="/more');
    expect(home).not.toContain('popovertarget="sh-menu"');
  });

  test('the season’s card names the season of whoever goes, without a menu while they have one', async () => {
    reads(MISSIONARY);
    const home = await draw('/home');
    expect(home).toMatch(/<p class="sh-pick">[\s\S]*?Example Camps 2027/);
    expect(home).not.toContain('id="sh-seasons"');
    expect(home).not.toContain('New season');
    expect(home).not.toContain('Example Camps 2028');
    // With a second season of theirs the name opens the menu, and each leads to the trip of that season.
    const LATER = { ...NEXT_YEAR, state: 'announced' };
    pool = poolWith([THIS_YEAR, LATER, LAST_YEAR]);
    reads({
      ...MISSIONARY,
      assignments: MISSIONARY.assignments.flatMap((each) => [
        each,
        { ...each, scope: { type: 'season' as const, id: LATER.id } },
      ]),
    });
    const two = await draw('/home');
    expect(two).toMatch(/<button class="sh-pick"[^>]*popovertarget="sh-seasons"/);
    expect(linksOf(two, '<nav class="sh-pop sh-pop--seasons"')).toEqual([
      '/trip/example-2027',
      '/trip/example-2028',
    ]);
  });

  test('somebody who applied and waits has no menu at all, and keeps their picture', async () => {
    reads(APPLICANT);
    const page = await draw('/trip');
    expect(page).not.toContain('pn-tabbar');
    expect(page).not.toContain('class="pn-nav"');
    expect(page).not.toContain('popovertarget');
    expect(page).toMatch(/<a class="sh-me sh-me--small" href="\/me"/);
    expect(page).toMatch(/<body class="[^"]*pt--one/);
    // The control: whoever goes has both bars.
    reads(MISSIONARY);
    const other = await draw('/trip');
    expect(other).toContain('pn-tabbar');
    expect(other).not.toMatch(/<body class="[^"]*pt--one/);
  });

  test('a read that fails draws what a session alone opens', async () => {
    vi.mocked(readActor).mockRejectedValue(new Error('example'));
    vi.mocked(portalPerson).mockResolvedValue(undefined);
    expect(tabsOf(await draw('/calendar'))).toEqual(['/', '/trip', '/portal/team', MESSAGES]);
  });

  test('between two seasons the card says so, with the next date, and under it stand their own years', async () => {
    const CAME = persona('alumni of season B');
    reads(CAME);
    const NEXT = { ...NEXT_YEAR, state: 'announced' };
    pool = poolWith([NEXT, LAST_YEAR]);
    const announced = await draw('/home');
    expect(announced).toMatch(/<strong>No season now<\/strong>\s*<small>[^<]*7 Feb/);
    expect(announced).not.toContain('Come again');
    expect(announced).toMatch(/class="sh-years"[\s\S]*?href="\/trip\/example-2026"/);
    // Today and Messages are the places left; a phone has the card on Today, since its bar has no Menu to hold it.
    expect(sideOf(announced).filter((href) => !href.startsWith('/trip/'))).toEqual(['/', MESSAGES]);
    expect(announced).toContain('sh-season--phone');
    expect(await draw('/me')).not.toContain('sh-season--phone');
    // While the next season takes applications the way to come again stands in the card.
    pool = poolWith([{ ...NEXT, state: 'registration_open' }, LAST_YEAR]);
    expect(await draw('/home')).toMatch(/href="\/apply\/example-2028"[^>]*>\s*Come again/);
    // Without a next season no date is said.
    pool = poolWith([LAST_YEAR]);
    expect(await draw('/home')).toMatch(/<strong>No season now<\/strong>\s*<\/p>/);
  });

  test('the Receipt button stands at the end of the bar of whoever may enter expenses', async () => {
    const receipt = `class="pt-receipt" href="/portal/money/${PLACES.teamA}/new"`;
    reads(LEADER, true);
    const page = await draw('/portal/team');
    expect(page).toContain(receipt);
    expect(page.indexOf(receipt)).toBeGreaterThan(page.indexOf('pn-tabbar'));
    // A session without the second step may enter none, and neither may a missionary.
    reads(LEADER);
    expect(await draw('/portal/team')).not.toContain('pt-receipt');
    reads(MISSIONARY, true);
    expect(await draw('/portal/team')).not.toContain('pt-receipt');
  });

  test('the person stands at the foot of the menu and opens their own settings, not a menu of things', async () => {
    reads(LEADER, true);
    const leader = await draw('/home');
    const me = /<a class="sh-me" href="([^"]*)"[\s\S]*?<\/a>/.exec(leader);
    expect(me?.[1]).toBe('/me');
    expect(me?.[0]).toContain('Nadia Example');
    expect(me?.[0]).toMatch(/aria-hidden="true">\s*NE\s*</);
    // On a phone the picture alone stands at the upper end of the page.
    expect(leader).toMatch(/<a class="sh-me sh-me--small" href="\/me"/);
    expect(leader).not.toContain('sign-out');
    expect(leader).not.toContain('app-language');
    // On their own settings the link says that it is the page drawn, and so it does on the pages that have a step of
    // their own under them.
    for (const path of ['/me', '/account/second-factor', '/account/data', '/portal/sync']) {
      expect(await draw(path), path).toMatch(/<a class="sh-me" href="\/me" aria-current="page"/);
    }
  });

  test('nobody is led to another part of the app: whoever works in the office has its menu on their own pages', async () => {
    reads(LEADER, true);
    expect(await draw('/home')).not.toMatch(/href="\/admin/);
    reads(persona('director'), true);
    const director = await draw('/me');
    expect(sideOf(director)).toContain('/admin/applications?season=' + PLACES.seasonA);
    // Before the second step they have their own.
    reads(persona('director'));
    expect(sideOf(await draw('/me')).join(' ')).not.toContain('/admin');
  });

  test('the kept copy of "My tasks" has no link back, which would lead to itself', async () => {
    reads(LEADER);
    expect(await draw('/portal/tasks/offline', { offline: true })).not.toContain('class="pn-back"');
    // The control: the page it stands in for has one.
    expect(await draw('/portal/tasks')).toContain('class="pn-back"');
  });

  test('a step of a page leads back to the page it was opened from', async () => {
    reads(LEADER);
    const wayBack = (markup: string) =>
      /<a class="pn-back" href="([^"]*)" title="([^"]*)"/.exec(markup)?.slice(1);
    const back = { label: 'Example step', href: '/me#data' };
    expect(wayBack(await draw('/account/data', { back }))).toEqual([back.href, back.label]);
    // The control: the page itself leads to the one above it.
    expect(wayBack(await draw('/account/data'))?.[0]).toBe('/me');
  });

  test('a record has its own name in the way back', () => {
    const roles = { ...LEADER, secondFactor: true };
    const context: NavContext = {
      actor: { ...LEADER, assignments: [] },
      own: ownPages({ name: undefined, roles, team: true, leads: [PLACES.teamA] }, true),
      place: { pattern: '/portal/money/[team]/new', params: { team: PLACES.teamA } },
      t: translator('en'),
      url: new URL('https://app.example.org/'),
    };
    const named = { '/portal/money/[team]': 'Example Team' };
    expect(backOf(context, named, undefined)).toEqual({
      label: 'Example Team',
      href: `/portal/money/${PLACES.teamA}`,
    });
    // The control: without the name the manifest's stands there.
    expect(backOf(context, {}, undefined)?.label).toBe('Team money');
  });

  test('the frame of a page a device keeps names nobody, and dims the places that need a connection', async () => {
    reads(LEADER);
    const kept = await draw(`/portal/resources/${ID}/offline`, { offline: true });
    expect(kept).not.toContain('example-handle');
    expect(kept).not.toContain('Nadia');
    expect(kept).not.toContain('class="sh-me');
    expect(kept).not.toContain('Example Camps');
    expect(tabsOf(kept)).toEqual(BAR_OF_A_LEADER);
    const dimmed = [...kept.matchAll(/class="pn-tab sh-dimmed" href="([^"]*)"/g)].map(
      ([, to]) => to,
    );
    expect(dimmed).toEqual(BAR_OF_A_LEADER.filter((href) => href !== '/portal/resources'));
    // The control: the same page in the ordinary frame has the name and the season, and dims nothing.
    const page = await draw(`/portal/resources/${ID}`);
    expect(page).toContain('Nadia Example');
    expect(page).toContain('Example Camps 2027');
    expect(page).not.toContain('sh-dimmed');
  });
});
