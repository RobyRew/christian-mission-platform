/**
 * The file of the ticked people of All people (docs/slices/P1-23.md, section 7), `POST` only, behind `exports.people` for
 * the organisation with a recent sign-in, which the guard asks for before anything is read or recorded. The exports of a
 * person are counted with those of the list of a season: ten in ten minutes, then 429 with `Retry-After`.
 *
 * The rows are read under `exports.people`, which records the export before it gives one; the file is written in memory and
 * answered as an attachment stored by no one. A form without a person or a format leads back to the sheet. The log line has
 * the format, the numbers of rows and columns and the request's id.
 */
import { createLogger } from '@platform/core/log';
import { translator } from '@platform/i18n';
import type { APIRoute } from 'astro';

import { EXPORT_BUCKET } from '../../../components/applications/actions.ts';
import { makeFile, readExportPost } from '../../../components/people/directory/export.ts';
import { firstRows } from '../../../components/people/directory/invite.ts';
import {
  askedOf,
  EVERYONE_PATH,
  everyoneAddress,
  EXPORT_FILE_PATH,
  itemOf,
  TICK,
} from '../../../components/people/directory/paths.ts';
import { FieldFaults } from '../../../components/staff/form.ts';
import { failureFields } from '../../../database.ts';
import { placeOf } from '../../../panel/nav.ts';
import { panelFrame } from '../../../panel/season.ts';
import { FormRefusal, readForm, seeOther, staffLocale } from '../../../staff.ts';
import { plainRefusal } from '../../../upload.ts';

export const prerender = false;

const log = createLogger({ service: 'app' });

/** An answer without a body that no one stores. */
function bare(status: number): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const POST = (async (context) => {
  const { locals, url } = context;
  const { actor } = locals.access;
  if (actor === undefined) throw new Error('The export was reached without an actor');
  const taken = EXPORT_BUCKET.take(actor.person);
  if (!taken.allowed) return plainRefusal(429, taken.retryAfterSeconds);
  const locale = staffLocale(context);
  let form = new URLSearchParams();
  try {
    form = await readForm(context.request);
    const post = readExportPost(form);
    const place = placeOf(EVERYONE_PATH, EVERYONE_PATH, {});
    const { seasons } = await panelFrame(locals, actor, place, url);
    const file = await makeFile(locals.services().pool, actor, {
      post,
      seasons,
      locale,
      t: translator(locale),
      now: new Date(),
    });
    log.info('people exported', {
      route: EXPORT_FILE_PATH,
      requestId: locals.requestId,
      format: post.format,
      rows: file.rows,
      columns: file.columns,
    });
    return new Response(file.bytes, {
      status: 200,
      headers: {
        'Content-Type': file.contentType,
        'Content-Disposition': `attachment; filename="${file.name}"`,
        'Content-Length': String(file.bytes.byteLength),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (error instanceof FormRefusal) return bare(error.status);
    if (error instanceof FieldFaults) {
      const path = everyoneAddress(url, askedOf(url), {
        export: '1',
        [TICK]: firstRows(form).map(itemOf),
      });
      locals.seeOther = path;
      return seeOther(path);
    }
    log.error('people export failed', {
      route: EXPORT_FILE_PATH,
      requestId: locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}) satisfies APIRoute;
