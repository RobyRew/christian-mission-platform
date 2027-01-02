// The one frame of the app as whoever works in the office has it (src/layouts/One.astro, src/shell/frame.ts;
// docs/slices/P1-23.md, section 3): the side bar with its three groups, the season's card and the menu of its name,
// the views on the title's line and "Also here", what waits beside Today and what is not read beside Messages, the bar
// of a phone, New, the list of Settings by guard, and the old address of "More". portal-nav.render.test.ts holds the
// same frame for whoever goes. The database is a stand-in that answers the frame's own reads; every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { PLACES } from '@platform/core/access/harness';
import { type Locale, translator } from '@platform/i18n';

import SeasonPick from '../src/components/panel/SeasonPick.astro';
import Panel from '../src/layouts/Panel.astro';
import MorePage from '../src/pages/admin/more.astro';
import OldSettingsPage from '../src/pages/admin/settings/index.astro';
import { placeOfPath, SECTIONS, SETTINGS_SECTIONS } from '../src/panel/nav.ts';
import SettingsPage from '../src/pages/settings/index.astro';
import type * as PersonOf from '../src/portal/person.ts';
import { ME_PATH } from '../src/shell/places.ts';
import { ownScripts } from './support/scripts.ts';
import {
  DIRECTOR,
  LAST_YEAR,
  NEXT_YEAR,
  personOf,
  shellLocals,
  type Someone,
  THIS_YEAR,
  type World,
} from './support/shell-world.ts';

const opened = vi.hoisted((): { who: Someone | undefined } => ({ who: undefined }));

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PersonOf>();
  return {
    ...actual,
    portalPerson: () => Promise.resolve(personOf(opened.who ?? ADMIN)),
  };
});

const as = (persona: string): Someone => ({ persona, given: 'Ana', family: 'Exemplu' });
const ADMIN = as('system admin');
const COORDINATOR = as('coordinator of season A');
const TREASURER = as('treasurer of the organisation');

interface Ask extends World {
  who?: Someone;
  path?: string;
  locale?: Locale;
  page?: unknown;
  props?: Record<string, unknown>;
  /** The roles of the request, when they are not those of `who`. */
  actor?: Actor;
}

/** A page of the office at `path`, or the layout alone under the title "Example title". */
async function draw(ask: Ask = {}): Promise<{ body: string; locals: App.Locals }> {
  const { who = ADMIN, path = '/people', page, props, locale = 'en', actor } = ask;
  const url = new URL(path, 'https://app.example.org');
  const place = placeOfPath(url.pathname);
  if (place === undefined) throw new Error(`${path} is no page of the office`);
  opened.who = who;
  const locals = shellLocals(who, ask);
  if (actor !== undefined) locals.access = { ...locals.access, actor };
  const container = await AstroContainer.create();
  const body = await container.renderToString((page ?? Panel) as typeof Panel, {
    request: new Request(url),
    params: place.params,
    locals,
    // A page under a short address says where it stands itself (src/pages/messages/index.astro).
    props: props ?? { title: 'Example title', locale, place: place.pattern },
  });
  return { body, locals };
}

