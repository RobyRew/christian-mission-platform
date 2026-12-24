// docs/slices/P1-18.md, decision 13: the manifest of the control panel's navigation (src/panel/nav.ts)
// against the routes of the service (src/routes.ts). Every page route under /admin has an entry and every
// entry a page route; every parent exists and no trail loops; every name, group, hint and tab is a key of
// the English messages.
import { describe, expect, test } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { type RoleKey, ROLES } from '@platform/core/access/catalogue';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { ROLE_GRANTS } from '@platform/core/access/matrix';
import { MESSAGES, type MessageKey, translator } from '@platform/i18n';

import {
  allOpen,
  backOf,
  chainOf,
  directory,
  GROUP_LABELS,
  type NavContext,
  PANEL_GROUPS,
  PANEL_HOME,
  PANEL_MORE,
  PANEL_PAGES,
  PANEL_TAB_LABELS,
  PANEL_TABS,
  placeOfPath,
  sees,
  sideBar,
  trailOf,
} from '../src/panel/nav.ts';
import { ROUTES } from '../src/routes.ts';

/** The page routes under /admin: the patterns a person opens. */
const ADMIN_PAGES = Object.entries(ROUTES)
  .filter(
    ([pattern, entry]) =>
      entry.page === true && (pattern === '/admin' || pattern.startsWith('/admin/')),
  )
  .map(([pattern]) => pattern);

function isEnglishKey(key: string): key is MessageKey {
  return Object.hasOwn(MESSAGES.en, key);
}

describe('decision 13: the manifest of the panel and the routes', () => {
  test('every page route under /admin has an entry', () => {
    expect(ADMIN_PAGES.length).toBeGreaterThan(0);
    expect(ADMIN_PAGES.filter((pattern) => !Object.hasOwn(PANEL_PAGES, pattern))).toEqual([]);
  });

  test('every entry is a page route under /admin', () => {
    const pages = new Set(ADMIN_PAGES);
    expect(Object.keys(PANEL_PAGES).filter((pattern) => !pages.has(pattern))).toEqual([]);
  });

  test('every parent is an entry, and only the overview has none', () => {
    for (const [pattern, page] of Object.entries(PANEL_PAGES)) {
      if (pattern === PANEL_HOME) {
        expect(page.parent, pattern).toBeUndefined();
        continue;
      }
      expect(page.parent, pattern).toBeDefined();
      expect(
        Object.hasOwn(PANEL_PAGES, page.parent ?? ''),
        `${pattern} → ${String(page.parent)}`,
      ).toBe(true);
    }
  });

  test('no trail loops: every chain of parents reaches the overview', () => {
    for (const pattern of Object.keys(PANEL_PAGES)) {
      const chain = chainOf(pattern);
      expect(chain[0], pattern).toBe(PANEL_HOME);
      expect(chain.at(-1), pattern).toBe(pattern);
      expect(new Set(chain).size, pattern).toBe(chain.length);
    }
  });

  test('every name, group and tab is a key of the English messages', () => {
    const keys: string[] = [
      ...Object.values(GROUP_LABELS),
      ...Object.values(PANEL_TAB_LABELS),
      ...Object.values(PANEL_PAGES).map((page) => page.label),
    ];
    expect(keys.filter((key) => !isEnglishKey(key))).toEqual([]);
  });

  test('every group and tab of an entry is one of the lists, and each tab has one page', () => {
    for (const [pattern, page] of Object.entries(PANEL_PAGES)) {
      if (page.group !== undefined) expect(PANEL_GROUPS, pattern).toContain(page.group);
      if (page.tab !== undefined) expect(PANEL_TABS, pattern).toContain(page.tab);
    }
    for (const tab of PANEL_TABS) {
      const pages = Object.values(PANEL_PAGES).filter((page) => page.tab === tab);
      expect(pages, tab).toHaveLength(1);
    }
  });
});

