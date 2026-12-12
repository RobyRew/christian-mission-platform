/**
 * Acceptance tests 1 and 2 of docs/slices/P1-08.md (decisions 2, 4 and 18): the schemas of a resource's
 * form, its seasons and the address of a link. Each refusal is checked against an input the schema takes,
 * so a refusal comes from the one part changed.
 */
import { describe, expect, test } from 'vitest';

import {
  RESOURCE_KINDS,
  RESOURCE_LOCALES,
  isResourceKind,
  linkInput,
  resourceInput,
  seasonsInput,
} from '../src/input.ts';
import { DESCRIPTION_MAX, SEASONS_MAX, TITLE_MAX } from '../src/limits.ts';

/** A form the schema takes; each test below changes one part of it. */
function base(): {
  kind: string;
  title: Record<string, string>;
  description: Record<string, string> | null;
} {
  return {
    kind: 'lesson',
    title: { en: 'The lost sheep', ro: 'Oaia pierdută', es: 'La oveja perdida' },
    description: { en: 'A lesson for the first morning.' },
  };
}

function takes(value: unknown): boolean {
  return resourceInput.safeParse(value).success;
}

/** An id in normal form, numbered so each one differs. */
function id(n: number): string {
  return `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
}

/** Romanian letters with diacritics, each one code point after NFC. */
const ROMANIAN = 'ăîșțâ';

describe('acceptance 1: resourceInput', () => {
  test('1: the limits are the constants of decision 18', () => {
    expect(TITLE_MAX).toBe(120);
    expect(DESCRIPTION_MAX).toBe(600);
    expect(SEASONS_MAX).toBe(20);
  });

  test('1: the kinds are the four of decision 2, in their order, then the support letter (P1-07, ruling 19), and the locales the three', () => {
    expect([...RESOURCE_KINDS]).toEqual(['lesson', 'song', 'planning', 'game', 'support_letter']);
    expect([...RESOURCE_LOCALES]).toEqual(['en', 'ro', 'es']);
    for (const kind of RESOURCE_KINDS) expect(isResourceKind(kind)).toBe(true);
    for (const other of ['video', 'Lesson', '', null, 1, undefined]) {
      expect(isResourceKind(other)).toBe(false);
    }
  });

  test('1: takes the base form and gives its kind, title and description', () => {
    const result = resourceInput.safeParse(base());
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toEqual({
      kind: 'lesson',
      title: { en: 'The lost sheep', ro: 'Oaia pierdută', es: 'La oveja perdida' },
      description: { en: 'A lesson for the first morning.' },
    });
  });

  test('1: takes each of the five kinds and no description', () => {
    for (const kind of RESOURCE_KINDS) expect(takes({ ...base(), kind })).toBe(true);
    expect(takes({ ...base(), description: null })).toBe(true);
  });

  test('1: refuses a kind outside the five', () => {
    for (const kind of ['video', 'Lesson', 'songs', 'support-letter', 'letter', '']) {
      expect(takes({ ...base(), kind }), kind).toBe(false);
    }
  });

  test('1: refuses a title without English', () => {
    expect(takes({ ...base(), title: { ro: 'Oaia pierdută', es: 'La oveja perdida' } })).toBe(
      false,
    );
    expect(takes({ ...base(), title: { en: '', ro: 'Oaia pierdută' } })).toBe(false);
  });

  test('1: refuses a title of 121 code points in any language and takes 120', () => {
    for (const locale of RESOURCE_LOCALES) {
      const long = { ...base().title, [locale]: 'a'.repeat(TITLE_MAX + 1) };
      expect(takes({ ...base(), title: long }), locale).toBe(false);
      const most = { ...base().title, [locale]: 'a'.repeat(TITLE_MAX) };
      expect(takes({ ...base(), title: most }), locale).toBe(true);
    }
  });

  test('1: takes a title of 120 Romanian code points and refuses 121', () => {
    const text = ROMANIAN.repeat(TITLE_MAX / ROMANIAN.length);
    expect(Array.from(text)).toHaveLength(TITLE_MAX);
    // More UTF-16 units than code points would not be; the count is of code points.
    expect(takes({ ...base(), title: { en: 'The lost sheep', ro: text } })).toBe(true);
    expect(takes({ ...base(), title: { en: 'The lost sheep', ro: `${text}ă` } })).toBe(false);
  });

  test('1: refuses a description of 601 code points and takes 600', () => {
    expect(takes({ ...base(), description: { en: 'a'.repeat(DESCRIPTION_MAX + 1) } })).toBe(false);
    expect(takes({ ...base(), description: { en: 'a'.repeat(DESCRIPTION_MAX) } })).toBe(true);
    expect(
      takes({ ...base(), description: { en: 'Short.', ro: 'a'.repeat(DESCRIPTION_MAX + 1) } }),
    ).toBe(false);
  });

  test('1: refuses a description with texts but no English, at description.en (ruling 2)', () => {
    const withoutEnglish = [
      { ro: 'O lecție pentru prima dimineață.' },
      { es: 'Una lección para la primera mañana.' },
      { ro: 'O lecție pentru prima dimineață.', es: 'Una lección para la primera mañana.' },
    ];
    for (const description of withoutEnglish) {
      const result = resourceInput.safeParse({ ...base(), description });
      expect(result.success, JSON.stringify(description)).toBe(false);
      if (result.success) continue;
      expect(result.error.issues.map((issue) => issue.path.join('.'))).toContain('description.en');
    }
    // The same Romanian text beside an English one is taken, so the refusal is the missing English.
    expect(
      takes({
        ...base(),
        description: {
          en: 'A lesson for the first morning.',
          ro: 'O lecție pentru prima dimineață.',
        },
      }),
    ).toBe(true);
  });

  test('1: refuses a text with markup in the title or the description', () => {
    expect(takes({ ...base(), title: { en: 'The <b>lost</b> sheep' } })).toBe(false);
    expect(takes({ ...base(), description: { en: 'A <b>bold</b> lesson.' } })).toBe(false);
  });

  test('1: refuses a control character in the title or the description', () => {
    expect(takes({ ...base(), title: { en: 'The lost\u0007 sheep' } })).toBe(false);
    expect(takes({ ...base(), description: { en: 'A lesson\u0000 for the morning.' } })).toBe(
      false,
    );
  });

  test('1: refuses a direction control in the title or the description', () => {
    expect(takes({ ...base(), title: { en: 'The lost ‮sheep' } })).toBe(false);
    expect(takes({ ...base(), description: { en: 'A lesson ⁦for the morning.' } })).toBe(false);
  });

  test('1: takes "a < b", which starts no tag, as written', () => {
    const result = resourceInput.safeParse({ ...base(), title: { en: 'a < b' } });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.title).toEqual({ en: 'a < b' });
  });
});

describe('acceptance 2: seasonsInput', () => {
  test('2: takes no season and 20 distinct ids in normal form, as given', () => {
    expect(seasonsInput.safeParse([]).success).toBe(true);
    const twenty = Array.from({ length: SEASONS_MAX }, (_, index) => id(index + 1));
    const result = seasonsInput.safeParse(twenty);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toEqual(twenty);
  });

  test('2: refuses 21 ids', () => {
    const many = Array.from({ length: SEASONS_MAX + 1 }, (_, index) => id(index + 1));
    expect(seasonsInput.safeParse(many).success).toBe(false);
  });

  test('2: refuses an id twice', () => {
    expect(seasonsInput.safeParse([id(1), id(2), id(1)]).success).toBe(false);
  });

  test('2: refuses an id in capitals', () => {
    const capitals = 'ABCDEF01-0000-4000-8000-00000000000A';
    expect(seasonsInput.safeParse([capitals]).success).toBe(false);
    expect(seasonsInput.safeParse([capitals.toLowerCase()]).success).toBe(true);
  });

  test('2: refuses a text that is no id', () => {
    for (const value of ['summer-2026', '', '00000000-0000-4000-8000-0000000000', 'x'.repeat(36)]) {
      expect(seasonsInput.safeParse([value]).success, value).toBe(false);
    }
  });
});

describe('acceptance 2: linkInput', () => {
  test('2: takes an https: address and /rules', () => {
    expect(linkInput.safeParse('https://example.org/songs/morning').data).toBe(
      'https://example.org/songs/morning',
    );
    expect(linkInput.safeParse('/rules').data).toBe('/rules');
  });

  test.each([
    ['http:', 'http://example.org/song'],
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:text/html,hello'],
    ['mailto:', 'mailto:camp@example.org'],
    ['//host', '//example.org/song'],
    ['a user name', 'https://visitor@example.org/song'],
    ['a user name and password', 'https://visitor:secret@example.org/song'],
    ['a space', 'https://example.org/morning song'],
    ['a space in a path', '/morning song'],
  ])('2: refuses %s', (_name, value) => {
    expect(linkInput.safeParse(value).success).toBe(false);
  });
});
