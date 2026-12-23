/**
 * Rules of P2-08 (docs/hardening.md, "The rules their builders named", "P2-08 — campaigns, announcements, the
 * newsletter notice") that live in pure functions of `src/campaigns/texts.ts` and `src/campaigns/unsubscribe.ts`:
 * which text a reader gets, what happens to a variable with no value, the one-line subject, the variables a
 * campaign may name, and the form of an unsubscribe token.
 */
import { createHash } from 'node:crypto';

import { describe, expect, test } from 'vitest';

import { newToken, tokenHash, unsubscribeLink } from '../src/campaigns/unsubscribe.ts';
import {
  CAMPAIGN_LINKS,
  resolveCampaign,
  SUBJECT_LONGEST,
  unknownVariables,
} from '../src/campaigns/texts.ts';

describe('P2-08: resolveCampaign', () => {
  const VALUES = new Map([['name', 'Example']]);
  const resolve = (options: {
    subject?: Record<string, string>;
    body?: Record<string, string>;
    locale?: 'en' | 'ro' | 'es';
    fallback?: 'en' | 'ro' | 'es';
    values?: ReadonlyMap<string, string>;
    lenient?: boolean;
  }) =>
    resolveCampaign({
      subject: options.subject ?? { en: 'Hello', ro: 'Salut' },
      body: options.body ?? { en: 'Body one', ro: 'Corp unu' },
      fallback: options.fallback ?? 'en',
      locale: options.locale ?? 'en',
      values: options.values ?? VALUES,
      lenient: options.lenient ?? false,
    });

  test('a reader gets the text of their language, else the fallback', () => {
    expect(resolve({ locale: 'ro' })).toMatchObject({
      locale: 'ro',
      subject: 'Salut',
      paragraphs: ['Corp unu'],
    });
    expect(resolve({ locale: 'es' })).toMatchObject({
      locale: 'en',
      subject: 'Hello',
      paragraphs: ['Body one'],
    });
    expect(resolve({ locale: 'es', fallback: 'ro' })).toMatchObject({
      locale: 'ro',
      subject: 'Salut',
    });
  });

  test('a campaign with no text a reader can get gives undefined', () => {
    expect(
      resolve({ locale: 'es', subject: { ro: 'Salut' }, body: { ro: 'Corp unu' } }),
    ).toBeUndefined();
  });

  test('a variable with no value gives null, or stays as written and named when lenient', () => {
    const body = { en: 'Hello {name}, pay {cost}.' };
    expect(resolve({ body, lenient: false })).toBeNull();
    expect(resolve({ body, lenient: true })).toMatchObject({
      paragraphs: ['Hello Example, pay {cost}.'],
      unresolved: ['cost'],
    });
    expect(
      resolve({
        body,
        values: new Map([
          ['name', 'Example'],
          ['cost', '10 EUR'],
        ]),
      }),
    ).toMatchObject({
      paragraphs: ['Hello Example, pay 10 EUR.'],
      unresolved: [],
    });
  });

  test('a subject is one line cut to 200 code points', () => {
    const lines = resolve({ subject: { en: 'First line\n  second\tline' } });
    expect(lines?.subject).toBe('First line second line');
    const long = resolve({ subject: { en: '😀'.repeat(250) } });
    expect(SUBJECT_LONGEST).toBe(200);
    expect(Array.from(long?.subject ?? '')).toHaveLength(200);
    const exact = resolve({ subject: { en: 'a'.repeat(200) } });
    expect(exact?.subject).toHaveLength(200);
    expect(resolve({ subject: { en: 'a'.repeat(201) } })?.subject).toHaveLength(200);
  });
});

describe('P2-08: unknownVariables', () => {
  const unknown = (text: string, regions: string[] = ['east']) =>
    unknownVariables({ en: text }, regions);

  test('accepts the name, the six links and the season variables of the region keys', () => {
    expect(CAMPAIGN_LINKS).toHaveLength(6);
    const accepted = [
      '{name}',
      ...CAMPAIGN_LINKS.map((link) => `{${link}}`),
      '{season.name}',
      '{season.start}',
      '{season.start.weekday}',
      '{season.training_venue}',
      '{cost}',
      '{cost.note}',
      '{contact}',
      '{cost.east}',
      '{cost.east.note}',
      '{contact.east}',
    ];
    expect(unknown(accepted.join(' '))).toEqual([]);
  });

  test('refuses everything else, each name once', () => {
    expect(
      unknown(
        '{link.other} {cost.west} {contact.west} {cost.east.other} {name2} {season.nothing} {cost.west}',
      ),
    ).toEqual([
      'link.other',
      'cost.west',
      'contact.west',
      'cost.east.other',
      'name2',
      'season.nothing',
    ]);
    // A region key the season does not have makes its variables unknown; a key it has makes them known.
    expect(unknown('{cost.west}', ['east', 'west'])).toEqual([]);
    expect(unknown('{cost.west}', [])).toEqual(['cost.west']);
  });

  test('reads every language of the texts', () => {
    expect(unknownVariables({ en: '{name}', ro: '{nume}', es: '{link.nowhere}' }, [])).toEqual([
      'nume',
      'link.nowhere',
    ]);
  });
});

describe('P2-08: the token of an unsubscribe link', () => {
  test('a new token is 43 characters of base64url and its hash is the SHA-256 of the text', () => {
    const token = newToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokenHash(token)?.equals(createHash('sha256').update(token, 'utf8').digest())).toBe(
      true,
    );
    expect(newToken()).not.toBe(token);
  });

  test('a text that is not 43 base64url characters has no hash', () => {
    expect(tokenHash('A'.repeat(42))).toBeUndefined();
    expect(tokenHash('A'.repeat(44))).toBeUndefined();
    expect(tokenHash(`${'A'.repeat(42)}=`)).toBeUndefined();
    expect(tokenHash(`${'A'.repeat(42)} `)).toBeUndefined();
  });

  test('the link carries the token and the language and no hash', () => {
    const token = newToken();
    const link = new URL(unsubscribeLink('https://app.example.org', token, 'ro'));
    expect(link.pathname).toBe('/unsubscribe');
    expect(link.searchParams.get('t')).toBe(token);
    expect(link.searchParams.get('lang')).toBe('ro');
    expect(link.href).not.toContain(tokenHash(token)?.toString('hex') ?? 'none');
  });
});
