// The places of the portal as data (src/portal/nav.ts; docs/slices/P1-22.md, sections 2, 3.1 and 6): which a person is
// drawn, who has the Receipt button and the way to the control panel, and that every page of the portal has a way to
// it. A refusal has its control beside it. Every id and name is invented.
import { describe, expect, test } from 'vitest';

import type { Actor, Assignment } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';

import {
  ALSO_IN_TRIP,
  opensPanel,
  PORTAL_PAGES,
  PORTAL_PLACES,
  portalAlso,
  portalBackOf,
  portalBar,
  portalChainOf,
  type PortalNavContext,
  portalPlaces,
  portalReceipt,
  portalSide,
  portalTrailOf,
} from '../src/portal/nav.ts';
import { initialsOf, ledTeams, type PortalPerson } from '../src/portal/person.ts';

const t = translator('en');
const URL_HERE = new URL('https://app.example.org/home?lang=ro');

function persona(...names: string[]): Actor {
  const actors = names.map((name) => {
    const found = PERSONAS.find((each) => each.name === name);
    const actor = found === undefined ? undefined : actorOf(found);
    if (actor === undefined) throw new Error(`No persona ${name}`);
    return actor;
  });
  const [first] = actors;
  if (first === undefined) throw new Error('No persona named');
  return { ...first, assignments: actors.flatMap((actor) => actor.assignments) };
}

const APPLICANT = persona('applicant of season A');
const MISSIONARY = persona('missionary of season A');
const LEADER = persona('team leader of team A', 'missionary of season A');

function person(roles: Actor | undefined, more: Partial<PortalPerson> = {}): PortalPerson {
  return {
    name: { given: 'Nadia', family: 'Example' },
    roles,
    team: false,
    leads: roles === undefined ? [] : ledTeams(roles, [PLACES.teamA]),
    ...more,
  };
}

function at(
  pattern: string,
  who: PortalPerson | undefined,
  more: Partial<PortalNavContext> = {},
): PortalNavContext {
  return {
    actor: who?.roles,
    who,
    chat: true,
    place: { pattern, params: {} },
    t,
    url: URL_HERE,
    ...more,
  };
}

describe('the places of a person', () => {
  test('somebody who applied and waits has none', () => {
    expect(portalPlaces(person(APPLICANT), true)).toEqual({ bar: [], side: [] });
    expect(portalPlaces(person(undefined), true)).toEqual({ bar: [], side: [] });
  });

  test('somebody who goes has Today, My trip, Materials and Chat, and Team once it is published', () => {
    const before = portalPlaces(person(MISSIONARY), true);
    expect(before.bar).toEqual(['today', 'trip', 'materials', 'chat']);
    const after = portalPlaces(person(MISSIONARY, { team: true }), true);
    expect(after.bar).toEqual(['today', 'trip', 'team', 'materials', 'chat']);
    expect(after.side).toEqual(after.bar);
  });

  test('a leader has Money in the place of My trip, which stands last in the side bar', () => {
    const places = portalPlaces(person(LEADER, { team: true }), true);
    expect(places.bar).toEqual(['today', 'team', 'money', 'materials', 'chat']);
    expect(places.side).toEqual([...places.bar, 'trip']);
  });

  test('a deployment without a chat has no Chat', () => {
    expect(portalPlaces(person(LEADER, { team: true }), false).bar).not.toContain('chat');
  });

  test('a person whose roles could not be read has what a session opens', () => {
    expect(portalPlaces(undefined, true).bar).toEqual(['today', 'trip', 'team']);
  });

  test('nobody has more than five in the bar of a phone', () => {
    const all = PERSONAS.flatMap((each) => {
      const actor = actorOf(each);
      return actor === undefined ? [] : [actor];
    });
    const everything = { ...LEADER, assignments: all.flatMap((actor) => actor.assignments) };
    for (const roles of [...all, everything]) {
      for (const team of [true, false]) {
        expect(portalPlaces(person(roles, { team }), true).bar.length).toBeLessThanOrEqual(5);
      }
    }
    // The control: the places are more than a bar holds.
    expect(PORTAL_PLACES.length).toBeGreaterThan(5);
  });
});

