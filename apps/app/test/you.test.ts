// The parts of a person's own settings that need no page (docs/slices/P1-23.md, section 5.1; src/components/you/): what
// they are told as rows with a switch for each way, the addresses of the sections, the choice of the keys, which
// section one reads, the order the switches are sent in, and what this device keeps and lets go of. The page is
// you.render.test.ts. Every name is invented.
import { describe, expect, test } from 'vitest';

import { NOTIFICATION_KINDS } from '@platform/email/notifications';
import { WRITTEN_KINDS } from '@platform/email/notify/kinds';
import { MESSAGES, translator } from '@platform/i18n';

import { inTurn, NoSignal, readSection } from '../src/components/you/client.ts';
import {
  emptyDevice,
  isEmptied,
  keepAgain,
  keptBytes,
  type KeptNames,
  sizeIn,
  waiting,
} from '../src/components/you/device.ts';
import { keysOff, setKeys } from '../src/components/you/keys.ts';
import { goesSomewhere, inOffice, mayBeStoodInFor, roleOf } from '../src/components/you/load.ts';
import { doneOf, sectionOf, youAddress } from '../src/components/you/paths.ts';
import {
  APP_KINDS,
  noticeRow,
  rowOf,
  TELL_ROWS,
  tellRows,
  type TellRow,
  toldBy,
} from '../src/components/you/tells.ts';
import { READING_EVERY_MS } from '../src/portal/worker.ts';
import { APPLICANT, CAME_BEFORE, DIRECTOR, GOER, LEADER, personOf } from './support/shell-world.ts';
import { GOING, OFFICE } from './support/you-world.ts';

describe('what a person is told', () => {
  const named = (rows: readonly TellRow[], name: string): TellRow | undefined =>
    rows.find((row) => row.name === name);

  test('every kind something writes stands in one row, and every email that has a switch in one', () => {
    const held = Object.values(APP_KINDS).flat();
    expect([...held].sort()).toEqual([...WRITTEN_KINDS].sort());
    for (const kind of [...WRITTEN_KINDS, ...NOTIFICATION_KINDS, 'campaigns', 'trip_reminder']) {
      expect(TELL_ROWS, kind).toContain(rowOf(kind));
    }
    expect(rowOf('nothing_of_this')).toBeUndefined();
  });

  test('the two emails of the office are rows for whoever receives them', () => {
    const goes = tellRows(GOING.settings, GOING.notices, { goes: true });
    expect(goes.map((row) => row.name)).toEqual([
      'own',
      'announcements',
      'season',
      'tasks',
      'surveys',
      'account',
    ]);
    const office = tellRows(OFFICE.settings, OFFICE.notices, { goes: false });
    expect(office.map((row) => row.name)).toEqual([
      'applications',
      'inbox',
      'announcements',
      'season',
      'tasks',
      'surveys',
      'account',
    ]);
  });

  test('a row of several kinds is on while one of them is, and turns all of them the other way', () => {
    const [one, ...others] = APP_KINDS.tasks ?? [];
    const kinds = WRITTEN_KINDS.map((kind) => ({ kind, muted: kind !== one }));
    const row = named(tellRows({ kinds }, GOING.notices, { goes: true }), 'tasks');
    expect(row?.app).toEqual({
      on: true,
      fields: [
        ['action', 'mute'],
        ...[one, ...others].map((kind) => ['kind', kind]),
        ['muted', 'true'],
      ],
    });
    const off = kinds.map(({ kind }) => ({ kind, muted: true }));
    expect(
      named(tellRows({ kinds: off }, GOING.notices, { goes: true }), 'tasks')?.app,
    ).toMatchObject({ on: false, fields: expect.arrayContaining([['muted', 'false']]) as unknown });
  });

  test('the seasons of the daily summary are drawn while it is on, and one alone only when it is off', () => {
    const seasonsOf = (enabled: boolean, seasons: typeof OFFICE.notices.seasons): string[] =>
      (
        named(
          tellRows(
            OFFICE.settings,
            { ...OFFICE.notices, kinds: [{ kind: 'application_digest', enabled }], seasons },
            { goes: false },
          ),
          'applications',
        )?.seasons ?? []
      ).map(({ id }) => id);
    const two = OFFICE.notices.seasons;
    const [on, off] = two;
    if (on === undefined || off === undefined) throw new Error('The office has two seasons');
    expect(seasonsOf(true, two)).toEqual([on.id, off.id]);
    expect(seasonsOf(false, two)).toEqual([]);
    expect(seasonsOf(true, [on])).toEqual([]);
    // Without its switch a season turned off could not come back.
    expect(seasonsOf(true, [off])).toEqual([off.id]);
  });

  test('a post comes back to the row it changed', () => {
    expect(noticeRow({ kind: 'campaigns' })).toBe('tell-season');
    expect(noticeRow({ kind: 'application_digest' })).toBe('tell-applications');
    expect(noticeRow({ kind: 'application_digest', season: 'a' })).toBe('tell-season-a');
  });

  test('the folded row says the ways that are on', () => {
    const told = (muted: boolean, email: boolean) =>
      toldBy(
        tellRows(
          { kinds: WRITTEN_KINDS.map((kind) => ({ kind, muted })) },
          { ...GOING.notices, campaigns: email, reminders: email },
          { goes: true },
        ),
      );
    expect(told(false, true)).toBe('you.tell.both');
    expect(told(false, false)).toBe('you.tell.app');
    expect(told(true, true)).toBe('you.tell.email');
    expect(told(true, false)).toBe('settings.notifications.off');
  });
});

