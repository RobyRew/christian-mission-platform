// The parts of the kit that make moving and completing quick (docs/slices/P1-23.md, sections 8 and 9), as the server
// draws them: Complete.astro over a select and over a field, PickBar.astro, the targets and handles of DragArea.astro,
// and the search with its things to do. What their scripts do is in tests/e2e/specs/complete.spec.ts, which opens the
// page kept here.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { type Locale, LOCALES, translator } from '@platform/i18n';

import Complete from '../src/components/panel/Complete.astro';
import PickBar from '../src/components/panel/PickBar.astro';
import Target from '../src/components/panel/Target.astro';
import Parts from './support/parts/Parts.astro';

async function draw(
  component: unknown,
  props: Record<string, unknown>,
  slots: Record<string, string> = {},
): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(component as never, { props, slots });
}

const text = (markup: string): string =>
  markup
    .replace(/<(script|template)[\s\S]*?<\/\1>/g, ' ')
    .replace(/<\/?mark>/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

describe('a field that completes', () => {
  const SELECT =
    '<select id="place" name="location" required><option value="a">A</option></select>';

  test('is the page’s own field and nothing else to whoever has no script', async () => {
    const body = await draw(Complete, { locale: 'en', source: '/a' }, { default: SELECT });
    expect(body).toContain(SELECT);
    // No second field, and nothing said or listed before something is typed.
    expect(body.match(/<(?:input|select|textarea)\b/g)).toHaveLength(1);
    expect(text(body.replace(SELECT, ''))).toBe('');
    expect(body).toMatch(/<ul role="listbox" aria-label="Search" hidden/);
    expect(body).not.toMatch(/role="combobox"/);
  });

  test('posts nothing under the name of what is new until something new is taken', async () => {
    const body = await draw(
      Complete,
      { locale: 'en', add: { name: 'new-place', text: 'Add “{words}”' } },
      { default: SELECT },
    );
    expect(body).toMatch(/<input type="hidden" name="new-place" disabled data-complete-added/);
  });

  test('keeps what was added in a post that was refused, and posts it no more than before', async () => {
    const body = await draw(
      Complete,
      { locale: 'en', add: { name: 'new-place', typed: 'Livada Mare' } },
      { default: SELECT },
    );
    expect(body).toMatch(
      /<input type="hidden" name="new-place" value="Livada Mare" disabled data-complete-added/,
    );
  });

  test('carries its words in each language, with their holes open', async () => {
    for (const locale of LOCALES) {
      const t = translator(locale);
      const body = await draw(Complete, { locale }, { default: SELECT });
      const words = /data-words="([^"]*)"/.exec(body)?.[1]?.replaceAll('&quot;', '"') ?? '{}';
      expect(JSON.parse(words.replaceAll('&#34;', '"').replaceAll('&#38;', '&'))).toMatchObject({
        nothing: t('search.nothing'),
        noAnswer: t('complete.noAnswer'),
        choose: t('complete.choose'),
        count: { other: t('search.count.other') },
      });
    }
  });
});

describe('the bar under a list with what is ticked in it', () => {
  test('says how many the server drew ticked, in the form of the number', async () => {
    const said = async (locale: Locale, count: number): Promise<string> =>
      text(await draw(PickBar, { locale, count, clear: '/a' }));
    expect(await said('en', 1)).toContain('1 person');
    expect(await said('en', 3)).toContain('3 people');
    expect(await said('ro', 3)).toContain('3 persoane');
    expect(await said('ro', 20)).toContain('20 de persoane');
  });

  test('its cross is a link to the page with nothing ticked, named in words', async () => {
    const body = await draw(PickBar, { locale: 'en', count: 2, clear: '/admin/people?state=all' });
    expect(body).toMatch(
      /<a class="pk-hold-round" href="\/admin\/people\?state=all" aria-label="Untick all"/,
    );
  });
});

describe('a team people can be moved to', () => {
  const TARGET = { locale: 'en', form: 'moving', field: 'team', value: 'north', name: 'North' };

  test('is a button that posts the team with the form of the ticked rows', async () => {
    const body = await draw(Target, {
      ...TARGET,
      team: 'green',
      has: 5,
      of: 8,
      note: 'Iris leads',
    });
    expect(body).toMatch(/<button type="submit"[^>]*form="moving" name="team" value="north"/);
    expect(text(body)).toBe('North Iris leads 5 of 8');
  });

  test('that is full says so and takes one more; one that refuses is off and says why', async () => {
    const full = await draw(Target, { ...TARGET, has: 8, of: 8 });
    expect(text(full)).toBe('North Full');
    expect(full).not.toMatch(/<button[^>]*\bdisabled\b/);
    const closed = await draw(Target, { ...TARGET, has: 2, of: 8, refuses: 'Not in this season' });
    expect(closed).toMatch(/<button[^>]*\bdisabled\b/);
    expect(text(closed)).toBe('North Not in this season 2 of 8');
  });
});

describe('the page of the parts', () => {
  test('is kept for the browser, without the scripts of the test runner', async () => {
    const drawn = await draw(Parts, { locale: 'en' });
    const kept = drawn
      .replace(/<script\b[\s\S]*?<\/script>/g, '')
      .replace(/ data-astro-[\w-]+(?:="[^"]*")?/g, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/>\s+</g, '>\n<');
    expect(kept).not.toContain('style=');
    await expect(`${kept.trim()}\n`).toMatchFileSnapshot('../../../tests/e2e/support/parts.html');
  });

  test('draws every part in each language', async () => {
    for (const locale of LOCALES) {
      const t = translator(locale);
      const said = text(await draw(Parts, { locale }));
      expect(said).toContain(t('search.do.newTeam.about'));
      expect(said).toContain(t('drag.full'));
      expect(said).toContain(t('search.do.paid'));
    }
  });
});
