// What All people makes of an address, a form and a season (src/components/people/directory; docs/slices/P1-23.md,
// sections 4 and 7): the words of a search are sealed for whoever typed them, a row posts what it is, an invitation is
// to a season that takes applications, and a team that is still a secret is said without its name. Who may open the
// addresses is asked of the guard for every kind of person.
//
// Every name is invented.
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';
import { LOGTO_ACR } from '@robyrew/astro-logto';
import { describe, expect, test } from 'vitest';

import { openFind, sealFind } from '../src/components/people/directory/find.ts';
import {
  firstRows,
  invitedTo,
  keptRows,
  postedRows,
} from '../src/components/people/directory/invite.ts';
import {
  seasonNow,
  seasonsDrawn,
  seasonToInvite,
  takesApplications,
  tickedOf,
} from '../src/components/people/directory/load.ts';
import {
  askedOf,
  cameFrom,
  entryOf,
  everyoneAddress,
  itemOf,
  personFrom,
} from '../src/components/people/directory/paths.ts';
import {
  marksOf,
  marksText,
  standingOf,
  teamOf,
} from '../src/components/people/directory/words.ts';
import { FieldFaults } from '../src/components/staff/form.ts';
import { guard } from '../src/guard.ts';
import { ROUTES } from '../src/routes.ts';
import { entryNamed, everyoneScreen, someoneOf, yearSeason } from './support/everyone-world.ts';

const SECRET = 'session-secret-of-an-example-0001';
const [ONE, OTHER] = [someoneOf(1), someoneOf(2)] as const;
const at = (address: string): URL => new URL(address, 'https://app.example.org');
const t = translator('en');

describe('the words of a search in an address', () => {
  const sealed = sealFind(SECRET, ONE, 'Adela Crâng');

  test('are read by whoever typed them, and by nobody else', () => {
    expect(openFind(SECRET, ONE, sealed)).toBe('Adela Crâng');
    expect(openFind(SECRET, OTHER, sealed)).toBeUndefined();
    expect(openFind('session-secret-of-an-example-0002', ONE, sealed)).toBeUndefined();
  });

  test('stand nowhere in it, and are sealed anew each time', () => {
    expect(Buffer.from(sealed, 'base64url').toString('latin1')).not.toContain('Adela');
    expect(sealed).toMatch(/^[\w-]+$/);
    expect(sealFind(SECRET, ONE, 'Adela Crâng')).not.toBe(sealed);
  });

  test('that were changed, cut or never sealed are no search', () => {
    const last = sealed.endsWith('A') ? 'Q' : 'A';
    for (const find of [
      undefined,
      '',
      'Adela',
      sealed.slice(0, -4),
      `${sealed.slice(0, -8)}${last}${sealed.slice(-7)}`,
      'A'.repeat(5000),
    ]) {
      expect(openFind(SECRET, ONE, find), find?.slice(0, 40)).toBeUndefined();
    }
  });
});

describe('the addresses', () => {
  test('of a row lead to the person, and back to the list as it was asked', () => {
    const url = at('/everyone?group=before&page=2&find=sealed&lang=ro');
    const person = at(personFrom(url, askedOf(url), ONE));
    expect(person.pathname).toBe(`/everyone/${ONE}`);
    expect(cameFrom(person)).toBe('/everyone?group=before&page=2&find=sealed&lang=ro');
    const plain = at('/everyone');
    expect(personFrom(plain, askedOf(plain), ONE)).toBe(`/everyone/${ONE}`);
    expect(cameFrom(at(`/everyone/${ONE}`))).toBe('/everyone');
  });

  test('back to the list hold what the list knows, whatever the address of a person was made to say', () => {
    const made = at(`/everyone/${ONE}?list=${encodeURIComponent('//example.net/?group=x&tick=1')}`);
    expect(cameFrom(made)).toBe('/everyone');
  });

  test('of a post keep the list it was pressed on', () => {
    const url = at('/everyone?group=new&done=invite&count=3');
    expect(everyoneAddress(url, askedOf(url), {}, '/everyone/invite')).toBe(
      '/everyone/invite?group=new',
    );
  });
});