// Hardening review H2, P1-18.1: the trail and the link back on a phone lead only to pages the person sees.
// They used to link every page above the page drawn, so a Coordinator of one season was led to the list of
// seasons and a delegate of one permission to pages their delegation does not open, each a refusal.
describe('decision 4 on the trail and the link back', () => {
  const t = translator('en');
  const url = new URL('https://app.test/admin');
  const params: Record<string, string> = {
    season: PLACES.seasonA,
    region: PLACES.regionA,
    team: PLACES.teamA,
  };

  /** Every parameter the manifest's patterns name, an invented id or the place of season A. */
  function paramsOf(pattern: string): Record<string, string> {
    const filled: Record<string, string> = {};
    for (const [, name] of pattern.matchAll(/\[(\w+)\]/g)) {
      if (name !== undefined) filled[name] = params[name] ?? '5ca1e0ff-0000-4000-8000-000000000001';
    }
    return filled;
  }

  function contextOf(actor: Actor, pattern: string): NavContext {
    return { actor, place: { pattern, params: paramsOf(pattern) }, t, url };
  }

  /** The persona's actor, and a delegate of one permission of a role in season A. */
  function actors(): { name: string; actor: Actor }[] {
    const list: { name: string; actor: Actor }[] = [];
    for (const persona of PERSONAS) {
      const actor = actorOf(persona);
      if (actor !== undefined) list.push({ name: persona.name, actor });
    }
    const delegations: [RoleKey, string][] = [
      ['treasurer', 'expenses.enter'],
      ['treasurer', 'exports.money'],
      ['coordinator', 'teams.read'],
      ['coordinator', 'exports.people'],
    ];
    for (const [role, permission] of delegations) {
      list.push({
        name: `delegate ${role}/${permission}`,
        actor: {
          person: '5ca1e0ff-0000-4000-8000-000000000002',
          secondFactor: true,
          assignments: [
            {
              role,
              staff: ROLES[role].staff,
              scope: { type: 'season', id: PLACES.seasonA },
              grants: ROLE_GRANTS[role].filter((grant) => grant.permission === permission),
              delegated: permission,
            },
          ],
        },
      });
    }
    return list;
  }

  test('a Coordinator of one season sees the list of seasons as words, and goes back to "More"', () => {
    const coordinator = PERSONAS.find((persona) => persona.name === 'coordinator of season A');
    const actor = coordinator === undefined ? undefined : actorOf(coordinator);
    if (actor === undefined) throw new Error('the harness has no coordinator of season A');
    const context = contextOf(actor, '/admin/seasons/[season]');
    expect(sees(actor, '/admin/seasons/[season]', context.place.params)).toBe(true);
    expect(sees(actor, '/admin/seasons', {})).toBe(false);
    expect(trailOf(context, { '/admin/seasons/[season]': 'Season A' })).toEqual([
      { label: t('panel.page.overview'), href: '/admin' },
      { label: t('panel.page.seasons'), href: undefined },
      { label: 'Season A', href: undefined },
    ]);
    expect(backOf(context, {}, undefined)?.href).toBe(PANEL_MORE);
  });

  test('a delegate of expenses.enter is led back past the pages of money they do not see', () => {
    const delegate = actors().find((each) => each.name === 'delegate treasurer/expenses.enter');
    if (delegate === undefined) throw new Error('no delegate');
    const context = contextOf(delegate.actor, '/admin/money/expenses/new');
    expect(trailOf(context, {}).map((crumb) => crumb.href)).toEqual([
      '/admin',
      undefined,
      undefined,
      undefined,
    ]);
    expect(backOf(context, {}, undefined)?.href).toBe(PANEL_MORE);
  });

  test('every linked step and every link back is a page the person sees, for every persona', () => {
    const refused: string[] = [];
    for (const { name, actor } of actors()) {
      for (const pattern of Object.keys(PANEL_PAGES)) {
        const context = contextOf(actor, pattern);
        if (!sees(actor, pattern, context.place.params)) continue;
        const chain = chainOf(pattern);
        trailOf(context, {}).forEach((crumb, index) => {
          const step = chain[index] ?? '';
          if (crumb.href !== undefined && !sees(actor, step, context.place.params)) {
            refused.push(`${name} @ ${pattern}: crumb ${step}`);
          }
        });
        const back = backOf(context, {}, undefined);
        if (back?.href !== undefined) {
          const place = placeOfPath(back.href);
          if (place === undefined || !sees(actor, place.pattern, place.params)) {
            refused.push(`${name} @ ${pattern}: back ${back.href}`);
          }
        }
      }
    }
    expect(refused).toEqual([]);
  });
});

