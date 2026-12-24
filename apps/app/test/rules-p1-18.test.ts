// Rules of P1-18 (docs/hardening.md, "the control panel") that read the manifest's readers in
// src/panel/nav.ts: who sees a page, which groups and tabs are drawn and marked, where a path stands, the
// link back, the tabs of a record and the trail. Each assertion has its control beside it, the same call
// for someone the rule lets through. Every name is invented.
import { describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';

import type * as Routes from '../src/routes.ts';
import {
  backOf,
  type NavContext,
  PANEL_MORE,
  placeOfPath,
  sees,
  setTabs,
  sideBar,
  tabBar,
  trailOf,
} from '../src/panel/nav.ts';

// A switch for one test: the route of the inbox answers its GET with a webhook guard while it is on.
const override = vi.hoisted(() => ({ webhook: false }));

vi.mock('../src/routes.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof Routes>();
  return {
    ...actual,
    routeOf: (pattern: string) =>
      override.webhook && pattern === '/admin/inbox'
        ? { methods: { GET: actual.WEBHOOK }, page: true }
        : actual.routeOf(pattern),
  };
});

const t = translator('en');

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return actor;
}

const DIRECTOR = persona('director');
const COORDINATOR_A = persona('coordinator of season A');
const TREASURER = persona('treasurer of the organisation');
const EDITOR = persona('editor');
const NO_ROLE = persona('account without a role');
const NO_FACTOR = persona('coordinator without a second factor');

function contextOf(
  actor: Actor,
  pattern: string,
  params: Record<string, string> = {},
  address = 'https://app.example.org/admin',
): NavContext {
  return { actor, place: { pattern, params }, t, url: new URL(address) };
}

describe('sees', () => {
  test('a permission guard opens an item only if some way of the person is held by the route', () => {
    // The inbox route holds addressed_to_actor: a Treasurer's way, under that condition, opens it.
    expect(sees(TREASURER, '/admin/inbox', {})).toBe(true);
    // The list of routes holds nothing: the same Treasurer's limited way does not open it, a Director's plain one does.
    expect(sees(TREASURER, '/admin/inbox/routes', {})).toBe(false);
    expect(sees(DIRECTOR, '/admin/inbox/routes', {})).toBe(true);
  });

  test('a guard for a place that needs a parameter the address lacks asks whether the permission is held anywhere', () => {
    const season = { season: PLACES.seasonA };
    expect(sees(COORDINATOR_A, '/admin/seasons/[season]', season)).toBe(true);
    // No parameter: held in any place, which a Coordinator of one season does.
    expect(sees(COORDINATOR_A, '/admin/seasons/[season]', {})).toBe(true);
    // Another season is a refusal, so the fallback is not applied to a parameter that is given.
    expect(sees(COORDINATOR_A, '/admin/seasons/[season]', { season: PLACES.seasonB })).toBe(false);
    // The list of seasons is for the organisation.
    expect(sees(COORDINATOR_A, '/admin/seasons', {})).toBe(false);
    expect(sees(NO_ROLE, '/admin/seasons/[season]', {})).toBe(false);
  });

  test('a guard that asks for the permission in any place opens for someone who holds it in one', () => {
    // The table of applications is guarded anywhere: a Coordinator of one season sees it, a person without a role does not.
    expect(sees(COORDINATOR_A, '/admin/applications', {})).toBe(true);
    expect(sees(NO_ROLE, '/admin/applications', {})).toBe(false);
    // The list of seasons is guarded for the organisation, so the same Coordinator does not see it.
    expect(sees(COORDINATOR_A, '/admin/seasons', {})).toBe(false);
  });

  test('a route whose guard is a webhook is seen by no one', () => {
    expect(sees(DIRECTOR, '/admin/inbox', {})).toBe(true);
    override.webhook = true;
    try {
      expect(sees(DIRECTOR, '/admin/inbox', {})).toBe(false);
    } finally {
      override.webhook = false;
    }
  });

  test('a staff page needs the second factor and a staff assignment', () => {
    expect(sees(DIRECTOR, '/admin', {})).toBe(true);
    expect(sees(NO_FACTOR, '/admin', {})).toBe(false);
    expect(sees(NO_ROLE, '/admin', {})).toBe(false);
    const secondFactorOnly: Actor = { ...NO_ROLE, secondFactor: true };
    expect(sees(secondFactorOnly, '/admin', {})).toBe(false);
  });
});

