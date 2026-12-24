// The kit of the staff's and the portal's screens (docs/panel.md): the help behind the "i", the cell of a phone's
// row, the tabs of a long set, the season's pick, the text in three languages, the chips, and an instant in
// the organisation's zone. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { translator } from '@platform/i18n';
import ChoiceChips from '@platform/ui/components/ChoiceChips.astro';

import Cell from '../src/components/panel/Cell.astro';
import FormRow from '../src/components/panel/FormRow.astro';
import ListRow from '../src/components/panel/ListRow.astro';
import SeasonPick from '../src/components/panel/SeasonPick.astro';
import Stat from '../src/components/panel/Stat.astro';
import Tabs from '../src/components/panel/Tabs.astro';
import Field from '../src/components/staff/Field.astro';
import Translated from '../src/components/staff/Translated.astro';
import { fullText, utcText, whenText } from '../src/components/staff/words.ts';

const t = translator('en');

async function draw(
  component: Parameters<Awaited<ReturnType<typeof AstroContainer.create>>['renderToString']>[0],
  props: Record<string, unknown>,
  slots: Record<string, string> = {},
): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(component, {
    props,
    slots,
    locals: { locale: 'en' } as unknown as App.Locals,
  });
}

describe('help', () => {
  const row = { label: 'Position', for: 'position', hint: 'The order.', hintId: 'position-hint' };

  test('a hint stands behind a named button and keeps the id its control names', async () => {
    const markup = await draw(FormRow, row, { default: '<input id="position">' });
    expect(markup).toMatch(/<details class="pk-help"(?! open)/);
    expect(markup).toContain(`aria-label="${t('panel.help', { about: 'Position' })}"`);
    expect(markup).toMatch(/<p class="pk-frow-hint pk-help-text" id="position-hint">/);
  });

  test('a fault opens it, and a note is no help', async () => {
    const fault = await draw(FormRow, { ...row, fault: 'A number.' });
    expect(fault).toMatch(/<details class="pk-help" open/);
    const note = await draw(FormRow, { label: 'Position', for: 'position', note: 'At most 9.' });
    expect(note).not.toContain('<details');
    expect(note).toContain('At most 9.');
  });

  test('a field names its note, its help and its fault, in the order they are read', async () => {
    const markup = await draw(Field, {
      id: 'name',
      name: 'name',
      label: 'Name',
      value: '',
      locale: 'en',
      prefix: 'season',
      note: 'At most 9.',
      hint: 'As people say it.',
      fault: 'blank',
    });
    expect(markup).toContain('aria-describedby="name-note name-hint name-fault"');
  });
});

describe('a cell on a phone', () => {
  test('a dash, or nothing, is an empty cell; a word and a picture are not', async () => {
    const classOf = async (content: string) =>
      /class="([^"]*)"/.exec(await draw(Cell, { label: 'City' }, { default: content }))?.[1] ?? '';
    expect(await classOf('—')).toContain('pk-td--empty');
    expect(await classOf('<span> </span>')).toContain('pk-td--empty');
    expect(await classOf('Example City')).not.toContain('pk-td--empty');
    expect(await classOf('<img src="/x" alt="">')).not.toContain('pk-td--empty');
  });
});

describe('Tabs', () => {
  const tabs = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      href: `/admin/${String(index)}`,
      label: `Tab ${String(index)}`,
      current: index === count - 1,
    }));

  test('more than five are also a button with the name of the page drawn', async () => {
    expect(await draw(Tabs, { label: 'Views', tabs: tabs(5) })).not.toContain('popovertarget');
    const many = await draw(Tabs, { label: 'Views', tabs: tabs(6) });
    expect(many).toMatch(/<span class="pk-tabs-current">Tab 5<\/span>/);
    // Every page is reached from the button's list too.
    const list = many.slice(many.indexOf('pk-tabs-list'));
    expect([...list.matchAll(/href=/g)]).toHaveLength(6);
    // The button opens a popover, which Escape and a tap outside close with no script.
    expect(many).toMatch(/class="pk-tabs-button" popovertarget="pk-tabs-list"/);
    expect(many).toMatch(/id="pk-tabs-list" popover="auto"/);
  });

  test('a long set keeps the tabs marked `later` behind "More", none of them lost', async () => {
    const marked = (count: number, current: number) =>
      tabs(count).map((tab, index) => ({
        ...tab,
        current: index === current,
        ...(index >= 3 ? { later: true } : {}),
      }));
    const more = t('panel.page.more');
    const rowOf = (markup: string) => markup.slice(0, markup.indexOf('class="pk-tabs-menu"'));
    const row = rowOf(await draw(Tabs, { label: 'Views', tabs: marked(6, 0) }));
    expect([...row.matchAll(/<a class="pk-tab"/g)]).toHaveLength(3);
    expect([...row.matchAll(/<a class="pn-menu-row"/g)]).toHaveLength(3);
    expect(row).toMatch(/popovertarget="pk-tabs-list-later"/);
    expect(row).toMatch(/id="pk-tabs-list-later" popover="auto"/);
    expect(row).toContain(`<span>${more}</span>`);
    expect(row).not.toContain('aria-current="true"');
    // The button has the name and the mark of the page drawn when that page is one of its list.
    const inside = rowOf(await draw(Tabs, { label: 'Views', tabs: marked(6, 4) }));
    expect(inside).toMatch(/<button[^>]*aria-current="true"/);
    expect(inside.replace(/\s+/g, ' ')).toMatch(/<span class="pn-hidden">More: ?<\/span> ?Tab 4/);
    // The control: five tabs stand in the row, marked or not.
    const few = await draw(Tabs, { label: 'Views', tabs: marked(5, 0) });
    expect([...few.matchAll(/<a class="pk-tab"/g)]).toHaveLength(5);
    expect(few).not.toContain('popovertarget');
  });
});