describe('who reads what', () => {
  test('is the first of the person’s roles, and never the team it is held in', () => {
    const t = translator('en');
    expect(roleOf(t, personOf(DIRECTOR))).toBe('Director');
    expect(roleOf(t, personOf(LEADER))).toBe('Team Leader');
    expect(roleOf(t, undefined)).toBeUndefined();
    const { roles } = personOf(DIRECTOR);
    const lent = roles?.assignments.map((each) => ({ ...each, delegated: { by: 'somebody' } }));
    const standsIn = roles && ({ ...roles, assignments: lent } as unknown as typeof roles);
    expect(roleOf(t, { roles: standsIn })).toBeUndefined();
  });

  test('a role made in the role editor is named before one the platform gives by itself', () => {
    const t = translator('en');
    const made = 'Keeper of the camp shop';
    expect(roleOf(t, personOf({ ...DIRECTOR, made }))).toBe(made);
    expect(roleOf(t, { ...personOf(GOER), madeRole: made })).toBe(made);
    expect(roleOf(t, { ...personOf(DIRECTOR), madeRole: made })).toBe('Director');
  });

  test('the row of an application is for whoever goes, or has not applied yet', () => {
    for (const who of [GOER, LEADER, APPLICANT, CAME_BEFORE]) {
      expect([who.given, goesSomewhere(personOf(who).roles)]).toEqual([who.given, true]);
    }
    expect(goesSomewhere(undefined)).toBe(true);
    expect(goesSomewhere(personOf(DIRECTOR).roles)).toBe(false);
  });

  test('the office has its keys and its stand-in after the second step, as the guards ask', () => {
    const { roles } = personOf(DIRECTOR);
    const before = roles && { ...roles, secondFactor: false };
    expect([inOffice(roles), inOffice(before)]).toEqual([true, false]);
    expect([mayBeStoodInFor(roles), mayBeStoodInFor(before)]).toEqual([true, false]);
    for (const who of [GOER, APPLICANT]) {
      expect(mayBeStoodInFor(personOf(who).roles)).toBe(false);
      expect(inOffice(personOf(who).roles)).toBe(false);
    }
  });
});

describe('the addresses of the sections', () => {
  const at = (path: string): URL => new URL(path, 'https://app.example.org');

  test('keep the language of the page and say what was done', () => {
    expect(youAddress(at('/account'), 'sign-in')).toBe('/me#sign-in');
    expect(youAddress(at('/account/data?lang=ro&step=erase'), 'data', 'asked')).toBe(
      '/me?done=asked&lang=ro#data',
    );
  });

  test('what was done belongs to one section, and any other word to none', () => {
    const done = doneOf(at('/me?done=withdrawn'));
    expect(done === undefined ? undefined : sectionOf(done)).toBe('data');
    for (const word of ['', 'toString', '__proto__', 'nothing']) {
      expect(doneOf(at(`/me?done=${word}`))).toBeUndefined();
    }
    expect(doneOf(at('/me'))).toBeUndefined();
  });
});

