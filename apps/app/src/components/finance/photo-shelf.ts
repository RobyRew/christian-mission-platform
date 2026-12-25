/**
 * The way of a receipt's photograph from the page it is taken on to the page of the new expense (docs/slices/P1-22.md,
 * 3.11): a shelf on the device for one photograph, in a store of its own beside the worker's (../../portal/worker.ts).
 * The Receipt button opens the camera on Today, and a chosen file does not survive the change of page by itself; the
 * page that is opened next takes it off the shelf and holds it in its own form. With a connection that is the page
 * that reads the receipt; without one it is the kept form of the expense, which the worker answers at the same address,
 * and the expense waits on the phone with its photograph.
 *
 * One photograph at a time, for the one address it was put there for, and for ten minutes. Whatever page looks first
 * empties the shelf, whether it is the one meant or not, so that a photograph of somebody's receipt is not left on a
 * device that others use.
 *
 * It is loaded by the script of PhotoPick.astro. A browser without the store, or without room, answers `false`, and
 * the form is posted as it is.
 */

/** The store of the shelf. The worker's stores have other names, and this one is empty but for a change of page. */
export const SHELF = 'portal-photo-1';
/** The one place on it. */
const PLACE = '/portal/photo';
/** How long a photograph may lie there, in milliseconds. */
export const SHELF_FOR = 10 * 60_000;

const TO = 'x-photo-for';
const NAME = 'x-photo-name';
const AT = 'x-photo-at';

/** Puts `file` on the shelf for the page at the path `to`, in the place of any other. */
export async function putPhoto(file: File, to: string, now = Date.now()): Promise<boolean> {
  try {
    const shelf = await caches.open(SHELF);
    await shelf.put(
      PLACE,
      new Response(file, {
        headers: {
          'content-type': file.type,
          [NAME]: encodeURIComponent(file.name),
          [TO]: to,
          [AT]: String(now),
        },
      }),
    );
    return true;
  } catch {
    return false;
  }
}

/** The photograph put on the shelf for the page at the path `here`, and the shelf emptied, whatever lay on it. */
export async function takePhoto(here: string, now = Date.now()): Promise<File | undefined> {
  try {
    if (!(await caches.has(SHELF))) return undefined;
    const kept = await (await caches.open(SHELF)).match(PLACE);
    const photo = await kept?.blob();
    await caches.delete(SHELF);
    if (kept === undefined || photo === undefined) return undefined;
    const age = now - Number(kept.headers.get(AT));
    if (kept.headers.get(TO) !== here || !(age >= 0 && age <= SHELF_FOR)) return undefined;
    return new File([photo], decodeURIComponent(kept.headers.get(NAME) ?? ''), {
      type: kept.headers.get('content-type') ?? photo.type,
    });
  } catch {
    return undefined;
  }
}
