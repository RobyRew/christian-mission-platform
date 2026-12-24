import { readFileSync } from 'node:fs';

import type { Box } from '@platform/media/crop';
import { LOCALES } from '@platform/i18n';
import { describe, expect, test } from 'vitest';

import { sharp } from '../../media/test/support/library.ts';
import { COLOURS, composePicture, isDrawable, type PictureArt } from '../src/pictures/compose.ts';
import { drawable, facesRead, leadingOf, linePath, widthOf } from '../src/pictures/fonts/text.ts';
import { PICTURE_FORMATS, type PictureFormat, type PictureStyle } from '../src/pictures/formats.ts';
import { qrModules } from '../src/pictures/qr.ts';
import { pictureLines, type PictureSeason } from '../src/pictures/words.ts';

// docs/slices/P1-21.md, "Layout": where the words of a picture stand, asked of the composition before it is drawn.
// Invented names alone.

const FORMATS = Object.keys(PICTURE_FORMATS) as PictureFormat[];
const STYLES: readonly PictureStyle[] = ['photo', 'waves', 'plain', 'night'];
const EVERY = STYLES.flatMap((style) => FORMATS.map((format) => [style, format] as const));

const SEASON: PictureSeason = {
  name: {
    en: 'Summer mission in Exampleland 2031',
    ro: 'Misiunea de vară în Țara Exemplu 2031',
    es: 'Misión de verano en Ejemplolandia 2031',
  },
  place: { en: 'Example Valley', ro: 'Șesul Exemplului', es: 'Valle Ejemplo' },
  state: 'registration_open',
  startsOn: '2031-08-03',
  endsOn: '2031-08-14',
  registrationOpensOn: '2031-03-01',
  registrationClosesOn: '2031-04-30',
};

function art(
  style: PictureStyle,
  format: PictureFormat,
  over: {
    season?: Partial<PictureSeason>;
    language?: 'en' | 'ro' | 'es';
    organisation?: string;
    host?: string;
    seed?: string;
  } = {},
): PictureArt & { lines: string[] } {
  const { language = 'en', organisation = 'Example Mission', host = 'www.example.org' } = over;
  const lines = pictureLines(
    { ...SEASON, ...over.season },
    { format, language, organisation, host },
  );
  const code =
    format === 'post' || format === 'square' ? `https://${host}/?lang=${language}` : null;
  return {
    ...composePicture({ style, format, lines, seed: over.seed ?? 'a season', code }),
    lines: Object.values(lines),
  };
}

/** The words of a picture without any space: where a line was broken does not matter, a lost letter does. */
const letters = (texts: readonly string[]): string => texts.join('').replace(/\s/gu, '');

/** Whether two boxes share more than an edge. */
function overlap(one: Box, other: Box): boolean {
  return (
    one.left < other.left + other.width - 0.5 &&
    other.left < one.left + one.width - 0.5 &&
    one.top < other.top + other.height - 0.5 &&
    other.top < one.top + one.height - 0.5
  );
}

/** What is wrong with where the words of a picture stand; empty when nothing is. */
function misplaced(style: PictureStyle, format: PictureFormat, drawn: PictureArt): string[] {
  const { width, height, photo, texts } = drawn;
  const wrong: string[] = [];
  const side = format === 'link' ? 64 : 80;
  // The apps lay their own controls over the top and the foot of a story.
  const [top, foot] = format === 'story' ? [250, 340] : [side, side];
  // A photograph takes the upper part, so its words begin wherever its panel does.
  const first = style === 'photo' ? 0 : top;
  for (const [index, { text, box }] of texts.entries()) {
    const right = box.left + box.width;
    const bottom = box.top + box.height;
    if (box.left < side - 1 || right > width - side + 1) wrong.push(`${text}: beside the picture`);
    if (box.top < first - 1 || bottom > height - foot + 1) wrong.push(`${text}: above or below`);
    if (photo !== null && overlap(box, photo.clear)) wrong.push(`${text}: over the photograph`);
    const tile = { left: width - 80 - 200, top: height - 80 - 200, width: 200, height: 200 };
    if ((format === 'post' || format === 'square') && overlap(box, tile)) {
      wrong.push(`${text}: over the code`);
    }
    for (const [at, other] of texts.slice(index + 1).entries()) {
      // The comma of one line may stand beside the capitals of the next: "never touch" below asks by the letter.
      const next = at === 0 && box.height > 0.8 * other.box.height;
      const shared = box.top + box.height - other.box.top;
      if (next && shared < 0.4 * other.box.height) continue;
      if (overlap(box, other.box)) wrong.push(`${text}: over ${other.text}`);
    }
  }
  return wrong;
}

