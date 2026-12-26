// The menu of somebody who goes, as data (src/portal/nav.ts, src/shell/frame.ts; docs/slices/P1-23.md, section 3): the
// places each person is drawn, the bar of their phone, who has the Receipt button and a part in the office, and that
// every page of a person's own stands under Today. A refusal has its control beside it. Every id and name is invented.
import { describe, expect, test } from 'vitest';

import type { Actor, Assignment } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';

import {
  backOf,
  chainOf,
  currentPlace,
  type NavContext,
  PANEL_HOME,
  placesOf,
} from '../src/panel/nav.ts';
import {
  ALSO_IN_TRIP,
  hasMenu,
  opensPanel,
  ownPages,
  PORTAL_HOME,
  PORTAL_PAGES,
  portalAlso,
  portalPageOf,
  portalReceipt,
} from '../src/portal/nav.ts';
import { initialsOf, ledTeams, type PortalPerson } from '../src/portal/person.ts';
import { barOf } from '../src/shell/frame.ts';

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

/** Where `who` stands on the page of `pattern`: nobody of the office, with a chat or without. */
function at(pattern: string, who: PortalPerson | undefined, chat = true): NavContext {
  return {
    actor: { person: 'example', secondFactor: false, assignments: [] },
    own: ownPages(who, chat),
    place: { pattern, params: {} },
    t,
    url: URL_HERE,
  };
}

const placesAt = (who: PortalPerson | undefined, chat = true) =>
  placesOf(at(PORTAL_HOME, who, chat)).map((link) => link.place);

/** The places of a phone's bar for `who`. */
const barFor = (who: PortalPerson | undefined, chat = true) =>
  barOf(placesOf(at(PORTAL_HOME, who, chat)), {
    office: false,
    leads: (who?.leads.length ?? 0) > 0,
  });
const names = ({ bar }: ReturnType<typeof barOf>) => bar.map((link) => link.place);

describe('the places of a person', () => {
  test('somebody who applied and waits has no menu', () => {
    expect(hasMenu(person(APPLICANT))).toBe(false);
    expect(hasMenu(person(undefined))).toBe(false);
    // The control: whoever goes, and whoever came before, who keeps it when they apply again.
    expect(hasMenu(person(MISSIONARY))).toBe(true);
    expect(hasMenu(person(persona('alumni of season B')))).toBe(true);
    expect(hasMenu(person(persona('alumni of season B', 'applicant of season A')))).toBe(true);
  });

  test('somebody who goes has My trip and Materials in the season, and Team once it is published', () => {
    expect(placesAt(person(MISSIONARY))).toEqual(['today', 'messages', 'trip', 'materials']);
    expect(placesAt(person(MISSIONARY, { team: true }))).toEqual([
      'today',
      'messages',
      'trip',
      'teams',
      'materials',
    ]);
  });

  test('a leader has Money too', () => {
    expect(placesAt(person(LEADER, { team: true }))).toEqual([
      'today',
      'messages',
      'trip',
      'teams',
      'money',
      'materials',
    ]);
  });

  test('a deployment without a chat has Messages all the same, for what the platform tells', () => {
    expect(placesAt(person(MISSIONARY), false)).toContain('messages');
  });

  test('a person whose roles could not be read has what a session opens', () => {
    expect(placesAt(undefined)).toEqual(['today', 'messages', 'trip', 'teams']);
  });
});

