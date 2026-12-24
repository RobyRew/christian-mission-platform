/**
 * What the public site reads of the drawn pictures (docs/slices/P1-21.md, "What the three share"), through
 * `@platform/season/pictures/public` on the pool of `database.ts`: all of them for the head of a page and for the
 * Share popup, once per request, and whether one name may be shown, for `/files/<name>.jpg`.
 *
 * A reading of the list that fails is logged by its name and code and gives no picture: a preview without its
 * picture is a smaller loss than a page that does not answer. The question about one name throws instead, for
 * its route to answer 503: a refusal there would say that the picture is gone.
 */
import { type PublicImage, readPublicImages } from '@platform/content/public';
import {
  isPublicPicture,
  type PublicPicture,
  readPublicPictures,
} from '@platform/season/pictures/public';

import { failureFields, type WebDatabase, webDatabase } from './database.ts';

/** The pictures a visitor may see at this moment, or none when they cannot be read. */
export async function readPictures(
  database: WebDatabase = webDatabase(),
): Promise<PublicPicture[]> {
  if (database.pool === undefined) return [];
  try {
    return await readPublicPictures(database.pool());
  } catch (error) {
    database.log.error('pictures read failed', failureFields(error));
    return [];
  }
}

/**
 * The pictures of this request: read at the first call, and the same promise at every later one, so that the
 * head and the popup of a page read them once.
 */
export function picturesFor(
  locals: Pick<App.Locals, 'pictures'>,
  read: () => Promise<PublicPicture[]> = readPictures,
): Promise<PublicPicture[]> {
  locals.pictures ??= read();
  return locals.pictures;
}

/**
 * Whether the drawn picture `name` may be shown at this moment; false without a database. A database that does
 * not answer is logged by its code, and the failure is the caller's to answer.
 */
export async function isShownPicture(
  name: string,
  database: WebDatabase = webDatabase(),
): Promise<boolean> {
  if (database.pool === undefined) return false;
  try {
    return await isPublicPicture(database.pool(), name);
  } catch (error) {
    database.log.error('picture check failed', failureFields(error));
    throw error;
  }
}

/**
 * The published images of the photographs `assets`, for the swatches of the Share popup; none when they cannot be
 * read, which is logged: a swatch without its photograph still says which it is.
 */
export async function swatchImages(
  assets: readonly string[],
  database: WebDatabase = webDatabase(),
): Promise<Map<string, PublicImage>> {
  if (database.pool === undefined || assets.length === 0) return new Map();
  try {
    return await readPublicImages(database.pool(), assets);
  } catch (error) {
    database.log.error('swatches read failed', failureFields(error));
    return new Map();
  }
}
