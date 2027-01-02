// The parts of the search of the panel that need no database (src/components/search/; docs/slices/P1-22.md, 3.2): the
// pages by their names and by the names they had, for each role; the letters drawn heavy; the eight lines shared among
// the kinds; the last things opened; the keys that open it; and how often one person may search. With them the things to
// do (docs/slices/P1-23.md, section 9): each for whoever passes the guard of its page, by the words of three languages.
import { afterEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { searchWords } from '@platform/db/search';
import { MESSAGES, translator } from '@platform/i18n';

import { startSearch } from '../src/components/search/client.ts';
import { COMMANDS, findCommands } from '../src/components/search/commands.ts';
import { MOST, shareOut } from '../src/components/search/find.ts';
import { cameFrom } from '../src/components/search/from.ts';
import { beginningOf, detailOf, lines } from '../src/components/search/hits.ts';
import { letterTo } from '../src/components/staff/reach.ts';
import { SEARCH_LIMIT, searchBucket, takeSearch } from '../src/components/search/limit.ts';
import { piecesOf } from '../src/components/search/marks.ts';
import {
  lastOpened,
  noteOpened,
  OPENED_KEPT,
  OPENED_PEOPLE,
  openedAt,
} from '../src/components/search/opened.ts';
import { findPages, OLD_NAMES } from '../src/components/search/pages.ts';
import { SEARCH_ID, WORDS_ID } from '../src/components/search/paths.ts';
import { type NavContext, PANEL_PAGES, sees } from '../src/panel/nav.ts';
import { makesOf } from '../src/shell/make.ts';
import { HOMES } from '../src/shell/places.ts';

const t = translator('en');

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return actor;
}

const at = (actor: Actor): NavContext => ({
  actor,
  place: { pattern: '/admin/search', params: {} },
  t,
  url: new URL('https://app.example.org/admin/search'),
  season: { id: PLACES.seasonA, carried: false },
});
const pages = (who: string, typed: string) => findPages(at(persona(who)), searchWords(typed));
/** The same frame with a season in its address that is not the one on the website. */
const inAnother = (actor: Actor): NavContext => ({
  ...at(actor),
  season: { id: PLACES.seasonB, carried: true },
});