/** The text between the tags, on one line. */
function words(markup: string): string {
  return markup
    .replace(/<svg[\s\S]*?<\/svg>/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The element whose tag holds `mark`, up to its own closing tag. */
function element(body: string, tag: string, mark: string): string {
  const from = body.search(new RegExp(`<${tag}\\b[^>]*${mark}`));
  if (from === -1) return '';
  let depth = 0;
  for (const found of body.slice(from).matchAll(new RegExp(`<(/?)${tag}\\b[^>]*>`, 'g'))) {
    depth += found[1] === '/' ? -1 : 1;
    if (depth === 0) return body.slice(from, from + found.index + found[0].length);
  }
  return '';
}

const hrefs = (markup: string): string[] =>
  [...markup.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((found) =>
    (found[1] ?? '').replace(/&amp;/g, '&'),
  );
const paths = (markup: string): string[] => hrefs(markup).map((href) => href.split('?')[0] ?? '');

const side = (body: string): string => element(body, 'aside', 'class="pn-side"');
const card = (body: string): string => element(side(body), 'div', 'class="sh-season"');
const pick = (body: string): string => element(card(body), '(?:button|p)', 'class="sh-pick"');
const menu = (body: string): string => element(body, 'nav', 'id="sh-seasons"');

const t = translator('en');

beforeEach(() => {
  opened.who = undefined;
  // The deployment has a chat: its number is read (components/chat/load.ts).
  vi.stubEnv('CHAT_SERVICE_SECRET', 'example-chat-service-secret-of-this-test-0001');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('the side bar', () => {
  test('holds the person’s, the season’s in its card, and the organisation’s, in this order', async () => {
    const { body } = await draw({ who: DIRECTOR });
    const lists = [...side(body).matchAll(/<ul class="pn-items">([\s\S]*?)<\/ul>/g)].map((list) =>
      [...(list[1] ?? '').matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((item) =>
        words(item[1] ?? ''),
      ),
    );
    expect(lists).toEqual([
      ['Today', 'Messages'],
      ['Calendar', 'People', 'Teams', 'Money', 'Materials', 'Season settings'],
      ['All people', 'Website', 'Settings'],
    ]);
    // The season's places stand in its card, its settings last after a line.
    expect(words(card(body))).toMatch(/^Season: Example Camps 2027 .* Season settings$/);
    expect(card(body)).toMatch(/<li class="sh-set">/);
    expect(words(side(body))).toContain('The organisation All people');
    expect(side(body).match(/aria-current="page"/g)).toHaveLength(1);
  });

  test('begins with the organisation’s name, which opens the site, and ends with the person', async () => {
    const { body } = await draw({ who: DIRECTOR });
    expect(side(body)).toMatch(/<a class="sh-org" href="https:\/\/example\.org\/[^"]*"/);
    const me = element(side(body), 'a', 'class="sh-me"');
    expect(hrefs(me)).toEqual([ME_PATH]);
    expect(words(me)).toMatch(/ME .*Mircea Exemplu Director$/);
    expect(body.indexOf('class="sh-me"')).toBeGreaterThan(body.indexOf('The organisation'));
  });

  test('says what the person is by the name their role was given in the role editor', async () => {
    const KEEPER: Someone = { ...COORDINATOR, made: 'Keeper of the camp shop' };
    const lineOf = async (who: Someone) => {
      const { body } = await draw({ who });
      return words(element(element(side(body), 'a', 'class="sh-me"'), 'small', ''));
    };
    expect(await lineOf(KEEPER)).toBe('Keeper of the camp shop');
    // The control: a role the platform came with has its name in the language of the page.
    expect(await lineOf(COORDINATOR)).toBe('Coordinator');
  });

  test('says beside Today what waits in the season of the frame and in the organisation', async () => {
    const waits = {
      seasons: new Map([
        [PLACES.seasonA, 13],
        [PLACES.seasonB, 40],
      ]),
      organisation: 3,
    };
    const today = (body: string): string => words(element(side(body), 'a', 'class="pn-item"'));
    expect(today((await draw({ waits })).body)).toBe('Today 16 16 wait');
    // An archived season asks for nothing.
    const path = `/people?season=${PLACES.seasonB}`;
    expect(today((await draw({ waits, path })).body)).toBe('Today 3 3 wait');
    const none = { seasons: new Map<string, number>(), organisation: 0 };
    expect(today((await draw({ waits: none })).body)).toBe('Today');
    // No number is said when one of the readings failed.
    expect(today((await draw()).body)).toBe('Today');
  });

  test('says in the views of Money what waits in each, in the season of the frame', async () => {
    const waits = {
      seasons: new Map([[PLACES.seasonA, 8]]),
      organisation: 0,
      money: {
        expenses: new Map([
          [PLACES.seasonA, 3],
          [PLACES.seasonB, 40],
        ]),
        contributions: new Map([[PLACES.seasonA, 5]]),
      },
    };
    const views = (body: string): string => words(element(body, 'nav', 'id="sh-views"'));
    expect(views((await draw({ waits, path: '/money' })).body)).toBe(
      'Overview Expenses 3 3 wait Contributions 5 5 wait',
    );
    // An archived season asks for nothing.
    const path = `/money?season=${PLACES.seasonB}`;
    expect(views((await draw({ waits, path })).body)).toBe('Overview Expenses Contributions');
    // No number is said when one of the readings failed.
    expect(views((await draw({ path: '/money' })).body)).toBe('Overview Expenses Contributions');
  });

  test('has no bell: what is not read stands beside Messages, what is to be answered, notices and chat together', async () => {
    const messages = (body: string): string =>
      [...side(body).matchAll(/<a class="pn-item"[\s\S]*?<\/a>/g)].map(([link]) =>
        words(link),
      )[1] ?? '';
    const { body } = await draw({ notices: 2, chat: 3 });
    expect(messages(body)).toBe('Messages 5 Unread: 5');
    expect(body).not.toMatch(/nb-bell/);
    const waits = { seasons: new Map<string, number>(), organisation: 4, messages: 4 };
    expect(messages((await draw({ notices: 2, chat: 3, waits })).body)).toBe(
      'Messages 9 Unread: 9',
    );
    // On its page each view says its own, and so does "For me" in the row under the title.
    const inbox = await draw({ notices: 2, chat: 3, path: '/messages' });
    expect(words(element(inbox.body, 'nav', 'id="sh-views"'))).toBe(
      'Inbox Chat 3 Unread: 3 Sent Surveys',
    );
    expect(words(element(inbox.body, 'nav', 'id="sh-also"'))).toMatch(
      /^Also here For me 2 Unread: 2 Subscribers/,
    );
    expect(words(element(inbox.body, 'button', 'class="sh-also-button"'))).toBe(
      'Also here 2 Unread: 2',
    );
    // The page itself, whose rows are read as they are seen, says no number.
    const own = await draw({ notices: 2, chat: 3, path: '/messages/for-me' });
    expect(words(element(own.body, 'nav', 'id="sh-also"'))).toMatch(
      /^Also here For me Subscribers/,
    );
  });

  test('has no menu behind the picture, no sign-out and no way to another part of the app', async () => {
    const { body } = await draw();
    expect(body).not.toContain('sign-out');
    expect(body).not.toContain('app-language');
    expect(hrefs(side(body))).not.toContain('/home');
    expect(body).not.toMatch(/control panel|portal</i);
  });
});

describe('the season’s card', () => {
  test('says the season, its state and its next day, over its own sea', async () => {
    const { body } = await draw();
    expect(words(pick(body))).toBe('Season: Example Camps 2027 Registration until 15 May');
    // The second of three years, so the second colour.
    expect(card(body)).toMatch(/class="sh-sea" data-season="green"/);
    // On a phone the name stands on the page only while it is another season than the one that stands anyway.
    expect(body).not.toContain('sh-carried');
  });

  test('is grey for an archived season, which every link of the frame then carries', async () => {
    const { body } = await draw({ path: `/people?season=${PLACES.seasonB}` });
    expect(words(pick(body))).toBe('Season: Example Camps 2026 Archived');
    expect(card(body)).toMatch(/class="sh-sea" data-season="grey"/);
    expect(words(element(body, 'button', 'class="sh-carried"'))).toBe('Season: Example Camps 2026');
    for (const href of hrefs(card(body))) expect(href, href).toContain(PLACES.seasonB);
  });

  test('opens the seasons: each at the page drawn, with its state and what waits, and New season', async () => {
    const { body } = await draw({
      path: '/people?status=accepted&page=3',
      waits: {
        seasons: new Map([
          [PLACES.seasonA, 16],
          [PLACES.seasonB, 40],
        ]),
        organisation: 0,
      },
    });
    expect(pick(body)).toContain('popovertarget="sh-seasons"');
    expect(hrefs(menu(body))).toEqual([
      `/people?status=accepted&season=${PLACES.seasonA}`,
      `/people?status=accepted&season=${NEXT_YEAR.id}`,
      `/people?status=accepted&season=${PLACES.seasonB}`,
      '/admin/seasons/new',
    ]);
    expect(words(menu(body))).toContain('Example Camps 2027 Registration until 15 May 16 wait');
    // An archived season asks for nothing.
    expect(words(menu(body))).not.toContain('40');
    expect(menu(body).match(/aria-current="true"/g)).toHaveLength(1);
    expect(menu(body).match(/class="sh-sea sh-sea--small"/g)).toHaveLength(3);
  });

  test('has no menu for whoever has one season and may not make another', async () => {
    const { body } = await draw({ who: COORDINATOR, seasons: [THIS_YEAR] });
    expect(pick(body)).toMatch(/^<p/);
    expect(menu(body)).toBe('');
    // The control: the same season for whoever may make one.
    const admin = await draw({ seasons: [THIS_YEAR] });
    expect(pick(admin.body)).toMatch(/^<button/);
    expect(hrefs(menu(admin.body))).toContain('/admin/seasons/new');
  });

  test('offers no season out of reach, in the menu or by an address', async () => {
    const { body } = await draw({
      who: COORDINATOR,
      path: `/people?season=${PLACES.seasonB}`,
    });
    expect(body).not.toContain('Example Camps 2026');
    expect(words(pick(body))).toContain('Example Camps 2027');
  });

  test('before the first season leads whoever may to make one, and names nothing for the others', async () => {
    const { body } = await draw({ seasons: [] });
    expect(element(card(body), 'a', 'class="sh-pick"')).toContain('href="/admin/seasons/new"');
    expect(menu(body)).toBe('');
    expect(paths(card(body))).toContain('/people');
    const treasurer = await draw({ who: TREASURER, seasons: [] });
    expect(card(treasurer.body)).not.toContain('sh-pick');
    expect(treasurer.body).not.toContain('/admin/seasons/new');
    expect(paths(card(treasurer.body))).toContain('/money');
  });

  test('a frame that could not be read offers no new season, and keeps the places', async () => {
    const { body } = await draw({ seasons: 'unread' });
    expect(card(body)).not.toContain('sh-pick');
    expect(paths(card(body))).toContain('/people');
  });
});

describe('a phone', () => {
  const bar = (body: string): string => element(body, 'nav', 'class="pn-tabbar"');

  test('has four places and Menu, which opens the side bar with the same groups', async () => {
    const { body } = await draw({ who: DIRECTOR });
    expect(paths(bar(body))).toEqual(['/', '/messages', '/people', '/teams']);
    expect(bar(body)).toMatch(/<button[^>]*popovertarget="sh-menu"/);
    expect(side(body)).toMatch(/^<aside[^>]*id="sh-menu"[^>]*popover="auto"/);
    // Menu is marked on a page whose place is not in the bar, and not on one whose place is.
    const button = (markup: string) => element(bar(markup), 'button', '');
    expect(button(body)).not.toContain('aria-current');
    const money = await draw({ who: DIRECTOR, path: '/money' });
    expect(button(money.body)).toContain('aria-current="true"');
  });

  test('has every place in the bar of whoever has five at most, and no Menu', async () => {
    const { body } = await draw({ who: TREASURER, path: '/money' });
    expect(words(bar(body))).toBe('Today Messages Calendar Money Materials');
    expect(body).not.toContain('popovertarget="sh-menu"');
    expect(side(body)).not.toMatch(/^<aside[^>]*popover/);
  });

  test('has the season under the title of Today', async () => {
    const { body } = await draw({ who: DIRECTOR, path: '/admin' });
    expect(words(element(body, 'button', 'class="sh-strip"'))).toBe(
      'Season: Example Camps 2027 Registration until 15 May',
    );
    expect((await draw({ who: DIRECTOR })).body).not.toContain('sh-strip"');
  });
});

describe('the title', () => {
  test('is the place’s, with its views, and "Also here" holds the pages not merged yet', async () => {
    const { body } = await draw({
      props: { title: t('panel.place.people'), locale: 'en' },
    });
    expect(words(element(body, 'h1', ''))).toBe('People');
    expect(words(element(body, 'nav', 'id="sh-views"'))).toBe('Table Arrivals Figures');
    expect(element(body, 'nav', 'id="sh-views"').match(/aria-current="page"/g)).toHaveLength(1);
    // The pages it had there are its views, its groups and its sheets now (docs/slices/P1-23.md, section 4).
    expect(body).not.toContain('id="sh-also"');
    const inbox = await draw({ path: '/messages' });
    const also = element(inbox.body, 'nav', 'id="sh-also"');
    expect(words(also)).toContain('Subscribers');
    // A place of its own is none of them.
    expect(hrefs(also).join(' ')).not.toMatch(/\/admin\/people/);
  });

  test('on a page that is none of the views, the button of a phone has the name of the place', async () => {
    const button = (body: string) => words(element(body, 'button', 'class="sh-views-button"'));
    const subscribers = await draw({ path: '/messages/subscribers' });
    expect(button(subscribers.body)).toBe('Messages');
    expect(element(subscribers.body, 'nav', 'id="sh-views"')).not.toContain('aria-current');
    // The control: on a view it has the name of the view, and says to a reader what it is a view of.
    expect(button((await draw({ path: '/messages' })).body)).toBe('Messages: Inbox');
  });

  test('of a page inside a place has the way back before it, and no views', async () => {
    const { body } = await draw({ path: `/everyone/${PLACES.seasonA}` });
    expect(body).toMatch(/<a class="pn-back" href="\/everyone"[^>]*title="All people"/);
    expect(body).not.toContain('id="sh-views"');
    expect((await draw()).body).not.toContain('class="pn-back"');
  });

  test('of Today ends with New, a menu of what the person may make', async () => {
    const make = (body: string) => element(body, 'nav', 'id="sh-new"');
    const director = make((await draw({ who: DIRECTOR, path: '/admin' })).body);
    expect(words(director)).toBe(
      'New message New event New team New expense New material New testimonial New survey Close',
    );
    expect(paths(director)).toContain('/messages/new');
    const treasurer = make((await draw({ who: TREASURER, path: '/admin' })).body);
    expect(treasurer).toContain('/money/expenses/new');
    expect(words(treasurer)).not.toContain('New team');
    expect((await draw({ who: DIRECTOR })).body).not.toContain('id="sh-new"');
  });

  test('a page of a section of Settings stands beside the sections', async () => {
    const { body } = await draw({ path: '/settings/access' });
    const sections = element(body, 'nav', 'class="sh-sections"');
    expect(words(sections)).toContain(t(SECTIONS.history.label));
    expect(sections.match(/aria-current="page"/g)).toHaveLength(1);
    expect(sections).toMatch(/<a[^>]*href="\/settings\/access"[^>]*aria-current="page"/);
    expect(body).toMatch(/<a class="pn-back" href="\/settings"/);
    expect((await draw()).body).not.toContain('sh-sections');
  });
});

test('every menu of the frame is a popover its button names, and nothing needs a script but the search', async () => {
  const today = await draw({ who: DIRECTOR, path: '/admin' });
  const people = await draw({ who: DIRECTOR });
  const inbox = await draw({ who: DIRECTOR, path: '/messages' });
  for (const id of ['sh-menu', 'sh-seasons', 'sh-new', 'sh-views', 'sh-also', 'pf-search']) {
    const { body } = id === 'sh-new' ? today : id === 'sh-also' ? inbox : people;
    expect(body, id).toMatch(
      new RegExp(
        `<(\\w+)\\b[^>]*id="${id}"[^>]*popover="auto"|<(\\w+)\\b[^>]*popover="auto"[^>]*id="${id}"`,
      ),
    );
    expect(body, id).toContain(`popovertarget="${id}"`);
  }
  for (const { body } of [today, people, inbox]) {
    expect(body).not.toContain('<details');
    expect(ownScripts(body)).toEqual([]);
  }
});

describe('SeasonPick under the frame', () => {
  const offered = [
    { id: PLACES.seasonA, name: THIS_YEAR.name },
    { id: PLACES.seasonB, name: LAST_YEAR.name },
  ];

  /** The choice as a page draws it, after its layout read the frame. */
  async function choice(
    season: string,
    path: string,
    seasons: readonly { id: string; name: { en: string; ro?: string } }[] = offered,
  ): Promise<string> {
    const { locals } = await draw({ path });
    const container = await AstroContainer.create();
    return container.renderToString(SeasonPick, {
      locals,
      props: { seasons, season, url: new URL(path, 'https://app.example.org') },
    });
  }

  test('says nothing where the frame says the season', async () => {
    expect((await choice(PLACES.seasonA, '/money')).trim()).toBe('');
    expect((await choice(PLACES.seasonA, '/money', offered.slice(0, 1))).trim()).toBe('');
  });

  test('stands where a page shows another season, or offers more', async () => {
    expect(await choice(PLACES.seasonB, '/money')).toContain('Example Camps 2026');
    const every = [{ id: '', name: { en: 'Every season' } }, ...offered];
    expect(await choice(PLACES.seasonA, '/money/contributions', every)).toContain('Every season');
  });
});

describe('/settings', () => {
  const rows = async (who: Someone): Promise<string> => {
    const { body } = await draw({ who, path: '/settings', page: SettingsPage, props: {} });
    return element(body, 'ul', 'class="sx-rows"');
  };

  test('lists the sections of the organisation that open for the person, in their order, and none of a season', async () => {
    const admin = await rows(ADMIN);
    const names = [...admin.matchAll(/<span class="sx-name">([^<]*)</g)].map((found) => found[1]);
    expect(names).toEqual(SETTINGS_SECTIONS.map((section) => t(SECTIONS[section].label)));
    expect(names).toEqual([
      'Access',
      'Places',
      'Churches and regions',
      'Automatic emails',
      'Contact form',
      'Personal data',
      'History',
      'Server',
    ]);
    expect(admin).not.toContain('/admin/seasons');
    const coordinator = await rows(as('coordinator of the organisation'));
    expect(words(coordinator)).not.toContain(t(SECTIONS.server.label));
    expect(hrefs(coordinator)).not.toContain('/admin/system');
  });

  test('says so to a person for whom none opens', async () => {
    const { actor } = shellLocals(ADMIN).access;
    if (actor === undefined) throw new Error('The admin has roles');
    const { body } = await draw({
      actor: { ...actor, assignments: actor.assignments.map((each) => ({ ...each, grants: [] })) },
      path: '/settings',
      page: SettingsPage,
      props: {},
    });
    expect(words(body)).toContain(t('panel.settings.none'));
    expect(body).not.toContain('sx-rows');
  });

  test('is where the address of before leads, in one step, with its language and its season', async () => {
    const { locals } = await draw({
      path: `/admin/settings?lang=ro&season=${PLACES.seasonB}`,
      page: OldSettingsPage,
      props: {},
    });
    const [path, query = ''] = (locals.seeOther ?? '').split('?');
    expect(path).toBe('/settings');
    const asked = new URLSearchParams(query);
    expect(asked.get('lang')).toBe('ro');
    expect(asked.get('season')).toBe(PLACES.seasonB);
  });
});

describe('/admin/more', () => {
  test('leads to the start of the app, in the language of the address (P1-23, 2)', async () => {
    const { locals } = await draw({ path: '/admin/more?lang=ro', page: MorePage, props: {} });
    expect(locals.seeOther).toBe('/?lang=ro');
  });
});
