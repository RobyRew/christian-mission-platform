// A person's own settings, `/me` (docs/slices/P1-23.md, section 5.1; pages/me/index.astro, components/you/**), and the
// pages that were theirs before, which lead there and take its posts. Drawn with the container API; what the page reads
// of the person is a stand-in (support/you-world.ts), the frame's reads are those of support/shell-world.ts, and a post
// runs its own work over stand-ins of the store. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { IDENTITY_PATHS } from '@platform/core/identity';
import { setMuted } from '@platform/email/notify/store';
import { LOCALE_NAMES, LOCALES, translator } from '@platform/i18n';

import { switchNotice } from '../src/components/notifications/notices.ts';
import { loadOwnRequests } from '../src/components/portal/load.ts';
import { loadYou, standIns, type You } from '../src/components/you/load.ts';
import { YOU_SECTIONS } from '../src/components/you/paths.ts';
import AccountPage from '../src/pages/account.astro';
import DataPage from '../src/pages/account/data.astro';
import SecondStepPage from '../src/pages/account/second-factor.astro';
import SessionsPage from '../src/pages/account/sessions.astro';
import OwnPage from '../src/pages/me/index.astro';
import NotificationsPage from '../src/pages/notifications/settings.astro';
import NoticesPage from '../src/pages/settings/notifications.astro';
import { STAND_IN } from '../src/panel/nav.ts';
import { portalPerson } from '../src/portal/person.ts';
import {
  APPLICANT,
  DIRECTOR,
  GOER,
  LEADER,
  personOf,
  shellLocals,
  type Someone,
} from './support/shell-world.ts';
import {
  COPY_ASKED,
  COPY_DONE,
  CORRECTION_ASKED,
  ERASURE_ASKED,
  FILE,
  GOING,
  OFFICE,
  STANDS_IN,
} from './support/you-world.ts';

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, portalPerson: vi.fn() };
});
vi.mock('../src/portal/actor.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, portalActor: (locals: App.Locals) => Promise.resolve(locals.access.actor) };
});
vi.mock('../src/components/you/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadYou: vi.fn(), standIns: vi.fn() };
});
vi.mock('../src/components/portal/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadOwnRequests: vi.fn() };
});
vi.mock('../src/components/notifications/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, pushKey: () => 'BExampleKeyOfThisServer' };
});
vi.mock('../src/components/notifications/notices.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, switchNotice: vi.fn() };
});
vi.mock('@platform/email/notify/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, setMuted: vi.fn() };
});
vi.mock('../src/applicant.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    asOwn: async (
      pool: { connect: () => Promise<object> },
      _person: string,
      work: (client: object) => Promise<unknown>,
    ) => work(await pool.connect()),
  };
});

const t = translator('en');

interface Asked {
  who?: Someone;
  you?: You;
  /** The person passed the second step in this session. */
  factor?: boolean;
  /** The account has no person. */
  alone?: boolean;
  form?: string;
  headers?: Record<string, string>;
}

type Page = Parameters<Awaited<ReturnType<typeof AstroContainer.create>>['renderToResponse']>[0];

/** The cookies a page set: the container leaves them on the answer, where the server reads them. */
function cookiesOf(response: Response): string[] {
  const cookies = Reflect.get(response, Symbol.for('astro.cookies')) as
    { headers: () => Iterable<string> } | undefined;
  return cookies === undefined ? [] : [...cookies.headers()];
}

async function open(
  page: Page,
  path: string,
  { who = GOER, you = GOING, factor = true, alone = false, form, headers = {} }: Asked = {},
): Promise<{ status: number; body: string; to: string | undefined; cookies: string[] }> {
  vi.mocked(loadYou).mockResolvedValue(you);
  vi.mocked(loadOwnRequests).mockResolvedValue(you.requests);
  vi.mocked(portalPerson).mockResolvedValue(alone ? undefined : personOf(who));
  const locals = shellLocals(who);
  const { access } = locals;
  if (access.actor !== undefined) access.actor = { ...access.actor, secondFactor: factor };
  if (alone) {
    access.actor = undefined;
    access.person = undefined;
  }
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(new URL(path, 'https://app.example.org'), {
      headers: {
        'accept-language': 'en',
        ...(form === undefined
          ? {}
          : {
              'content-type': 'application/x-www-form-urlencoded',
              'content-length': String(form.length),
            }),
        ...headers,
      },
      ...(form === undefined ? {} : { method: 'POST', body: form }),
    }),
    locals,
    partial: false,
  });
  return {
    status: response.status,
    body: await response.text(),
    to: locals.seeOther,
    cookies: cookiesOf(response),
  };
}

