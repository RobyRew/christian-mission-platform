// The hour a scene of a day at camp begins with is written before its words (docs/slices/P1-22.md, 3.14).
import { expect, test } from 'vitest';

import { hourOf } from '../src/day.ts';

test.each([
  ['10:00 Games in the yard', '10:00', 'Games in the yard'],
  ['8.30 Breakfast', '8.30', 'Breakfast'],
  ['20:00, Stories', '20:00', 'Stories'],
  ['Teach', undefined, 'Teach'],
  // A number that is no hour, and an hour with nothing after it, are words.
  ['12 days', undefined, '12 days'],
  ['10:00', undefined, '10:00'],
])('"%s"', (text, hour, words) => {
  expect(hourOf(text)).toEqual({ hour, words });
});
