/**
 * The rules of the morning a team is opened in, without a page (docs/slices/P1-24.md, section 3): the number that is
 * counted down and when it is counted anew, how the phones of a season spread their question once the hour has come,
 * which season the page draws, and the words, in each language. Names are invented.
 */
import { LOCALES, translator } from '@platform/i18n';
import type pg from 'pg';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { startClock } from '../src/components/reveal/clock.ts';
import { ASKS, askAfter, leftOf, SPREAD_MS, staysFor } from '../src/components/reveal/countdown.ts';
import { doorAt, loadTeamDoor } from '../src/components/reveal/load.ts';
import {
  childrenText,
  companyText,
  figuresOf,
  nameSize,
  opensText,
  spanText,
  unitText,
  unitWords,
  villageFacts,
} from '../src/components/reveal/words.ts';
import { door, NOW, ROSTER, SEASON_ID, team } from './reveal-seasons.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const en = translator('en');

describe('the time that is left', () => {
  test('is days, then hours, then minutes, and nothing once the hour has come', () => {
    expect(leftOf(9 * DAY + 5 * HOUR)).toEqual({ count: 9, unit: 'day' });
    expect(leftOf(2 * DAY)).toEqual({ count: 2, unit: 'day' });
    expect(leftOf(2 * DAY - 1)).toEqual({ count: 47, unit: 'hour' });
    expect(leftOf(2 * HOUR)).toEqual({ count: 2, unit: 'hour' });
    expect(leftOf(2 * HOUR - 1)).toEqual({ count: 120, unit: 'minute' });
    // The last minute says one and not nought.
    expect(leftOf(1)).toEqual({ count: 1, unit: 'minute' });
    expect(leftOf(0)).toBeUndefined();
    expect(leftOf(-DAY)).toBeUndefined();
    expect(leftOf(Number.NaN)).toBeUndefined();
  });

  test('is counted anew when the number changes, and at least once a minute', () => {
    // Walked in steps, the number a page shows is that of its moment.
    let left = 2 * DAY + 90 * 1000;
    let steps = 0;
    while (left > 0) {
      const wait = staysFor(left);
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(MINUTE);
      if (wait > 1) expect(leftOf(left - wait + 1)).toEqual(leftOf(left));
      left -= wait;
      steps += 1;
    }
    expect(steps).toBeLessThan((2 * (2 * DAY)) / MINUTE);
    expect(staysFor(0)).toBe(0);
  });
});

describe('the question once the hour has come', () => {
  test('is spread over some seconds, so that the phones of a season do not ask at one moment', () => {
    const first = [0, 0.25, 0.5, 0.75, 1].map((chance) => askAfter(0, chance) ?? 0);
    expect(new Set(first).size).toBe(first.length);
    expect(Math.min(...first)).toBeGreaterThanOrEqual(1000);
    expect(Math.max(...first) - Math.min(...first)).toBe(SPREAD_MS);
  });

  test('is repeated no more than once a minute, and not for ever', () => {
    for (let asked = 1; asked < ASKS; asked += 1) {
      expect(askAfter(asked, 0)).toBeGreaterThanOrEqual(MINUTE);
    }
    expect(askAfter(ASKS, 0)).toBeUndefined();
  });
});

