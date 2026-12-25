// The parts of the one frame that stand on their own (docs/slices/P1-23.md, sections 3, 4 and 10): the colour of a
// season's year and where its sun stands (src/shell/course.ts), and what "New" offers (src/shell/make.ts). The page of
// the person's own settings is you.render.test.ts. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';

import SeasonSea from '../src/components/shell/SeasonSea.astro';
import { type NavContext, sees } from '../src/panel/nav.ts';
import { courseOf, yearColours, YEAR_COLOURS } from '../src/shell/course.ts';
import { makesOf } from '../src/shell/make.ts';
import { THIS_YEAR } from './support/shell-world.ts';

const t = translator('en');

describe('the colour of a year', () => {
  const summers = (...years: number[]) =>
    years.map((year) => ({ id: `season-${String(year)}`, days: { starts_on: `${year}-08-01` } }));

  test('is none of the three before it, whatever order the seasons are read in', () => {
    const colours = yearColours(summers(2029, 2026, 2031, 2027, 2030, 2028));
    const inTurn = [2026, 2027, 2028, 2029, 2030, 2031].map((year) =>
      colours.get(`season-${String(year)}`),
    );
    for (const [index, colour] of inTurn.entries()) {
      expect(YEAR_COLOURS).toContain(colour);
      expect(inTurn.slice(Math.max(0, index - 3), index)).not.toContain(colour);
    }
  });

  test('stays when a later season is made, and a season without a day comes last', () => {
    const before = yearColours(summers(2026, 2027));
    const after = yearColours([
      { id: 'season-undated', days: { starts_on: null } },
      ...summers(2026, 2027),
    ]);
    for (const [id, colour] of before) expect(after.get(id), id).toBe(colour);
    expect(after.get('season-undated')).toBe(YEAR_COLOURS[2]);
  });
});

describe('where the sun of a season stands', () => {
  const days = THIS_YEAR;
  const on = (today: string, state: Parameters<typeof courseOf>[0]['state'] = 'preparation') =>
    courseOf({ state, today, days });

  test('goes from the first day of registration to the last day, and stays in the picture', () => {
    expect(on('2026-12-01')).toBe(0.04);
    expect(on('2027-02-01')).toBe(0.04);
    expect(on('2027-05-07')).toBeGreaterThan(on('2027-03-01'));
    expect(on('2027-08-01')).toBeGreaterThan(on('2027-05-07'));
    expect(on('2027-08-13')).toBe(0.92);
    expect(on('2028-01-01')).toBe(0.92);
  });

  test('is taken from the state when the days do not say it, and is at its end in an archived season', () => {
    const none = { ...days, registration_opens_on: null };
    expect(courseOf({ state: 'draft', today: '2027-05-07', days: none })).toBeLessThan(
      courseOf({ state: 'thanks', today: '2027-05-07', days: none }),
    );
    expect(on('2027-03-01', 'archived')).toBe(0.92);
  });
});

describe('the sun of a season', () => {
  test('stands over the first wave from the first day to the last, in the card and in the menu', async () => {
    const container = await AstroContainer.create();
    const covered: string[] = [];
    for (const [size, width, height] of [
      ['card', 244, 58],
      ['small', 52, 38],
    ] as const) {
      for (const seed of ['summer-2026', 'summer-2027', 'autumn-2027', 'camps-2031']) {
        for (const at of [0.04, 0.12, 0.28, 0.5, 0.72, 0.86, 0.92]) {
          const drawn = await container.renderToString(SeasonSea, {
            props: { sea: { seed, colour: 'green', at }, size },
          });
          const [, across = '', down = ''] = /cx="([\d.]+)%" cy="([\d.]+)%"/.exec(drawn) ?? [];
          // The points of the first wave; the water has the lower four fifths of the picture.
          const [, path = ''] = /class="sh-wave" d="([^"]+)"/.exec(drawn) ?? [];
          const points = [...path.matchAll(/ ([\d.]+) ([\d.]+)(?=[CV])/g)].map(([, x, y]) => ({
            x: Number(x) / width,
            y: 0.2 + (0.8 * Number(y)) / height,
          }));
          expect(points.length).toBeGreaterThan(20);
          const sun = Number(across) / 100;
          const water = points.reduce((near, each) =>
            Math.abs(each.x - sun) < Math.abs(near.x - sun) ? each : near,
          ).y;
          // The middle of it is over the water, so that more than half of the sun is seen, and none of it is cut above.
          const middle = Number(down) / 100;
          if (middle > water || middle < 0.2) covered.push(`${size} ${seed} ${String(at)}`);
        }
      }
    }
    expect(covered).toEqual([]);
  });
});