const settings = async (asked: Asked = {}, path = '/me'): Promise<string> =>
  (await open(OwnPage, path, asked)).body;

/** What a section of the page holds. */
function part(page: string, name: string): string {
  const from = page.indexOf(`data-you="${name}"`);
  return from === -1 ? '' : page.slice(from, page.indexOf('</section>', from));
}
/** The addresses of the list at the left, in its order. */
function listOf(page: string): string[] {
  const from = page.indexOf('data-you-list');
  const list = page.slice(from, page.indexOf('</nav>', from));
  return [...list.matchAll(/href="#([^"]*)"/g)].map(([, name]) => name ?? '');
}
/** The switch of a row, as its state and the fields it posts. */
function switchOf(
  page: string,
  id: string,
): { on: boolean; fields: [string, string][] } | undefined {
  const button = new RegExp(`<button[^>]*id="${id}"[^>]*>`).exec(page);
  if (button === null) return undefined;
  const form = page.slice(page.lastIndexOf('<form', button.index), button.index);
  return {
    on: button[0].includes('aria-checked="true"'),
    fields: [...form.matchAll(/type="hidden" name="([^"]*)" value="([^"]*)"/g)].map(
      ([, name = '', value = '']): [string, string] => [name, value],
    ),
  };
}
const words = (markup: string): string =>
  markup
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

beforeEach(() => {
  vi.mocked(standIns).mockReset().mockResolvedValue([]);
  vi.mocked(setMuted).mockReset().mockResolvedValue(undefined);
  vi.mocked(switchNotice).mockReset();
});

