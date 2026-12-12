import { describe, expect, test } from 'vitest';

import { donateForm, donatePass } from './donate.ts';

const FIELDS = [
  { name: 'cmd', value: '_s-xclick' },
  { name: 'hosted_button_id', value: 'TESTBUTTON0001' },
];

describe('the donate form', () => {
  test("posts to the site's own address exactly the two fields of a hosted button, in order", () => {
    expect(donateForm('TESTBUTTON0001')).toEqual({ action: '/donate', fields: FIELDS });
  });

  test('carries the host the visitor came from in its address, and not among the fields', () => {
    expect(donateForm('TESTBUTTON0001', 'news.example.org')).toEqual({
      action: '/donate?from=news.example.org',
      fields: FIELDS,
    });
  });

  test('names no host when there is none', () => {
    expect(donateForm('TESTBUTTON0001', undefined).action).toBe('/donate');
    expect(donateForm('TESTBUTTON0001', '').action).toBe('/donate');
  });

  test('writes the host as one value of the query, whatever it holds', () => {
    const { action } = donateForm('TESTBUTTON0001', 'a&cmd=b#c"d');
    const address = new URL(action, 'https://example.org');

    expect(address.pathname).toBe('/donate');
    expect(address.hash).toBe('');
    expect([...address.searchParams]).toEqual([['from', 'a&cmd=b#c"d']]);
  });
});

describe('the pass to the provider', () => {
  test("is the provider's address of a hosted button", () => {
    expect(donatePass()).toBe('https://www.paypal.com/cgi-bin/webscr');
  });
});