// The side bar of a System Admin held 45 entries and was cut at the height of a laptop.
describe('the side bar and "More"', () => {
  const t = translator('en');
  const at = (actor: Actor, pattern: string): NavContext => ({
    actor,
    place: { pattern, params: {} },
    t,
    url: new URL('https://app.test/admin'),
  });
  const patternsOf = (groups: ReturnType<typeof sideBar>) =>
    groups.flatMap((group) => group.items.map((item) => item.pattern));

  function admin(): Actor {
    const persona = PERSONAS.find((each) => each.role === 'system_admin');
    const actor = persona === undefined ? undefined : actorOf(persona);
    if (actor === undefined) throw new Error('the harness has no System Admin');
    return { ...actor, secondFactor: true };
  }

  test('a page opened from a button of its parent leaves the side bar and stays in "More"', () => {
    const context = at(admin(), PANEL_HOME);
    const aside = Object.entries(PANEL_PAGES)
      .filter(([, page]) => page.aside === true)
      .map(([pattern]) => pattern);
    expect(aside.length).toBeGreaterThan(0);
    const side = patternsOf(sideBar(context));
    const more = patternsOf(directory(context));
    for (const pattern of aside) {
      expect(side, pattern).not.toContain(pattern);
      expect(more, pattern).toContain(pattern);
    }
  });

  test('its parent is marked while it is drawn', () => {
    const items = sideBar(at(admin(), '/admin/money/export/packs')).flatMap((group) => group.items);
    expect(items.filter((item) => item.current).map((item) => item.pattern)).toEqual([
      '/admin/money',
    ]);
  });

  test('whoever sees it and none of the pages above it keeps it in the side bar', () => {
    const delegate: Actor = {
      person: '5ca1e0ff-0000-4000-8000-000000000003',
      secondFactor: true,
      assignments: [
        {
          role: 'treasurer',
          staff: true,
          scope: { type: 'org' },
          grants: ROLE_GRANTS.treasurer.filter((grant) => grant.permission === 'exports.money'),
          delegated: 'exports.money',
        },
      ],
    };
    expect(sees(delegate, '/admin/money', {})).toBe(false);
    expect(patternsOf(sideBar(at(delegate, PANEL_HOME)))).toContain('/admin/money/export');
  });

  test('no two items of a group, in the side bar and in "More", have the same icon', () => {
    const context = at(admin(), PANEL_HOME);
    for (const group of [...sideBar(context), ...directory(context)]) {
      const icons = group.items.map((item) => item.icon);
      expect(icons, group.group).not.toContain(undefined);
      expect(new Set(icons).size, group.group).toBe(icons.length);
    }
  });

  test('on "More" no other item is marked', () => {
    const items = sideBar(at(admin(), PANEL_MORE)).flatMap((group) => group.items);
    expect(items.filter((item) => item.current)).toEqual([]);
  });

  test('a Treasurer has every group open, a System Admin one at a time', () => {
    const persona = PERSONAS.find((each) => each.role === 'treasurer');
    const treasurer = persona === undefined ? undefined : actorOf(persona);
    if (treasurer === undefined) throw new Error('the harness has no Treasurer');
    expect(allOpen(sideBar(at({ ...treasurer, secondFactor: true }, PANEL_HOME)))).toBe(true);
    expect(allOpen(sideBar(at(admin(), PANEL_HOME)))).toBe(false);
  });
});
