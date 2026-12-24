// The portal's frame (src/layouts/Portal.astro; docs/slices/P1-22.md, sections 2 and 3.1), drawn at the address of
// every page of the manifest. The reads of the actor and of who the person is are stand-ins that give a persona of the
// access harness; portal-places.test.ts holds the rules of the places themselves. Every id and name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { readActor } from '@platform/db/actor';
import { translator } from '@platform/i18n';

import Portal from '../src/layouts/Portal.astro';
import type { AppServices } from '../src/middleware.ts';
import { pathOf } from '../src/panel/nav.ts';
import {
  PORTAL_PAGES,
  portalBackOf,
  type PortalNavContext,
  portalTrailOf,
} from '../src/portal/nav.ts';
import { ledTeams, portalPerson, type PortalPerson } from '../src/portal/person.ts';
import type { AppSettings } from '../src/settings.ts';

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
describe('the portal draws one navigation for one person, whatever the page', () => {
  /** A pool whose statements answer no row: the counts of the bell and of the chat are then none. */
  const pool = (() => {
    const client = {
      query: () => Promise.resolve({ rows: [], rowCount: 0 }),
      release: () => undefined,
    };
    return { connect: () => Promise.resolve(client), query: client.query };
  })();

  const ID = '5ca1e0ff-0000-4000-8000-000000000009';

  /** The page at `path` in the portal's frame, given no actor, as the pages of the account give none. */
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

  const PLACES_OF_A_LEADER = ['/home', '/portal/team', '/portal/money', '/portal/resources'];

  test('a leader is drawn the same places on every page, My trip last in the side bar', async () => {
    reads(LEADER);
    for (const pattern of Object.keys(PORTAL_PAGES)) {
      const names = [...pattern.matchAll(/\[(\w+)\]/g)].map(([, name]) => name ?? '');
      const path = pathOf(pattern, Object.fromEntries(names.map((name) => [name, ID])));
      const page = await draw(path ?? '');
      expect(tabsOf(page), pattern).toEqual(PLACES_OF_A_LEADER);
      expect(sideOf(page), pattern).toEqual([...PLACES_OF_A_LEADER, '/trip']);
    }
  });

  test('a missionary has My trip in the bar, and no page called More', async () => {
    reads(MISSIONARY);
    const home = await draw('/home');
    expect(tabsOf(home)).toEqual(['/home', '/trip', '/portal/team', '/portal/resources']);
    expect(home).not.toContain('href="/more');
  });

  test('somebody who applied and waits has no bar and no side bar, and keeps the bell and the picture', async () => {
    reads(APPLICANT);
    const page = await draw('/trip');
    expect(page).not.toContain('pn-tabbar');
    expect(page).not.toContain('class="pn-nav"');
    expect(page).toContain('nb-bell');
    expect(page).toContain('class="pt-me"');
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
    expect(tabsOf(await draw('/calendar'))).toEqual(['/home', '/trip', '/portal/team']);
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

  test('the picture opens the account, the language and the sign-out, and the panel for staff alone', async () => {
    reads(LEADER, true);
    const menuOf = (markup: string) => {
      const from = markup.indexOf('<details class="pt-me"');
      return markup.slice(from, markup.indexOf('</details>', from));
    };
    const leader = menuOf(await draw('/home'));
    expect(leader).toContain('Nadia Example');
    expect(leader).toMatch(/aria-hidden="true">\s*NE\s*</);
    expect(leader).toContain('href="/account"');
    expect(leader).toMatch(/href="\/account#[\w-]+"/);
    expect(leader).toMatch(/<form class="pt-menu-out" method="post" action="[^"]*sign-out"/);
    // docs/slices/P1-22.md, repair 44: a leader's work is in the portal.
    expect(leader).not.toContain('href="/admin"');
    reads(persona('director'), true);
    expect(menuOf(await draw('/home'))).toContain('href="/admin"');
  });

  test('an account without a person chooses the page’s language in the menu, since it has none to save', async () => {
    reads(APPLICANT);
    vi.mocked(portalPerson).mockResolvedValue({
      name: undefined,
      roles: undefined,
      team: false,
      leads: [],
    });
    const nobody = await draw('/home');
    expect(nobody).toContain('app-language-menu--menu');
    expect(nobody).toContain('href="?lang=ro"');
    expect(nobody).not.toMatch(/href="\/account#/);
    // The control: a person's language is the one of their account.
    reads(APPLICANT);
    const person = await draw('/home');
    expect(person).not.toContain('app-language-menu--menu');
    expect(person).toMatch(/href="\/account#/);
  });

  test('the kept copy of "My tasks" has no link back, which would lead to itself', async () => {
    reads(LEADER);
    expect(await draw('/portal/tasks/offline', { offline: true })).not.toContain('class="pn-back"');
    // The control: the page it stands in for has one.
    expect(await draw('/portal/tasks')).toContain('class="pn-back"');
  });

  test('a step of a page leads back to the page it was opened from', async () => {
    reads(LEADER);
    const backOf = (markup: string) =>
      /<a class="pn-back" href="([^"]*)">[\s\S]*?<span>([^<]*)<\/span>/.exec(markup)?.slice(1);
    const back = { label: 'Your data', href: '/account/data' };
    expect(backOf(await draw('/account/data', { back }))).toEqual([back.href, back.label]);
    // The control: the page itself leads to the one above it.
    expect(backOf(await draw('/account/data'))?.[0]).toBe('/account');
  });

  test('a record has its own name on the trail and in the link back', () => {
    const at = (names?: Record<string, string>): PortalNavContext => ({
      actor: LEADER,
      who: undefined,
      chat: true,
      place: { pattern: '/portal/money/[team]/new', params: { team: ID } },
      t: translator('en'),
      url: new URL('https://app.example.org/'),
      names,
    });
    const labels = (context: PortalNavContext) => portalTrailOf(context).map(({ label }) => label);
    const named = at({ '/portal/money/[team]': 'Example Team' });
    expect(portalBackOf(named)).toEqual({ label: 'Example Team', href: `/portal/money/${ID}` });
    expect(labels(named)).toEqual(['Money', 'Example Team', 'New expense']);
    // The control: without the name the manifest's stands there.
    expect(labels(at())).toEqual(['Money', 'Team money', 'New expense']);
  });

  test('the frame of a page a device keeps names nobody, and dims the places that need a connection', async () => {
    reads(LEADER);
    const kept = await draw(`/portal/resources/${ID}/offline`, { offline: true });
    expect(kept).not.toContain('example-handle');
    expect(kept).not.toContain('Nadia');
    expect(kept).not.toContain('nb-bell');
    expect(kept).not.toContain('pt-me');
    expect(tabsOf(kept)).toEqual(PLACES_OF_A_LEADER);
    const dimmed = [...kept.matchAll(/class="pn-tab pt-dimmed" href="([^"]*)"/g)].map(
      ([, to]) => to,
    );
    expect(dimmed).toEqual(['/home', '/portal/team', '/portal/money']);
    // The control: the same page in the ordinary frame has the name, the bell and the menu, and dims nothing.
    const page = await draw(`/portal/resources/${ID}`);
    expect(page).toContain('Nadia Example');
    expect(page).toContain('nb-bell');
    expect(page).toContain('pt-me');
    expect(page).not.toContain('pt-dimmed');
  });
});