describe('Stat', () => {
  test('several amounts are several lines, given as a list or on one line', async () => {
    for (const value of [['€100', '$300'], '€100 · $300']) {
      const markup = await draw(Stat, { label: 'Income', value });
      expect(markup).toContain('<span>€100</span><span>$300</span>');
      expect(markup).not.toContain('pk-stat--count');
    }
    expect(await draw(Stat, { label: 'Teams', value: '1,204' })).toContain('pk-stat--count');
  });
});

describe('ListRow', () => {
  test('a control beside a link stands outside the link, and what is unread is said in a word', async () => {
    const markup = await draw(
      ListRow,
      { label: 'Example', href: '/x', unread: true, badge: 'New', tone: 'info' },
      { end: '<button>Hide</button>' },
    );
    expect(markup.indexOf('</a>')).toBeLessThan(markup.indexOf('<button>Hide'));
    expect(markup).toContain(t('panel.unread'));
    expect(markup).toContain('pk-badge--info');
  });
});

describe('SeasonPick', () => {
  const seasons = [
    { id: 'a', name: { en: 'Season A' } },
    { id: 'b', name: { en: 'Season B' } },
  ];

  test('keeps the rest of the address and leaves what held for one season', async () => {
    const url = new URL('https://app.test/admin/money?state=draft&page=3&done=saved&season=a');
    const markup = await draw(SeasonPick, { seasons, season: 'a', url });
    expect(markup).toContain('href="/admin/money?state=draft&amp;season=b"');
    expect(markup).toMatch(/id="pk-season-pick" popover="auto"/);
  });

  test('one season is its name, with no menu', async () => {
    const url = new URL('https://app.test/admin/money');
    const markup = await draw(SeasonPick, { seasons: seasons.slice(0, 1), season: 'a', url });
    expect(markup).toContain('Season A');
    expect(markup).not.toContain('popover');
  });
});

describe('Translated', () => {
  const props = {
    id: 'name',
    name: 'name',
    legend: 'Name',
    faults: new Map(),
    locale: 'en',
    prefix: 'season',
    max: 80,
  };

  test('English is outside the fold, and the fold says which translation is missing', async () => {
    const markup = await draw(Translated, {
      ...props,
      values: { 'name.en': 'Example', 'name.ro': 'Ex' },
    });
    const fold = markup.slice(markup.indexOf('se-translations'));
    expect(markup.indexOf('name="name.en"')).toBeLessThan(markup.indexOf('se-translations'));
    expect(fold).toContain('name="name.ro"');
    expect(fold).toContain(t('panel.translations.missing', { languages: t('season.language.es') }));
    expect(fold).toContain(t('season.marker.missing', { language: t('season.language.es') }));
    expect(fold).not.toContain(t('season.marker.missing', { language: t('season.language.ro') }));
    expect(markup).not.toMatch(/<details class="se-translations" open/);
  });

  test('a fault of a translation opens it', async () => {
    const markup = await draw(Translated, {
      ...props,
      values: {},
      faults: new Map([['name.es', 'too_long']]),
    });
    expect(markup).toMatch(/<details class="se-translations" open/);
  });
});

describe('ChoiceChips', () => {
  const options = [
    { value: 'one', label: 'One', href: '?n=one', checked: true },
    { value: 'two', label: 'Two', href: '?n=two' },
  ];

  test('are links with the chosen one marked, or inputs of one name', async () => {
    const links = await draw(ChoiceChips, { name: 'n', legend: 'Number', options });
    expect(links.match(/aria-current="true"/g)).toHaveLength(1);
    const radios = await draw(ChoiceChips, { name: 'n', legend: 'Number', options, type: 'radio' });
    expect(radios.match(/<input[^>]*type="radio"[^>]*name="n"/g)).toHaveLength(2);
    expect(radios.match(/ checked/g)).toHaveLength(1);
    expect(radios).toContain('<legend');
  });
});

describe('an instant', () => {
  const now = new Date('2026-12-23T10:00:00Z');

  test('in a sentence is a day and an hour in the organisation’s zone, the year when it is another', () => {
    expect(utcText('en', new Date('2026-12-02T07:20:00Z'), undefined, now)).toBe('2 Dec, 09:20');
    expect(utcText('en', new Date('2025-12-02T07:20:00Z'), undefined, now)).toBe(
      '2 Dec 2025, 09:20',
    );
    // Today is a day as any other there: the sentence says "on" before it.
    expect(utcText('en', now, undefined, now)).toBe('23 Dec, 12:00');
    expect(utcText('en', now, 'Europe/Madrid', now)).toBe('23 Dec, 11:00');
  });

  test('alone says today and yesterday, by the days of the zone', () => {
    expect(whenText('en', new Date('2026-12-23T07:20:00Z'), undefined, now)).toBe('Today, 09:20');
    // 22:30 in UTC on the 21st is past midnight in Bucharest: yesterday there, two days ago in UTC.
    expect(whenText('en', new Date('2026-12-21T22:30:00Z'), undefined, now)).toBe(
      'Yesterday, 00:30',
    );
    expect(whenText('ro', new Date('2026-12-23T07:20:00Z'), undefined, now)).toBe('Azi, 09:20');
    expect(whenText('en', new Date('2026-12-02T07:20:00Z'), undefined, now)).toBe('2 Dec, 09:20');
  });

  test('in full names its zone', () => {
    expect(fullText('en', new Date('2026-12-02T07:20:00Z'))).toContain('2 December 2026');
    expect(fullText('en', new Date('2026-12-02T07:20:00Z'))).toMatch(/GMT\+2|EET/);
  });
});