describe('the teams a person leads', () => {
  test('are those of their own role of a leader', () => {
    expect(ledTeams(LEADER, [PLACES.teamA, PLACES.teamB])).toEqual([PLACES.teamA]);
    // A role of the whole organisation opens every team's money and leads none.
    expect(ledTeams(persona('director'), [PLACES.teamA])).toEqual([]);
    expect(ledTeams(MISSIONARY, [PLACES.teamA])).toEqual([]);
  });
});

describe('the place a page is in', () => {
  const placeOf = (pattern: string, who: PortalPerson) =>
    portalSide(at(pattern, who)).flatMap((link) => (link.current ? [link.place] : []));

  test('is marked, for its own page and for those under it', () => {
    const who = person(MISSIONARY, { team: true });
    expect(placeOf('/home', who)).toEqual(['today']);
    expect(placeOf('/trip/[season]', who)).toEqual(['trip']);
    expect(placeOf('/calendar/feed', who)).toEqual(['trip']);
    expect(placeOf('/portal/team/tasks/[task]', who)).toEqual(['team']);
    expect(placeOf('/portal/resources/[resource]', who)).toEqual(['materials']);
  });

  test('is none for the account, which stands behind the picture', () => {
    const who = person(MISSIONARY, { team: true });
    for (const pattern of ['/account', '/account/sessions', '/portal/sync']) {
      expect([pattern, placeOf(pattern, who)]).toEqual([pattern, []]);
    }
  });

  test('every link keeps the language of the address', () => {
    for (const link of portalBar(at('/home', person(LEADER, { team: true })))) {
      expect(link.href).toMatch(/\?lang=ro$/);
    }
  });
});

describe('the Receipt button', () => {
  const leader = person(LEADER, { team: true });

  test('leads a leader to the new receipt of their team', () => {
    expect(portalReceipt(at('/home', leader))).toBe(`/portal/money/${PLACES.teamA}/new?lang=ro`);
  });

  test('leads the leader of several teams to choose one', () => {
    const roles: Actor = {
      ...LEADER,
      assignments: [
        ...LEADER.assignments,
        ...LEADER.assignments
          .filter((each) => each.role === 'team_leader')
          .map((each): Assignment => ({
            ...each,
            scope: { type: 'team', id: PLACES.teamB, season: PLACES.seasonB },
          })),
      ],
    };
    const who = person(roles, { leads: ledTeams(roles, [PLACES.teamA, PLACES.teamB]) });
    expect(portalReceipt(at('/home', who))).toBe('/portal/money?lang=ro');
  });

  test('is not drawn in a session without the second step, nor for whoever may not enter expenses', () => {
    const waiting = at('/home', leader, { actor: { ...LEADER, secondFactor: false } });
    expect(portalReceipt(waiting)).toBeUndefined();
    expect(portalReceipt(at('/home', person(MISSIONARY, { team: true })))).toBeUndefined();
    expect(portalReceipt(at('/home', person(APPLICANT)))).toBeUndefined();
    expect(portalReceipt(at('/home', undefined))).toBeUndefined();
  });
});

describe('the way to the control panel', () => {
  test('is offered to staff, before their second step too', () => {
    expect(opensPanel(persona('director'))).toBe(true);
    expect(opensPanel(persona('coordinator without a second factor'))).toBe(true);
  });

  test('is not offered to a person whose only staff role is Team Leader (repair 44)', () => {
    expect(opensPanel(persona('team leader of team A'))).toBe(false);
    expect(opensPanel(LEADER)).toBe(false);
    // The control: a leader who holds another staff role has it.
    expect(opensPanel(persona('team leader of team A', 'editor'))).toBe(true);
  });

  test('is offered to nobody else', () => {
    expect(opensPanel(MISSIONARY)).toBe(false);
    expect(opensPanel(APPLICANT)).toBe(false);
    expect(opensPanel(undefined)).toBe(false);
  });
});

