// The Mission page's season section with a featured season (docs/slices/P1-07.md, decision 7; as built,
// ruling 1; after the review, ruling 11): the season's name at the level the page gives it, and the
// section's own headings, Dates and Contribution by region, one level below the name.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { translator } from '@platform/i18n';

import MissionSeason from '../src/components/MissionSeason.astro';
import type { MissionFacts } from '../src/mission.ts';
import { testLocals } from './support/locals.ts';

/** An invented season with a day, the training's venue and a region's contribution. */
const FACTS: MissionFacts = {
  name: 'Summer at Willow Ford',
  dates: [
    { label: 'mission.date.trainingDay', value: '4 July 2027' },
    { label: 'mission.date.start', value: '10 July 2027' },
  ],
  training: { venue: 'Brookside Hall' },
  costs: [{ region: 'north', regionName: 'North Vale', value: '120 EUR' }],
};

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
  ] as const)(
    'draws the name as an %s and Dates and Contribution by region one level below it',
    async (heading, level) => {
      const container = await AstroContainer.create();
      const markup = await container.renderToString(MissionSeason, {
        props: { facts: FACTS, heading },
        locals: testLocals('en'),
        partial: true,
      });
      const t = translator('en');

      expect(levelOf(markup, FACTS.name)).toBe(level);
      expect(levelOf(markup, t('mission.dates'))).toBe(level + 1);
      expect(levelOf(markup, t('mission.costs'))).toBe(level + 1);
    },
  );

  test('draws the name as an h1 when no level is given', async () => {
    const container = await AstroContainer.create();
    const markup = await container.renderToString(MissionSeason, {
      props: { facts: FACTS },
      locals: testLocals('en'),
      partial: true,
    });

    expect(levelOf(markup, FACTS.name)).toBe(1);
    expect(levelOf(markup, translator('en')('mission.dates'))).toBe(2);
  });
});
