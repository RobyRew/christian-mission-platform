/**
 * Acceptance test 2 of docs/slices/P1-12.md (decision 8), as docs/slices/P1-19.md leaves it: `FIELDS` lists the
 * core fields for the pages of what was sent, the pastor's and the guardian's never drawn back, each with a
 * label in the three languages. The input, its autocomplete token and its length are the form's own to draw
 * (apps/app/src/components/apply/one), and no purpose line is written any more ("The words").
 */
import { describe, expect, test } from 'vitest';

import { LOCALES, MESSAGES } from '@platform/i18n';

import { APPLICANT_CONSENTS } from '../src/consents.ts';
import { CORE_KEYS_OF } from '../src/core.ts';
import { FIELDS, fieldsOf } from '../src/fields.ts';
import { STEP_KEYS } from '../src/steps.ts';

describe('test 2: FIELDS, one entry per field of decision 8', () => {
  test('no two entries share a name, and every key of the core has its entry', () => {
    const names = FIELDS.map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
    for (const step of STEP_KEYS) {
      for (const key of CORE_KEYS_OF[step]) {
        const own = fieldsOf(step).map((entry) => entry.name);
        expect(
          own.some((name) => name === key || name.startsWith(`${key}.`)),
          `${step} ${key}`,
        ).toBe(true);
      }
    }
  });

  test('the new answers stand beside the line that adds to them', () => {
    const help = fieldsOf('help').map((entry) => entry.name);
    expect(help.slice(0, 4)).toEqual([
      'experienceKinds',
      'experienceChildren',
      'tripsBefore',
      'earlierTrips',
    ]);
  });

  test("one entry for each of the applicant's four consents, in their order", () => {
    expect(fieldsOf('consents').map((entry) => entry.name)).toEqual(
      APPLICANT_CONSENTS.map((kind) => `consents.${kind}`),
    );
  });

  test("the pastor's and the guardian's fields are not drawn back; every other field is", () => {
    for (const { name, drawnBack } of FIELDS) {
      expect(drawnBack, name).toBe(!/^(?:pastor|guardian)\./.test(name));
    }
    expect(FIELDS.filter(({ drawnBack }) => !drawnBack).length).toBeGreaterThanOrEqual(8);
  });
});

describe('test 2: the words of each field', () => {
  test.each(LOCALES)('every label has a text in %s', (locale) => {
    const messages: Readonly<Record<string, string | undefined>> = MESSAGES[locale];
    expect(FIELDS.length).toBeGreaterThan(30);
    for (const entry of FIELDS) {
      expect(messages[entry.labelKey]?.trim(), entry.name).toBeTruthy();
    }
  });

  test("every apply.field key is the label of an entry, the address's alone excepted", () => {
    const named = new Set<string>([
      ...FIELDS.map((entry) => entry.labelKey),
      'apply.field.email.label',
    ]);
    for (const locale of LOCALES) {
      const keys = Object.keys(MESSAGES[locale]).filter((key) => key.startsWith('apply.field.'));
      expect(
        keys.filter((key) => !named.has(key)),
        locale,
      ).toEqual([]);
    }
  });
});
