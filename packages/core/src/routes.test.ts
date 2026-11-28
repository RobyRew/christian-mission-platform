import { describe, expect, test } from 'vitest';

import { allowedMethods, isMethod, METHODS, patternOf } from './routes.ts';

describe('the methods a route can name', () => {
  test('are the six of the contract, in the order allowed lists are written in', () => {
    expect([...METHODS]).toEqual(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
  });

  test('are recognised only when written exactly as one of them', () => {
    for (const method of METHODS) expect(isMethod(method)).toBe(true);
    for (const other of ['get', 'Get', 'TRACE', 'OPTIONS', '', ' GET']) {
      expect(isMethod(other)).toBe(false);
    }
  });
});

describe('the pattern of a route file', () => {
  test('is a slash for the index at the top, whatever its extension', () => {
    expect(patternOf('./pages/index.astro')).toBe('/');
    expect(patternOf('./pages/index.ts')).toBe('/');
  });

  test('is the directory for an index below the top', () => {
    expect(patternOf('./pages/admin/index.astro')).toBe('/admin');
    expect(patternOf('./pages/admin/people/index.ts')).toBe('/admin/people');
  });

  test('keeps a bracketed parameter as written, in a directory and in a file name', () => {
    expect(patternOf('./pages/seasons/[season]/index.astro')).toBe('/seasons/[season]');
    expect(patternOf('./pages/seasons/[season]/edit.astro')).toBe('/seasons/[season]/edit');
    expect(patternOf('./pages/seasons/[season].ts')).toBe('/seasons/[season]');
  });

  test('drops the extension of an astro file and of a ts file', () => {
    expect(patternOf('./pages/404.astro')).toBe('/404');
    expect(patternOf('./pages/healthz.ts')).toBe('/healthz');
    expect(patternOf('./pages/preview/shell.astro')).toBe('/preview/shell');
  });

  test('keeps the rest of a name that has a dot in it', () => {
    expect(patternOf('./pages/robots.txt.ts')).toBe('/robots.txt');
    expect(patternOf('./pages/sitemap.xml.ts')).toBe('/sitemap.xml');
  });

  test('drops no extension but those of a route file', () => {
    expect(patternOf('./pages/notes.md')).toBe('/notes.md');
    expect(patternOf('./pages/feed.json')).toBe('/feed.json');
    expect(patternOf('./pages/ts')).toBe('/ts');
  });

  test('takes only a whole name of index for the directory, not a name that ends or starts with it', () => {
    expect(patternOf('./pages/reindex.ts')).toBe('/reindex');
    expect(patternOf('./pages/indexes.astro')).toBe('/indexes');
    expect(patternOf('./pages/admin/index-of.astro')).toBe('/admin/index-of');
  });
});

describe('the methods a route answers', () => {
  test('gain HEAD where GET is named', () => {
    expect(allowedMethods(['GET'])).toEqual(['GET', 'HEAD']);
  });

  test('hold HEAD once when both are named, or when GET is named twice', () => {
    expect(allowedMethods(['GET', 'HEAD'])).toEqual(['GET', 'HEAD']);
    expect(allowedMethods(['HEAD', 'GET'])).toEqual(['GET', 'HEAD']);
    expect(allowedMethods(['GET', 'GET'])).toEqual(['GET', 'HEAD']);
  });

  test('gain no HEAD where GET is not named', () => {
    expect(allowedMethods(['POST'])).toEqual(['POST']);
    expect(allowedMethods(['DELETE', 'PUT'])).toEqual(['PUT', 'DELETE']);
    expect(allowedMethods([])).toEqual([]);
  });

  test('come in the order of METHODS whatever the order they were named in', () => {
    expect(allowedMethods(['DELETE', 'POST', 'GET', 'PATCH', 'PUT'])).toEqual([
      'GET',
      'HEAD',
      'POST',
      'PUT',
      'PATCH',
      'DELETE',
    ]);
  });
});
