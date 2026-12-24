// The Mission page's season section with a featured season (docs/slices/P1-07.md, decision 7): the season's name
// at the level the page gives it, the large facts, the contribution of one region at a time, and every date in
// a disclosure with the training's hour and place on its own row.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { translator } from '@platform/i18n';

import MissionSeason from '../src/components/MissionSeason.astro';
import type { MissionFacts } from '../src/mission.ts';
import { testLocals } from './support/locals.ts';

/** An invented season with two days, the training's venue and two regions' contributions. */
const FACTS: MissionFacts = {
  name: 'Summer at Willow Ford',
  large: [{ key: 'when', label: 'When', value: '10–20 July 2027' }],
  contributes: true,
  rows: [
    { label: 'Registration opens', value: '1 Nov 2026', day: '2026-11-01', past: true },
    {
      label: 'Training day',
      value: '4 Jul',
      day: '2027-07-04',
      detail: ['10:00', 'Brookside Hall'],
      next: true,
    },
    { label: 'The mission begins', value: '10 Jul', day: '2027-07-10' },
  ],
  dates: [
    { label: 'mission.date.trainingDay', value: '4 July 2027' },
    { label: 'mission.date.start', value: '10 July 2027' },
  ],
  training: { venue: 'Brookside Hall' },
  costs: [
    { region: 'north', regionName: 'North Vale', value: '€120' },
    { region: 'south', regionName: 'South Vale', value: '€90' },
  ],
};

async function draw(props: Record<string, unknown>): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(MissionSeason, {
    props: { facts: FACTS, ...props },
    locals: testLocals('en'),
    partial: true,
  });
}

/** The level of the heading whose text is `text` in `markup`, or undefined without one. */
function levelOf(markup: string, text: string): number | undefined {
  const heading = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/g;
  for (const match of markup.matchAll(heading)) {
    if (match[2]?.trim() === text) return Number(match[1]);
  }
  return undefined;
}

describe('MissionSeason with a featured season', () => {
  test.each([
    ['h1', 1],
    ['h2', 2],
    [undefined, 1],
  ] as const)(
    'draws the name at the level given (%s), an h1 when none is',
    async (heading, level) => {
      const markup = await draw(heading === undefined ? {} : { heading });
      expect(levelOf(markup, FACTS.name)).toBe(level);
    },
  );

  test('draws every date in a closed disclosure, the hour and the place on the training row', async () => {
    const markup = await draw({});
    const t = translator('en');
    const details = /<details\b([^>]*)>([\s\S]*?)<\/details>/.exec(markup);
    expect(details?.[1]).not.toMatch(/\bopen\b/);
    expect(details?.[2]).toContain(t('mission.allDates'));
    const rows = details?.[2] ?? '';
    for (const { label, value } of FACTS.rows) {
      expect(rows).toContain(label);
      expect(rows).toContain(value);
    }
    expect(rows.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ')).toContain('10:00, Brookside Hall');
    // Past and next are said in words, not by a colour alone.
    expect(rows).toContain(t('calendar.past'));
    expect(rows).toContain(t('mission.date.next'));
  });

  test('opens the dates where the state leaves no large fact beside them', async () => {
    const over = await draw({ facts: { ...FACTS, large: [], contributes: false } });
    expect(over).toMatch(/<details\b[^>]*\bopen\b/);
  });

  test('chooses the visitor’s region, or none, and draws no contribution once the mission has begun', async () => {
    const checked = (markup: string): number =>
      (markup.match(/<input\b[^>]*\bchecked\b/g) ?? []).length;
    expect(checked(await draw({ region: 'north' }))).toBe(1);
    expect(checked(await draw({ region: null }))).toBe(0);
    const begun = await draw({ facts: { ...FACTS, contributes: false }, region: 'north' });
    expect(begun).not.toContain('€120');
  });

  test('carries the action it is given, which the bar’s own pill steps aside for', async () => {
    const markup = await draw({ action: { kind: 'apply', href: 'https://app.example.org/apply' } });
    expect(markup).toMatch(/<a\b[^>]*data-apply-anchor/);
    expect(await draw({})).not.toContain('data-apply-anchor');
  });
});