describe('the sections', () => {
  test('stand in one order, each in the list and once on the page', async () => {
    const page = await settings({ who: DIRECTOR, you: OFFICE });
    expect(listOf(page)).toEqual([...YOU_SECTIONS]);
    for (const name of YOU_SECTIONS) {
      expect(page.split(`id="${name}"`), name).toHaveLength(2);
      expect(page, name).toContain(`aria-labelledby="${name}-title"`);
    }
    // The one the page opens at is marked.
    expect(page).toMatch(/<a class="yo-item" href="#appearance" aria-current="true">/);
  });

  test('the stand-in is there for whoever may have one, and the keys for the office', async () => {
    const own = YOU_SECTIONS.filter((name) => name !== 'stand-in' && name !== 'keys');
    for (const who of [GOER, APPLICANT]) {
      const page = await settings({ who });
      expect([who.given, listOf(page)]).toEqual([who.given, own]);
      expect(page).not.toContain(STAND_IN);
    }
    expect(standIns).not.toHaveBeenCalled();
    // Before the second step the office has neither, as the guards of its pages ask.
    const before = await settings({ who: DIRECTOR, you: OFFICE, factor: false });
    expect(listOf(before)).toEqual(own);
  });

  // docs/slices/P1-24.md, section 6.
  test('My calendars: each link with the day it was read and a Stop that comes back here, and the way to add one', async () => {
    const page = await settings({ who: GOER });
    const part = page.slice(
      page.indexOf('data-you="calendars"'),
      page.indexOf('data-you="sign-in"'),
    );
    expect(words(part)).toContain('iPhone, iPad or Mac Last read on 3 July');
    expect(part).toContain('<form method="post" action="/calendar/feed">');
    expect(part).toContain('name="action" value="feed.stop"');
    expect(part).toContain(`name="link" value="${GOING.calendars[0]?.id ?? ''}"`);
    expect(part).toContain('name="from" value="me"');
    expect(words(part)).toContain('Four more can be added.');
    expect(part).toMatch(/<a class="[^"]*pk-button[^"]*" href="\/calendar\/feed">/);

    const link = GOING.calendars[0];
    if (link === undefined) throw new Error('No link to draw');
    const five = [1, 2, 3, 4, 5].map((each) => ({ ...link, id: `${link.id}${String(each)}` }));
    const full = await settings({ who: GOER, you: { ...GOING, calendars: five } });
    expect(full).toContain(t('events.refused.too_many'));
    expect(full).not.toMatch(/<a class="[^"]*pk-button[^"]*" href="\/calendar\/feed">/);
  });

  test('Sign out is a post to the sign-out, under the list and at the foot of the page', async () => {
    for (const who of [DIRECTOR, GOER, APPLICANT]) {
      const page = await settings({ who });
      const forms = page.match(
        new RegExp(`<form method="post" action="${IDENTITY_PATHS.signOut}"`, 'g'),
      );
      expect(forms).toHaveLength(2);
    }
  });

  test('says who the person is, and names neither their team nor its place', async () => {
    const page = await settings({ who: GOER });
    const own = page.slice(page.indexOf('class="yo"'), page.indexOf('</main>'));
    expect(own).toContain('Ana Exemplu');
    expect(own).toContain(t('roles.role.missionary'));
    expect(own).toContain('ana@example.org');
    expect(own).not.toContain(GOER.team?.name ?? 'a team');
  });

  test('names a role made in the role editor as the side bar does', async () => {
    const made = 'Keeper of the camp shop';
    const page = await settings({ who: { ...DIRECTOR, made }, you: OFFICE });
    const who = page.slice(page.indexOf('class="yo-who"'), page.indexOf('id="appearance"'));
    expect(words(who)).toContain(made);
    expect(page).toMatch(
      new RegExp(`class="sh-me-words">\\s*<strong>[^<]*</strong>\\s*<small>${made}`),
    );
  });

  test('a failure of the read is answered 500, without the settings', async () => {
    vi.mocked(loadYou).mockReset();
    const container = await AstroContainer.create();
    vi.mocked(portalPerson).mockResolvedValue(personOf(GOER));
    vi.mocked(loadYou).mockRejectedValue(new Error('example'));
    const response = await container.renderToResponse(OwnPage, {
      request: new Request('https://app.example.org/me'),
      locals: shellLocals(GOER),
      partial: false,
    });
    expect(response.status).toBe(500);
    const body = await response.text();
    expect(body).toContain(t('error.server.text'));
    expect(body).not.toContain('data-you=');
  });
});

describe('Appearance', () => {
  test('is three links of the server, the one that stands marked', async () => {
    const appearance = part(await settings(), 'appearance');
    const links = [
      ...appearance.matchAll(/<a class="yo-look" href="([^"]*)"( aria-current="true")?/g),
    ];
    expect(links.map(([, href, current]) => [href, current !== undefined])).toEqual([
      ['/me?appearance=light', false],
      ['/me?appearance=dark', false],
      ['/me?appearance=device', true],
    ]);
    // Each shows the app in its own colours, the last in both.
    expect(appearance.match(/data-theme="light"/g)).toHaveLength(4);
    expect(appearance.match(/data-theme="dark"/g)).toHaveLength(4);
    // Each sky is filled by the one of its own drawing: two of one name would both have the colours of the first.
    const skies = [...appearance.matchAll(/<linearGradient id="([^"]*)"/g)].map(([, id]) => id);
    expect(new Set(skies).size).toBe(4);
    for (const id of skies) expect(appearance.split(`fill="url(#${id})"`)).toHaveLength(2);
  });

  test('a choice leads back to the page without the word in its address', async () => {
    const chosen = await open(OwnPage, '/me?appearance=dark&lang=ro');
    expect(chosen.to).toBe('/me?lang=ro#appearance');
    expect(chosen.body).not.toContain('data-you');
  });
});

