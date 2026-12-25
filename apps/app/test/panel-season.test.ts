// The season of the panel's frame (src/panel/season.ts; docs/slices/P1-22.md, section 2): which seasons a person
// chooses among, which is shown unasked, what its button says of its state, and where a press on another one leads.
// Every name is invented.
import { describe, expect, test } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';

import { type NavContext } from '../src/panel/nav.ts';
import {
  addressInSeason,
  type FrameSeason,
  inReach,
  seasonLine,
  seasonNamed,
  standing,
} from '../src/panel/season.ts';
import { waitsToday } from '../src/panel/waiting.ts';

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return actor;
}

const ADMIN = persona('system admin');
const COORDINATOR_A = persona('coordinator of season A');
const t = translator('en');

function season(
  over: Partial<Omit<FrameSeason, 'days'>> & { days?: Partial<FrameSeason['days']> },
) {
  return {
    id: PLACES.seasonA,
    slug: 'example-2027',
    name: { en: 'Example Camps 2027' },
    state: 'registration_open',
    featured: false,
    today: '2027-03-01',
    ...over,
    days: {
      registration_opens_on: '2027-02-01',
      registration_closes_on: '2027-05-31',
      training_day: '2027-07-10',
      starts_on: '2027-08-02',
      ends_on: '2027-08-13',
      evaluation_day: '2027-08-28',
      ...over.days,
    },
  } satisfies FrameSeason;
}

describe('the seasons a person chooses among', () => {
  const a = season({});
  const b = season({ id: PLACES.seasonB });

  test('are all of them for a role of the organisation or of a region, the own one for a role of a season', () => {
    expect([a, b].map((each) => inReach(ADMIN, each))).toEqual([true, true]);
    expect(
      [a, b].map((each) => inReach(persona('regional coordinator of region A'), each)),
    ).toEqual([true, true]);
    expect([a, b].map((each) => inReach(COORDINATOR_A, each))).toEqual([true, false]);
    expect([a, b].map((each) => inReach(persona('team leader of team A'), each))).toEqual([
      true,
      false,
    ]);
    // Who went on a trip has a role of the season and none of staff.
    expect(inReach(persona('missionary of season A'), a)).toBe(false);
  });

  test('a draft is for whoever opens its settings or sees its money', () => {
    const draft = season({ state: 'draft' });
    expect(inReach(ADMIN, draft)).toBe(true);
    expect(inReach(COORDINATOR_A, draft)).toBe(true);
    expect(inReach(persona('treasurer of the organisation'), draft)).toBe(true);
    expect(inReach(persona('editor'), draft)).toBe(false);
    expect(inReach(persona('editor'), a)).toBe(true);
  });
});

describe('the season shown unasked', () => {
  const past = season({ id: 'past', state: 'archived', days: { starts_on: '2025-08-01' } });
  const next = season({ id: 'next', state: 'announced', days: { starts_on: '2027-08-02' } });
  const later = season({ id: 'later', state: 'announced', days: { starts_on: '2028-08-02' } });
  const draft = season({ id: 'draft', state: 'draft', days: { starts_on: '2027-01-02' } });

  test('is the one on the website, else the next to start, else a draft, else the latest there was', () => {
    expect(standing([{ ...later, featured: true }, past, next, draft])?.id).toBe('later');
    expect(standing([past, later, next, draft])?.id).toBe('next');
    expect(standing([past, draft])?.id).toBe('draft');
    expect(standing([past])?.id).toBe('past');
    expect(standing([])).toBeUndefined();
    // An archived season is not on the website, whatever its row says.
    expect(standing([{ ...past, featured: true }, next])?.id).toBe('next');
  });

  test('a season is named by its id or by its slug', () => {
    const seasons = [season({}), season({ id: PLACES.seasonB, slug: 'example-2025' })];
    expect(seasonNamed(seasons, 'example-2025')?.id).toBe(PLACES.seasonB);
    expect(seasonNamed(seasons, PLACES.seasonB.toUpperCase())?.id).toBe(PLACES.seasonB);
    for (const none of ['', null, undefined, 'another']) {
      expect(seasonNamed(seasons, none)).toBeUndefined();
    }
  });
});