describe('a ticked row', () => {
  const person = { kind: 'person', id: ONE } as const;
  const address = { kind: 'address', id: ONE } as const;
  const form = (...items: string[]): URLSearchParams =>
    new URLSearchParams(items.map((item) => ['item', item]));

  test('posts whether it is a person or an address', () => {
    expect(entryOf(itemOf(person))).toEqual(person);
    expect(entryOf(itemOf(address))).toEqual(address);
    expect(entryOf('mail:somebody')).toBeUndefined();
  });

  test('is one of 1 to 50, once and in form', () => {
    expect(postedRows(form(ONE, `mail:${OTHER}`))).toHaveLength(2);
    const many = Array.from({ length: 51 }, (_, index) => someoneOf(index + 1));
    expect(postedRows(form(...many.slice(0, 50)))).toHaveLength(50);
    for (const items of [[], many, [ONE, ONE], ['somebody']]) {
      expect(() => postedRows(form(...items)), String(items.length)).toThrow(FieldFaults);
    }
  });

  test('that a question leaves out is ticked again on its way back, and is in no answer', () => {
    const kept = keptRows([person, { kind: 'person', id: OTHER }], ({ id }) => id === ONE);
    const answer = new URLSearchParams(kept.map(([name, value]) => [name, value]));
    expect(postedRows(answer)).toEqual([person]);
    expect(firstRows(answer).map(({ id }) => id)).toEqual([ONE, OTHER]);
  });

  test('of an address is drawn ticked when its row is there', () => {
    const screen = everyoneScreen();
    const adela = entryNamed('Adela');
    expect(tickedOf(screen, [itemOf(adela), someoneOf(99), 'somebody'])).toEqual([
      { kind: 'person', id: adela.id },
    ]);
  });
});

describe('the season an invitation is to', () => {
  const now = yearSeason(2027);
  const past = yearSeason(2026);
  const next = yearSeason(2027, { id: someoneOf(70), featured: false });

  test('takes applications today: open, between its two days', () => {
    expect(takesApplications(now)).toBe(true);
    expect(takesApplications(past)).toBe(false);
    const days = now.days;
    expect(takesApplications({ ...now, state: 'preparation' })).toBe(false);
    expect(
      takesApplications({ ...now, days: { ...days, registration_opens_on: '2027-05-08' } }),
    ).toBe(false);
    expect(
      takesApplications({ ...now, days: { ...days, registration_closes_on: '2027-05-06' } }),
    ).toBe(false);
    expect(takesApplications({ ...now, days: { ...days, registration_closes_on: null } })).toBe(
      false,
    );
  });

  test('is the one of the frame, else the one that stands, and none while none is open', () => {
    expect(seasonToInvite([now, next, past], next)?.id).toBe(next.id);
    expect(seasonToInvite([now, next, past], past)?.id).toBe(now.id);
    expect(seasonToInvite([past], past)).toBeUndefined();
  });

  test('is the one posted with the answer, in form', () => {
    expect(invitedTo(new URLSearchParams({ to: now.id }))).toBe(now.id);
    expect(() => invitedTo(new URLSearchParams({ to: 'summer' }))).toThrow(FieldFaults);
  });
});

describe('the years', () => {
  const now = yearSeason(2027);
  const years = [yearSeason(2024), yearSeason(2025), yearSeason(2026), now];

  test('are the last four with a first day, the oldest first, and no draft', () => {
    const older = yearSeason(2024, {
      id: someoneOf(80),
      days: { ...now.days, starts_on: '2023-08-02' },
    });
    const draft = yearSeason(2027, { id: someoneOf(81), state: 'draft' });
    expect(seasonsDrawn([now, draft, older, ...years.slice(0, 3)]).map(({ id }) => id)).toEqual(
      years.map(({ id }) => id),
    );
  });

  test('say who came, who comes and who waits for an answer', () => {
    const marks = (name: string): string[] =>
      marksOf(entryNamed(name), years, now).map(({ mark }) => mark);
    const said = (name: string): string =>
      marksText(t, 'en', marksOf(entryNamed(name), years, now), now);
    expect(marks('Ana')).toEqual(['came', 'came', 'came', 'came']);
    expect(marks('Beth')).toEqual(['came', 'none', 'none', 'waits']);
    expect(marks('address')).toEqual(['none', 'none', 'none', 'none']);
    expect(said('Ana')).toContain('2024, 2025 and 2026');
    expect(said('Beth')).toContain('2027');
    expect(said('address')).toBe(t('everyone.years.none'));
  });

  test('of a season that is over count it among those they came in', () => {
    const over = yearSeason(2027, { today: '2027-08-14' });
    expect(seasonNow([over])).toBeUndefined();
    expect(seasonNow([now])?.id).toBe(now.id);
    expect(seasonNow([yearSeason(2026)])).toBeUndefined();
  });
});