describe('Language', () => {
  test('is three buttons in their own names, the saved one pressed, posted where it was', async () => {
    const you = { ...GOING, profile: GOING.profile && { ...GOING.profile, locale: 'ro' as const } };
    const language = part(await settings({ you }), 'language');
    expect(language).toContain('method="post" action="/account"');
    for (const locale of LOCALES) {
      const button = new RegExp(
        `<button type="submit"[^>]*name="locale" value="${locale}" lang="${locale}" aria-pressed="(true|false)"`,
      ).exec(language);
      expect(button?.[1]).toBe(String(locale === 'ro'));
      expect(language).toContain(LOCALE_NAMES[locale]);
    }
  });

  test('is a link for an account no person is linked to, which has none saved', async () => {
    const language = part(
      await settings({ alone: true, you: { ...GOING, profile: null } }),
      'language',
    );
    expect(language).not.toContain('<form');
    expect(language).toContain('href="?lang=ro#language"');
  });

  test('a post of the old address leads to the section, and a read of it to the page', async () => {
    expect((await open(AccountPage, '/account?lang=es')).to).toBe('/me?lang=es');
    const refused = await open(AccountPage, '/account', { form: 'locale=xx' });
    expect([refused.status, refused.to]).toEqual([400, undefined]);
    expect(refused.body).toContain(t('portal.account.refused'));
    expect(refused.body).toContain('href="/me#language"');
  });
});

describe('Notifications', () => {
  test('a row for each subject: a switch where there is a choice, Always where there is none', async () => {
    const page = await settings({ who: DIRECTOR, you: OFFICE });
    expect(switchOf(page, 'tell-applications-email')).toEqual({
      on: true,
      fields: [
        ['action', 'notice'],
        ['kind', 'application_digest'],
        ['enabled', 'false'],
      ],
    });
    expect(switchOf(page, 'tell-inbox-email')?.on).toBe(false);
    // One switch of the app holds every kind of its subject.
    expect(switchOf(page, 'tell-tasks-app')).toEqual({
      on: true,
      fields: [
        ['action', 'mute'],
        ['kind', 'task_assigned'],
        ['kind', 'task_due'],
        ['kind', 'event_reminder'],
        ['kind', 'event_changed'],
        ['muted', 'true'],
      ],
    });
    const row = (name: string): string => {
      const from = page.indexOf(`id="tell-${name}"`);
      return page.slice(from, page.indexOf('</li>', from));
    };
    expect(words(row('announcements'))).toContain('Email: Always');
    expect(switchOf(page, 'tell-announcements-email')).toBeUndefined();
    expect(words(row('account'))).toContain('Email: Always');
    // A switch is named by its row and by its way.
    expect(row('tasks')).toContain('aria-labelledby="tell-tasks-name tell-email"');
    expect(row('tasks')).toContain('aria-labelledby="tell-tasks-name tell-app"');
    // What the script says when the server was not reached stands on the form, in the language of the page.
    expect(row('tasks')).toContain(`data-you-offline="${t('portal.offline.title')}"`);
  });

  test('the devices that are notified are named, each with the button that removes it', async () => {
    const notifications = part(await settings(), 'notifications');
    expect(notifications).toContain('id="push-form"');
    expect(notifications).toContain('data-key="BExampleKeyOfThisServer"');
    expect(notifications).toMatch(/name="action" value="remove"/);
    expect(notifications).toContain('name="id" value="d0000001-0000-4000-8000-000000000001"');
  });

  test('whoever has no menu finds the list of what they were told here', async () => {
    const waits = await settings({ who: APPLICANT });
    expect(part(waits, 'notifications')).toContain('href="/notifications"');
    expect(waits).not.toContain('class="sh-dock"');
    // The control: whoever goes has the list under Messages.
    expect(part(await settings({ who: GOER }), 'notifications')).not.toContain(
      'href="/notifications"',
    );
  });

  test('an account no person is linked to has nothing to switch', async () => {
    const notifications = part(
      await settings({ alone: true, you: { ...GOING, profile: null } }),
      'notifications',
    );
    expect(notifications).toContain(t('notifications.settings.noPerson'));
    expect(notifications).toContain('href="/apply"');
    expect(notifications).not.toContain('role="switch"');
  });

  test('a switch of several kinds sets each of them, and leads to its row', async () => {
    const form = 'action=mute&kind=task_assigned&kind=task_due&kind=event_reminder&muted=true';
    const done = await open(NotificationsPage, '/notifications/settings', { form });
    expect(done.to).toBe('/me?done=saved#tell-tasks');
    expect(vi.mocked(setMuted).mock.calls.map(([, , kind, muted]) => [kind, muted])).toEqual([
      ['task_assigned', true],
      ['task_due', true],
      ['event_reminder', true],
    ]);
  });

  test('a post with one kind nothing writes sets none of them', async () => {
    for (const form of [
      'action=mute&kind=task_due&kind=nothing_of_this&muted=true',
      'action=mute&muted=true',
      'action=mute&kind=task_due&muted=perhaps',
    ]) {
      const refused = await open(NotificationsPage, '/notifications/settings', { form });
      expect([form, refused.status, refused.to]).toEqual([form, 400, undefined]);
      expect(refused.body).toContain('href="/me#notifications"');
    }
    expect(setMuted).not.toHaveBeenCalled();
  });

  test.each([
    ['/notifications/settings', NotificationsPage, 'action=notice&'],
    ['/settings/notifications', NoticesPage, ''],
  ])('%s leads to the section, and its post of an email to the row', async (path, page, fields) => {
    expect((await open(page, `${path}?lang=ro`)).to).toBe('/me?lang=ro#notifications');
    vi.mocked(switchNotice).mockResolvedValue({ kind: 'campaigns', enabled: false });
    const form = `${fields}kind=campaigns&enabled=false`;
    expect((await open(page, path, { form })).to).toBe('/me?done=saved#tell-season');
    vi.mocked(switchNotice).mockResolvedValue({
      kind: 'application_digest',
      season: 'example-season',
      enabled: false,
    });
    expect((await open(page, path, { form })).to).toBe('/me?done=saved#tell-season-example-season');
  });

  test('what was done is said in its section, which stands open', async () => {
    const page = await settings({}, '/me?done=saved');
    expect(part(page, 'notifications')).toMatch(/<details open/);
    expect(words(part(page, 'notifications'))).toContain(t('you.saved'));
    for (const other of ['language', 'data'])
      expect(part(page, other)).not.toMatch(/<details open/);
    // Text of any other kind says nothing.
    expect(await settings({}, '/me?done=constructor')).not.toMatch(/<details open/);
  });
});

