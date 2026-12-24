/**
 * What `web` and `app` read of the drawn pictures (docs/slices/P1-21.md, "What the three share"), through the view
 * `season_picture_public` of 0084_season_pictures.sql alone: the pictures of the featured season whose photograph
 * may be used at this moment, and the organisation's card. No module that draws is imported here.
 */
import type { Queryable } from '@platform/db/context';
import type { Locale } from '@platform/i18n';

import { PICTURE_NAME, type PictureFormat, type PictureStyle, type StyleKey } from './formats.ts';

export interface PublicPicture {
  /** The season's id; null is the organisation's card. */
  season: string | null;
  style: StyleKey;
  /** The photograph's asset, for its swatch. */
  photo: string | null;
  language: Locale;
  format: PictureFormat;
  name: string;
  width: number;
  height: number;
}

interface PictureRow {
  season_id: string | null;
  style: PictureStyle;
  photo_asset_id: string | null;
  photo: 1 | 2 | 3 | null;
  language: Locale;
  format: PictureFormat;
  name: string;
  width: number;
  height: number;
}

function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

/** The key of the row's style; null for a photograph without a position, which the view gives of none. */
function styleOf(row: PictureRow): StyleKey | null {
  if (row.style !== 'photo') return row.style;
  return row.photo === null ? null : `photo-${row.photo}`;
}

/**
 * All there are: photographs by position, then waves, plain, night. The link pictures come after the others, the
 * newest first: two of a language stand together from the drawing of a new one to the end of that round.
 */
export async function readPublicPictures(client: Queryable): Promise<PublicPicture[]> {
  const result = await client.query(
    `select k.season_id, k.style, k.photo_asset_id, k.photo, k.language, k.format, k.name, k.width, k.height
       from season_picture_public k
      order by k.season_id nulls last,
               k.format = 'link',
               case when k.format = 'link' then k.drawn_at end desc,
               array_position(array['photo', 'waves', 'plain', 'night'], k.style),
               k.photo,
               array_position(array['story', 'post', 'square'], k.format),
               array_position(array['en', 'ro', 'es'], k.language)`,
  );
  return rowsOf<PictureRow>(result).flatMap((row): PublicPicture[] => {
    const style = styleOf(row);
    if (style === null) return [];
    return [
      {
        season: row.season_id,
        style,
        photo: row.photo_asset_id,
        language: row.language,
        format: row.format,
        name: row.name,
        width: row.width,
        height: row.height,
      },
    ];
  });
}

/** Whether `name` is a picture a visitor may see at this moment. */
export async function isPublicPicture(client: Queryable, name: string): Promise<boolean> {
  if (!PICTURE_NAME.test(name)) return false;
  const result = await client.query(
    'select 1 as found from season_picture_public where name = $1 limit 1',
    [name],
  );
  return rowsOf(result).length > 0;
}

/** The link picture of `season` in `language`, else the organisation's card, else null. */
export function linkPicture(
  pictures: readonly PublicPicture[],
  of: { season: string | null; language: Locale },
): PublicPicture | null {
  const links = pictures.filter((picture) => picture.format === 'link');
  const own =
    of.season === null
      ? undefined
      : links.find((picture) => picture.season === of.season && picture.language === of.language);
  return own ?? links.find((picture) => picture.season === null) ?? null;
}
