// The dated line (docs/plan/05-design.md §2): where the sun stands between two steps, and the tenth of the way the
// sheet draws, since a page carries no `style`.
import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { placeToday, tenthOf } from '../src/dated-line.ts';

const day = (text: string): number => Date.parse(`${text}T00:00:00Z`);

describe('the place of the sun', () => {
  const season = [day('2027-02-01'), day('2027-03-01'), day('2027-07-10'), day('2027-07-19')];

  test('lies after the last step begun, at the share of the way to the next', () => {
    expect(placeToday(season, day('2027-02-15'))).toEqual({ step: 0, share: 0.5 });
    const late = placeToday(season, day('2027-07-09'));
    expect(late?.step).toBe(1);
    expect(late?.share).toBeGreaterThan(0.9);
    expect(late?.share).toBeLessThan(1);
  });

  test('is on a step the day it begins', () => {
    expect(placeToday(season, day('2027-07-10'))).toEqual({ step: 2, share: 0 });
  });

  test('is nowhere before the first step begins, and on a line without days', () => {
    expect(placeToday(season, day('2027-01-31'))).toBeUndefined();
    expect(placeToday([], day('2027-01-31'))).toBeUndefined();
    expect(placeToday([undefined, undefined], day('2027-01-31'))).toBeUndefined();
  });

  test('passes over a step without a day of its own', () => {
    expect(
      placeToday([day('2027-02-01'), undefined, day('2027-02-11')], day('2027-02-06')),
    ).toEqual({ step: 0, share: 0.5 });
  });

  test('after the last step, moves towards the end of the line and stops there', () => {
    const last = day('2027-07-19');
    expect(placeToday(season, day('2027-07-25'), day('2027-07-31'))).toEqual({
      step: 3,
      share: 0.5,
    });
    expect(placeToday(season, day('2027-09-01'), day('2027-07-31'))).toEqual({ step: 3, share: 1 });
    // Without an end there is no way to measure: half of what is left.
    expect(placeToday(season, last)).toEqual({ step: 3, share: 0.5 });
  });

  test('counts hours as it counts days', () => {
    const at = (hour: string): number => Date.parse(`2027-07-20T${hour}:00Z`);
    expect(placeToday([at('08:30'), at('09:30'), at('11:30')], at('10:00'))).toEqual({
      step: 1,
      share: 0.25,
    });
  });
});

describe('the tenth of the way', () => {
  test('is a whole number from 0 to 10, and the sheet has a rule for each', () => {
    expect([-1, 0, 0.04, 0.25, 0.5, 0.96, 1, 7].map(tenthOf)).toEqual([0, 0, 0, 3, 5, 10, 10, 10]);
    const sheet = readFileSync(
      new URL('../src/components/dated-line.css', import.meta.url),
      'utf8',
    );
    for (let tenth = 0; tenth <= 10; tenth += 1) {
      expect(sheet).toContain(
        `[data-tenth='${String(tenth)}'] {\n  --mp-line-passed: ${String(tenth)};`,
      );
    }
  });
});

describe('a day in hours', () => {
  test('gives the place of an hour a part of the line and never the room of its name', () => {
    const sheet = readFileSync(
      new URL('../src/components/dated-line.css', import.meta.url),
      'utf8',
    );
    const head = /\.mp-line--hours \.mp-step-head \{[^}]*\}/.exec(sheet)?.[0] ?? '';
    // With `auto` a long place took the whole of the line, and the name stood in it letter under letter.
    expect(head).toContain('minmax(0, 1fr) fit-content(38%)');
  });
});
