/**
 * The posts of the testimonials and of the pictures (docs/slices/P2-09.md), each a form with `action`.
 * A write of rows alone runs in one transaction under the route's permission (`asStaff`); one that moves a
 * picture between the stores runs on one connection outside a transaction, with the context of that
 * permission (`staffContext`), since `@platform/media` opens its own. Each gives the word of the line
 * `?done=` shows after it. A post that names no action of its page is `UnknownAction` (400).
 *
 * A public copy that an act was to take back and could not is logged with the asset's id (`moving`): the result was
 * dropped here, and the act is done all the same.
 */
import type { Actor } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import type { MediaClient } from '@platform/media/assets';
import { sendOwn } from '@platform/showcase/own';
import { isShowcaseError, NotWithdrawnError } from '@platform/showcase/errors';
import { type GalleryChange, getGalleryItem, saveGalleryItem } from '@platform/showcase/gallery';
import {
  readConsent,
  readGallery,
  readOwn,
  readTestimonial,
  readVersion,
} from '@platform/showcase/input';
import {
  type ChangeResult,
  deleteGalleryItem,
  deleteTestimonial,
  publishGalleryItem,
  publishTestimonial,
  setOwnPhoto,
  setTestimonialPhoto,
  unpublishGalleryItem,
  unpublishTestimonial,
  withdrawOwn,
} from '@platform/showcase/pictures';
import {
  addTestimonial,
  recordConsent,
  saveTestimonial,
  setDecision,
  testimonialId,
} from '@platform/showcase/testimonials';
import type pg from 'pg';

import { asStaff, staffContext } from '../../staff.ts';
import { appStores } from '../../stores.ts';
import { onConnection } from '../../upload.ts';
import { UnknownAction } from '../staff/form.ts';

import { CONTENT, MODERATE, SUBMIT } from './load.ts';
import { namedIn, type NamedWords } from './named.ts';

const log = createLogger({ service: 'app' });

function reader(form: URLSearchParams): (field: string) => unknown {
  return (field) => form.get(field);
}

/**
 * Runs an act that moves a picture between the stores, on a connection outside a transaction. Copies it left public are
 * logged with their ids, beside the act and the row it was of (the season, for an author's own). A `NotWithdrawnError`
 * is logged the same and its cause thrown on, to be answered as that error.
 */
async function moving(
  pool: pg.Pool,
  { act, of }: { act: string; of: string },
  work: (client: MediaClient) => Promise<ChangeResult>,
): Promise<void> {
  try {
    const { notWithdrawn } = await onConnection(pool, work);
    if (notWithdrawn.length > 0) {
      log.warn('showcase pictures not withdrawn', { act, of, assets: notWithdrawn.join(',') });
    }
  } catch (error) {
    if (!(error instanceof NotWithdrawnError)) throw error;
    log.error('showcase pictures left public by a failed publication', {
      act,
      of,
      assets: error.notWithdrawn.join(','),
    });
    throw error.cause;
  }
}

/** The post of the new testimonial's page: adds it, with a consent when one is given, and gives its id. */
export async function performNewTestimonial(
  pool: pg.Pool,
  actor: Actor,
  form: URLSearchParams,
): Promise<{ done: string; id: string }> {
  if (form.get('action') !== 'testimonial.add') throw new UnknownAction();
  const values = readTestimonial(reader(form));
  // Nothing chosen is no consent yet; one of the two alone is a fault of the other, never a consent left out.
  const given = ['givenBy', 'means'].some((field) => (form.get(field) ?? '') !== '');
  const consent = given ? readConsent(reader(form)) : null;
  const id = await asStaff(pool, actor, MODERATE, (client) =>
    addTestimonial(client, values, consent),
  );
  return { done: 'testimonial.add', id };
}

/**
 * A post of a testimonial's page: save, record a consent, publish, take back, decline, look again, delete,
 * or remove the portrait, each against the version read.
 */