describe('the way to every page', () => {
  test('each stands under Today, by its own chain', () => {
    for (const [pattern, page] of Object.entries(PORTAL_PAGES)) {
      const chain = portalChainOf(pattern);
      expect([pattern, chain.at(-1), chain[0]]).toEqual([pattern, pattern, '/home']);
      if (pattern !== '/home') expect([pattern, page.parent]).not.toEqual([pattern, undefined]);
    }
  });

  test('a page of the first level under My trip is in its "Also here"', () => {
    const under = Object.entries(PORTAL_PAGES).flatMap(([pattern, page]) =>
      page.parent === '/trip' ? [pattern] : [],
    );
    expect(under.length).toBeGreaterThan(0);
    expect([...ALSO_IN_TRIP]).toEqual(expect.arrayContaining(under));
  });

  test('"Also here" holds what the guards open to the person', () => {
    const links = (actor: Actor | undefined) =>
      portalAlso(actor, t, URL_HERE).map((link) => link.href.replace('?lang=ro', ''));
    expect(links(MISSIONARY)).toEqual([...ALSO_IN_TRIP]);
    // Somebody who waits has no travel to give, no tasks and no season behind them.
    expect(links(APPLICANT)).toEqual(['/calendar', '/checklists', '/surveys', '/applications']);
  });

  // docs/slices/P2-02.md, decision 3: the lists of "More", which was the way to all of these.
  test('every page "More" listed is a place, in "Also here", or behind the picture', () => {
    const listed = [
      '/home',
      '/calendar',
      '/checklists',
      '/travel',
      '/portal/resources',
      '/surveys',
      '/portal/team',
      '/portal/tasks',
      '/chat',
      '/portal/money',
      '/applications',
      '/portal/testimonials',
      '/portal/seasons',
      '/account',
    ];
    const placed = portalSide(at('/home', person(LEADER, { team: true }))).map((link) =>
      link.href.replace('?lang=ro', ''),
    );
    const ways = [...placed, ...ALSO_IN_TRIP, '/account'];
    expect(listed.filter((path) => !ways.includes(path))).toEqual([]);
  });
});

describe('the trail and the link back', () => {
  const who = person(MISSIONARY, { team: true });

  test('a place of the bar has neither', () => {
    for (const pattern of ['/home', '/trip', '/portal/team', '/portal/resources', '/chat']) {
      expect([pattern, portalBackOf(at(pattern, who)), portalTrailOf(at(pattern, who))]).toEqual([
        pattern,
        undefined,
        [],
      ]);
    }
  });

  test('a page under a place leads to it, and the trail begins there', () => {
    expect(portalBackOf(at('/calendar', who))).toEqual({
      label: t('portal.place.trip'),
      href: '/trip?lang=ro',
    });
    expect(portalTrailOf(at('/calendar', who)).map(({ label }) => label)).toEqual([
      t('portal.place.trip'),
      t('events.portal.title'),
    ]);
  });

  test('a leader, whose bar has no My trip, comes back to Today from their season', () => {
    const leader = person(LEADER, { team: true });
    expect(portalBackOf(at('/trip/[season]', leader))?.href).toBe('/home?lang=ro');
    expect(portalBackOf(at('/trip/[season]', who))).toBeUndefined();
  });
});

test('the picture holds the first letters of the two names, or none', () => {
  expect(initialsOf({ given: 'Ștefan', family: 'Example' })).toBe('ȘE');
  expect(initialsOf({ given: ' nadia', family: '' })).toBe('N');
  // A letter written as a letter and its mark stays one.
  expect(initialsOf({ given: 'S\u0326tefan', family: 'Example' })).toBe('S\u0326E');
  expect(initialsOf(undefined)).toBe('');
});