describe('Sign-in', () => {
  test('has the account, the second step, this device and the sign-out on every one', async () => {
    const page = part(await settings({ who: DIRECTOR, you: OFFICE }), 'sign-in');
    expect(page).toContain('@mircea_example');
    expect(page).toContain('href="/account/second-factor"');
    expect(page).toMatch(
      /<form method="post" action="\/account\/sessions">\s*<input type="hidden" name="action" value="everywhere"/,
    );
    expect(words(page)).toContain(t('you.signIn.stepOn'));
    // The time beside "This device" is since when it is signed in; the year stands only where it is not this one.
    expect(words(page)).toMatch(/This device Since \d{1,2} \w{3}(?: \d{4})?, \d{2}:\d{2}/);
    // A role that asks for the step in a session without it reads that it is not used.
    const without = part(await settings({ who: DIRECTOR, you: OFFICE, factor: false }), 'sign-in');
    expect(words(without)).toContain(t('account.secondFactor.unused'));
    expect(words(without)).not.toContain(t('you.signIn.stepOn'));
    // And nobody else is asked for it.
    expect(words(part(await settings({ who: GOER }), 'sign-in'))).toContain(
      t('account.secondFactor.optional'),
    );
  });

  test('the sessions’ address leads there, and takes no other post', async () => {
    expect((await open(SessionsPage, '/account/sessions')).to).toBe('/me#sign-in');
    const refused = await open(SessionsPage, '/account/sessions', { form: 'action=other' });
    expect([refused.status, refused.to]).toEqual([400, undefined]);
    expect(refused.body).toContain('href="/me#sign-in"');
  });

  test('the second step is a page of its own under the settings, without the sessions', async () => {
    const { status, body } = await open(SecondStepPage, '/account/second-factor');
    expect(status).toBe(200);
    expect(body).toMatch(/<a class="pn-back" href="\/me"/);
    expect(body).not.toContain('action="/account/sessions"');
  });
});