describe('the keys of one letter', () => {
  function jar(value?: string) {
    const calls: unknown[][] = [];
    return {
      calls,
      get: (name: string) => (value === undefined || name !== 'keys' ? undefined : { value }),
      set: (...call: unknown[]) => calls.push(['set', ...call]),
      delete: (...call: unknown[]) => calls.push(['delete', ...call]),
    };
  }
  const read = (value?: string) => keysOff(jar(value) as unknown as Parameters<typeof keysOff>[0]);

  test('are on but for the one word that turns them off', () => {
    expect(read()).toBeUndefined();
    expect(read('off')).toBe('off');
    for (const other of ['on', '', '"><script>']) expect(read(other)).toBeUndefined();
  });

  test('are kept for this device alone, a year long, and forgotten once on again', () => {
    const cookies = jar();
    setKeys(cookies, false, true);
    setKeys(cookies, true, true);
    const attributes = { path: '/', httpOnly: true, sameSite: 'lax', secure: true };
    expect(cookies.calls).toEqual([
      ['set', 'keys', 'off', { ...attributes, maxAge: 31_536_000 }],
      ['delete', 'keys', attributes],
    ]);
  });
});

describe('the section one reads', () => {
  test('is the last whose top has passed, and at the foot of the page the last of all', () => {
    expect(readSection([100, 500, 900], 800, false)).toBe(0);
    expect(readSection([-300, 300, 900], 800, false)).toBe(1);
    expect(readSection([500, 900], 800, false)).toBe(0);
    expect(readSection([-300, 300, 700], 800, true)).toBe(2);
  });
});

describe('the switches', () => {
  /** Lets what waits run; each step of the line takes a turn or two of its own. */
  const settle = () => new Promise((done) => setTimeout(done, 0));

  /** Presses `count` switches at once; `ends` answers the oldest that was sent, or fails it. */
  function pressed(count: number) {
    const said: string[] = [];
    const sent: { resolve: () => void; reject: (reason: unknown) => void }[] = [];
    const send = inTurn();
    const press = (name: number): void => {
      send(
        async (isLast) => {
          said.push(`sent ${name}`);
          await new Promise<void>((resolve, reject) => {
            sent.push({ resolve, reject });
          });
          said.push(`${isLast() ? 'drawn' : 'passed over'} ${name}`);
        },
        () => said.push(`failed ${name}`),
      );
    };
    for (let name = 1; name <= count; name += 1) press(name);
    const ends = async (reason?: Error): Promise<void> => {
      await settle();
      const [oldest] = sent.splice(0, 1);
      if (reason === undefined) oldest?.resolve();
      else oldest?.reject(reason);
      await settle();
    };
    return { said, ends, press };
  }

  test('are sent one after the other, and only the last answer is drawn', async () => {
    const { said, ends, press } = pressed(2);
    await settle();
    // The second waits for the answer to the first, whatever the network makes of them.
    expect(said).toEqual(['sent 1']);
    await ends();
    await ends();
    expect(said).toEqual(['sent 1', 'passed over 1', 'sent 2', 'drawn 2']);
    press(3);
    await ends();
    expect(said.slice(4)).toEqual(['sent 3', 'drawn 3']);
  });

  test('without a signal each goes back, and the next press is sent again', async () => {
    const { said, ends, press } = pressed(2);
    await ends(new NoSignal());
    await ends(new NoSignal());
    press(3);
    await ends();
    expect(said).toEqual(['sent 1', 'failed 1', 'sent 2', 'failed 2', 'sent 3', 'drawn 3']);
  });

  test('refused by the server nothing more is sent, since the page is loaded again', async () => {
    const { said, ends } = pressed(3);
    await ends(new Error('refused'));
    await settle();
    expect(said).toEqual(['sent 1', 'failed 1']);
  });
});

