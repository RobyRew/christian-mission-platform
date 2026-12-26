/**
 * The links that call or write to a person: what somebody chose as their address opens a letter to that address and to
 * nobody else, and no page of the app writes an address into a link by itself.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { callTo, letterTo } from '../src/components/staff/reach.ts';

const SOURCE = fileURLToPath(new URL('../src/', import.meta.url));

describe('the links that reach a person', () => {
  it.each([
    'a?bcc=eve@example.org',
    'a&cc=eve%40example.org',
    'a%3Fbcc=eve@example.org',
    'a#b@example.org',
  ])('opens %s as one address with nothing after it', (chosen) => {
    const link = new URL(letterTo(chosen.includes('@') ? chosen : `${chosen}@example.org`) ?? '');
    expect(link.search).toBe('');
    expect(link.hash).toBe('');
  });

  it('writes the letter it begins behind the address, escaped as the address is', () => {
    const begun = {
      subject: 'Camp & you?',
      body: 'https://app.example.org/apply?x=1&cc=eve@example.org',
    };
    const link = new URL(letterTo('a?bcc=eve@example.org', begun) ?? '');
    expect([...link.searchParams]).toEqual([
      ['subject', begun.subject],
      ['body', begun.body],
    ]);
    expect(link.pathname).toBe('a%3Fbcc%3Deve@example.org');
  });

  it('gives no link where there is no address and no number', () => {
    expect(letterTo(null)).toBeUndefined();
    expect(letterTo('nobody')).toBeUndefined();
    expect(callTo(null)).toBeUndefined();
    expect(callTo('none')).toBeUndefined();
    expect(callTo('+40 (721) 000-000')).toBe('tel:+40721000000');
  });

  it('is what every page asks: none writes a person’s address into a link by itself', () => {
    const own = ['components/staff/reach.ts', 'components/guardian/Questions.astro'];
    const files = readdirSync(SOURCE, { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.(?:astro|ts)$/.test(name) && !own.includes(name))
      .filter((name) => readFileSync(`${SOURCE}${name}`, 'utf8').includes('mailto:${'));
    expect(files).toEqual([]);
  });
});