describe('New', () => {
  const makes = (persona: string, season = true) => {
    const who = PERSONAS.find((each) => each.name === persona);
    const actor = who === undefined ? undefined : actorOf(who);
    if (actor === undefined) throw new Error(`The harness has no actor named ${persona}`);
    const context: NavContext = {
      actor,
      place: { pattern: '/admin', params: {} },
      t,
      url: new URL('https://app.example.org/?lang=ro'),
      ...(season ? { season: { id: PLACES.seasonA, carried: true } } : {}),
    };
    return { context, links: makesOf(context) };
  };

  test('offers a Director every thing the office makes, each on the page that makes it', () => {
    const { links } = makes('director');
    expect(links.map(({ label }) => label)).toEqual([
      t('app.make.message'),
      t('panel.page.newEvent'),
      t('app.make.team'),
      t('panel.page.newExpense'),
      t('app.make.material'),
      t('panel.page.newTestimonial'),
      t('survey.list.new'),
    ]);
    // The season of the frame and the language go with it, and the page is asked for its form.
    const team = links[2]?.href ?? '';
    expect(team).toMatch(new RegExp(`^/admin/seasons/${PLACES.seasonA}/teams\\?`));
    expect(team).toContain('lang=ro');
    expect(team).toMatch(/&add=team#team-new$/);
  });

  test('offers nobody a thing whose page is closed to them', () => {
    for (const { name } of PERSONAS.filter((each) => actorOf(each) !== undefined)) {
      const { context, links } = makes(name);
      const offered = links.map(({ label }) => label);
      const season = { season: PLACES.seasonA };
      const may: readonly [string, boolean][] = [
        [t('app.make.message'), sees(context.actor, '/admin/campaigns', {})],
        [t('panel.page.newEvent'), sees(context.actor, '/admin/events/new', {})],
        [t('app.make.team'), sees(context.actor, '/admin/seasons/[season]/teams/board', season)],
        [t('panel.page.newExpense'), sees(context.actor, '/admin/money/expenses/new', {})],
        [t('app.make.material'), sees(context.actor, '/admin/resources/new', {})],
        [t('panel.page.newTestimonial'), sees(context.actor, '/admin/testimonials/new', {})],
        [t('survey.list.new'), sees(context.actor, '/admin/surveys', {})],
      ];
      for (const [label] of may.filter(([, open]) => !open)) {
        expect(offered, name).not.toContain(label);
      }
    }
    // The control: the persons differ, so that the list above is not the same for all of them.
    expect(makes('treasurer of season A').links.length).toBeLessThan(
      makes('director').links.length,
    );
    expect(makes('treasurer of season A').links.length).toBeGreaterThan(0);
  });

  test('offers no team to whoever reads the teams and may not place anybody', () => {
    const { context } = makes('director');
    const reads = {
      ...context.actor,
      assignments: context.actor.assignments.map((each) => ({
        ...each,
        grants: each.grants.filter(({ permission }) => permission === 'teams.read'),
      })),
    };
    const teams = '/admin/seasons/[season]/teams';
    expect(sees(reads, teams, { season: PLACES.seasonA })).toBe(true);
    expect(makesOf({ ...context, actor: reads })).toEqual([]);
  });

  test('offers no team before the first season', () => {
    expect(makes('director', false).links.map(({ label }) => label)).not.toContain(
      t('app.make.team'),
    );
  });
});
