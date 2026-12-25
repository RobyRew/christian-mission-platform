/**
 * `GET /calendar/season-<slug>.ics` (src/pages/calendar/[date].ics.ts; docs/slices/P1-22.md, 3.14): the days of a
 * public season still to come in one file. It answers for a public season with a day to come and for nothing else,
 * and says no more of a failure than its status. The season is invented and its reader is replaced.
 */
import type { APIContext } from 'astro';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { Locale } from '@platform/i18n';
import type { PublicSeason } from '@platform/season/public';

import { GET } from '../src/pages/calendar/[date].ics.ts';
import type * as SeasonModule from '../src/season.ts';
import { publicSeasons, SeasonReadError } from '../src/season.ts';
import { testLocals, testSettings } from './support/locals.ts';

vi.mock('../src/season.ts', async (importOriginal) => {
  const original = await importOriginal<typeof SeasonModule>();
  return { ...original, publicSeasons: vi.fn() };
});

const SEASON: PublicSeason = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  slug: 'larkspur-2027',
  name: { en: 'Larkspur Season', ro: 'Sezonul Larkspur' },
  place: null,
  kind: 'mission',
  state: 'preparation',
  featured: true,
  timeZone: 'Europe/Bucharest',
  registrationOpensOn: '2027-01-15',
  registrationClosesOn: '2027-05-31',
  trainingDay: '2027-07-10',
  startsOn: '2027-08-02',
  endsOn: '2027-08-13',
  evaluationDay: null,
  answersOn: null,
  contributionDueOn: null,
  travelDueOn: null,
  statedAge: null,
  startHour: null,
  startsAt: new Date('2027-08-02T06:00:00Z'),
  trainingVenue: 'Example Hall',
  trainingAddress: null,
  trainingHour: null,
  hero: null,
  words: null,
  costs: [],
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-06-15T09:00:00Z') });
  vi.mocked(publicSeasons).mockReset().mockResolvedValue([SEASON]);
});
afterEach(() => {
  vi.useRealTimers();
});

async function ask(date: string, locale: Locale = 'en'): Promise<Response> {
  const settings = testSettings({ APP_ORIGIN: 'https://app.example.org' });
  return GET({
    params: { date },
    locals: testLocals(locale, { path: `/calendar/${date}.ics`, settings }),
  } as unknown as APIContext);
}

describe('the days of a season as one file', () => {
  test('is the days to come in the language of the page, and is kept nowhere', async () => {
    const answer = await ask('season-larkspur-2027', 'ro');
    expect(answer.status).toBe(200);
    expect(answer.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    expect(answer.headers.get('content-disposition')).toBe(
      'attachment; filename="season-larkspur-2027.ics"',
    );
    expect(answer.headers.get('cache-control')).toBe('no-store');
    const file = await answer.text();
    // The form has closed: the training day and the mission are left, each under the id its own row has.
    expect([...file.matchAll(/^UID:(.+)\r$/gm)].map((match) => match[1])).toEqual([
      'date-larkspur-2027-trainingDay@app.example.org',
      'date-larkspur-2027-start@app.example.org',
    ]);
    expect(file).toContain('Sezonul Larkspur');
  });

  test('is not there for a season with no day to come, for one that is not public, or for another name', async () => {
    for (const date of [
      'season-willow-2027',
      'season-',
      'season-../secrets',
      'season-LARKSPUR-2027',
    ]) {
      expect([date, (await ask(date)).status]).toEqual([date, 404]);
    }
    vi.setSystemTime(new Date('2027-09-20T09:00:00Z'));
    expect((await ask('season-larkspur-2027')).status).toBe(404);
  });

  test('a reading that failed is 503, with nothing of the failure in the answer', async () => {
    vi.mocked(publicSeasons).mockRejectedValue(
      new SeasonReadError('public_seasons', 'ECONNREFUSED'),
    );
    const answer = await ask('season-larkspur-2027');
    expect(answer.status).toBe(503);
    expect(await answer.text()).toBe('');
  });
});