describe('the bar of a phone', () => {
  test('has every place of whoever goes, in the order of docs/slices/P1-23.md, and no Menu', () => {
    const goes = barFor(person(MISSIONARY, { team: true }));
    expect(names(goes)).toEqual(['today', 'trip', 'teams', 'materials', 'messages']);
    expect(goes.menu).toBe(false);
  });

  test('of a leader has Money in the place of My trip, which opens from Today', () => {
    const leads = barFor(person(LEADER, { team: true }));
    expect(names(leads)).toEqual(['today', 'teams', 'money', 'materials', 'messages']);
    expect(leads.menu).toBe(false);
  });

  test('of the office has four places and Menu, and one of five places or fewer has them all', () => {
    const office = (...roles: string[]) => {
      const actor = persona(...roles);
      return barOf(
        placesOf({
          ...at(PANEL_HOME, person(actor)),
          actor,
          season: { id: PLACES.seasonA, carried: false },
        }),
        { office: true, leads: false },
      );
    };
    const director = office('director');
    expect(names(director)).toEqual(['today', 'messages', 'people', 'teams']);
    expect(director.menu).toBe(true);
    const treasurer = office('treasurer of the organisation');
    expect(names(treasurer)).toEqual(['today', 'messages', 'calendar', 'money', 'materials']);
    expect(treasurer.menu).toBe(false);
  });

  test('has no more than five places for anybody', () => {
    const all = PERSONAS.flatMap((each) => {
      const actor = actorOf(each);
      return actor === undefined ? [] : [actor];
    });
    const everything = { ...LEADER, assignments: all.flatMap((actor) => actor.assignments) };
    for (const roles of [...all, everything]) {
      for (const team of [true, false]) {
        expect(barFor(person(roles, { team })).bar.length).toBeLessThanOrEqual(5);
      }
    }
    // The control: the places of the last one are more than a bar holds.
    expect(placesAt(person(everything, { team: true })).length).toBeGreaterThan(5);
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
  const placeOf = (pattern: string, who: PortalPerson) => currentPlace(at(pattern, who));

  test('is marked, for its own page and for those under it', () => {
    const who = person(MISSIONARY, { team: true });
    expect(placeOf('/home', who)).toBe('today');
    expect(placeOf('/trip/[season]', who)).toBe('trip');
    expect(placeOf('/calendar/feed', who)).toBe('trip');
    expect(placeOf('/portal/team/tasks/[task]', who)).toBe('teams');
    expect(placeOf('/portal/resources/[resource]', who)).toBe('materials');
    expect(placeOf('/notifications', who)).toBe('messages');
    expect(placeOf('/chat', who)).toBe('messages');
  });

  test('is none for their own settings, which stand behind the picture', () => {
    const who = person(MISSIONARY, { team: true });
    for (const pattern of ['/me', '/account', '/notifications/settings', '/portal/sync']) {
      expect([pattern, placeOf(pattern, who)]).toEqual([pattern, undefined]);
    }
  });

  test('every link keeps the language of the address', () => {
    for (const link of placesOf(at('/home', person(LEADER, { team: true })))) {
      expect(link.href).toMatch(/\?lang=ro$/);
    }
  });
});

describe('the Receipt button', () => {
  const leader = person(LEADER, { team: true });
  const receipt = (who: PortalPerson | undefined, actor = who?.roles) =>
    portalReceipt({ actor, who, url: URL_HERE });

  test('leads a leader to the new receipt of their team', () => {
    expect(receipt(leader)).toBe(`/portal/money/${PLACES.teamA}/new?lang=ro`);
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
    expect(receipt(who)).toBe('/portal/money?lang=ro');
  });

  test('is not drawn in a session without the second step, nor for whoever may not enter expenses', () => {
    expect(receipt(leader, { ...LEADER, secondFactor: false })).toBeUndefined();
    expect(receipt(person(MISSIONARY, { team: true }))).toBeUndefined();
    expect(receipt(person(APPLICANT))).toBeUndefined();
    expect(receipt(undefined)).toBeUndefined();
  });
});

describe('a part in the office', () => {
  test('have staff, before their second step too', () => {
    expect(opensPanel(persona('director'))).toBe(true);
    expect(opensPanel(persona('coordinator without a second factor'))).toBe(true);
  });

  test('has nobody whose only staff role is Team Leader (docs/slices/P1-22.md, repair 44)', () => {
    expect(opensPanel(persona('team leader of team A'))).toBe(false);
    expect(opensPanel(LEADER)).toBe(false);
    // The control: a leader who holds another staff role has it.
    expect(opensPanel(persona('team leader of team A', 'editor'))).toBe(true);
  });

  test('has nobody else', () => {
    expect(opensPanel(MISSIONARY)).toBe(false);
    expect(opensPanel(APPLICANT)).toBe(false);
    expect(opensPanel(undefined)).toBe(false);
  });
});

describe('the way to every page', () => {
  test('each stands under Today, by its own chain', () => {
    for (const [pattern, page] of Object.entries(PORTAL_PAGES)) {
      const chain = chainOf(pattern, portalPageOf);
      expect([pattern, chain.at(-1), chain[0]]).toEqual([pattern, pattern, '/home']);
      if (pattern !== '/home') expect([pattern, page.parent]).not.toEqual([pattern, undefined]);
    }
  });

  test('a page of the first level under My trip is in its "Also here"', () => {
    // An address of before leads on, and the words of one season are opened from that season.
    const under = Object.entries(PORTAL_PAGES).flatMap(([pattern, page]) =>
      page.parent === '/trip' && page.leadsOn !== true && !pattern.includes('[') ? [pattern] : [],
    );
    expect(under.length).toBeGreaterThan(0);
    expect([...ALSO_IN_TRIP]).toEqual(expect.arrayContaining(under));
  });

  test('"Also here" holds what the guards open to the person', () => {
    const links = (actor: Actor | undefined) =>
      portalAlso(actor, t, URL_HERE).map((link) => {
        // The applications are asked for by name: the bare address leads to Today (src/door.ts).
        if (link.href.startsWith('/applications')) {
          expect(link.href).toBe('/applications?list=all&lang=ro');
        }
        return link.href.replace(/\?.*/, '');
      });
    expect(links(MISSIONARY)).toEqual([...ALSO_IN_TRIP]);
    // Somebody who waits has no travel to give, no tasks and no season behind them.
    expect(links(APPLICANT)).toEqual(['/calendar', '/checklists', '/applications']);
  });
});

describe('the way back', () => {
  const who = person(MISSIONARY, { team: true });
  const back = (pattern: string, whose = who) => backOf(at(pattern, whose), {}, undefined);

  test('a page of the menu has none', () => {
    for (const pattern of ['/home', '/trip', '/portal/team', '/portal/resources', '/chat']) {
      expect([pattern, back(pattern)]).toEqual([pattern, undefined]);
    }
  });

  test('a page under a place leads to it', () => {
    expect(back('/calendar')).toEqual({ label: t('portal.place.trip'), href: '/trip?lang=ro' });
  });

  test('whoever waits is led back to their one page from every other', () => {
    const waits = person(APPLICANT);
    expect(back('/calendar', waits)?.href).toBe('/trip?lang=ro');
    expect(back('/trip', waits)?.href).toBe('/?lang=ro');
    expect(back('/home', waits)).toBeUndefined();
  });
});

test('the picture holds the first letters of the two names, or none', () => {
  expect(initialsOf({ given: 'Ștefan', family: 'Example' })).toBe('ȘE');
  expect(initialsOf({ given: ' nadia', family: '' })).toBe('N');
  // A letter written as a letter and its mark stays one.
  expect(initialsOf({ given: 'S\u0326tefan', family: 'Example' })).toBe('S\u0326E');
  expect(initialsOf(undefined)).toBe('');
});