describe('Someone stands in for me', () => {
  test('names who does and until when, and leads to the office’s page to choose', async () => {
    const nobody = part(await settings({ who: DIRECTOR, you: OFFICE }), 'stand-in');
    expect(words(nobody)).toContain(t('you.standIn.nobody'));
    expect(nobody).toContain(`href="${STAND_IN}`);
    vi.mocked(standIns).mockResolvedValue([STANDS_IN]);
    const page = part(await settings({ who: DIRECTOR, you: OFFICE }), 'stand-in');
    expect(words(page)).toContain('Iulia Exemplu');
    expect(words(page)).toMatch(/Until 13 Aug 2099/);
    expect(words(page)).not.toContain(t('you.standIn.nobody'));
    // One that begins later says from when.
    const view = { ...STANDS_IN.view, startsAt: new Date('2099-08-01T00:00:00Z') };
    vi.mocked(standIns).mockResolvedValue([{ ...STANDS_IN, view }]);
    const later = part(await settings({ who: DIRECTOR, you: OFFICE }), 'stand-in');
    expect(words(later)).toContain('From 1 Aug 2099');
  });
});

describe('Keys', () => {
  const office = { who: DIRECTOR, you: OFFICE };

  test('are on until they are turned off for this device, by a post to the page', async () => {
    const page = await settings(office);
    expect(switchOf(page, 'keys-switch')).toEqual({
      on: true,
      fields: [
        ['action', 'keys'],
        ['on', 'false'],
      ],
    });
    expect(page).not.toMatch(/<html[^>]*data-keys/);
    const off = await open(OwnPage, '/me', { ...office, form: 'action=keys&on=false' });
    expect(off.to).toBe('/me?done=keys#keys');
    expect(off.cookies).toHaveLength(1);
    expect(off.cookies[0]).toMatch(/^keys=off; Max-Age=31536000; Path=\/; HttpOnly; Secure/);
  });

  test('turned off, the page says so to every script of the frame, and the switch turns them on', async () => {
    const page = await settings({ ...office, headers: { cookie: 'keys=off' } });
    expect(page).toMatch(/<html[^>]*data-keys="off"/);
    expect(switchOf(page, 'keys-switch')?.on).toBe(false);
    const on = await open(OwnPage, '/me', {
      ...office,
      form: 'action=keys&on=true',
      headers: { cookie: 'keys=off' },
    });
    expect(on.cookies[0]).toMatch(/^keys=deleted; /);
  });

  test('any other post of the page is refused and keeps nothing', async () => {
    for (const form of [
      'action=keys',
      'action=keys&on=maybe',
      'on=false',
      'action=other&on=true',
    ]) {
      const refused = await open(OwnPage, '/me', { ...office, form });
      expect([form, refused.status, refused.to, refused.cookies]).toEqual([
        form,
        400,
        undefined,
        [],
      ]);
      expect(refused.body).toContain(t('notifications.refused'));
    }
  });
});

describe('On this phone', () => {
  test('is called by what it is, and leads to the page that names each thing without a script', async () => {
    const computer = part(await settings(), 'device');
    expect(words(computer)).toContain(t('you.device.computer'));
    expect(computer).toContain(t('you.device.remove'));
    const phone = part(await settings({ headers: { 'user-agent': 'iPhone' } }), 'device');
    expect(words(phone)).toContain(t('you.device.phone'));
    expect(words(phone)).toContain(t('you.device.empty'));
    expect(phone.match(/href="\/portal\/sync"/g)).toHaveLength(2);
    // The two buttons need the script and wait for it.
    expect(phone).toMatch(/data-you-empty hidden/);
    expect(phone).toMatch(/data-you-again hidden/);
  });
});