describe('the pages by their names', () => {
  test('a page is found under its place, by the start of a word of its name', () => {
    expect(pages('system admin', 'exchange')).toEqual([
      expect.objectContaining({ group: 'Money', name: 'Exchange rates' }),
    ]);
    expect(pages('system admin', 'change rat')).toEqual([]);
  });

  test('the name a page had leads to the page it is now, and says so', () => {
    const lines = pages('system admin', 'audit trail');
    expect(lines.map((line) => [line.href, line.detail])).toEqual([
      ['/settings/history', 'Called “Audit trail” before'],
    ]);
    // The panel's first page has a short address (src/shell/places.ts).
    expect(pages('system admin', 'overview').map((line) => line.href)).toContain('/');
  });

  test('what parts the words of a name is typed or left out', () => {
    // The order of the T-shirts is a sheet over the teams, a thing to do (docs/slices/P1-23.md, section 4).
    for (const typed of ['t-shirts', 't-shi', 't shirts']) {
      expect(
        findCommands(at(persona('system admin')), searchWords(typed)).map((line) => line.href),
        typed,
      ).toEqual(['/teams?export=tshirts']);
    }
    // Signs alone name nothing: they are not the start of every word.
    expect(pages('system admin', '- &')).toEqual([]);
  });

  // docs/slices/P1-23.md, section 3: a Director has no Server, and the chat's part of it beside Messages.
  test('the access to the chat is a page for whoever has it without the server, and for nobody else', () => {
    expect(pages('director', 'chat access')).toEqual([
      expect.objectContaining({ href: '/admin/chat', group: 'Messages', name: 'Chat access' }),
    ]);
    expect(pages('director', 'server')).toEqual([]);
    for (const who of ['system admin', 'coordinator of the organisation']) {
      const found = [...pages(who, 'chat'), ...pages(who, 'server')].map(({ href }) => href);
      expect(found, who).not.toContain('/admin/chat');
    }
  });

  test('a group of the old menu that was parted leads to both its parts', () => {
    expect(
      pages('system admin', 'people and access').map((line) => line.href.split('?')[0]),
    ).toEqual(['/everyone', '/settings/access']);
  });

  test('every page it leads to keeps the season of the frame when the address names it', () => {
    const actor = persona('system admin');
    for (const typed of ['home', 'locations', 'budget', 'inbox']) {
      const found = findPages(inAnother(actor), searchWords(typed));
      expect(found.length, typed).toBeGreaterThan(0);
      for (const line of found) expect(line.href, line.name).toContain(PLACES.seasonB);
    }
  });

  test('every old name belongs to a page there is, in words that are written', () => {
    for (const [pattern, names] of Object.entries(OLD_NAMES)) {
      expect(PANEL_PAGES[pattern], pattern).toBeDefined();
      for (const name of names) expect(MESSAGES.en[name], name).toBeTruthy();
    }
  });

  /** The pattern an address belongs to: the page whose short address it is, else the one it is written as. */
  const patternOf = (path: string): string | undefined =>
    [...HOMES].find(([, home]) => home.at === path)?.[0] ??
    // As the router has it: an address written in full goes before one with a part in brackets.
    Object.keys(PANEL_PAGES).find((each) => each === path) ??
    Object.keys(PANEL_PAGES).find(
      (each) =>
        each.includes('[') && new RegExp(`^${each.replace(/\[\w+\]/g, '[^/]+')}$`).test(path),
    );

  test('by each role, nothing is offered that the person may not open, by a name of now or of before', () => {
    // The letters of the alphabet are the start of every name there is.
    const letters = 'abcdefghijklmnopqrstuvwxyz'.split('');
    let offered = 0;
    for (const who of PERSONAS) {
      const actor = actorOf(who);
      if (actor === undefined) continue;
      for (const letter of letters) {
        for (const line of findPages(at(actor), [letter])) {
          offered += 1;
          const path = line.href.split('?')[0] ?? '';
          const pattern = patternOf(path);
          expect(pattern, line.href).toBeDefined();
          const params = {
            season: PLACES.seasonA,
            ...(pattern === '/admin/pages/[key]' ? { key: path.split('/').at(-1) ?? '' } : {}),
          };
          expect(sees(actor, pattern ?? '', params), `${who.name}: ${line.href}`).toBe(true);
        }
      }
    }
    expect(offered).toBeGreaterThan(200);
  }, 60_000);

  test('a Treasurer is told of no page of the audit, by neither name', () => {
    expect(pages('treasurer of the organisation', 'audit trail')).toEqual([]);
    expect(pages('treasurer of the organisation', 'history')).toEqual([]);
  });
});

