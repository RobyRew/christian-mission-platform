import { describe, expect, test } from 'vitest';

import type { Queryable } from '@platform/db/context';
import { isThanksError } from '@platform/season/thanks/errors';

import { performThanksAction } from '../src/components/thanks/actions.ts';
import { UnknownAction } from '../src/components/staff/form.ts';
import { ROUTES } from '../src/routes.ts';

// docs/hardening.md, "P4-01 — thanks, archive, alumni": the route guards of the thank-you screens and the
// post of the thank-you tab, each written from its sentence.

const SEASON = '5ca1e000-0000-4000-8000-000000000041';

describe('the route guards of the past seasons and the thank-you tab', () => {
  test('/portal/seasons asks portal.read held anywhere', () => {
    expect(ROUTES['/portal/seasons']?.methods.GET).toMatchObject({
      kind: 'permission',
      permission: 'portal.read',
      anywhere: true,
    });
  });

  test('/portal/seasons/[season] asks portal.read for the season the address names, and a text that is no id names none', () => {
    const guard = ROUTES['/portal/seasons/[season]']?.methods.GET;
    if (guard?.kind !== 'permission') throw new Error('the route has no permission guard');
    expect(guard.permission).toBe('portal.read');
    expect(guard.anywhere).toBeUndefined();
    expect(guard.target({ season: SEASON })).toEqual({ season: SEASON });
    expect(guard.target({ season: 'not-an-id' })).toBeUndefined();
    expect(guard.target({})).toBeUndefined();
  });

  test('/admin/seasons/[season]/thanks asks seasons.manage for the season on GET and on POST', () => {
    const methods = ROUTES['/admin/seasons/[season]/thanks']?.methods ?? {};
    expect(Object.keys(methods).toSorted()).toEqual(['GET', 'POST']);
    for (const guard of Object.values(methods)) {
      if (guard.kind !== 'permission') throw new Error('the route has no permission guard');
      expect(guard.permission).toBe('seasons.manage');
      expect(guard.anywhere).toBeUndefined();
      expect(guard.target({ season: SEASON })).toEqual({ season: SEASON });
      expect(guard.target({ season: 'not-an-id' })).toBeUndefined();
    }
  });
});

/** A client that answers the statements of the thank-you functions and keeps what it was asked. */
function scripted(): { client: Queryable; sql: string[]; values: unknown[][] } {
  const sql: string[] = [];
  const values: unknown[][] = [];
  const client: Queryable = {
    query: (text, given = []) => {
      sql.push(text);
      values.push(given);
      if (text.includes('from season where id')) {
        return Promise.resolve({
          rows: [
            {
              id: SEASON,
              slug: 'example',
              name: { en: 'Example' },
              state: 'thanks',
              starts_on: null,
              ends_on: null,
            },
          ],
        });
      }
      if (text.includes('season_thanks')) {
        return Promise.resolve({ rows: [{ version: 3 }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 1 });
    },
  };
  return { client, sql, values };
}

function form(pairs: Record<string, string>): URLSearchParams {
  return new URLSearchParams(pairs);
}

const WORDS = { 'title.en': 'Thank you', 'body.en': 'A paragraph of thanks.' };

describe('performThanksAction', () => {
  test('save without a version inserts a new thank-you and goes back to the tab', async () => {
    const { client, sql } = scripted();
    const done = await performThanksAction(client, {
      season: SEASON,
      form: form({ action: 'save', ...WORDS }),
    });
    expect(done).toEqual({ done: 'save', path: `/admin/seasons/${SEASON}/thanks` });
    expect(sql.some((text) => text.includes('insert into season_thanks'))).toBe(true);
    expect(sql.some((text) => text.includes('update season_thanks'))).toBe(false);
  });

  test('save with a version updates at that version', async () => {
    const { client, sql, values } = scripted();
    await performThanksAction(client, {
      season: SEASON,
      form: form({ action: 'save', expected: '2', ...WORDS }),
    });
    const at = sql.findIndex((text) => text.includes('update season_thanks'));
    expect(at).toBeGreaterThan(-1);
    expect(values[at]?.at(-1)).toBe(2);
  });

  test('save with an English title missing is invalid and writes nothing', async () => {
    const { client, sql } = scripted();
    const attempt = performThanksAction(client, {
      season: SEASON,
      form: form({ action: 'save', 'body.en': 'Text' }),
    });
    await expect(attempt).rejects.toSatisfy((error) => isThanksError(error, 'invalid'));
    expect(sql).toEqual([]);
  });

  test('remove at a version deletes at that version', async () => {
    const { client, sql, values } = scripted();
    const done = await performThanksAction(client, {
      season: SEASON,
      form: form({ action: 'remove', expected: '3' }),
    });
    expect(done).toEqual({ done: 'remove', path: `/admin/seasons/${SEASON}/thanks` });
    const at = sql.findIndex((text) => text.includes('delete from season_thanks'));
    expect(values[at]?.at(-1)).toBe(3);
  });

  test('remove without a version, or with one that is no version, is stale and reaches no statement', async () => {
    for (const given of [{}, { expected: '' }, { expected: '0' }, { expected: 'x' }]) {
      const { client, sql } = scripted();
      await expect(
        performThanksAction(client, { season: SEASON, form: form({ action: 'remove', ...given }) }),
      ).rejects.toSatisfy((error) => isThanksError(error, 'stale'));
      expect(sql).toEqual([]);
    }
  });

  test('an unknown or missing action is UnknownAction', async () => {
    const { client } = scripted();
    await expect(
      performThanksAction(client, { season: SEASON, form: form({ action: 'publish' }) }),
    ).rejects.toBeInstanceOf(UnknownAction);
    await expect(
      performThanksAction(client, { season: SEASON, form: form({}) }),
    ).rejects.toBeInstanceOf(UnknownAction);
  });
});
