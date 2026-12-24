/**
 * The photographs a season's pictures may use (docs/slices/P1-21.md, "The staff's part"): `POST` alone, under
 * `seasons.manage` for the season of the address, `application/x-www-form-urlencoded` with `action=add` or
 * `action=remove` and `asset`. The answer is a redirect to the season's page with the part open and
 * `?done=pictures.<action>`, or `?error=pictures.<code>`: `asset` no photograph of the public site, `position` three
 * are chosen, `stale` other people took each position it tried, `failed` anything else. No such season is 404; one the
 * person does not manage never gets here, since the guard refuses it. A failure that is no refusal is logged by its
 * name and code under the route's pattern.
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { SeasonError } from '@platform/season/errors';
import { PHOTOS_MAX } from '@platform/season/pictures/formats';
import { addSeasonPhoto, removeSeasonPhoto } from '@platform/season/pictures/photos';

import { partPath } from '../../../../../components/season-pictures/paths.ts';
import type { PicturesRefusal } from '../../../../../components/season-pictures/words.ts';
import { bare } from '../../../../../components/showcase/pictures.ts';
import { failureFields } from '../../../../../database.ts';
import { asStaff, FormRefusal, readForm, seeOther } from '../../../../../staff.ts';
import { plainRefusal } from '../../../../../upload.ts';

export const prerender = false;

const ROUTE = '/admin/seasons/[season]/pictures';

const log = createLogger({ service: 'app' });

const ACTIONS = { add: addSeasonPhoto, remove: removeSeasonPhoto } as const;

function isAction(value: string | null): value is keyof typeof ACTIONS {
  return value !== null && Object.hasOwn(ACTIONS, value);
}

function codeOf(error: unknown): PicturesRefusal {
  if (error instanceof SeasonError) {
    if (error.code === 'stale') return 'stale';
    if (error.code === 'invalid') {
      return error.fields?.includes('position') === true ? 'position' : 'asset';
    }
  }
  return 'failed';
}

/**
 * Runs `work`, and again when another transaction took the position it had found free. A double press of one button is
 * two posts of the same person, and the later one could be told that another person had just chosen a photograph. The
 * transaction that won has ended by then, so the next try finds the photograph chosen, another position, or none.
 * Each `stale` is one position taken: after as many as there are, it is the answer.
 */
async function settled(work: () => Promise<void>): Promise<void> {
  for (let left = PHOTOS_MAX; left > 0; left -= 1) {
    try {
      await work();
      return;
    } catch (error) {
      if (!(error instanceof SeasonError) || error.code !== 'stale') throw error;
    }
  }
  await work();
}

export const POST = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The pictures route was reached without an actor');
  const season = normalId(context.params['season'] ?? '');
  if (season === undefined) return bare(404);
  let form: URLSearchParams;
  try {
    form = await readForm(context.request);
  } catch (error) {
    if (error instanceof FormRefusal) return plainRefusal(error.status);
    throw error;
  }
  const action = form.get('action');
  if (!isAction(action)) return plainRefusal(400);
  const asset = form.get('asset') ?? '';

  let outcome: Record<string, string> = { done: `pictures.${action}` };
  try {
    const { pool } = context.locals.services();
    await settled(() =>
      asStaff(pool, actor, 'seasons.manage', (client) => ACTIONS[action](client, season, asset)),
    );
  } catch (error) {
    if (error instanceof SeasonError && error.code === 'not_found') return bare(404);
    const code = codeOf(error);
    if (code === 'failed') {
      log.error('season photograph not changed', {
        route: ROUTE,
        requestId: context.locals.requestId,
        ...failureFields(error),
      });
    }
    outcome = { error: `pictures.${code}` };
  }
  const path = partPath(season, context.url, outcome);
  context.locals.seeOther = path;
  return seeOther(path);
}) satisfies APIRoute;
