// docs/slices/P1-22.md, repair 8: what counts as typed in a field of the page editor, which links leave the page, and
// whether the server is there before a save is sent (src/components/page-editor/leaving.ts). What the script does with
// these answers is held in a browser by tests/e2e/specs/page-editor-rules.spec.ts. Every address is invented.
import { describe, expect, test, vi } from 'vitest';

import {
  type FieldState,
  isReached,
  isTyped,
  leadOf,
} from '../src/components/page-editor/leaving.ts';
import { PUBLIC, routeOf } from '../src/routes.ts';

const text = (drawn: string, value: string, type = 'text'): FieldState => ({
  type,
  value,
  defaultValue: drawn,
});
const option = (defaultSelected: boolean, selected: boolean) => ({ defaultSelected, selected });

describe('what counts as typed', () => {
  test('a text that differs from the one drawn, and not one put back as it was', () => {
    expect(isTyped(text('Example', 'Example words'))).toBe(true);
    expect(isTyped(text('Example', ''))).toBe(true);
    expect(isTyped(text('', 'E'))).toBe(true);
    expect(isTyped(text('Example', 'Example'))).toBe(false);
    expect(isTyped(text('', '2027-06-19', 'date'))).toBe(true);
  });

  test('the line ends a browser writes its own way are not typed', () => {
    expect(isTyped(text('One\r\nTwo', 'One\nTwo', 'textarea'))).toBe(false);
    expect(isTyped(text('One\r\nTwo', 'One\nTwo\n', 'textarea'))).toBe(true);
    // A field of one line holds none, whatever it was drawn with.
    expect(isTyped(text('One\r\nTwo', 'OneTwo'))).toBe(false);
  });

  test('a box or a choice that is not as it was drawn', () => {
    for (const type of ['checkbox', 'radio']) {
      const box = { type, value: 'yes', defaultValue: 'yes' };
      expect(isTyped({ ...box, checked: true, defaultChecked: false })).toBe(true);
      expect(isTyped({ ...box, checked: false, defaultChecked: true })).toBe(true);
      expect(isTyped({ ...box, checked: true, defaultChecked: true })).toBe(false);
    }
  });

  test('a menu on another choice than the one drawn, which is the first when none is named', () => {
    const menu = (...options: ReturnType<typeof option>[]): FieldState => ({
      type: 'select-one',
      value: '',
      options,
    });
    expect(isTyped(menu(option(false, false), option(true, true)))).toBe(false);
    expect(isTyped(menu(option(false, true), option(true, false)))).toBe(true);
    expect(isTyped(menu(option(false, true), option(false, false)))).toBe(false);
    expect(isTyped(menu(option(false, false), option(false, true)))).toBe(true);
  });

  test('nothing a person does not type in: a hidden field, a button, a file with a form of its own', () => {
    for (const type of ['hidden', 'submit', 'button', 'file', 'fieldset']) {
      expect(isTyped(text('one', 'other', type)), type).toBe(false);
    }
  });
});

describe('where a link leads', () => {
  const HERE = 'https://app.example.org/admin/pages/home?lang=en';
  const lead = (href: string, more: { target?: string; download?: boolean } = {}) =>
    leadOf({ href, target: '', download: false, ...more }, HERE);

  test('away: another page, another address of this one, the page itself again, the public site', () => {
    for (const href of [
      'https://app.example.org/admin/pages/home/preview?lang=en',
      'https://app.example.org/admin/pages/home?lang=ro',
      'https://app.example.org/admin/pages/home?lang=en&block=bexample01#bexample01',
      'https://app.example.org/admin/pages/home?lang=en',
      'https://example.org/',
    ]) {
      expect(lead(href), href).toBe('away');
    }
    expect(lead('https://example.org/', { target: '_self' })).toBe('away');
  });

  test('within: a place on this page', () => {
    expect(lead(`${HERE}#bexample01-heading-en`)).toBe('within');
    expect(leadOf({ href: `${HERE}#one`, target: '', download: false }, `${HERE}#two`)).toBe(
      'within',
    );
  });

  test('aside: another tab, a file, a number to call and an address to write to leave the page as it is', () => {
    expect(lead('https://example.org/', { target: '_blank' })).toBe('aside');
    expect(lead('https://app.example.org/file', { download: true })).toBe('aside');
    expect(lead('tel:+34600000000')).toBe('aside');
    expect(lead('mailto:ana@example.org')).toBe('aside');
  });
});

describe('whether the server is there, before what was typed is sent to it', () => {
  const asking = (answer: () => Promise<Response>) => vi.fn<typeof fetch>(answer);

  test('it is asked at an address that answers anybody, never from a copy, and not without an end', async () => {
    const ask = asking(() => Promise.resolve(new Response('{}')));
    expect(await isReached(ask)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    const [address, options] = ask.mock.calls[0] ?? [];
    expect(routeOf(typeof address === 'string' ? address : '')?.methods.GET).toBe(PUBLIC);
    expect(options?.cache).toBe('no-store');
    expect(options?.signal).toBeInstanceOf(AbortSignal);
  });

  test('no connection, no answer in time and the fault of a server on the way all say no', async () => {
    for (const fault of [
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')),
      () => Promise.resolve(new Response('', { status: 502 })),
    ]) {
      expect(await isReached(asking(fault))).toBe(false);
    }
  });
});