describe('My data', () => {
  test('says what is kept, where it is corrected, and asks for a copy or the erasure behind its step', async () => {
    const data = part(await settings(), 'data');
    expect(words(data)).toContain('+40700000001');
    expect(words(data)).toContain('12 April 1998');
    expect(words(data)).toContain('Romania');
    expect(words(data)).toContain(t('portal.account.notGiven'));
    expect(data).toMatch(/name="kind" value="export"/);
    expect(data).toContain('href="/account/data?step=erase"');
    // What the application does not hold is asked for in a step; the application stays the first way.
    expect(data).toContain('href="/account/data?step=correct"');
    expect(data.indexOf(t('you.data.correct'))).toBeLessThan(data.indexOf('step=correct'));
    // Nothing on the page asks for the erasure by itself, and nothing is chosen beforehand.
    expect(data).not.toContain('value="erasure"');
    expect(data).not.toMatch(/type="(?:radio|checkbox)"/);
  });

  test('a request that is open stands in place of its button, with a way to withdraw it', async () => {
    const you = { ...GOING, requests: [COPY_ASKED, ERASURE_ASKED, COPY_DONE], exports: [FILE] };
    const data = part(await settings({ you }), 'data');
    expect(words(data).match(/Asked on 13 April 2027/g)).toHaveLength(2);
    expect(data).toContain(`name="id" value="${COPY_ASKED.id}"`);
    expect(data).toContain(`name="id" value="${ERASURE_ASKED.id}"`);
    expect(data).not.toContain('name="kind" value="export"');
    expect(data).not.toContain('step=erase');
    // The file the office made, and the request it answered, folded.
    expect(data).toContain(`href="/account/data/${FILE.id}"`);
    expect(words(data)).toContain('Earlier requests (1)');
  });

  test('a correction stands open with its day and what was written, and among the earlier ones once done', async () => {
    const open = part(await settings({ you: { ...GOING, requests: [CORRECTION_ASKED] } }), 'data');
    const row =
      /<li class="yo-row">(?:(?!<\/li>)[\s\S])*id="correct"[\s\S]*?<\/li>/.exec(open)?.[0] ?? '';
    expect(words(row)).toContain(
      'Correct my data Asked on 13 April 2027 My birth date is a day early.',
    );
    expect(row).toContain('name="action" value="withdraw"');
    expect(row).toContain(`name="id" value="${CORRECTION_ASKED.id}"`);
    expect(row).toContain(t('portal.data.withdraw'));
    expect(open).not.toContain('step=correct');
    const done = {
      ...CORRECTION_ASKED,
      words: null,
      state: 'done',
      closedAt: '2027-04-16T10:00:00.000Z',
    } as const;
    const later = part(await settings({ you: { ...GOING, requests: [done] } }), 'data');
    expect(words(later)).toContain(
      'Earlier requests (1) Correct my data Closed on 16 April 2027 Done',
    );
    expect(later).toContain('step=correct');
  });

  test('its old address leads there, but for the steps before an erasure and a correction', async () => {
    expect((await open(DataPage, '/account/data?lang=ro')).to).toBe('/me?lang=ro#data');
    const step = await open(DataPage, '/account/data?step=erase');
    expect([step.status, step.to]).toEqual([200, undefined]);
    expect(step.body).toContain(t('portal.data.erase.title'));
    expect(step.body).toMatch(/<a class="pn-back" href="\/me#data"/);
    // Whoever has asked already, or has no person, has no step to take.
    const you = { ...GOING, requests: [ERASURE_ASKED] };
    expect((await open(DataPage, '/account/data?step=erase', { you })).to).toBe('/me#data');
    expect((await open(DataPage, '/account/data?step=erase', { alone: true })).to).toBe('/me#data');
    for (const lang of ['en', 'ro', 'es'] as const) {
      const correct = await open(DataPage, `/account/data?step=correct&lang=${lang}`);
      expect([correct.status, correct.to]).toEqual([200, undefined]);
      expect(correct.body).toContain(translator(lang)('portal.data.correct.label'));
    }
    const asked = { ...GOING, requests: [CORRECTION_ASKED] };
    expect((await open(DataPage, '/account/data?step=correct', { you: asked })).to).toBe(
      '/me#data',
    );
    expect((await open(DataPage, '/account/data?step=correct', { alone: true })).to).toBe(
      '/me#data',
    );
  });
});

describe('an account no person is linked to', () => {
  test('has its look, its language, its sign-in and its device, and nothing that is a person’s', async () => {
    const page = await settings({ alone: true, you: { ...GOING, profile: null } });
    expect(page).toContain('@ana_example');
    expect(part(page, 'sign-in')).toContain('action="/account/sessions"');
    expect(words(part(page, 'data'))).toContain(t('portal.data.noPerson'));
    expect(part(page, 'data')).not.toContain('<form');
    expect(loadYou).not.toHaveBeenCalled();
  });
});

test('a leader reads the same page as whoever goes', async () => {
  expect(listOf(await settings({ who: LEADER }))).toEqual(listOf(await settings({ who: GOER })));
});