/** A name of `length` characters in words of a usual length, with the letters that reach furthest. */
function nameOf(length: number): string {
  const words = [
    'Misiunea',
    'de',
    'vară',
    'în',
    'Țara',
    'Șesului',
    'și',
    'Ținutul',
    'Încă',
    'Ágil',
  ];
  let name = '';
  for (let index = 0; name.length < length; index += 1) {
    name += `${words[index % words.length] ?? ''} `;
  }
  return name.slice(0, length).trim();
}

describe('the text of a picture', () => {
  test.each(EVERY)(
    '%s, %s: is what "What each says" gives, in three languages',
    (style, format) => {
      for (const language of LOCALES) {
        const { lines, texts } = art(style, format, { language });
        expect(letters(texts.map((each) => each.text))).toBe(letters(lines));
      }
    },
  );

  test.each(EVERY)('%s, %s: no name is cut, from one letter to 200', (style, format) => {
    for (let length = 1; length <= 200; length += length < 30 ? 7 : 43) {
      const name = nameOf(length);
      const { lines, ...drawn } = art(style, format, { season: { name: { en: name } } });
      expect(letters(drawn.texts.map((each) => each.text)), name).toBe(letters(lines));
      expect(misplaced(style, format, drawn), name).toEqual([]);
    }
  });

  test.each(EVERY)('%s, %s: one word of 200 letters is broken and not cut', (style, format) => {
    for (const name of ['Q'.repeat(200), 'Ț'.repeat(200), 'mwț'.repeat(66)]) {
      const { lines, ...drawn } = art(style, format, { season: { name: { en: name } } });
      expect(letters(drawn.texts.map((each) => each.text))).toBe(letters(lines));
      expect(misplaced(style, format, drawn), name.slice(0, 3)).toEqual([]);
    }
  });

  test.each(EVERY)(
    '%s, %s: every line at its longest stands beside the others',
    (style, format) => {
      const { lines, ...drawn } = art(style, format, {
        season: {
          name: { en: nameOf(200) },
          place: { en: nameOf(60) },
          startsOn: '2031-09-28',
          endsOn: '2031-12-30',
          state: 'announced',
          registrationOpensOn: '2031-09-28',
        },
        language: 'es',
        organisation: nameOf(80),
        host: 'a-rather-long-name-of-a-host.example.org',
      });
      expect(letters(drawn.texts.map((each) => each.text))).toBe(letters(lines));
      expect(misplaced(style, format, drawn)).toEqual([]);
    },
  );

  test.each(['post', 'square'] as const)(
    'photo, %s: a line of any width stands beside the code or above it',
    (format) => {
      const word = 'Example';
      for (let count = 2; count <= 9; count += 1) {
        for (const end of ['', ' i', ' min']) {
          const text = `${Array.from({ length: count }, () => word).join(' ')}${end}`;
          for (const season of [
            { place: { en: text } },
            { name: { en: text }, place: null, startsOn: null, endsOn: null },
            // The one line of the foot leaves the name to stand low beside the code.
            {
              name: { en: text },
              place: null,
              startsOn: null,
              endsOn: null,
              state: 'preparation' as const,
            },
          ]) {
            const drawn = art('photo', format, { season });
            expect(misplaced('photo', format, drawn), JSON.stringify(season)).toEqual([]);
          }
        }
      }
    },
  );

  test.each(EVERY)(
    '%s, %s: a name in letters the font has none of gives its place to the organisation',
    (style, format) => {
      for (const name of ['Летний лагерь', '🎉🎉', '\u200b', '\u202e\u202c']) {
        const { texts } = art(style, format, { season: { name: { en: name } } });
        const [first, ...others] = texts;
        expect(first?.text.startsWith('Example'), name).toBe(true);
        // The headline, and not the small line beside the mark.
        expect(first?.box.height, name).toBeGreaterThan(style === 'photo' ? 40 : 48);
        expect(
          others.every(({ text }) => text !== ''),
          name,
        ).toBe(true);
      }
    },
  );

  test('has no line of a place in letters the font has none of', () => {
    const place = { en: 'Долина' };
    expect(art('waves', 'post', { season: { place } }).svg).toBe(
      art('waves', 'post', { season: { place: null } }).svg,
    );
  });

  test('never enters the drawing as markup', () => {
    const name = '</svg><image href="file:///etc/hosts"/>&lt;';
    for (const [style, format] of EVERY) {
      const { svg } = art(style, format, { season: { name: { en: name } }, organisation: name });
      expect(svg).not.toMatch(/image|hosts|&|href/);
      expect(svg.match(/<\/svg>/g)).toHaveLength(1);
    }
  });

  test('is the name of the organisation alone on its card, as large as a season', () => {
    const lines = pictureLines(null, {
      format: 'link',
      language: 'en',
      organisation: 'Example Mission',
      host: 'www.example.org',
    });
    const card = composePicture({ style: 'waves', format: 'link', lines, seed: '', code: null });
    expect(card.texts.map((each) => each.text).join(' ')).toBe('Example Mission');
    expect(card.texts[0]?.box.height).toBeGreaterThan(48);
  });
});

