/**
 * The pages of the site that became a part of another one (src/moved.ts; docs/slices/P1-22.md, "Every old address of
 * the site"): where each old address leads, what of its question goes along, and that nothing a visitor writes can
 * become a part of where they are sent. The answers of the pages' own files are read in moved.render.test.ts.
 */
import { describe, expect, test } from 'vitest';

import { LOCALES } from '@platform/i18n';

import { LAUNCH_PAGES, navigation } from '../src/navigation.ts';
import { leadOn, MOVED_PATHS, movedTo, redirectTo, targetNow } from '../src/moved.ts';
import { ROUTES } from '../src/routes.ts';

const asked = (query: string): URLSearchParams => new URLSearchParams(query);
const ORIGIN = 'https://www.example.org';

describe('where each address leads', () => {
  test.each([
    ['/mission', '', '/#mission'],
    ['/testimonials', '', '/#voices'],
    ['/testimonials', 'page=2', '/#voices'],
    ['/calendar', '', '/rules?view=list'],
    ['/calendar', 'view=month', '/rules?view=month'],
    ['/calendar', 'view=month&month=2027-08', '/rules?view=month&month=2027-08'],
    ['/calendar', 'month=2027-08', '/rules?month=2027-08'],
    ['/resources', '', '/rules?kind=all'],
    ['/resources', 'season=camps-2027&kind=song', '/rules?season=camps-2027&kind=song'],
    ['/resources', 'season=all', '/rules?season=all&kind=all'],
    ['/resources', 'q=light', '/rules?q=light&kind=all'],
    ['/contact', '', '/about#write'],
    ['/contact', 'to=mission_team&subject=help', '/about?to=mission_team&subject=help#write'],
    ['/contact/location', '', '/about?subject=place#write'],
  ])('%s with "%s" leads to %s', (path, query, target) => {
    expect(movedTo(path, asked(query))).toBe(target);
  });

  // The anchor of a link never reaches the server; a browser keeps it for an address that brings none of its own.
  test('the two whose rows are named by links bring no anchor, and every other one does', () => {
    const without = MOVED_PATHS.filter((path) => !movedTo(path)?.includes('#'));
    expect(without).toEqual(['/calendar', '/resources']);
    for (const path of without) {
      const query = asked(movedTo(path)?.split('?')[1] ?? '');
      expect(query.size, 'what it leads to says which part was asked for').toBe(1);
    }
  });

  test('is a page that stands, in one step', () => {
    for (const path of MOVED_PATHS) {
      const target = new URL(movedTo(path) ?? '', ORIGIN);
      expect(Object.hasOwn(ROUTES, target.pathname), path).toBe(true);
      expect(movedTo(target.pathname, target.searchParams), path).toBeUndefined();
    }
  });

  test.each(LOCALES)('takes the language along, and light or dark: %s', (locale) => {
    for (const path of MOVED_PATHS) {
      const target = new URL(movedTo(path, asked(`lang=${locale}&appearance=dark`)) ?? '', ORIGIN);
      expect(target.searchParams.get('lang'), path).toBe(locale);
      expect(target.searchParams.get('appearance'), path).toBe('dark');
    }
  });

  test('is nothing for a page that stands, nor for a name every object has', () => {
    for (const path of ['/', '/about', '/rules', '/gallery', '/newsletter', 'constructor']) {
      expect(movedTo(path)).toBeUndefined();
    }
  });
});

describe('nothing from outside becomes a part of the address', () => {
  const HOSTILE = [
    'https://evil.example/',
    '//evil.example',
    '/\\evil.example',
    '\r\nLocation: https://evil.example',
    '#https://evil.example',
    '"><script>',
    '..%2f..%2f',
  ];

  test('a parameter the page did not read is dropped', () => {
    for (const path of MOVED_PATHS) {
      for (const name of ['next', 'returnTo', 'url', 'utm_source', '__proto__', 'then']) {
        expect(movedTo(path, asked(`${name}=https://evil.example/`))).toBe(movedTo(path));
      }
    }
  });

  test('a value stays a value: the origin, the path and the anchor are the ones written here', () => {
    for (const path of MOVED_PATHS) {
      const plain = new URL(movedTo(path) ?? '', ORIGIN);
      for (const value of HOSTILE) {
        const query = new URLSearchParams(
          ['lang', 'view', 'month', 'season', 'kind', 'q', 'to', 'subject'].map((name) => [
            name,
            value,
          ]),
        );
        const target = movedTo(path, query) ?? '';
        expect(target).toMatch(/^\/[a-z]*(?:\?[^#\s<>"\\]*)?(?:#[a-z]+)?$/);
        const url = new URL(target, ORIGIN);
        expect([url.origin, url.pathname, url.hash]).toEqual([ORIGIN, plain.pathname, plain.hash]);
      }
    }
  });

  test('a value is no longer than the search takes', () => {
    const target = new URL(movedTo('/resources', asked(`q=${'a'.repeat(5000)}`)) ?? '', ORIGIN);
    expect(target.searchParams.get('q')).toHaveLength(80);
  });

  test('the answer names the site’s own origin and not the one the request was sent to', async () => {
    const answer = leadOn({
      url: new URL('https://evil.example/calendar?month=2027-08'),
      locals: { path: '/calendar', settings: { origin: ORIGIN } },
    });
    expect(answer.status).toBe(301);
    expect(answer.headers.get('Location')).toBe(`${ORIGIN}/rules?month=2027-08`);
    expect(await answer.text()).toBe('');
  });
});

describe('the answers', () => {
  test('are permanent, kept for a day, with no body', () => {
    const answer = redirectTo(ORIGIN, '/about#write');
    expect([answer.status, answer.headers.get('Cache-Control')]).toEqual([
      301,
      'public, max-age=86400',
    ]);
    expect(answer.headers.get('Location')).toBe(`${ORIGIN}/about#write`);
    expect(answer.body).toBeNull();
  });
});

describe('the map of an older site', () => {
  test.each([
    ['/mission', '/#mission'],
    ['/calendar?view=month&lang=ro', '/rules?lang=ro&view=month'],
    ['/about?lang=ro', '/about?lang=ro'],
    ['/no-such-page', '/no-such-page'],
  ])('a target %s is answered as %s, with one step and not two', (target, now) => {
    expect(targetNow(target)).toBe(now);
  });
});

describe('the site', () => {
  test('names none of them in its menu', () => {
    const { site, legal } = navigation(new Set(LAUNCH_PAGES.map(({ path }) => path)));
    for (const page of [...site, ...legal]) expect(MOVED_PATHS).not.toContain(page.path);
  });
});
