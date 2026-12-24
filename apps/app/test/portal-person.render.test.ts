// Pieces of the portal's own screens, drawn with the container API: an announcement's place stands inside its folds,
// so that a browser led there by a notification opens them; the season card's link says what it opens; an email
// switch draws what it stops; what is ahead says its day once to a reader at each width. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import type { DashboardSeason } from '@platform/apply/portal/dashboard';
import type { Announcement } from '@platform/email/campaigns/announcements';
import { translator } from '@platform/i18n';

import NoticeSwitch from '../src/components/notifications/NoticeSwitch.astro';
import News from '../src/components/portal/News.astro';
import SeasonCard from '../src/components/portal/SeasonCard.astro';
import WaitingRow from '../src/components/portal/WaitingRow.astro';

const t = translator('en');

async function drawn(
  component: Parameters<AstroContainer['renderToString']>[0],
  props: Record<string, unknown>,
): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(component, {
    props,
    request: new Request('https://app.example.org/home'),
  });
}
const wordsOf = (html: string): string =>
  html
    .replace(/<svg[\s\S]*?<\/svg>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

describe('News', () => {
  const one = (id: string): Announcement => ({
    id,
    season: 'season-a',
    seasonSlug: 'example-season',
    seasonName: { en: 'Example Season' },
    title: { en: `Title ${id}` },
    body: { en: `Words ${id}` },
    createdAt: new Date('2026-12-04T10:00:00Z'),
    emailed: false,
  });

  test('the place of an older announcement is its own words, inside both folds', async () => {
    const html = await drawn(News, { announcements: [one('new'), one('old')], locale: 'en' });
    const place = html.indexOf('id="announcement-old"');
    const before = html.slice(0, place);
    expect(place).toBeGreaterThan(0);
    // Two folds are open around it in the markup, and the summary of the inner one is over it.
    expect(before.split('<details').length - before.split('</details>').length).toBe(2);
    expect(before.lastIndexOf('</summary>')).toBeGreaterThan(before.lastIndexOf('<details'));
    expect(html.slice(place, place + 200)).toContain('Words old');
  });
});

describe('SeasonCard', () => {
  test('the link over the card says the season and what it opens', async () => {
    const season: DashboardSeason = {
      application: 'application-a',
      season: 'season-a',
      seasonSlug: 'example-season',
      seasonName: { en: 'Example Season' },
      status: 'accepted',
      next: 'accepted',
      inMission: false,
      daysLeft: 100,
      startsAt: '2027-08-02T06:00:00.000Z',
      timeZone: 'Europe/Bucharest',
      dates: [],
      guardian: null,
    };
    const linkOf = async (shown: DashboardSeason) => {
      const html = await drawn(SeasonCard, { season: shown, locale: 'en', first: true });
      return /<a class="pe-season-link"[\s\S]*?<\/a>/.exec(html)?.[0] ?? '';
    };
    // docs/slices/P1-22.md, section 2: the card is the way to My trip.
    const trip = await linkOf(season);
    expect(wordsOf(trip).trim()).toBe(`Example Season , ${t('portal.place.trip')}`);
    expect(trip).toContain('href="/trip/example-season');
    // An application that is not a trip any more opens as it did.
    const refused = await linkOf({ ...season, status: 'declined', next: 'declined' });
    expect(wordsOf(refused).trim()).toBe(`Example Season , ${t('portal.home.open')}`);
    expect(refused).not.toContain('href="/trip/');
  });
});

describe('NoticeSwitch', () => {
  const given = { id: 'notice-a', name: 'Example', text: 'What it stops', on: true, action: '/x' };

  test('draws what the notice is about when asked, and else gives it to a screen reader alone', async () => {
    const shown = await drawn(NoticeSwitch, { ...given, shown: true, fields: {} });
    expect(shown).toContain('class="pk-row-description" id="notice-a-text"');
    expect(shown).not.toContain('pn-hidden');
    const hidden = await drawn(NoticeSwitch, { ...given, fields: {} });
    expect(hidden).toContain('class="pn-hidden" id="notice-a-text"');
    for (const html of [shown, hidden]) expect(html).toContain('aria-describedby="notice-a-text"');
  });
});

describe('WaitingRow', () => {
  test('a checklist with a season to tell it by draws the name over its bar', async () => {
    const row = { label: 'Packing', href: '/x', icon: 'check', progress: { done: 1, all: 6 } };
    const named = await drawn(WaitingRow, { row: { ...row, description: 'Summer' }, locale: 'en' });
    const name = named.indexOf('<span class="pk-row-description">Summer</span>');
    expect(name).toBeGreaterThan(0);
    expect(named.indexOf('<progress')).toBeGreaterThan(name);
    expect(await drawn(WaitingRow, { row, locale: 'en' })).not.toContain('pk-row-description');
  });

  test('a day ahead opens the second line and stands at the end, one of them drawn at a width', async () => {
    const html = await drawn(WaitingRow, {
      row: {
        label: 'Meeting',
        href: '/x',
        icon: 'calendar',
        description: 'Hall',
        detail: '16 Jan',
      },
      locale: 'en',
    });
    expect(html).toMatch(/class="pe-day">\s*16 Jan\u00a0·/);
    expect(html).toContain('<span class="pk-row-detail">16 Jan</span>');
  });
});