describe('the letters', () => {
  test('are drawn with their marks, a cedilla as the comma of Romanian', () => {
    const { line } = facesRead();
    expect(drawable(line, 'Şi Ţara, ăâîșț ÁÉÍÓÚÜÑ ¿¡ “”')).toBe('Și Țara, ăâîșț ÁÉÍÓÚÜÑ ¿¡ “”');
    expect(drawable(line, 'T\u0326ara')).toBe('Țara');
    // Outside the cut: by the base letter, or left out.
    expect(drawable(line, 'Ḿi 🎉 fa')).toBe('Mi  fa'.replace('  ', ' '));
    expect(drawable(line, 'Łódź, Đakovo, Diyarbakır')).toBe('Lódz, Dakovo, Diyarbakir');
    // What has no width leaves no space behind, and nothing turns the direction of a line.
    expect(drawable(line, '\ufeffExam\ufeffple\u200b \u202e2031\u202c')).toBe('Example 2031');
    expect(drawable(line, 'Example\u0000 \u001b2031\r\n')).toBe('Example 2031');
  });

  test('of every word the platform itself writes in a picture are in the font', () => {
    for (const language of LOCALES) {
      for (const state of ['announced', 'registration_open'] as const) {
        for (let month = 1; month <= 12; month += 1) {
          const day = `2031-${String(month).padStart(2, '0')}-28`;
          const lines = pictureLines(
            {
              ...SEASON,
              state,
              startsOn: day,
              endsOn: '2032-01-02',
              registrationOpensOn: day,
              registrationClosesOn: day,
            },
            { format: 'story', language, organisation: 'Example', host: 'example.org' },
          );
          for (const text of Object.values(lines)) expect(isDrawable(text), text).toBe(true);
        }
      }
    }
  });

  test('of two lines never touch: the comma of a Ț opens the lines over a tall letter', async () => {
    const { name } = facesRead();
    const size = 100;
    /** The rows of the ink of a line, column by column, drawn alone at a baseline. */
    const inkOf = async (line: string, baseline: number): Promise<number[][]> => {
      const path = linePath(name, line, 20, baseline, size);
      const [width, height] = [900, 400];
      const { data } = await sharp(
        Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}"><path d="${path}"/></svg>`,
        ),
      )
        .extractChannel('alpha')
        .raw()
        .toBuffer({ resolveWithObject: true });
      return Array.from({ length: width }, (_, x) =>
        Array.from({ length: height }, (__, y) => y).filter(
          (y) => (data[y * width + x] ?? 0) > 127,
        ),
      );
    };
    /** The least space between two lines, in parts of the size, over every column both have ink in. */
    const spaceOf = async (above: string, below: string): Promise<number> => {
      const leading = leadingOf(name, [above, below], 0.94);
      const [upper, lower] = await Promise.all([
        inkOf(above, 120),
        inkOf(below, 120 + leading * size),
      ]);
      const spaces = upper.flatMap((rows, x) => {
        const under = lower[x] ?? [];
        return rows.length === 0 || under.length === 0
          ? []
          : [Math.min(...under) - Math.max(...rows)];
      });
      return Math.min(...spaces) / size;
    };
    for (const [above, below] of [
      ['de vară în Țara', 'Exemplu 2031'],
      ['ȚȚȚȚȚȚȚȚ', 'ÎȚÎȚÎȚÎȚ'],
      ['Șesul și gjpqy', 'Ághilă Ñandú Ăla'],
      ['Ținutul', 'Înalt'],
    ] as const) {
      expect(await spaceOf(above, below), `${above} / ${below}`).toBeGreaterThan(0.05);
    }
    // Lines whose tails meet nothing stay as close as they were asked to.
    expect(leadingOf(name, ['mai', 'nou'], 0.94)).toBe(0.94);
    expect(leadingOf(name, ['Țara', 'Exemplu'], 0.94)).toBeGreaterThan(0.94);
  });

  test('are set closer where the font asks for it', () => {
    const { line } = facesRead();
    expect(widthOf(line, 'AV', 100)).toBeLessThan(
      widthOf(line, 'A', 100) + widthOf(line, 'V', 100),
    );
  });
});