describe('what this device keeps', () => {
  const ORIGIN = 'https://app.example.org';
  const names: KeptNames = {
    caches: [
      ['reading', '/list/read-at'],
      ['writing', '/sync/read-at'],
    ],
    owner: '/sync/owner',
    queue: { database: 'queue', store: 'writes' },
  };

  /** A Cache Storage of plain maps, by the address of each answer. */
  function storage(kept: Record<string, Record<string, string>>) {
    const caches = new Map(
      Object.entries(kept).map(([name, entries]) => [name, new Map(Object.entries(entries))]),
    );
    const pathOf = (asked: string | { url: string }): string =>
      new URL(typeof asked === 'string' ? asked : asked.url, ORIGIN).pathname;
    const answer = (text: string | undefined) =>
      Promise.resolve(text === undefined ? undefined : new Response(text));
    const store = {
      has: (name: string) => Promise.resolve(caches.has(name)),
      open: (name: string) => {
        const entries = caches.get(name) ?? new Map<string, string>();
        caches.set(name, entries);
        return Promise.resolve({
          keys: () => Promise.resolve([...entries.keys()].map((path) => ({ url: ORIGIN + path }))),
          match: (asked: string | { url: string }) => answer(entries.get(pathOf(asked))),
          put: async (asked: string, response: Response) => {
            entries.set(pathOf(asked), await response.text());
          },
          delete: (asked: string | { url: string }) =>
            Promise.resolve(entries.delete(pathOf(asked))),
        });
      },
      match: (asked: string) =>
        answer([...caches.values()].find((entries) => entries.has(asked))?.get(asked)),
    } as unknown as CacheStorage;
    const left = () =>
      Object.fromEntries([...caches].map(([name, entries]) => [name, [...entries.keys()]]));
    return { store, left, caches };
  }
  const FULL = {
    reading: { '/list': 'twelve bytes', '/list/read-at': '1' },
    writing: { '/sync': 'page', '/sync/owner': 'me', '/sync/read-at': '1' },
    offline: { '/offline': 'the page of what works now' },
  };

  /** An IndexedDB of one store that holds `rows`; `undefined` is a device that never had one. */
  function databases(rows: readonly { owner: string }[] | undefined): IDBFactory {
    const reading = (result: unknown) => {
      const request: { result: unknown; onsuccess?: () => void } = { result };
      queueMicrotask(() => request.onsuccess?.());
      return request;
    };
    return {
      databases: () => Promise.resolve(rows === undefined ? [] : [{ name: 'queue' }]),
      open: () =>
        reading({
          objectStoreNames: { contains: () => true },
          transaction: () => ({ objectStore: () => ({ getAll: () => reading(rows) }) }),
          close: () => undefined,
        }),
    } as unknown as IDBFactory;
  }

  test('is counted without the marks of the worker, and without the page of what works now', async () => {
    expect(await keptBytes(storage(FULL).store, names)).toBe(16);
    expect(await keptBytes(storage({}).store, names)).toBe(0);
  });

  test('is let go but for whose device it is, and does not come back with the next page', async () => {
    const { store, left, caches } = storage(FULL);
    expect(await isEmptied(store, names)).toBe(false);
    await emptyDevice(store, names);
    expect(left()).toEqual({
      reading: ['/list/read-at'],
      writing: ['/sync/owner', '/sync/read-at'],
      offline: ['/offline'],
    });
    expect(await keptBytes(store, names)).toBe(0);
    expect(await isEmptied(store, names)).toBe(true);
    // The worker reads a list again once its moment is this old: it never is.
    for (const [name, moment] of names.caches) {
      const at = Number(caches.get(name)?.get(moment));
      expect(Date.now() - at).toBeLessThan(READING_EVERY_MS);
    }
    await keepAgain(store, names);
    expect(await isEmptied(store, names)).toBe(false);
    expect(left()['writing']).toEqual(['/sync/owner']);
  });

  test('what waits is the person’s own, and stays when the device is emptied', async () => {
    const rows = [{ owner: 'me' }, { owner: 'me' }, { owner: 'somebody else' }];
    const { store } = storage(FULL);
    expect(await waiting(store, databases(rows), names)).toBe(2);
    await emptyDevice(store, names);
    expect(await waiting(store, databases(rows), names)).toBe(2);
    // Nobody's device, and one that never had a queue, wait for nothing.
    expect(await waiting(storage({}).store, databases(rows), names)).toBe(0);
    expect(await waiting(store, databases(undefined), names)).toBe(0);
  });

  test('a size is said in whole megabytes, in the language of the page', () => {
    expect(sizeIn(40_000_000, 'en')).toBe('38 MB');
    expect(sizeIn(12, 'es')).toBe('1 MB');
  });
});

test('no button of the settings is longer than a phone has room for', () => {
  const buttons = [
    'account.signOut',
    'portal.sessions.everywhere.button',
    'you.device.empty',
    'you.device.remove',
    'you.device.again',
    'you.data.correct',
    'portal.data.withdraw',
    'portal.data.askCopy',
    'notifications.devices.remove',
  ] as const;
  for (const [locale, messages] of Object.entries(MESSAGES)) {
    for (const key of buttons) {
      expect([locale, key, (messages[key] ?? '').length <= 18]).toEqual([locale, key, true]);
    }
  }
});
