// The frame of the control panel (src/layouts/Panel.astro; docs/slices/P1-22.md, sections 2, 3.0, 3.1 and 3.9): the
// places with the thin line between the season's and the organisation's, the season button and its list, the menu of
// the person's picture, both popovers and no `details`, what waits beside Today and no bell, the list of Settings by
// guard, and the old address of "More". The database is a stand-in that answers the frame's own reads; every name
// is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { type Locale, translator } from '@platform/i18n';

import SeasonPick from '../src/components/panel/SeasonPick.astro';
import Panel from '../src/layouts/Panel.astro';
import type { AppServices } from '../src/middleware.ts';
import MorePage from '../src/pages/admin/more.astro';
import SettingsPage from '../src/pages/admin/settings/index.astro';
import { placeOfPath, SECTIONS } from '../src/panel/nav.ts';
import type * as Waiting from '../src/panel/waiting.ts';
import { loadSettings } from '../src/settings.ts';

const counted = vi.hoisted(() => ({
  waits: undefined as Waiting.Waits | undefined,
}));

vi.mock('../src/panel/waiting.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof Waiting>();
  return { ...actual, readWaits: () => Promise.resolve(counted.waits) };
});

const SETTINGS = loadSettings({
  APP_ORIGIN: 'https://app.example.org',
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
});

const DAYS = {
  registration_opens_on: '2027-02-01',
  registration_closes_on: '2027-05-31',
  training_day: '2027-07-10',
  starts_on: '2027-08-02',
  ends_on: '2027-08-13',
  evaluation_day: null,
};
const FEATURED = {
  id: PLACES.seasonA,
  slug: 'example-2027',
  name: { en: 'Example Camps 2027', ro: 'Tabere exemplu 2027' },
  state: 'registration_open',
  featured: true,
  today: '2027-03-01',
  ...DAYS,
};
const PAST = {
  ...FEATURED,
  id: PLACES.seasonB,
  slug: 'example-2025',
  name: { en: 'Example Camps 2025', ro: 'Tabere exemplu 2025' },
  state: 'archived',
  featured: false,
};

/** A database that holds one person's name and `seasons`, and nothing else. */
function poolWith(seasons: readonly object[]) {
  const client = {
    query: (statement: string | { text: string }) => {
      const text = typeof statement === 'string' ? statement : statement.text;
      const rows = text.includes('from person where id')
        ? [{ given_name: 'Ana', family_name: 'Example' }]
        : /from season\s+order by featured/.test(text)
          ? seasons
          : [];
      return Promise.resolve({ rows, rowCount: rows.length });
    },
    release: (): void => undefined,
  };
  return { connect: () => Promise.resolve(client), query: client.query };
}

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return actor;
}

const ADMIN = persona('system admin');

interface Ask {
  actor?: Actor;
  path?: string;
  /** What the database holds; `unread` when it does not answer. */
  seasons?: readonly object[] | 'unread';
  locale?: Locale;
  page?: unknown;
  props?: Record<string, unknown>;
}

function localsOf(actor: Actor, seasons: readonly object[] | 'unread'): App.Locals {
  return {
    settings: SETTINGS,
    requestId: 'example-request-id',
    access: {
      session: {
        sub: 'user-example',
        signedInAt: 1_800_000_000_000,
        handle: 'ana_example',
        verifiedEmail: undefined,
      },
      person: actor.person,
      actor,
      decision: undefined,
    },
    services: () => {
      if (seasons === 'unread') throw new Error('no database');
      return { pool: poolWith(seasons) } as unknown as AppServices;
    },
  };
}

