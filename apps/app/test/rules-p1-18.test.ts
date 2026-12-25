// Rules of P1-18 (docs/hardening.md, "the control panel") that read the manifest's readers in
// src/panel/nav.ts: who sees a page, which places are drawn and marked (docs/slices/P1-22.md, section 2), where a
// path stands, the link back, the tabs of a record and the trail. Each assertion has its control beside it, the same call
// for someone the rule lets through. Every name is invented.
import { describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';

import type * as Routes from '../src/routes.ts';
import {
  backOf,
  type NavContext,
  placeOfPath,
  placesOf,
  sees,
  setTabs,
  tabsUnderTitle,
} from '../src/panel/nav.ts';
import { barOf } from '../src/shell/frame.ts';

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

describe('placesOf', () => {
  const placesFor = (actor: Actor) =>
    placesOf(contextOf(actor, '/admin', { season: PLACES.seasonA })).map((link) => link.place);

  test('leaves out a place with no page the person sees', () => {
    // The Editor sees no page of People, Teams or Money; the Director does. Without a role there is no place.
    expect(placesFor(EDITOR)).toContain('website');
    expect(placesFor(EDITOR)).not.toContain('people');
    expect(placesFor(EDITOR)).not.toContain('teams');
    expect(placesFor(DIRECTOR)).toEqual(expect.arrayContaining(['people', 'teams', 'website']));
    expect(placesFor(NO_ROLE)).toEqual([]);
  });

  test('marks the place of the nearest page of the frame above the page drawn', () => {
    const marked = (pattern: string, params: Record<string, string> = {}) =>
      placesOf(contextOf(DIRECTOR, pattern, params))
        .filter((link) => link.current)
        .map((link) => link.place);
    expect(marked('/admin/seasons/[season]/state', { season: PLACES.seasonA })).toEqual(['season']);
    expect(marked('/admin/applications')).toEqual(['people']);
    expect(marked('/admin/applications/[application]', { application: PLACES.seasonA })).toEqual([
      'people',
    ]);
    expect(marked('/admin')).toEqual(['today']);
  });
});

describe('barOf (shell/frame.ts)', () => {
  test('puts four in the bar and Menu after them, which holds every place', () => {
    const places = placesOf(contextOf(DIRECTOR, '/admin', { season: PLACES.seasonA }));
    const { bar, menu } = barOf(places, { office: true, leads: false });
    expect(menu).toBe(true);
    expect(bar).toHaveLength(4);
    for (const link of bar) expect(places).toContain(link);
    expect(barOf([], { office: true, leads: false })).toEqual({ bar: [], menu: false });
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
  test('is none for a page of the frame, and the page above for one under it', () => {
    expect(backOf(contextOf(DIRECTOR, '/admin/applications'), {}, undefined)).toBeUndefined();
    expect(backOf(contextOf(DIRECTOR, '/admin/travel'), {}, undefined)).toBeUndefined();
    expect(backOf(contextOf(DIRECTOR, '/admin/applications/export'), {}, undefined)?.href).toBe(
      '/admin/applications',
    );
  });

  test('leads a page of a section back to Settings, and the stand-in, opened from the account, to Today', () => {
    expect(backOf(contextOf(DIRECTOR, '/admin/roles'), {}, undefined)?.href).toBe(
      '/admin/settings',
    );
    expect(backOf(contextOf(DIRECTOR, '/admin/delegations'), {}, undefined)?.href).toBe('/');
  });

  test('draws an explicit back under the word Back, whatever the parent', () => {
    const back = backOf(contextOf(DIRECTOR, '/admin/roles'), {}, '/admin/somewhere');
    expect(back).toEqual({ label: 'Back', href: '/admin/somewhere' });
    expect(backOf(contextOf(DIRECTOR, '/admin'), {}, '/admin/somewhere')).toBeUndefined();
  });
});

describe('setTabs', () => {
  const survey = { survey: PLACES.seasonA };

  test('takes the tabs of the nearest set in the chain, the page that holds it marked', () => {
    const tabs = setTabs(contextOf(DIRECTOR, '/admin/surveys/[survey]/results', survey));
    expect(tabs.length).toBeGreaterThan(1);
    expect(tabs.filter((tab) => tab.current).map((tab) => tab.pattern)).toEqual([
      '/admin/surveys/[survey]/results',
    ]);
    // A page of no set has none, and a page below a member of a set takes the member's set.
    expect(setTabs(contextOf(DIRECTOR, '/admin/surveys'))).toEqual([]);
    const below = setTabs(
      contextOf(DIRECTOR, '/admin/surveys/[survey]/responses/[assignment]', {
        ...survey,
        assignment: PLACES.seasonA,
      }),
    );
    expect(below.map((tab) => tab.pattern)).toEqual(tabs.map((tab) => tab.pattern));
  });

  test('draws none for a set of one tab', () => {
    // The set of an application holds one page: its one tab is not drawn, where the set of a survey's pages is.
    const one = setTabs(
      contextOf(DIRECTOR, '/admin/applications/[application]', { application: PLACES.seasonA }),
    );
    expect(one).toEqual([]);
    expect(setTabs(contextOf(DIRECTOR, '/admin/surveys/[survey]', survey)).length).toBeGreaterThan(
      1,
    );
  });
});

describe('tabsUnderTitle', () => {
  const season = { season: PLACES.seasonA };

  test('a season’s settings: four views at most, its own page first, the one drawn marked', () => {
    const tabs = tabsUnderTitle(contextOf(DIRECTOR, '/admin/seasons/[season]/state', season));
    expect(tabs.length).toBeLessThanOrEqual(4);
    expect(tabs[0]?.pattern).toBe('/admin/seasons/[season]');
    expect(tabs.filter((tab) => tab.current).map((tab) => tab.pattern)).toEqual([
      '/admin/seasons/[season]/state',
    ]);
  });

  test('keeps the tabs the person sees for the season the address names', () => {
    const own = tabsUnderTitle(contextOf(COORDINATOR_A, '/admin/seasons/[season]', season));
    expect(own.length).toBeGreaterThan(1);
    // The list of every season is for the organisation.
    expect(own.map((tab) => tab.pattern)).not.toContain('/admin/seasons');
    // The same pages for a season the Coordinator holds nothing in: no tab of it is drawn.
    const other = tabsUnderTitle(
      contextOf(COORDINATOR_A, '/admin/seasons/[season]', { season: PLACES.seasonB }),
    );
    expect(other.filter((tab) => tab.pattern.includes('[season]'))).toEqual([]);
  });
});

describe('the name and the address of the way back', () => {
  const params = { season: PLACES.seasonA, version: PLACES.seasonA };
  const version = '/admin/seasons/[season]/questions/[version]';
  const preview = `${version}/preview`;
  const address = 'https://app.example.org/admin/seasons?lang=ro';

  test('are a record’s when the page gives them by its pattern, and the manifest’s words else', () => {
    const at = contextOf(DIRECTOR, preview, params, address);
    expect(backOf(at, { [version]: 'Example version' }, undefined)?.label).toBe('Example version');
    expect(backOf(at, {}, undefined)?.label).not.toBe('Example version');
  });

  test('keep ?lang=', () => {
    expect(backOf(contextOf(DIRECTOR, preview, params, address), {}, undefined)?.href).toContain(
      'lang=ro',
    );
    expect(backOf(contextOf(DIRECTOR, preview, params), {}, undefined)?.href).not.toContain(
      'lang=',
    );
  });
});
