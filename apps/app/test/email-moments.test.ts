// The list of the automatic emails (docs/slices/P1-23.md, section 5; src/components/email-templates/moments.ts): by the
// moment each is sent, every key of the catalogue in one place of it or among those left out, each with a name.
import { describe, expect, test } from 'vitest';

import { TEMPLATES, type TemplateKey } from '@platform/email/templates/catalogue';
import { LOCALES, MESSAGES } from '@platform/i18n';

import { MOMENT_KEYS, MOMENTS, UNLISTED } from '../src/components/email-templates/moments.ts';
import { listedKeys } from '../src/components/email-templates/paths.ts';

const KEYS = Object.keys(TEMPLATES) as TemplateKey[];
const listed = MOMENTS.flatMap((moment) => MOMENT_KEYS[moment]);

describe('the emails by the moment they are sent', () => {
  test('a key of the catalogue stands once in the list, or among those it leaves out', () => {
    expect([...listed, ...UNLISTED].sort()).toEqual([...KEYS].sort());
    expect(new Set([...listed, ...UNLISTED]).size).toBe(KEYS.length);
  });

  test('every email whose words may be changed is listed, and the reminder is among them before the camp', () => {
    const editable = KEYS.filter((key) => TEMPLATES[key].editable);
    expect(editable.filter((key) => !listed.includes(key))).toEqual([]);
    expect(MOMENT_KEYS.before).toContain('trip.reminder');
  });

  test("a season's list holds those it may have words of its own for, and no other", () => {
    const season = listedKeys({ kind: 'season', season: 'example' });
    const own = KEYS.filter((key) => TEMPLATES[key].editable && TEMPLATES[key].seasonBound);
    expect([...season].sort()).toEqual([...own].sort());
  });

  test('each has a name of its own in the three languages, no two the same', () => {
    for (const locale of LOCALES) {
      const names = listed.map(
        (key) => (MESSAGES[locale] as Record<string, string>)[`templates.editor.key.${key}.name`],
      );
      expect(names.filter((name) => name === undefined)).toEqual([]);
      expect(new Set(names).size).toBe(listed.length);
    }
  });
});