describe('sideBar', () => {
  test('leaves out a group with no visible item', () => {
    const editor = sideBar(contextOf(EDITOR, '/admin'));
    const director = sideBar(contextOf(DIRECTOR, '/admin'));
    expect(editor.length).toBeGreaterThan(0);
    for (const group of [...editor, ...director]) expect(group.items.length).toBeGreaterThan(0);
    const names = (groups: typeof editor) => groups.map((group) => group.group);
    // The Editor sees no page of the groups of applications and people; the Director does.
    expect(names(editor)).not.toContain('applications');
    expect(names(director)).toContain('applications');
    expect(sideBar(contextOf(NO_ROLE, '/admin'))).toEqual([]);
  });

  test('marks the nearest grouped page in the chain of the page drawn as current', () => {
    const deep = sideBar(
      contextOf(DIRECTOR, '/admin/seasons/[season]/state', { season: PLACES.seasonA }),
    );
    const current = deep.flatMap((group) => group.items).filter((item) => item.current);
    expect(current.map((item) => item.pattern)).toEqual(['/admin/seasons']);
    const own = sideBar(contextOf(DIRECTOR, '/admin/seasons')).flatMap((group) => group.items);
    expect(own.filter((item) => item.current).map((item) => item.pattern)).toEqual([
      '/admin/seasons',
    ]);
  });
});

describe('tabBar', () => {
  test('always draws More, also for a person who sees no other tab', () => {
    const bare = tabBar(contextOf(NO_ROLE, '/admin'));
    expect(bare.map((tab) => tab.pattern)).toEqual([PANEL_MORE]);
    const full = tabBar(contextOf(DIRECTOR, '/admin'));
    expect(full.length).toBeGreaterThan(1);
    expect(full.some((tab) => tab.pattern === PANEL_MORE)).toBe(true);
  });

  test('marks More for a page reached from the overview that no other tab holds', () => {
    const marked = (pattern: string) =>
      tabBar(contextOf(DIRECTOR, pattern))
        .filter((tab) => tab.current)
        .map((tab) => tab.pattern);
    expect(marked('/admin/travel')).toEqual([PANEL_MORE]);
    // The controls: a page under a tab marks that tab, and the overview marks itself.
    expect(marked('/admin/applications')).toEqual(['/admin/applications']);
    expect(marked('/admin')).toEqual(['/admin']);
  });
});

describe('placeOfPath', () => {
  test('prefers the pattern with more fixed segments', () => {
    expect(placeOfPath('/admin/seasons/new')?.pattern).toBe('/admin/seasons/new');
    const season = placeOfPath(`/admin/seasons/${PLACES.seasonA}`);
    expect(season?.pattern).toBe('/admin/seasons/[season]');
    expect(season?.params).toEqual({ season: PLACES.seasonA });
  });
});

describe('backOf', () => {
  test('is none for the root of a tab', () => {
    expect(backOf(contextOf(DIRECTOR, '/admin/applications'), {}, undefined)).toBeUndefined();
    expect(backOf(contextOf(DIRECTOR, '/admin/applications/export'), {}, undefined)?.href).toBe(
      '/admin/applications',
    );
  });

  test('leads an item whose parent is the overview back to More', () => {
    expect(backOf(contextOf(DIRECTOR, '/admin/travel'), {}, undefined)?.href).toBe(PANEL_MORE);
  });

  test('draws an explicit back under the word Back, whatever the parent', () => {
    const back = backOf(contextOf(DIRECTOR, '/admin/travel'), {}, '/admin/somewhere');
    expect(back).toEqual({ label: 'Back', href: '/admin/somewhere' });
    expect(backOf(contextOf(DIRECTOR, '/admin/applications'), {}, '/admin/somewhere')).toBe(
      undefined,
    );
  });
});

