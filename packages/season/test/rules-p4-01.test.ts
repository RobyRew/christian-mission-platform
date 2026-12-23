import type { Queryable } from '@platform/db/context';
import { describe, expect, test } from 'vitest';

import { closedIn } from '../src/thanks/past.ts';
import { isThanksError, thanksRefusalOf, ThanksError } from '../src/thanks/errors.ts';
import { readThanksInput, removeThanks, saveThanks } from '../src/thanks/thanks.ts';

// docs/hardening.md, "P4-01 — thanks, archive, alumni": the rules that need no database, each written from
// its sentence.

const GOOD = { title: { en: 'Thank you' }, body: { en: 'A paragraph of thanks.' } };

function faultsOf(given: Parameters<typeof readThanksInput>[0]): readonly string[] {
  try {
    readThanksInput(given);
  } catch (error) {
    if (error instanceof ThanksError && error.code === 'invalid') return error.fields;
    throw error;
  }
  throw new Error('the input was not refused');
}

describe('readThanksInput', () => {
  test('keeps a title and a text that have English, and gives them back', () => {
    expect(readThanksInput(GOOD)).toMatchObject({
      title: { en: 'Thank you' },
      body: { en: 'A paragraph of thanks.' },
    });
  });

  test('requires an English title and an English text, naming title.en and body.en', () => {
    expect(faultsOf({ title: { ro: 'Multumim' }, body: GOOD.body })).toContain('title.en');
    expect(faultsOf({ title: GOOD.title, body: { ro: 'Text' } })).toContain('body.en');
    expect(faultsOf({ title: { en: '   ' }, body: GOOD.body })).toContain('title.en');
  });

  test('allows a title of 120 characters and refuses one of 121', () => {
    expect(readThanksInput({ title: { en: 'a'.repeat(120) }, body: GOOD.body }).title.en).toBe(
      'a'.repeat(120),
    );
    expect(faultsOf({ title: { en: 'a'.repeat(121) }, body: GOOD.body })).toContain('title.en');
  });

  test('allows 8 paragraphs of 1,000 characters and refuses a ninth or a longer one', () => {
    const paragraph = 'b'.repeat(1000);
    const eight = Array.from({ length: 8 }, () => paragraph).join('\n\n');
    expect(readThanksInput({ title: GOOD.title, body: { en: eight } }).body.en).toBeTruthy();
    expect(faultsOf({ title: GOOD.title, body: { en: `${eight}\n\nmore` } })).toContain('body.en');
    expect(faultsOf({ title: GOOD.title, body: { en: 'b'.repeat(1001) } })).toContain('body.en');
  });

  test('names a fault in another language by that language', () => {
    expect(faultsOf({ title: { en: 'Fine', ro: 'a'.repeat(121) }, body: GOOD.body })).toContain(
      'title.ro',
    );
  });
});

describe('thanksRefusalOf', () => {
  test('maps 23514 season_thanks_archived to archived and another 23514 to invalid', () => {
    expect(thanksRefusalOf({ code: '23514', constraint: 'season_thanks_archived' })?.code).toBe(
      'archived',
    );
    expect(thanksRefusalOf({ code: '23514', constraint: 'season_thanks_season' })?.code).toBe(
      'invalid',
    );
    expect(thanksRefusalOf({ code: '23514' })?.code).toBe('invalid');
  });

  test('maps 23503 and 42501 to not_found and a 22xxx code to invalid', () => {
    expect(thanksRefusalOf({ code: '23503' })?.code).toBe('not_found');
    expect(thanksRefusalOf({ code: '42501' })?.code).toBe('not_found');
    expect(thanksRefusalOf({ code: '22P02' })?.code).toBe('invalid');
    expect(thanksRefusalOf({ code: '22001' })?.code).toBe('invalid');
  });

  test('names nothing for another code, a non-object or an error without a code', () => {
    expect(thanksRefusalOf({ code: '23505' })).toBeUndefined();
    expect(thanksRefusalOf({ code: '40001' })).toBeUndefined();
    expect(thanksRefusalOf(new Error('plain'))).toBeUndefined();
    expect(thanksRefusalOf('text')).toBeUndefined();
    expect(thanksRefusalOf(null)).toBeUndefined();
    expect(isThanksError(thanksRefusalOf({ code: '23503' }), 'not_found')).toBe(true);
  });
});

describe('closedIn', () => {
  test('closes applying and travel in thanks, and nothing else', () => {
    expect(closedIn('thanks').toSorted()).toEqual(['applying', 'travel']);
  });

  test('closes applying, travel, checklists, teams and announcements once archived', () => {
    expect(closedIn('archived').toSorted()).toEqual(
      ['announcements', 'applying', 'checklists', 'teams', 'travel'].toSorted(),
    );
  });
});

describe('saveThanks and removeThanks of an archived season', () => {
  const SEASON = '5ca1e000-0000-4000-8000-000000000042';

  /** A client that says the season is `state` and keeps every statement it is sent. */
  function seasonIn(state: string): { client: Queryable; sent: string[] } {
    const sent: string[] = [];
    const client: Queryable = {
      query: (text) => {
        sent.push(text);
        const season = {
          id: SEASON,
          slug: 'example',
          name: { en: 'Example' },
          state,
          starts_on: null,
          ends_on: null,
        };
        return Promise.resolve({
          rows: text.includes('from season where') ? [season] : [{ version: 1 }],
          rowCount: 1,
        });
      },
    };
    return { client, sent };
  }

  const writes = (sent: readonly string[]): string[] =>
    sent.filter(
      (text) => /^\s*(insert|update|delete)/.test(text) && text.includes('season_thanks'),
    );

  test('are refused as archived before any write statement is sent', async () => {
    const closed = seasonIn('archived');
    await expect(
      saveThanks(closed.client, { season: SEASON, expected: null, ...GOOD }),
    ).rejects.toSatisfy((error) => isThanksError(error, 'archived'));
    await expect(
      saveThanks(closed.client, { season: SEASON, expected: 1, ...GOOD }),
    ).rejects.toSatisfy((error) => isThanksError(error, 'archived'));
    await expect(removeThanks(closed.client, { season: SEASON, expected: 1 })).rejects.toSatisfy(
      (error) => isThanksError(error, 'archived'),
    );
    expect(writes(closed.sent)).toEqual([]);
  });

  test('send the write statements for a season that is not archived', async () => {
    const open = seasonIn('thanks');
    await saveThanks(open.client, { season: SEASON, expected: null, ...GOOD });
    await saveThanks(open.client, { season: SEASON, expected: 1, ...GOOD });
    await removeThanks(open.client, { season: SEASON, expected: 1 });
    expect(writes(open.sent)).toHaveLength(3);
  });
});