describe('the number while the page stands open', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** The parts of the page ./clock.ts reads and writes, drawn by the server `left` milliseconds before the hour. */
  function pageWith(left: number) {
    const number = { textContent: '' };
    const word = { textContent: '' };
    const clock = {
      hidden: false,
      // The clock of the server, which is years from that of the phone.
      dataset: {
        opens: String(1_000_000 + left),
        now: '1000000',
        words: JSON.stringify(unitWords('en')),
      },
      querySelector: (name: string) => (name === 'b' ? number : word),
    };
    let wake = (): void => undefined;
    const page = {
      visibilityState: 'visible',
      documentElement: { lang: 'en' },
      location: { href: 'https://app.example.org/portal/team', reload: vi.fn() },
      querySelector: (name: string) => (name === '[data-rv-clock]' ? clock : null),
      addEventListener: (_: string, listener: () => void) => {
        wake = listener;
      },
    };
    startClock(page as unknown as Document);
    return {
      clock,
      says: () => `${number.textContent} ${word.textContent}`,
      wake: () => {
        wake();
      },
    };
  }

  test('is counted from the clock of the server, however wrong that of the phone is', () => {
    vi.useFakeTimers({ now: new Date('2031-01-01T00:00:00Z') });
    const { says } = pageWith(2 * HOUR + 30 * MINUTE);
    expect(says()).toBe('2 hours');
    vi.advanceTimersByTime(HOUR);
    expect(says()).toBe('90 minutes');
  });

  test('goes when a phone wakes after the hour, and is there again when its clock is set back', () => {
    vi.useFakeTimers({ now: new Date('2027-07-09T17:00:00Z') });
    const fetched = vi.fn(() => Promise.reject(new Error('no network')));
    vi.stubGlobal('fetch', fetched);
    const { clock, says, wake } = pageWith(10 * MINUTE);
    vi.setSystemTime(new Date('2027-07-09T18:00:00Z'));
    wake();
    expect(clock.hidden).toBe(true);
    vi.setSystemTime(new Date('2027-07-09T17:05:00Z'));
    wake();
    expect(clock.hidden).toBe(false);
    expect(says()).toBe('5 minutes');
    expect(fetched).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5 * MINUTE + 1000 + SPREAD_MS);
    expect(clock.hidden).toBe(true);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});

describe('the season the page draws', () => {
  const now = door({ id: 'a', slug: 'now' });
  const later = door({ id: 'b', slug: 'later', startsOn: '2028-08-02' });
  const over = door({ id: 'c', slug: 'over', state: 'open', over: true, startsOn: '2026-08-02' });

  test('is the one its address names, and otherwise the one that waits to be opened', () => {
    expect(doorAt([later, now, over], 'over')).toBe(over);
    const ready = { ...later, state: 'ready' as const };
    expect(doorAt([ready, now, over], null)).toBe(ready);
  });

  test('is otherwise the season at hand, and then the last one', () => {
    expect(doorAt([later, now, over], null)).toBe(now);
    expect(doorAt([over], null)).toBe(over);
    expect(doorAt([], null)).toBeUndefined();
  });

  test('a season that is not the person’s says nothing of itself', () => {
    expect(doorAt([now], 'somebody-elses')).toBe(now);
  });
});

describe('somebody moved while the page is read', () => {
  /** A database whose door says `states`, one after the other, and in which the person has no open team. */
  const poolOf = (states: readonly string[]): { pool: pg.Pool; asked: () => number } => {
    let asked = 0;
    const query = (text: string): Promise<{ rows: unknown[] }> => {
      if (text.includes('from own_team_doors()')) {
        const state = states[Math.min(asked, states.length - 1)];
        asked += 1;
        return Promise.resolve({
          rows: [{ season: SEASON_ID, state, opens_at: null, at: NOW }],
        });
      }
      if (!text.includes('from season s')) return Promise.resolve({ rows: [] });
      const season = { id: SEASON_ID, slug: 'example-summer', name: {}, state: 'preparation' };
      const days = { time_zone: 'UTC', starts_on: '2027-08-02', ends_on: '2027-08-13' };
      return Promise.resolve({ rows: [{ ...season, ...days, open: false, at: NOW }] });
    };
    const client = { query, release: () => undefined };
    const pool = { totalCount: 1, connect: () => Promise.resolve(client) } as unknown as pg.Pool;
    return { pool, asked: () => asked };
  };
  const PERSON = 'be000000-0000-4000-8000-000000000001';

  test('an open door with no team behind it is asked again, and the page says what is so now', async () => {
    const { pool, asked } = poolOf(['open', 'ready']);
    const page = await loadTeamDoor(pool, PERSON, null, { more: true });
    expect(page.door?.state).toBe('ready');
    expect(page.teams).toEqual([]);
    expect(asked()).toBe(2);
  });

  test('every other door is asked once', async () => {
    for (const state of ['closed', 'ready', 'none']) {
      const { pool, asked } = poolOf([state]);
      expect((await loadTeamDoor(pool, PERSON, null, { more: true })).door?.state).toBe(state);
      expect(asked()).toBe(1);
    }
  });
});

