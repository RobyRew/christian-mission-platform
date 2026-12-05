// Acceptance test 10 of docs/slices/P1-06.md: `applyPath` gives `/apply/<slug>` and refuses a slug out of the
// season's slug form, lower-case words of letters and digits joined by `-` (decision 6).
import { describe, expect, test } from 'vitest';

import { applyPath, urlAt } from './identity.ts';

describe('acceptance 10: applyPath', () => {
  test('gives /apply/ and the slug', () => {
    expect(applyPath('summer-camps-2027')).toBe('/apply/summer-camps-2027');
    expect(applyPath('camp')).toBe('/apply/camp');
    expect(applyPath('2027')).toBe('/apply/2027');
  });

  test("joins the app's origin as the hero's apply action does", () => {
    expect(urlAt('https://app.example.org', applyPath('summer-camps-2027'))).toBe(
      'https://app.example.org/apply/summer-camps-2027',
    );
  });

  test('takes a slug of 60 characters and refuses one of 61', () => {
    expect(applyPath('a'.repeat(60))).toBe(`/apply/${'a'.repeat(60)}`);
    expect(() => applyPath('a'.repeat(61))).toThrow(RangeError);
  });

  test('refuses a slug out of form', () => {
    for (const slug of [
      '',
      'Summer-camps',
      'summer camps',
      'summer--camps',
      '-summer',
      'summer-',
      'summer_camps',
      'summer.camps',
      '../admin',
      'summer/camps',
      'tabără',
      'summer-camps?x=1',
      'summer-camps#top',
      '%2e%2e',
      ' summer',
    ]) {
      expect(() => applyPath(slug), JSON.stringify(slug)).toThrow();
    }
  });
});
