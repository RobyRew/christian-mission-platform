/**
 * The drawn pictures of a season for the browser tests (docs/slices/P1-21.md, "What the three share"): the rows of
 * `season_photo` and `season_picture` and their files in the public store of the fifth instance, as a finished
 * round of the worker leaves them. No worker runs in these tests, so the pictures here are gradients made by
 * `sharp`, of the size of their format, with no word and no photograph (P-205).
 *
 * Every write goes through the superuser's address, as the other fixtures' do: row security leaves the two
 * tables to `app` under a permission and to the worker under its own context.
 */
import { randomBytes } from 'node:crypto';

import { directoryStore } from '@platform/media/store';
import { publicName } from '@platform/media/variants';
import {
  PICTURE_FORMATS,
  type PictureFormat,
  type PictureStyle,
} from '@platform/season/pictures/formats';
import { type PublicPicture, readPublicPictures } from '@platform/season/pictures/public';
import sharp from 'sharp';

import { HOME_PUBLIC_DIR, withHomeAdmin } from './home-fixture.ts';

const LANGUAGES = ['en', 'ro', 'es'] as const;
const DRAWN: readonly PictureStyle[] = ['waves', 'plain', 'night'];
const STYLED: readonly PictureFormat[] = ['story', 'post', 'square'];

/** The two ends of each style's gradient; a photograph's position picks one of the three of `photo`. */
const GROUNDS = {
  photo: [
    ['#2a6f97', '#a9d6e5'],
    ['#3a5a40', '#dad7cd'],
    ['#6d597a', '#e8c2ca'],
  ],
  waves: ['#fbf8f3', '#f8981d'],
  plain: ['#f8981d', '#fbb65c'],
  night: ['#1d1d1f', '#8a5a1c'],
} as const;

interface Drawing {
  style: PictureStyle;
  /** The photograph's asset and its place among those chosen, from 0. */
  photo: { asset: string; at: number } | null;
  language: (typeof LANGUAGES)[number];
  format: PictureFormat;
}

/** The pictures a finished round has drawn for a season with these photographs, in the round's order. */
function drawingsOf(photos: readonly string[]): Drawing[] {
  const styles = [
    ...photos.map((asset, at) => ({ style: 'photo' as const, photo: { asset, at } })),
    ...DRAWN.map((style) => ({ style, photo: null })),
  ];
  const [first] = styles;
  if (first === undefined) throw new Error('A season has a drawn style at least');
  return [
    ...LANGUAGES.map((language) => ({ ...first, language, format: 'link' as const })),
    ...styles.flatMap((style) =>
      STYLED.flatMap((format) => LANGUAGES.map((language) => ({ ...style, language, format }))),
    ),
  ];
}

/**
 * A JPEG of the drawing's size: its style's gradient, and one bar for each language up to its own. The
 * organisation's card has none, so that its file is not the season's.
 */
async function gradient(drawing: Drawing, card: boolean): Promise<Buffer> {
  const { width, height } = PICTURE_FORMATS[drawing.format];
  const ground =
    drawing.style === 'photo'
      ? GROUNDS.photo[(drawing.photo?.at ?? 0) % GROUNDS.photo.length]
      : GROUNDS[drawing.style];
  const [from = '#fff', to = '#000'] = ground ?? [];
  const bars = LANGUAGES.slice(0, card ? 0 : LANGUAGES.indexOf(drawing.language) + 1)
    .map(
      (_language, index) =>
        `<rect x="80" y="${String(80 + index * 60)}" width="${String(width / 3)}" height="32" rx="16" ` +
        `fill="${drawing.style === 'night' ? '#fff' : '#000'}"/>`,
    )
    .join('');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${from}"/>` +
    `<stop offset="1" stop-color="${to}"/></linearGradient></defs>` +
    `<rect width="100%" height="100%" fill="url(#g)"/>${bars}</svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 70 }).toBuffer();
}

/** A digest in the form the table asks for: no drawing of these tests is compared by its recipe. */
const recipe = (): string => randomBytes(32).toString('hex');

/**
 * Writes the pictures of `season` (null: the organisation's card alone) with `photos` chosen, in order: their
 * rows and their files, as a finished round leaves them, the organisation's card among them. What stood before
 * is removed first. A photograph shows only while the view `season_photo_usable` gives it: the season's hero, or
 * a published upload of the gallery. Gives what `readPublicPictures` then reads.
 */
export async function drawPictures(of: {
  season: string | null;
  photos: readonly string[];
}): Promise<PublicPicture[]> {
  await clearPictures();
  const { season, photos } = of;
  const store = directoryStore(HOME_PUBLIC_DIR);
  const rows: { season: string | null; drawing: Drawing }[] = [
    { season: null, drawing: { style: 'waves', photo: null, language: 'en', format: 'link' } },
    ...(season === null ? [] : drawingsOf(photos).map((drawing) => ({ season, drawing }))),
  ];
  return withHomeAdmin(async (client) => {
    if (season !== null) {
      for (const [index, asset] of photos.entries()) {
        await client.query(
          'insert into season_photo (season_id, asset_id, position) values ($1, $2, $3)',
          [season, asset, index + 1],
        );
      }
    }
    for (const { season: owner, drawing } of rows) {
      const bytes = await gradient(drawing, owner === null);
      const name = publicName(bytes, 'jpg');
      await store.put(name, bytes, 'image/jpeg');
      const { width, height } = PICTURE_FORMATS[drawing.format];
      await client.query(
        `insert into season_picture
           (season_id, style, photo_asset_id, language, format, name, width, height, bytes, recipe)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          owner,
          drawing.style,
          drawing.photo?.asset ?? null,
          drawing.language,
          drawing.format,
          name,
          width,
          height,
          bytes.length,
          recipe(),
        ],
      );
    }
    return readPublicPictures(client);
  });
}

/** Removes every row of the two tables, and the files the rows name. */
export async function clearPictures(): Promise<void> {
  const store = directoryStore(HOME_PUBLIC_DIR);
  const names = await withHomeAdmin(async (client) => {
    await client.query('delete from season_photo');
    const { rows } = await client.query<{ name: string }>(
      'delete from season_picture returning name',
    );
    return rows.map(({ name }) => name);
  });
  for (const name of new Set(names)) await store.delete(name);
}