describe('the words', () => {
  const at = (hours: number) => door({ opensAt: new Date(NOW.getTime() + hours * HOUR) });

  test('say the day by the season’s own clock', () => {
    // NOW is 20:00 of the season; 21:00 is today, 01:00 is tomorrow there and still today in Greenwich.
    expect(opensText(en, 'en', at(1))).toBe(en('reveal.opens.today', { time: '21:00' }));
    expect(opensText(en, 'en', at(5))).toBe(en('reveal.opens.tomorrow', { time: '01:00' }));
    expect(opensText(en, 'en', at(24 * 9))).toBe(
      en('reveal.opens.day', { day: '18 July', time: '20:00' }),
    );
  });

  test('promise a word from the office where no hour is shown', () => {
    expect(opensText(en, 'en', door())).toBe(en('reveal.opens.unsaid'));
  });

  test('have the forms of a number in each language, the same on the page and for its script', () => {
    for (const locale of LOCALES) {
      const words = unitWords(locale);
      for (const unit of ['day', 'hour', 'minute'] as const) {
        for (const count of [1, 2, 19, 20, 47]) {
          const form = new Intl.PluralRules(locale).select(count);
          expect(words[unit][form] ?? words[unit]['other']).toBe(unitText(locale, unit, count));
        }
      }
    }
  });

  test('write the month of the days once', () => {
    expect(spanText(en, 'en', '2027-08-02', '2027-08-13')).toBe('2 to 13 August');
    expect(spanText(en, 'en', '2027-07-28', '2027-08-05')).toBe('28 July to 5 August');
    expect(spanText(en, 'en', null, '2027-08-05')).toBeUndefined();
  });

  test('say of the village what the office wrote, and nothing it did not', () => {
    expect(childrenText(en, 'en', team())).toContain('60');
    expect(childrenText(en, 'en', team({ expectedChildren: null }))).toBeUndefined();
    expect(villageFacts(en, 'en', team())).toBe('60 children, 6 to 12 years old');
    expect(villageFacts(en, 'en', team({ expectedChildren: null, ageGroups: [] }))).toBeUndefined();
  });

  test('say with whom somebody goes, and to a leader how many go', () => {
    expect(companyText(en, 'en', team())).toBe('You go with Iris Pădure, who leads, and 6 more.');
    const alone = team({ roster: ROSTER.filter((entry) => entry.own) });
    expect(companyText(en, 'en', alone)).toBeUndefined();
    // Whoever knows first is told the number and no name of the others.
    const early = companyText(
      en,
      'en',
      team({
        secret: true,
        function: 'leader',
        numbers: { people: 9, ages: {}, languages: {}, shirts: {} },
        roster: ROSTER.slice(0, 2).map((entry, index) => ({ ...entry, own: index === 0 })),
      }),
    );
    expect(early).toContain('8');
    expect(early).not.toContain('Miriam');
  });

  test('write the sizes of the T-shirts as a label has them, the smallest first', () => {
    // The keys and the order are those of `own_team_numbers`: a jsonb object, the shortest key first.
    const numbers = {
      people: 7,
      ages: { '17': 1, '23': 6 },
      languages: { en: 4, ro: 7 },
      shirts: { l: 1, m: 2, s: 2, xl: 1, xs: 1 },
    };
    expect(figuresOf(en, team({ secret: true, numbers }))).toEqual([
      {
        name: 'Ages',
        of: [
          ['17', 1],
          ['23', 6],
        ],
      },
      {
        name: 'Languages',
        of: [
          ['English', 4],
          ['Romanian', 7],
        ],
      },
      {
        name: 'T-shirts',
        of: [
          ['XS', 1],
          ['S', 2],
          ['M', 2],
          ['L', 1],
          ['XL', 1],
        ],
      },
    ]);
    expect(
      figuresOf(en, team({ numbers: { people: 1, ages: {}, languages: {}, shirts: {} } })),
    ).toEqual([]);
    expect(figuresOf(en, team())).toEqual([]);
  });

  test('set a long name smaller, by its longest word', () => {
    expect(nameSize('Trei Fântâni')).toBeUndefined();
    expect(nameSize('Example Riverside')).toBe('m');
    expect(nameSize('Sfântu Gheorghe-Constantinești')).toBe('l');
  });
});