describe('the last team', () => {
  const screen = everyoneScreen();
  const of = (name: string) => {
    const entry = entryNamed(name);
    if (entry.kind !== 'person') throw new Error('An address has no team');
    return entry;
  };

  test('says its name and its year, and of a season that is not out yet that somebody is placed', () => {
    expect(teamOf(of('Adela'), screen)).toEqual({
      name: 'Podul Vechi',
      order: 5,
      year: '2026',
      now: false,
    });
    expect(teamOf(of('Andrei'), screen)).toBe('placed');
    expect(teamOf(of('Carmen'), screen)).toBeUndefined();
  });

  test('is nothing for a reader who may not know who is in which', () => {
    expect(teamOf(of('Adela'), { ...screen, teams: null })).toBeUndefined();
  });
});

describe('where somebody stands now', () => {
  const said = (name: string, group: 'role' | null = null) => {
    const screen = everyoneScreen({}, { group });
    return standingOf(t, entryNamed(name), screen);
  };

  test('is what keeps them out first, then this season, then their role, then what was before', () => {
    expect(said('Carmen')).toEqual({ tone: 'danger', text: 'Suspended' });
    expect(said('Ana')).toEqual({ tone: 'ok', text: 'Coming' });
    expect(said('Beth')).toEqual({ tone: 'warn', text: 'To decide' });
    expect(said('Mircea')?.text).toBe('Director');
    expect(said('Adela')).toEqual({ tone: 'quiet', text: 'Came before' });
    expect(said('address')).toEqual({ tone: 'neutral', text: 'Interested' });
  });

  test('is nothing for somebody known who never asked to come', () => {
    const screen = everyoneScreen();
    const [carmen] = screen.page.rows.filter(({ id }) => id === entryNamed('Carmen').id);
    if (carmen?.kind !== 'person') throw new Error('Carmen is not there');
    expect(standingOf(t, { ...carmen, suspended: false }, screen)?.text).toBe('Interested');
    expect(standingOf(t, { ...carmen, suspended: false, groups: [] }, screen)).toBeUndefined();
  });
});

test('the list and what is done with it open to whoever holds it for the organisation, in every role there is', async () => {
  const addresses = [
    ['/everyone', 'GET'],
    ['/everyone/invite', 'POST'],
    ['/everyone/write', 'POST'],
    ['/everyone/export', 'POST'],
    ['/everyone/export/file', 'POST'],
  ] as const;
  for (const [path, method] of addresses) {
    const opened: string[] = [];
    for (const persona of PERSONAS) {
      const actor = actorOf(persona);
      const outcome = await guard({
        entry: ROUTES[path],
        method,
        params: {},
        url: at(path),
        origin: 'pass',
        loaders: {
          session: () =>
            Promise.resolve({
              sub: 'user-example',
              signedInAt: Date.now(),
              handle: 'example',
              verifiedEmail: undefined,
              authenticatedAt: Date.now(),
              acr: LOGTO_ACR.mfa,
              amr: ['mfa'],
            }),
          person: () => Promise.resolve(actor?.person),
          pass: () => Promise.resolve(undefined),
          actor: () => Promise.resolve(actor),
          secondFactor: () => Promise.resolve(actor?.secondFactor ?? false),
        },
      });
      if (outcome.pass) opened.push(persona.name);
    }
    expect(opened, path).toEqual(['system admin', 'director', 'coordinator of the organisation']);
  }
});
