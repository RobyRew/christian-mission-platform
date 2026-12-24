// The navigation of the portal's frame (src/layouts/Portal.astro), drawn for one signed-in leader at the address of
// every page of the manifest. The read of the actor is a stand-in that gives the actor of a persona of the
// access harness. Every id and name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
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
import type { AppSettings } from '../src/settings.ts';

vi.mock('@platform/db/actor', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readActor: vi.fn() };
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

function reads(actor: Actor): void {
  vi.mocked(readActor).mockImplementation((_client, _id, options) =>
    Promise.resolve({ ...actor, secondFactor: options.secondFactor }),
  );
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

  test('a leader is drawn the same five tabs and the same side bar on every page', async () => {
    reads(LEADER);
    const home = await draw('/home');
    const five = ['/home', '/portal/team', '/chat', '/portal/resources', '/more'];
    expect(tabsOf(home)).toEqual(five);
    const side = sideOf(home);
    expect(side.length).toBeGreaterThan(five.length);
    for (const pattern of Object.keys(PORTAL_PAGES)) {
      const names = [...pattern.matchAll(/\[(\w+)\]/g)].map(([, name]) => name ?? '');
      const path = pathOf(pattern, Object.fromEntries(names.map((name) => [name, ID])));
      const page = await draw(path ?? '');
      expect(tabsOf(page), pattern).toEqual(five);
      expect(sideOf(page), pattern).toEqual(side);
    }
  });

  test('a read that fails draws the tabs of a session alone', async () => {
    vi.mocked(readActor).mockRejectedValue(new Error('example'));
    expect(tabsOf(await draw('/calendar'))).toEqual(['/home', '/portal/team', '/more']);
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
      place: { pattern: '/portal/money/[team]/new', params: { team: ID } },
      t: translator('en'),
      url: new URL('https://app.example.org/'),
      names,
    });
    const labels = (context: PortalNavContext) => portalTrailOf(context).map(({ label }) => label);
    const named = at({ '/portal/money/[team]': 'Example Team' });
    expect(portalBackOf(named)).toEqual({ label: 'Example Team', href: `/portal/money/${ID}` });
    expect(new Set(labels(named)).size).toBe(labels(named).length);
    // The control: without the team's name the trail says "Team money" twice.
    expect(new Set(labels(at())).size).toBeLessThan(labels(at()).length);
  });

  test('the frame of a page a device keeps names nobody', async () => {
    reads(LEADER);
    const kept = await draw(`/portal/resources/${ID}/offline`, { offline: true });
    expect(kept).not.toContain('example-handle');
    expect(kept).not.toContain('nb-bell');
    expect(kept).not.toContain('app-language');
    expect(tabsOf(kept)).toEqual(['/home', '/portal/team', '/chat', '/portal/resources', '/more']);
    // The control: the same page in the ordinary frame has all three.
    const page = await draw(`/portal/resources/${ID}`);
    expect(page).toContain('example-handle');
    expect(page).toContain('nb-bell');
    expect(page).toContain('app-language');
  });
});