describe('what the button says of the season', () => {
  test('its state with the next day, in the language of the page', () => {
    const line = (over: Parameters<typeof season>[0]) => seasonLine(t, season(over), 'en');
    expect(line({})).toBe('Registration until 31 May');
    expect(seasonLine(translator('ro'), season({}), 'ro')).toBe('Înscrieri până pe 31 mai');
    expect(line({ state: 'announced' })).toContain('1 February');
    expect(line({ state: 'preparation' })).toContain('10 July');
    // The training day is over: the next is the day the camp starts.
    expect(line({ state: 'preparation', today: '2027-07-11' })).toContain('2 August');
    expect(line({ state: 'in_mission' })).toContain('13 August');
    expect(line({ state: 'archived' })).toBe('Archived');
  });

  test('and the state alone where the day is not set', () => {
    const open = season({ days: { registration_closes_on: null } });
    expect(seasonLine(t, open, 'en')).toBe(t('season.state.registration_open'));
  });
});

describe('a press on another season', () => {
  function at(actor: Actor, pattern: string, address: string, params = {}): NavContext {
    return {
      actor,
      place: { pattern, params },
      t,
      url: new URL(address, 'https://app.example.org'),
      season: { id: PLACES.seasonA, carried: false },
    };
  }

  test('draws the same page for it, without what held for a row or for a post just made', () => {
    const context = at(
      ADMIN,
      '/admin/applications',
      '/admin/applications?status=accepted&page=4&done=saved&lang=ro',
    );
    expect(addressInSeason(context, PLACES.seasonB, PLACES.seasonA)).toBe(
      `/admin/applications?status=accepted&lang=ro&season=${PLACES.seasonB}`,
    );
  });

  test('leads from a record to the list above it, whose rows are the season’s', () => {
    const team = at(ADMIN, '/admin/seasons/[season]/teams/[team]', '/admin?tab=people', {
      season: PLACES.seasonA,
      team: PLACES.teamA,
    });
    expect(addressInSeason(team, PLACES.seasonB, PLACES.seasonA)).toBe(
      `/admin/seasons/${PLACES.seasonB}/teams`,
    );
  });

  test('leads past a page the person may not open for that season', () => {
    const own = at(
      COORDINATOR_A,
      '/admin/seasons/[season]/state',
      `/admin/seasons/${PLACES.seasonA}/state`,
      { season: PLACES.seasonA },
    );
    const address = addressInSeason(own, PLACES.seasonB, PLACES.seasonA);
    expect(address).not.toContain('/state');
    // Today, at the root of the app, is what is left.
    expect(address).toBe(`/?season=${PLACES.seasonB}`);
  });

  test('says no season on a page of the organisation when it is the one shown unasked', () => {
    const inbox = at(ADMIN, '/admin/inbox', `/admin/inbox?season=${PLACES.seasonB}`);
    expect(addressInSeason(inbox, PLACES.seasonA, PLACES.seasonA)).toBe('/admin/inbox');
    expect(addressInSeason(inbox, PLACES.seasonB, PLACES.seasonA)).toBe(
      `/admin/inbox?season=${PLACES.seasonB}`,
    );
  });
});

describe('the number beside Today', () => {
  test('is the season’s and the organisation’s together, and none when it was not read', () => {
    const waits = { seasons: new Map([['one', 13]]), organisation: 3 };
    expect(waitsToday(waits, 'one')).toBe(16);
    expect(waitsToday(waits, 'other')).toBe(3);
    expect(waitsToday(waits, undefined)).toBe(3);
    expect(waitsToday(undefined, 'one')).toBe(0);
  });
});
