/**
 * Rules of P2-09 (docs/hardening.md, "P2-09 — testimonials and the gallery") that live in pure functions of
 * packages/showcase: the limits and shapes of what a person types (input.ts) and the table that maps a
 * database error to a refusal (errors.ts). Names and texts are invented.
 */
import { describe, expect, test } from 'vitest';

import { ShowcaseError, showcaseRefusalOf } from '../../showcase/src/errors.ts';
import { readGallery, readOwn, readTestimonial } from '../../showcase/src/input.ts';

type Fields = Record<string, string>;

function reading(fields: Fields): (field: string) => unknown {
  return (field) => fields[field];
}

function refusalOf(work: () => unknown): ShowcaseError | null {
  try {
    work();
    return null;
  } catch (error) {
    if (error instanceof ShowcaseError) return error;
    throw error;
  }
}

const OWN: Fields = {
  name: 'Example Person',
  quote: 'A week we remember',
  locale: 'en',
  place: 'Example Village',
  consent: 'yes',
};

const STAFF: Fields = {
  name: 'Example Person',
  'quote.en': 'A week we remember',
  originalLocale: 'en',
  season: '',
};

const GALLERY: Fields = { 'alt.en': 'Children at a table', 'caption.en': 'Lunch', season: '' };

describe('input limits (packages/showcase/src/input.ts)', () => {
  test('a name of 40 code points passes and one of 41 is refused on name', () => {
    expect(readOwn(reading({ ...OWN, name: 'n'.repeat(40) })).name).toHaveLength(40);
    const refused = refusalOf(() => readOwn(reading({ ...OWN, name: 'n'.repeat(41) })));
    expect(refused?.code).toBe('invalid');
    expect(refused?.fields).toEqual(['name']);
  });

  test('words of 220 code points pass and 221 are refused on quote', () => {
    expect(readOwn(reading({ ...OWN, quote: 'q'.repeat(220) })).text).toHaveLength(220);
    expect(refusalOf(() => readOwn(reading({ ...OWN, quote: 'q'.repeat(221) })))?.fields).toEqual([
      'quote',
    ]);
    // The same limit holds for each language a member of staff types.
    expect(
      refusalOf(() => readTestimonial(reading({ ...STAFF, 'quote.en': 'q'.repeat(221) })))?.fields,
    ).toEqual(['quote']);
  });

  test('a place of 40 passes and 41 is refused on place', () => {
    expect(readOwn(reading({ ...OWN, place: 'p'.repeat(40) })).place).toHaveLength(40);
    expect(refusalOf(() => readOwn(reading({ ...OWN, place: 'p'.repeat(41) })))?.fields).toEqual([
      'place',
    ]);
  });

  test('an alternative text of 160 passes and 161 is refused on alt', () => {
    expect(readGallery(reading({ ...GALLERY, 'alt.en': 'a'.repeat(160) })).alt?.en).toHaveLength(
      160,
    );
    expect(
      refusalOf(() => readGallery(reading({ ...GALLERY, 'alt.en': 'a'.repeat(161) })))?.fields,
    ).toEqual(['alt']);
  });

  test('a caption of 200 passes and 201 is refused on caption', () => {
    expect(
      readGallery(reading({ ...GALLERY, 'caption.en': 'c'.repeat(200) })).caption?.en,
    ).toHaveLength(200);
    expect(
      refusalOf(() => readGallery(reading({ ...GALLERY, 'caption.en': 'c'.repeat(201) })))?.fields,
    ).toEqual(['caption']);
  });

  test('limits count code points, not UTF-16 units', () => {
    // 40 astral characters are 80 UTF-16 units and still one name of 40 code points.
    expect(readOwn(reading({ ...OWN, name: '\u{1F600}'.repeat(40) })).name).toBe(
      '\u{1F600}'.repeat(40),
    );
  });

  test('line breaks become spaces', () => {
    const own = readOwn(reading({ ...OWN, quote: 'First line\r\nSecond line\nThird' }));
    expect(own.text).toBe('First line Second line Third');
    expect(own.text).not.toMatch(/[\r\n]/);
  });

  test('an alt or a caption given in a translation alone needs the English', () => {
    const refusedAlt = refusalOf(() =>
      readGallery(reading({ ...GALLERY, 'alt.en': '', 'alt.ro': 'Copii la masa' })),
    );
    expect(refusedAlt?.fields).toEqual(['alt']);
    const refusedCaption = refusalOf(() =>
      readGallery(reading({ ...GALLERY, 'caption.en': '', 'caption.es': 'Almuerzo' })),
    );
    expect(refusedCaption?.fields).toEqual(['caption']);
    // The control: with the English given beside the translation both pass.
    const passed = readGallery(
      reading({ ...GALLERY, 'alt.es': 'Gente en una mesa', 'caption.es': 'Almuerzo' }),
    );
    expect(passed.alt).toEqual({ en: 'Children at a table', es: 'Gente en una mesa' });
    expect(passed.caption).toEqual({ en: 'Lunch', es: 'Almuerzo' });
  });

  test("a participant's form without the consent box is refused on consent", () => {
    for (const consent of [undefined, '', 'no', 'on']) {
      const fields: Fields = { ...OWN };
      if (consent === undefined) delete fields['consent'];
      else fields['consent'] = consent;
      const refused = refusalOf(() => readOwn(reading(fields)));
      expect(refused?.code).toBe('invalid');
      expect(refused?.fields).toEqual(['consent']);
    }
    expect(readOwn(reading(OWN)).name).toBe('Example Person');
  });
});

describe('database errors map to refusals (packages/showcase/src/errors.ts)', () => {
  const map = (code: string, constraint?: string): { code: string; fields?: string[] } | null => {
    const refusal = showcaseRefusalOf({ code, constraint });
    if (refusal === undefined) return null;
    return refusal.fields === undefined
      ? { code: refusal.code }
      : { code: refusal.code, fields: refusal.fields };
  };

  test('23514 maps by the constraint named, and an unnamed check is invalid', () => {
    expect(map('23514', 'testimonial_shown')).toEqual({ code: 'published' });
    expect(map('23514', 'testimonial_withdrawn')).toEqual({ code: 'withdrawn' });
    expect(map('23514', 'testimonial_visible')).toEqual({
      code: 'not_visible',
      fields: ['season'],
    });
    expect(map('23514', 'testimonial_publishable')).toEqual({ code: 'no_consent' });
    expect(map('23514', 'some_other_check')).toEqual({ code: 'invalid' });
  });

  test('23505 on the author and season index is exists, any other is stale', () => {
    expect(map('23505', 'testimonial_author_season')).toEqual({
      code: 'exists',
      fields: ['season'],
    });
    expect(map('23505', 'media_asset_pkey')).toEqual({ code: 'stale' });
  });

  test('23503 is not_found', () => {
    expect(map('23503', 'testimonial_season_id_fkey')).toEqual({ code: 'not_found' });
  });

  test("42501 on the guardian's consent is forbidden, any other row security is not_found", () => {
    expect(map('42501', 'testimonial_guardian_consent')).toEqual({
      code: 'forbidden',
      fields: ['givenBy'],
    });
    expect(map('42501', 'testimonial_author')).toEqual({ code: 'not_found' });
    expect(map('42501')).toEqual({ code: 'not_found' });
  });

  test('a code of class 22 is invalid and an unknown code is passed on', () => {
    expect(map('22P02')).toEqual({ code: 'invalid' });
    expect(map('22001')).toEqual({ code: 'invalid' });
    expect(map('40001')).toBeNull();
    expect(showcaseRefusalOf(new Error('plain'))).toBeUndefined();
  });
});