/** A page of the panel at `path`, or the layout alone under the title "Example title". */
async function draw(ask: Ask = {}): Promise<{ body: string; locals: App.Locals }> {
  const { actor = ADMIN, path = '/admin/applications', seasons = [FEATURED, PAST] } = ask;
  const url = new URL(path, 'https://app.example.org');
  const place = placeOfPath(url.pathname);
  if (place === undefined) throw new Error(`${path} is no page of the panel`);
  const container = await AstroContainer.create();
  const locals = localsOf(actor, seasons);
  const body = await container.renderToString((ask.page ?? Panel) as typeof Panel, {
    request: new Request(url),
    params: place.params,
    locals,
    props: ask.props ?? { title: 'Example title', locale: ask.locale ?? 'en' },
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

const t = translator('en');

beforeEach(() => {
  counted.waits = undefined;
});

describe('the side bar', () => {
  test('holds the seven places in two lists, the season’s and the organisation’s, with the line between', async () => {
    const { body } = await draw();
    const nav = element(body, 'nav', 'class="pn-nav"');
    const lists = [...nav.matchAll(/<ul class="pn-items">([\s\S]*?)<\/ul>/g)].map((list) =>
      [...(list[1] ?? '').matchAll(/<li>([\s\S]*?)<\/li>/g)].map((item) => words(item[1] ?? '')),
    );
    expect(lists).toEqual([
      ['Today', 'People', 'Teams', 'Money'],
      ['Messages', 'Website', 'Settings'],
    ]);
    expect(nav.match(/aria-current="page"/g)).toHaveLength(1);
  });

  test('says beside Today what waits in the season of the frame and in the organisation', async () => {
    counted.waits = {
      seasons: new Map([
        [PLACES.seasonA, 13],
        [PLACES.seasonB, 40],
      ]),
      organisation: 3,
    };
    const count = (body: string): string =>
      words(element(element(body, 'nav', 'class="pn-nav"'), 'span', 'class="pf-count"'));
    expect(count((await draw()).body)).toBe('16 16 wait');
    // An archived season asks for nothing.
    const past = await draw({ path: `/admin/applications?season=${PLACES.seasonB}` });
    expect(count(past.body)).toBe('3 3 wait');
    counted.waits = { seasons: new Map(), organisation: 0 };
    expect((await draw()).body).not.toContain('pf-count');
    // No number is said when one of the readings failed, and there is no bell in any case.
    counted.waits = undefined;
    const none = (await draw()).body;
    expect(none).not.toContain('pf-count');
    expect(none).not.toMatch(/(class|href)="[^"]*(nb-bell|notifications)/i);
  });

  test('a phone has the places in the bar and Website and Settings first in the sheet', async () => {
    const { body } = await draw();
    expect(
      hrefs(element(body, 'nav', 'class="pn-tabbar"')).map((href) => href.split('?')[0]),
    ).toEqual([
      '/admin',
      '/admin/applications',
      `/admin/seasons/${PLACES.seasonA}/teams`,
      '/admin/money',
      '/admin/inbox',
    ]);
    const sheet = element(body, 'div', 'id="pf-me"');
    expect(hrefs(sheet).slice(0, 2)).toEqual(['/admin/pages', '/admin/settings']);
    const treasurer = await draw({ actor: persona('treasurer of the organisation') });
    expect(element(treasurer.body, 'div', 'id="pf-me"')).not.toContain('pf-menu-places');
  });
});

describe('the season button', () => {
  test('says the season on the website, its state and its next day, light', async () => {
    const { body } = await draw();
    const button = element(body, 'button', 'popovertarget="pf-seasons"');
    expect(words(button)).toContain('Example Camps 2027 Registration until 31 May');
    expect(button).not.toContain('pf-season--other');
  });

  test('is dark for another season than the one on the website, and says "Archived"', async () => {
    const { body } = await draw({ path: `/admin/applications?season=${PLACES.seasonB}` });
    const button = element(body, 'button', 'popovertarget="pf-seasons"');
    expect(words(button)).toContain('Example Camps 2025 Archived');
    expect(button).toContain('pf-season--other');
    // The season is carried by every link of the frame.
    for (const href of hrefs(element(body, 'nav', 'class="pn-nav"'))) {
      expect(href, href).toContain(PLACES.seasonB);
    }
  });

  test('its list leads to the page drawn for the other season, and for whoever may, to a new one', async () => {
    counted.waits = { seasons: new Map([[PLACES.seasonA, 16]]), organisation: 0 };
    const { body } = await draw({ path: '/admin/applications?status=accepted&page=3' });
    const list = element(body, 'nav', 'id="pf-seasons"');
    expect(hrefs(list)).toEqual([
      `/admin/applications?status=accepted&season=${PLACES.seasonA}`,
      `/admin/applications?status=accepted&season=${PLACES.seasonB}`,
      '/admin/seasons/new',
      `/admin/seasons/${PLACES.seasonA}`,
    ]);
    expect(words(list)).toContain('Example Camps 2027 Registration until 31 May 16 wait');
    const coordinator = await draw({ actor: persona('coordinator of season A') });
    // A season out of reach is not offered, and neither is a new one.
    const own = element(coordinator.body, 'nav', 'id="pf-seasons"');
    expect(own).not.toContain('Example Camps 2025');
    expect(own).not.toContain('/admin/seasons/new');
  });

  test('a season out of reach in the address is not drawn', async () => {
    const { body } = await draw({
      actor: persona('coordinator of season A'),
      path: `/admin/applications?season=${PLACES.seasonB}`,
    });
    expect(body).not.toContain('Example Camps 2025');
    expect(body).toContain('Example Camps 2027');
  });

  test('before the first season its place leads whoever may to a new one, and no list is drawn', async () => {
    const { body } = await draw({ seasons: [] });
    expect(body).not.toContain('pf-season-words');
    expect(body).not.toContain('id="pf-seasons"');
    expect(hrefs(element(body, 'div', 'class="pf-where"'))).toEqual(['/admin/seasons/new']);
    expect(hrefs(element(body, 'div', 'class="pf-top"'))).toEqual(['/admin/seasons/new']);
    expect(hrefs(element(body, 'nav', 'class="pn-nav"'))).toContain('/admin/applications');
    const treasurer = await draw({
      actor: persona('treasurer of the organisation'),
      seasons: [],
    });
    expect(treasurer.body).not.toContain('pf-where');
    expect(treasurer.body).not.toContain('/admin/seasons/new');
  });

  test('a frame that could not be read offers no new season', async () => {
    const { body } = await draw({ seasons: 'unread' });
    expect(body).not.toContain('pf-where');
    expect(hrefs(element(body, 'nav', 'class="pn-nav"'))).toContain('/admin/applications');
  });
});

describe('the menu of the picture', () => {
  test('holds the stand-in, the portal, the account, the language and the sign-out', async () => {
    const { body } = await draw();
    const menu = element(body, 'div', 'id="pf-me"');
    expect(hrefs(menu)).toEqual(
      expect.arrayContaining(['/admin/delegations', '/home', '/account']),
    );
    expect(menu.match(/class="app-language-button"/g)).toHaveLength(1);
    expect(menu).toMatch(
      /<form[^>]+method="post"[^>]+action="\/auth\/sign-out"|<form[^>]+action="\/auth\/sign-out"[^>]+method="post"/,
    );
    expect(words(menu)).toContain(t('account.signOut'));
    expect(body).toMatch(/<span class="pf-face"[^>]*>\s*AE\s*<\/span>/);
  });

  test('every menu of the frame is a popover its button names, and none a details element', async () => {
    const { body } = await draw();
    for (const id of ['pf-seasons', 'pf-me', 'app-languages-list']) {
      expect(body, id).toMatch(
        new RegExp(
          `<(nav|div)\\b[^>]*id="${id}"[^>]*popover="auto"|<(nav|div)\\b[^>]*popover="auto"[^>]*id="${id}"`,
        ),
      );
      expect(body, id).toContain(`popovertarget="${id}"`);
    }
    expect(body).not.toContain('<details');
    expect(body).not.toMatch(/<script\b/i);
    // The list of the languages stands inside the menu that opens it, so that opening it leaves the menu open.
    expect(element(body, 'div', 'id="pf-me"')).toContain('id="app-languages-list"');
  });

  test('the language is saved on the person and comes back to the page, without the one it names', async () => {
    const { body } = await draw({
      path: '/admin/applications?lang=ro&status=accepted',
      locale: 'ro',
    });
    const form = element(element(body, 'nav', 'id="app-languages-list"'), 'form', '');
    expect(form).toContain('action="/admin/settings/language"');
    expect(form).toContain('value="/admin/applications?status=accepted"');
  });
});

describe('the page under the frame', () => {
  test('a tab of a place has the place’s title and tabs, and "Also here" the pages not merged yet', async () => {
    const { body } = await draw({
      props: { title: t('panel.page.applications'), locale: 'en' },
    });
    expect(words(element(body, 'h1', ''))).toBe('People');
    const tabs = element(body, 'nav', 'class="pk-tabs');
    expect(words(tabs)).toBe('List Arrivals Figures');
    const also = element(body, 'nav', 'class="pf-also-row"');
    expect(hrefs(also).map((href) => href.split('?')[0])).toContain('/admin/people');
    expect(hrefs(also).join(' ')).not.toContain('/export');
  });

  test('a page of a section stands beside the sections, with the link back to them', async () => {
    const { body } = await draw({ path: '/admin/audit' });
    const sections = element(body, 'nav', 'class="pf-sections"');
    expect(words(sections)).toContain(t(SECTIONS.history.label));
    expect(sections.match(/aria-current="page"/g)).toHaveLength(1);
    expect(body).toMatch(/<a class="pn-back" href="\/admin\/settings"/);
    expect((await draw()).body).not.toContain('pf-sections');
  });
});

describe('SeasonPick under the frame', () => {
  const offered = [
    { id: PLACES.seasonA, name: FEATURED.name },
    { id: PLACES.seasonB, name: PAST.name },
  ];

  /** The choice as a page draws it, after its layout read the frame. */
  async function pick(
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
    expect((await pick(PLACES.seasonA, '/admin/money')).trim()).toBe('');
    expect((await pick(PLACES.seasonA, '/admin/money', offered.slice(0, 1))).trim()).toBe('');
  });

  test('stands where a page shows another season, or offers more', async () => {
    expect(await pick(PLACES.seasonB, '/admin/money')).toContain('Example Camps 2025');
    const every = [{ id: '', name: { en: 'Every season' } }, ...offered];
    expect(await pick(PLACES.seasonA, '/admin/statistics', every)).toContain('Every season');
  });
});

describe('/admin/settings', () => {
  const rows = async (actor: Actor): Promise<string> => {
    const { body } = await draw({ actor, path: '/admin/settings', page: SettingsPage, props: {} });
    return element(body, 'div', 'class="pf-settings"');
  };

  test('lists the sections that open for the person, and says which season', async () => {
    const admin = await rows(ADMIN);
    for (const section of Object.values(SECTIONS)) expect(words(admin)).toContain(t(section.label));
    expect(words(admin)).toContain('Example Camps 2027');
    const coordinator = await rows(persona('coordinator of season A'));
    expect(words(coordinator)).toContain(t(SECTIONS.season.label));
    expect(words(coordinator)).not.toContain(t(SECTIONS.health.label));
    expect(hrefs(coordinator)).not.toContain('/admin/system');
  });

  test('says so to a person for whom none opens', async () => {
    const actor: Actor = {
      ...ADMIN,
      assignments: ADMIN.assignments.map((each) => ({ ...each, grants: [] })),
    };
    const { body } = await draw({ actor, path: '/admin/settings', page: SettingsPage, props: {} });
    expect(words(body)).toContain(t('panel.settings.none'));
    expect(body).not.toContain('pf-settings');
  });
});

describe('/admin/more', () => {
  test('leads on to Today, in the language of the address', async () => {
    const { locals } = await draw({ path: '/admin/more?lang=ro', page: MorePage, props: {} });
    expect(locals.seeOther).toBe('/admin?lang=ro');
  });
});
