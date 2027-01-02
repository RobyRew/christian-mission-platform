// What the history may be narrowed to (docs/slices/P1-22.md, section 3.9): every action and every subject the platform
// records belongs to one of its things, so that no record is out of reach of the menu. The erasures and the exports were
// out of reach of "Data requests", which began at `data_request` alone. And what the addresses before were narrowed to
// leads to the thing that holds it.
import { describe, expect, test } from 'vitest';

import { LOCALES, translator } from '@platform/i18n';

import { CHANGES, SUBJECTS } from '../src/components/audit/acts.ts';
import { thingBefore, thingOf, THINGS } from '../src/components/audit/things.ts';

/** The things an action, or a subject, is among. */
const ofAction = (action: string): string[] =>
  THINGS.filter(({ starts }) => starts.some((start) => action.startsWith(start))).map(
    ({ key }) => key,
  );
const ofSubject = (subject: string): string[] =>
  THINGS.filter(({ subjects }) => subjects.includes(subject)).map(({ key }) => key);

describe('the things of the history', () => {
  test('hold every action a change is recorded by, and every subject a read is', () => {
    expect(Object.keys(CHANGES).filter((action) => ofAction(action).length === 0)).toEqual([]);
    expect(Object.keys(SUBJECTS).filter((subject) => ofSubject(subject).length === 0)).toEqual([]);
  });

  test('begin with nothing that no action begins with, and hold no subject that no read has', () => {
    const actions = Object.keys(CHANGES);
    for (const { key, starts, subjects } of THINGS) {
      expect([
        key,
        starts.filter((start) => !actions.some((action) => action.startsWith(start))),
      ]).toEqual([key, []]);
      expect([key, subjects.filter((subject) => !Object.hasOwn(SUBJECTS, subject))]).toEqual([
        key,
        [],
      ]);
    }
  });

  test('personal data holds the requests, the exports and the erasures of people and of seasons', () => {
    for (const action of [
      'data_request.create',
      'data_request.close',
      'data_export.create',
      'erasure.decide',
      'season_erasure.decide',
    ]) {
      expect([action, ofAction(action)]).toEqual([action, ['data']]);
    }
    for (const subject of ['data_request', 'data_export', 'erasure', 'lifecycle_holdings']) {
      expect([subject, ofSubject(subject)]).toEqual([subject, ['data']]);
    }
  });

  test('each have a key of their own and a name of their own in every language', () => {
    expect(new Set(THINGS.map(({ key }) => key)).size).toBe(THINGS.length);
    for (const locale of LOCALES) {
      const names = THINGS.map(({ label }) => translator(locale)(label));
      expect([locale, names.filter((name, at) => names.indexOf(name) !== at)]).toEqual([
        locale,
        [],
      ]);
    }
    expect(thingOf('nothing')).toBeUndefined();
  });

  test('answer to what the lists before were narrowed to', () => {
    expect(thingBefore('data_request')).toBe('data');
    expect(thingBefore('erasure')).toBe('data');
    expect(thingBefore('application_medical')).toBe('health');
    expect(thingBefore('church.merge')).toBe('churches');
    expect(thingBefore('contact')).toBe('messages');
    expect(thingBefore('nothing_like_it')).toBeUndefined();
  });
});