export async function performTestimonialAction(
  pool: pg.Pool,
  actor: Actor,
  id: string,
  form: URLSearchParams,
): Promise<string> {
  const action = form.get('action');
  const expected = readVersion(form.get('expected'));
  const outside = { stores: appStores(), context: staffContext(actor, MODERATE), id, expected };
  switch (action) {
    case 'testimonial.save': {
      const values = readTestimonial(reader(form));
      await asStaff(pool, actor, MODERATE, (client) =>
        saveTestimonial(client, { id: testimonialId(id), expected, values }),
      );
      return action;
    }
    case 'testimonial.consent': {
      const consent = readConsent(reader(form));
      await asStaff(pool, actor, MODERATE, (client) =>
        recordConsent(client, { id: testimonialId(id), expected, consent }),
      );
      return action;
    }
    case 'testimonial.decline':
    case 'testimonial.reopen':
      await asStaff(pool, actor, MODERATE, (client) =>
        setDecision(client, {
          id: testimonialId(id),
          expected,
          to: action === 'testimonial.decline' ? 'declined' : 'pending',
        }),
      );
      return action;
    case 'testimonial.publish':
      await moving(pool, { act: action, of: id }, (client) =>
        publishTestimonial({ ...outside, client }),
      );
      return action;
    case 'testimonial.unpublish':
      await moving(pool, { act: action, of: id }, (client) =>
        unpublishTestimonial({ ...outside, client }),
      );
      return action;
    case 'testimonial.delete':
      await onConnection(pool, (client) => deleteTestimonial({ ...outside, client }));
      return action;
    case 'photo.remove':
      await onConnection(pool, (client) =>
        setTestimonialPhoto({ ...outside, client, asset: null }),
      );
      return action;
    default:
      throw new UnknownAction();
  }
}

/** What the form of a picture holds: its words, its season and, where it was asked, the consent of who is seen on it. */
function readPicture(form: URLSearchParams): GalleryChange {
  return {
    ...readGallery(reader(form)),
    // A box that is not ticked posts nothing, so the form says that it drew one.
    consent: form.has('consentAsked') ? form.get('consent') === 'yes' : undefined,
  };
}

/**
 * What is asked before `gallery.publish`, and before a `gallery.save` of a picture that is on the site: the names that
 * stand in its words, as they were typed or, where the post carries none, as they are kept. Nothing where no visitor
 * would read them yet, nor for a picture that was changed since it was drawn: the act itself refuses that one.
 */
export async function namedInPicture(
  pool: pg.Pool,
  actor: Actor,
  id: string,
  form: URLSearchParams,
): Promise<NamedWords | undefined> {
  const action = form.get('action');
  if (action !== 'gallery.publish' && action !== 'gallery.save') return undefined;
  const expected = readVersion(form.get('expected'));
  const typed = action === 'gallery.save' || form.has('alt.en') ? readPicture(form) : undefined;
  return asStaff(pool, actor, CONTENT, async (client) => {
    const item = await getGalleryItem(client, id);
    const shown = item.publishedAt !== null;
    if (item.version !== expected || (action === 'gallery.save' && !shown)) return undefined;
    return namedIn(client, typed ?? item, shown ? item : undefined);
  });
}

/**
 * A post of a picture's page: save its words, publish, take off the site or delete it. What is typed in the form of
 * the picture is saved before it is published, so that the site shows what the person saw. The page asks first what
 * there is to ask (`namedInPicture`).
 */
export async function performPictureAction(
  pool: pg.Pool,
  actor: Actor,
  id: string,
  form: URLSearchParams,
): Promise<string> {
  const action = form.get('action');
  const expected = readVersion(form.get('expected'));
  const outside = { stores: appStores(), context: staffContext(actor, CONTENT), id, expected };
  const save = (): Promise<number> => {
    const values = readPicture(form);
    return asStaff(pool, actor, CONTENT, (client) =>
      saveGalleryItem(client, { id, expected, values }),
    );
  };
  switch (action) {
    case 'gallery.save':
      await save();
      return action;
    case 'gallery.publish': {
      const version = form.has('alt.en') ? await save() : expected;
      await moving(pool, { act: action, of: id }, (client) =>
        publishGalleryItem({ ...outside, client, expected: version }),
      );
      return action;
    }
    case 'gallery.unpublish':
      await moving(pool, { act: action, of: id }, (client) =>
        unpublishGalleryItem({ ...outside, client }),
      );
      return action;
    case 'gallery.delete':
      await onConnection(pool, (client) => deleteGalleryItem({ ...outside, client }));
      return action;
    default:
      throw new UnknownAction();
  }
}

