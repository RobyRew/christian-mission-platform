// The addresses the pages of the office draw (src/components/staff/paths.ts, src/components/applications/paths.ts;
// docs/slices/P1-22.md, sections 2 and 3.3): the season chosen in the frame stays in the links of the pages that are of
// no season, and nowhere else, and a record opened from Today says so in every address of a record drawn on it.
import { peopleViewOf } from '@platform/apply/people/directory';
import { describe, expect, test } from 'vitest';

import {
  applicationPath,
  APPLICATIONS_PATH,
  detailRoutePath,
  EXPORT_PATH,
  SELECTION_STATUS_PATH,
  viewAddress,
  viewOfUrl,
} from '../src/components/applications/paths.ts';
import { peopleAddress } from '../src/components/people/paths.ts';
import { OWN_SEASON, seasonCarried, withQuery } from '../src/components/staff/paths.ts';
import { PANEL_PAGES } from '../src/panel/nav.ts';

const SEASON = '5eed0002-0000-4000-8000-000000000002';
const at = (address: string): URL => new URL(address, 'https://app.example.org');

describe('the season of the frame in a link', () => {
  test('stays from a page of the organisation to another of the office', () => {
    for (const from of ['/', '/admin', '/admin/inbox', '/admin/people/one', '/admin/seasons/new']) {
      const url = at(`${from}?season=${SEASON}`);
      expect(seasonCarried(url), from).toBe(SEASON);
      for (const to of ['/', '/admin/inbox/one', '/admin/requests', '/admin/seasons/new']) {
        expect(withQuery(to, url), `${from} to ${to}`).toBe(`${to}?season=${SEASON}`);
      }
    }
  });

  test('is said once, before the language, and by the link itself when it names one', () => {
    const url = at(`/admin/inbox?season=${SEASON}&done=sent&lang=ro`);
    expect(withQuery('/admin/people', url)).toBe(`/admin/people?season=${SEASON}&lang=ro`);
    expect(withQuery('/admin/inbox', url, { status: 'new' })).toBe(
      `/admin/inbox?status=new&season=${SEASON}&lang=ro`,
    );
    expect(withQuery('/admin/money', url, { season: 'other' })).toBe(
      '/admin/money?season=other&lang=ro',
    );
  });

  test('is not written where the path names one, or out of the office', () => {
    const url = at(`/admin/inbox?season=${SEASON}`);
    for (const to of ['/admin/seasons/one', '/admin/seasons/one/teams', '/home', '/account']) {
      expect(withQuery(to, url), to).toBe(to);
    }
    // Nor from a page of the portal, whose season is another thing.
    expect(withQuery('/admin/inbox', at(`/home?season=${SEASON}`))).toBe('/admin/inbox');
  });

  test('is not taken from a page that reads the season itself, whose filter may be taken off', () => {
    const url = at(`/admin/applications?season=${SEASON}`);
    expect(seasonCarried(url)).toBeUndefined();
    expect(withQuery('/admin/applications', url)).toBe('/admin/applications');
    // Every page of the manifest that shows the season of its address is one of them.
    const follows = Object.entries(PANEL_PAGES).flatMap(([pattern, page]) =>
      page.follows === true ? [pattern] : [],
    );
    expect(follows.length).toBeGreaterThan(0);
    for (const pattern of follows) expect(OWN_SEASON.has(pattern), pattern).toBe(true);
  });

  test('is an id or a slug, and nothing else that stands in the address', () => {
    expect(seasonCarried(at('/admin/inbox?season=example-2027'))).toBe('example-2027');
    for (const value of ['', '%3Cb%3E', 'a%20b', 'a'.repeat(101)]) {
      expect(seasonCarried(at(`/admin/inbox?season=${value}`)), value).toBeUndefined();
    }
  });

  test('stays in the addresses of the list of people, which writes its own', () => {
    const url = at(`/admin/people?season=${SEASON}&q=a`);
    const view = peopleViewOf(url.searchParams);
    expect(at(peopleAddress(view, url)).searchParams.get('season')).toBe(SEASON);
    expect(peopleAddress(view, at('/admin/people?q=a'))).not.toContain('season=');
  });
});

describe('a record opened from Today', () => {
  const url = at(`${applicationPath('one')}?status=submitted&from=today&open=health&done=status`);
  const view = viewOfUrl(url);

  test('says so in the address of the next one and of its forms', () => {
    for (const path of [applicationPath('two'), detailRoutePath('one', 'status')]) {
      const query = at(viewAddress(path, view, url)).searchParams;
      expect(query.get('from'), path).toBe('today');
      expect(query.getAll('status'), path).toEqual(['submitted']);
      // What was opened on one record, and the line of what was done, are of that page alone.
      expect(query.has('open'), path).toBe(false);
      expect(query.has('done'), path).toBe(false);
    }
  });

  test('says nothing of it to the table, the change of a selection or the export', () => {
    for (const path of [APPLICATIONS_PATH, SELECTION_STATUS_PATH, EXPORT_PATH]) {
      expect(at(viewAddress(path, view, url)).searchParams.has('from'), path).toBe(false);
    }
  });

  test('is not said of one opened from the list', () => {
    const listed = at(`${applicationPath('one')}?status=submitted&from=elsewhere`);
    expect(viewAddress(applicationPath('two'), view, listed)).not.toContain('from=');
  });
});