describe('the things to do', () => {
  const commands = (who: string, typed: string, context = at(persona(who))) =>
    findCommands(context, searchWords(typed));
  const names = (who: string, typed: string): string[] =>
    commands(who, typed).map((line) => line.name);

  test('are found by what they do, and lead to the page that does it', () => {
    expect(commands('system admin', 'dark')).toEqual([
      expect.objectContaining({ name: 'Appearance', detail: 'Light, dark or as the device' }),
    ]);
    expect(commands('system admin', 'dark')[0]?.href).toMatch(/#appearance$/);
    expect(commands('system admin', 'new team').map((line) => line.href)).toEqual([
      '/teams?add=team#team-new',
    ]);
    expect(names('system admin', 'mark')).toEqual(['Mark a contribution as paid']);
    expect(commands('system admin', 'write team')[0]?.href).toMatch(/^\/messages\/new(?:\?|$)/);
    // The menu "New" and the search open one form at one address (src/shell/make.ts).
    const made = makesOf(at(persona('system admin'))).map((each) => each.href);
    expect(made.length).toBeGreaterThan(5);
    const offered = commands('system admin', 'add').concat(commands('system admin', 'write'));
    for (const href of made) expect(offered.map((line) => line.href)).toContain(href);
    // No word, or a part of one that begins none, finds nothing.
    expect(commands('system admin', '')).toEqual([]);
    expect(commands('system admin', 'ark')).toEqual([]);
  });

  test('are found by the words of the three languages in each of them, and said in the person’s', () => {
    for (const typed of ['dark', 'întunecat', 'intunecat', 'oscuro']) {
      expect(names('system admin', typed), typed).toEqual(['Appearance']);
    }
    for (const typed of ['romana', 'español', 'idioma', 'limba', 'english']) {
      expect(names('system admin', typed), typed).toContain('Language');
    }
    const inRomanian = { ...at(persona('system admin')), t: translator('ro') };
    expect(commands('', 'dark', inRomanian).map((line) => line.name)).toEqual(['Aspect']);
  });

  test('come with those first whose own name holds the words', () => {
    // "New" begins a word of each of these; "add" is only another word for them.
    const found = commands('system admin', 'new');
    expect(found.length).toBeGreaterThan(5);
    const held = found.map((line) => /\bnew/i.test(line.name));
    expect(held).toEqual([...held].sort((one, other) => Number(other) - Number(one)));
  });

  test('keep the season of the frame when its address names it', () => {
    const [team] = findCommands(inAnother(persona('system admin')), searchWords('new team'));
    expect(team?.href).toMatch(new RegExp(`^/teams\\?season=${PLACES.seasonB}&`));
  });

  test('that change the season in the frame are not offered once it is archived', () => {
    const inArchived = (typed: string): string[] =>
      findCommands(at(persona('system admin')), searchWords(typed), true).map((line) => line.name);
    expect(names('system admin', 'new team')).toEqual(['New team']);
    expect(inArchived('new team')).toEqual([]);
    expect(inArchived('mark paid')).toEqual([]);
    // These are of no season, or choose one on their page.
    expect(inArchived('dark')).toEqual(['Appearance']);
    expect(inArchived('write team')).toEqual(['Write to a team']);
  });

  test('are offered to whoever passes the guard of what they do, and to nobody else', () => {
    const may = (name: string): string[] =>
      PERSONAS.flatMap((who) => {
        const actor = actorOf(who);
        if (actor === undefined) return [];
        const found = findCommands(at(actor), searchWords(name));
        return found.some((line) => line.name === name) ? [who.name] : [];
      });
    expect(may('New team')).toEqual([
      'system admin',
      'director',
      'coordinator of the organisation',
      'coordinator of season A',
    ]);
    expect(may('Mark a contribution as paid')).toContain('treasurer of season A');
    for (const who of ['editor', 'team leader of team A', 'missionary of season A']) {
      expect(may('Mark a contribution as paid'), who).not.toContain(who);
      expect(may('Write to a team'), who).not.toContain(who);
    }
    // A staff role in a session without its second factor does nothing here.
    expect(may('New team')).not.toContain('coordinator without a second factor');
    // How the app looks is everybody's own.
    expect(may('Appearance')).toHaveLength(PERSONAS.length - 1);
  });

  test('are not offered to whoever may read the page and not do it', () => {
    const whole = persona('treasurer of the organisation');
    const reads: Actor = {
      ...whole,
      assignments: whole.assignments.map((each) => ({
        ...each,
        grants: each.grants.filter((grant) => grant.permission !== 'contributions.set'),
      })),
    };
    const paid = (actor: Actor) => findCommands(at(actor), searchWords('mark paid'));
    expect(paid(whole)).toHaveLength(1);
    expect(sees(reads, '/money/contributions', {})).toBe(true);
    expect(paid(reads)).toEqual([]);
  });

  test('lead to no page that is closed to the person', () => {
    let offered = 0;
    for (const who of PERSONAS) {
      const actor = actorOf(who);
      if (actor === undefined) continue;
      for (const command of COMMANDS) {
        const found = findCommands(at(actor), searchWords(t(command.label)));
        const isOffered = found.some((line) => line.key === command.label);
        if (!isOffered || command.page === 'own') continue;
        offered += 1;
        expect(sees(actor, command.page, { season: PLACES.seasonA }), who.name).toBe(true);
      }
    }
    expect(offered).toBeGreaterThan(20);
  });

  test('are said in few words in each language', () => {
    for (const messages of Object.values(MESSAGES)) {
      for (const { label } of COMMANDS) expect(messages[label], label).toMatch(/^\S.{2,34}$/);
    }
  });
});

describe('the letters that were typed', () => {
  const heavy = (name: string, typed: string): string =>
    piecesOf(name, searchWords(typed))
      .map((piece) => (piece.typed ? `[${piece.text}]` : piece.text))
      .join('');

  test('are marked where they stand, the start of a word first, with their accents', () => {
    expect(heavy('Nora Example', 'nor')).toBe('[Nor]a Example');
    expect(heavy('Eleanor Example', 'nor')).toBe('Elea[nor] Example');
    expect(heavy('Eleanor North', 'nor')).toBe('Eleanor [Nor]th');
    expect(heavy('Sofía Example', 'SOFIA')).toBe('[Sofía] Example');
    expect(heavy('Sofi\u0301a Example', 'sofi')).toBe('[Sofi\u0301]a Example');
    expect(heavy('Nadia Example', 'exam nad')).toBe('[Nad]ia [Exam]ple');
  });

  test('leave a name whole where they are not, and lose none of it', () => {
    expect(heavy('Nadia Example', 'nadja')).toBe('Nadia Example');
    for (const name of ['Straße', '\u0301x', 'İpek', '😀 Ana']) {
      const pieces = piecesOf(name, searchWords('ss a i'));
      expect(pieces.map((piece) => piece.text).join('')).toBe(name);
    }
  });
});

describe('a line', () => {
  test('says the first sentence of a message, or whole words of it', () => {
    expect(beginningOf('Hello, I would like to help. I can cook and', true)).toBe(
      'Hello, I would like to help',
    );
    expect(beginningOf('From what age may one come? My daughter', true)).toBe(
      'From what age may one come?',
    );
    expect(beginningOf('We would like to offer a house for the sum', true)).toBe(
      'We would like to offer a house for the\u2026',
    );
    expect(beginningOf('Example Village.', false)).toBe('Example Village');
  });

  test('writes to the address it shows and to nobody besides', () => {
    expect(letterTo('nora.example@example.org')).toBe('mailto:nora.example@example.org');
    // Each of these is an address the forms take (is_mail_address).
    for (const chosen of [
      'x?bcc=evil@evil.example',
      'x&cc=evil@evil.example',
      'x%2cy@example.org',
    ]) {
      const written = letterTo(chosen) ?? '';
      expect(written.slice('mailto:'.length), chosen).not.toMatch(/[?&]/);
      expect(new URL(written).search, chosen).toBe('');
      expect(decodeURIComponent(new URL(written).pathname), chosen).toBe(chosen);
    }
    expect(letterTo(null)).toBeUndefined();
  });

  test('of a page that is of no season keeps the one in the frame when the address names it', () => {
    const names = { givenName: 'Nora', familyName: 'Example', phone: null, email: null };
    const said = { name: 'Nora Example', excerpt: 'Hello.', cut: false, createdAt: new Date(0) };
    const hrefs = (context: NavContext): string[] => {
      const write = lines({ t, locale: 'en', context, season: context.season });
      return [
        write.person({ person: 'an-id', ...names }).href,
        write.message({ id: 'an-id', ...said }).href,
        write.location({ id: 'an-id', name: 'North', place: null, archived: false }).href,
      ];
    };
    const actor = persona('system admin');
    for (const href of hrefs(inAnother(actor))) expect(href).toContain(`season=${PLACES.seasonB}`);
    for (const href of hrefs(at(actor))) expect(href).not.toContain('season=');
  });

  test('puts its facts after one another and leaves out the ones there are not', () => {
    expect(detailOf('en', [undefined, 'waiting list', ''])).toBe('Waiting list');
    expect(detailOf('en', ['23', 'in Orchard'])).toBe('23, in Orchard');
    expect(detailOf('en', [undefined])).toBeUndefined();
  });

  test('is one of eight, one of each kind before the second of any', () => {
    const of = (kind: string, count: number): string[] =>
      Array.from({ length: count }, (_, index) => `${kind}${String(index)}`);
    expect(shareOut([of('p', 8), of('t', 1), of('m', 3)], MOST)).toEqual([
      ['p0', 'p1', 'p2', 'p3'],
      ['t0'],
      ['m0', 'm1', 'm2'],
    ]);
    expect(shareOut([of('p', 9), [], []], MOST)[0]).toHaveLength(MOST);
    expect(shareOut([], MOST)).toEqual([]);
  });
});

describe('the last things opened', () => {
  const ID = '5CA1E0FF-0000-4000-8000-000000000001';

  test('are records and the pages of Settings; a place, a tab and the search are none', () => {
    expect(openedAt({ pattern: '/people/[application]', params: { application: ID } })).toEqual({
      kind: 'application',
      id: ID.toLowerCase(),
    });
    expect(openedAt({ pattern: '/settings/places', params: {} })).toEqual({
      kind: 'page',
      pattern: '/settings/places',
    });
    for (const pattern of ['/admin', '/admin/settings', '/people', '/admin/search']) {
      expect(openedAt({ pattern, params: {} }), pattern).toBeUndefined();
    }
  });

  test('come the last first, once each, a person’s own, and no more than are kept', () => {
    const note = (person: string, id: string): void => {
      noteOpened(person, { kind: 'team', id });
    };
    for (const id of ['a', 'b', 'a']) note('one', id);
    expect(lastOpened('one').map((each) => 'id' in each && each.id)).toEqual(['a', 'b']);
    expect(lastOpened('two')).toEqual([]);
    for (let index = 0; index < 20; index += 1) note('one', String(index));
    expect(lastOpened('one')).toHaveLength(OPENED_KEPT);
    noteOpened('one', undefined);
    expect(lastOpened('one')).toHaveLength(OPENED_KEPT);
    // Whoever opened something longest ago gives way.
    for (let index = 0; index < OPENED_PEOPLE; index += 1) note(`person ${String(index)}`, 'a');
    expect(lastOpened('one')).toEqual([]);
  });
});

describe('the page it was opened from', () => {
  const PERSON = '/people/[application]';
  const params = { application: 'an-id' };
  const from = (address: string, place = { pattern: PERSON, params }): string =>
    cameFrom(new URL(address, 'https://app.example.org'), place);

  test('keeps what the page was filtered by, and its language', () => {
    expect(from('/people/an-id?from=today&lang=ro')).toBe('/people/an-id?from=today&lang=ro');
    expect(from('/people/an-id?lang=es')).toBe('/people/an-id?lang=es');
  });

  test('is the page itself when an action’s address drew it, without what the last post said', () => {
    // The page is drawn again at the address of its post when that is refused, which answers no link.
    expect(from('/admin/applications/an-id/status?error=stale')).toBe('/people/an-id');
    expect(from('/people/an-id?done=status&changed=x')).toBe('/people/an-id');
  });

  test('names no language that is none of the three', () => {
    expect(from('/people/an-id?lang=junk')).toBe('/people/an-id');
  });
});

describe('the keys that open it', () => {
  /** A page as the script reads it: the search over it, a field, and whether a sheet asks something over them. */
  class Element {
    editable = false;
    isContentEditable = false;
    checkVisibility = (): boolean => true;
    closest = (): unknown => (this.editable ? this : null);
  }
  /** The field of the search: it is selected once the search over it is open, not before. */
  class Field extends Element {
    selected: number[] = [];
    opened = (): number => 0;
    select = (): void => {
      this.selected.push(this.opened());
    };
  }
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function press(
    key: Partial<KeyboardEvent>,
    on: { asks?: boolean; field?: boolean; off?: boolean } = {},
  ) {
    vi.stubGlobal('HTMLElement', Element);
    vi.stubGlobal('HTMLInputElement', Field);
    let pressed: ((event: KeyboardEvent) => void) | undefined;
    let opened = 0;
    let kept = 0;
    const words = new Field();
    words.opened = () => opened;
    const popover = {
      matches: (what: string) => what === '[popover]',
      showPopover: () => opened++,
    };
    startSearch({
      documentElement: { dataset: on.off === true ? { keys: 'off' } : {} },
      querySelectorAll: () => [],
      querySelector: (what: string) => (what === 'dialog:modal' && on.asks === true ? {} : null),
      getElementById: (id: string) => (id === SEARCH_ID ? popover : id === WORDS_ID ? words : null),
      addEventListener: (_: string, listener: (event: KeyboardEvent) => void) => {
        pressed = listener;
      },
    } as unknown as Document);
    const target = new Element();
    target.editable = on.field === true;
    pressed?.({ target, preventDefault: () => kept++, ...key } as unknown as KeyboardEvent);
    expect(words.selected).toEqual(opened === 0 ? [] : [1]);
    return { opened, kept };
  }

  test('are "/" and Cmd K or Ctrl K, with no other key held', () => {
    for (const key of [{ key: '/' }, { key: 'k', metaKey: true }, { key: 'K', ctrlKey: true }]) {
      expect(press(key), JSON.stringify(key)).toEqual({ opened: 1, kept: 1 });
    }
    for (const key of [
      { key: 'k' },
      { key: '/', ctrlKey: true },
      { key: '/', altKey: true },
      { key: '/', isComposing: true },
      { key: 'k', metaKey: true, shiftKey: true },
    ]) {
      expect(press(key), JSON.stringify(key)).toEqual({ opened: 0, kept: 0 });
    }
  });

  test('are letters in a field, and stay the browser’s while a sheet asks something', () => {
    expect(press({ key: '/' }, { field: true })).toEqual({ opened: 0, kept: 0 });
    expect(press({ key: '/' }, { asks: true })).toEqual({ opened: 0, kept: 0 });
    expect(press({ key: 'k', metaKey: true }, { asks: true })).toEqual({ opened: 0, kept: 0 });
  });

  test('are Cmd K and Ctrl K alone once the person turned the keys of one letter off', () => {
    expect(press({ key: '/' }, { off: true })).toEqual({ opened: 0, kept: 0 });
    expect(press({ key: 'k', metaKey: true }, { off: true })).toEqual({ opened: 1, kept: 1 });
  });
});

test('one person searches sixty times at once and once more a second; another is not held back', () => {
  let now = 0;
  const bucket = searchBucket(() => now);
  for (let index = 0; index < SEARCH_LIMIT.capacity; index += 1) {
    expect(takeSearch('one', bucket).allowed).toBe(true);
  }
  expect(takeSearch('one', bucket)).toMatchObject({ allowed: false, retryAfterSeconds: 1 });
  expect(takeSearch('two', bucket).allowed).toBe(true);
  now += 1000;
  expect(takeSearch('one', bucket).allowed).toBe(true);
  expect(takeSearch('one', bucket).allowed).toBe(false);
});