describe('the shapes', () => {
  test('are those of the season: the same every time, and others for another', () => {
    for (const style of ['waves', 'night'] as const) {
      const one = art(style, 'story', { seed: 'one' }).svg;
      expect(art(style, 'story', { seed: 'one' }).svg).toBe(one);
      expect(art(style, 'story', { seed: 'two' }).svg).not.toBe(one);
    }
  });

  test('hold no text element and no address: nothing is looked for on a server', () => {
    for (const [style, format] of EVERY) {
      const { svg } = art(style, format);
      expect(svg.match(/<(?!\/?(?:svg|path|rect|circle)\b)[a-z]+/g)).toBeNull();
      expect(svg.replace('xmlns="http://www.w3.org/2000/svg"', '')).not.toMatch(/https?:|url\(/);
    }
  });

  test('leave a photograph its frame inside the picture, and a clear part inside the frame', () => {
    for (const format of FORMATS) {
      const { photo, width, height } = art('photo', format);
      if (photo === null) throw new Error('A photograph has no frame');
      const { frame, clear } = photo;
      expect(frame.left).toBeGreaterThan(0);
      expect(frame.top).toBeGreaterThan(0);
      expect(frame.left + frame.width).toBeLessThan(width);
      expect(frame.top + frame.height).toBeLessThan(height);
      expect(clear.left).toBeGreaterThanOrEqual(frame.left);
      expect(clear.top).toBeGreaterThanOrEqual(frame.top);
      expect(clear.left + clear.width).toBeLessThanOrEqual(frame.left + frame.width + 0.01);
      expect(clear.top + clear.height).toBeLessThanOrEqual(frame.top + frame.height + 0.01);
      for (const style of ['waves', 'plain', 'night'] as const) {
        expect(art(style, format).photo).toBeNull();
      }
    }
  });

  test('are in the colours of the theme', () => {
    const tokens = readFileSync(new URL('../../ui/src/tokens.css', import.meta.url), 'utf8');
    const token = (name: string): string | undefined =>
      new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(tokens)?.[1]?.toLowerCase();
    expect(COLOURS).toEqual({
      ground: token('--ground'),
      ink: token('--ink'),
      brand: token('--mp-brand'),
      panel: token('--panel'),
    });
  });
});

describe('the code', () => {
  // Stored on 2026-12-24 from pictures whose codes a reader of another maker had read back as this address.
  const SAMPLE = readFileSync(new URL('./support/qr-sample.txt', import.meta.url), 'utf8');

  test('has the modules of the stored sample', () => {
    const modules = qrModules('https://www.example.org/?lang=ro');
    const text = modules?.map((row) => row.map((dark) => (dark ? '#' : '.')).join('')).join('\n');
    expect(`${text ?? ''}\n`).toBe(SAMPLE);
  });

  test('is left out where the address is too long for it, and the words take its room', () => {
    expect(qrModules('a'.repeat(106))).not.toBeNull();
    expect(qrModules('a'.repeat(107))).toBeNull();
    const long = `https://${'long-'.repeat(20)}host.example.org/?lang=en`;
    const lines = pictureLines(SEASON, {
      format: 'post',
      language: 'en',
      organisation: 'Example Mission',
      host: 'example.org',
    });
    const without = composePicture({ style: 'waves', format: 'post', lines, seed: '', code: long });
    expect(without.svg).not.toContain('crispEdges');
  });
});