/** The most pictures one post puts on the site: each is copied to the public store before the page answers. */
export const MOST_PUBLISHED = 30;

/** A picture ticked in the library, at the version it was drawn with: `<id>:<version>`. */
export interface Ticked {
  id: string;
  expected: number;
}

/** The pictures a post names, each once; one that is out of form is left out. */
export function tickedOf(form: URLSearchParams): Ticked[] {
  const found = new Map<string, number>();
  for (const each of form.getAll('item')) {
    const [, id, version] = /^([0-9a-f-]{36}):([1-9][0-9]{0,8})$/.exec(each) ?? [];
    if (id !== undefined && version !== undefined) found.set(id, Number(version));
  }
  return [...found].map(([id, expected]) => ({ id, expected }));
}

/**
 * Puts the ticked pictures on the site, one after the other, each with the consent that was just given for all of them.
 * One that is refused (its words are missing, it is still being prepared, somebody changed it) stays as it is and is
 * counted; a failure that is no refusal is thrown. One that was changed since is looked at again at the end: the same
 * button pressed twice, or a colleague, may have put it on the site, and it is not told as left out then.
 *
 * One whose words name a village, a team or a leader (`namedIn`) is left as it is and counted too: the question is about
 * who is seen on that picture, and its own page asks it.
 */
export async function publishPictures(
  pool: pg.Pool,
  actor: Actor,
  ticked: readonly Ticked[],
): Promise<{ published: number; refused: number }> {
  const outside = { stores: appStores(), context: staffContext(actor, CONTENT) };
  const onSite = (id: string): Promise<boolean> =>
    asStaff(pool, actor, CONTENT, (client) => getGalleryItem(client, id)).then(
      ({ publishedAt }) => publishedAt !== null,
      (error: unknown) => {
        if (!isShowcaseError(error, 'not_found')) throw error;
        return false;
      },
    );
  const changed: string[] = [];
  let refused = 0;
  for (const { id, expected } of ticked) {
    try {
      const version = await asStaff(pool, actor, CONTENT, async (client) => {
        const asks = await namedIn(client, await getGalleryItem(client, id));
        if (asks !== undefined) return undefined;
        return saveGalleryItem(client, { id, expected, values: { consent: true } });
      });
      if (version === undefined) {
        refused += 1;
        continue;
      }
      await moving(pool, { act: 'pictures.publish', of: id }, (client) =>
        publishGalleryItem({ ...outside, client, id, expected: version }),
      );
    } catch (error) {
      if (!isShowcaseError(error)) throw error;
      if (isShowcaseError(error, 'stale')) changed.push(id);
      else refused += 1;
    }
  }
  for (const id of changed) if (!(await onSite(id))) refused += 1;
  return { published: ticked.length - refused, refused };
}

/**
 * A post of a participant's page of a season: send or change their testimonial (`expected` empty for the
 * first send), withdraw it, or remove their portrait.
 */
export async function performOwn(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  form: URLSearchParams,
): Promise<string> {
  const action = form.get('action');
  const version = form.get('expected') ?? '';
  switch (action) {
    case 'own.send': {
      const values = readOwn(reader(form));
      const expected = version === '' ? null : readVersion(version);
      await asStaff(pool, actor, SUBMIT, (client) =>
        sendOwn(client, { person: actor.person, season, expected, values }),
      );
      return action;
    }
    case 'own.withdraw': {
      const expected = readVersion(version);
      await moving(pool, { act: action, of: season }, (client) =>
        withdrawOwn({
          client,
          stores: appStores(),
          context: staffContext(actor, SUBMIT),
          season,
          expected,
        }),
      );
      return action;
    }
    case 'photo.remove': {
      const expected = readVersion(version);
      await onConnection(pool, (client) =>
        setOwnPhoto({
          client,
          stores: appStores(),
          context: staffContext(actor, SUBMIT),
          season,
          expected,
          asset: null,
        }),
      );
      return action;
    }
    default:
      throw new UnknownAction();
  }
}