describe('setTabs', () => {
  const season = { season: PLACES.seasonA };

  test('takes the tabs of the nearest set in the chain, the page that holds it marked', () => {
    const tabs = setTabs(contextOf(DIRECTOR, '/admin/seasons/[season]/state', season));
    expect(tabs.length).toBeGreaterThan(1);
    expect(tabs.filter((tab) => tab.current).map((tab) => tab.pattern)).toEqual([
      '/admin/seasons/[season]/state',
    ]);
    // A page of no set has none, and a page below a member of a set takes the member's set.
    expect(setTabs(contextOf(DIRECTOR, '/admin/seasons'))).toEqual([]);
    const below = setTabs(
      contextOf(DIRECTOR, '/admin/seasons/[season]/questions/[version]', {
        ...season,
        version: PLACES.seasonA,
      }),
    );
    expect(below.map((tab) => tab.pattern)).toEqual(tabs.map((tab) => tab.pattern));
  });

  test('puts at most five of a season\'s tabs before "More", its own page first', () => {
    const tabs = setTabs(contextOf(DIRECTOR, '/admin/seasons/[season]', season));
    const first = tabs.filter((tab) => tab.later !== true);
    expect(first.length).toBeLessThanOrEqual(5);
    expect(first[0]?.pattern).toBe('/admin/seasons/[season]');
    expect(tabs.length).toBeGreaterThan(first.length);
  });

  test('keeps the tabs the person sees for the record the address names', () => {
    const own = setTabs(contextOf(COORDINATOR_A, '/admin/seasons/[season]', season));
    expect(own.length).toBeGreaterThan(1);
    // The same pages for a season the Coordinator holds nothing in: no tab is seen, so none is drawn.
    const other = setTabs(
      contextOf(COORDINATOR_A, '/admin/seasons/[season]', { season: PLACES.seasonB }),
    );
    expect(other).toEqual([]);
  });

  test('draws none for a set of one tab', () => {
    // The set of an application holds one page: its one tab is not drawn, where the set of a season's pages is.
    const one = setTabs(
      contextOf(DIRECTOR, '/admin/applications/[application]', { application: PLACES.seasonA }),
    );
    expect(one).toEqual([]);
    expect(setTabs(contextOf(DIRECTOR, '/admin/seasons/[season]', season)).length).toBeGreaterThan(
      1,
    );
  });
});

describe('trailOf', () => {
  const season = { season: PLACES.seasonA };
  const address = 'https://app.example.org/admin/seasons?lang=ro';

  test('leaves the last crumb without an href and takes record names by pattern', () => {
    const trail = trailOf(contextOf(DIRECTOR, '/admin/seasons/[season]/state', season, address), {
      '/admin/seasons/[season]': 'Example Season',
    });
    expect(trail.at(-1)?.href).toBeUndefined();
    expect(trail.map((crumb) => crumb.label)).toContain('Example Season');
    expect(trail.slice(0, -1).every((crumb) => crumb.href !== undefined)).toBe(true);
    // Without a name, the crumb is the manifest's words.
    const plain = trailOf(
      contextOf(DIRECTOR, '/admin/seasons/[season]/state', season, address),
      {},
    );
    expect(plain.map((crumb) => crumb.label)).not.toContain('Example Season');
  });

  test('keeps ?lang= on every link', () => {
    const trail = trailOf(
      contextOf(DIRECTOR, '/admin/seasons/[season]/state', season, address),
      {},
    );
    const linked = trail.flatMap((crumb) => (crumb.href === undefined ? [] : [crumb.href]));
    expect(linked.length).toBeGreaterThan(1);
    for (const href of linked) expect(href).toContain('lang=ro');
    const bare = trailOf(contextOf(DIRECTOR, '/admin/seasons/[season]/state', season), {});
    for (const crumb of bare) expect(crumb.href ?? '').not.toContain('lang=');
  });
});
