/**
 * The save of a part while somebody types (docs/slices/P1-22.md, 3.8): `POST` only, under `content.manage` for the
 * organisation. It takes the form of the part as the page posts it (`action=save`, src/components/page-editor/
 * actions.ts) and answers in JSON, for the script of the editor alone (src/components/page-editor/typing.ts). Without that
 * script the same form is posted to the editor itself.
 *
 * - 200 `saved`: the version and the mark the next save names, the hour, the texts that are missing now, and how many
 *   items the part has, which tells the script whether its fields still show as many.
 * - 409 `clash`: somebody else changed the part. Nothing was written; the script then posts the form to the editor, which
 *   draws both.
 * - 409 `waits`: the page waits for its publishing hour, which a save takes away. Nobody is asked that by a pause in
 *   their typing, so nothing was written.
 * - 422 `invalid`: the fields at fault, by the id of their control, each with its sentence.
 * - 409 `no_draft`: the draft was published or thrown away meanwhile. The script posts the form to the editor, which
 *   draws the words with what happened over them.
 * - 404 `gone`: somebody took the part out of the page. 401 and 403 are the guard's, for a session that ended and a right
 *   that was taken away. 400, 409 `gone`, 413, 415 and 500 are the rest. Nothing was written, the words stay where they
 *   are typed, and the script says which of these it was.
 */
import type { APIRoute } from 'astro';
import { type BlockType, missingTranslations } from '@platform/content/blocks';
import { currentRevision, getDraft, isPageKey } from '@platform/content/store';
import { translator } from '@platform/i18n';

import {
  PAGE_FORM_MAX_BYTES,
  parseAction,
  performAction,
} from '../../../../components/page-editor/actions.ts';
import { baseOf } from '../../../../components/page-editor/base.ts';
import { controlId } from '../../../../components/page-editor/fields.ts';
import { itemsIn } from '../../../../components/page-editor/form.ts';
import { refusalOf } from '../../../../components/page-editor/refusal.ts';
import { loadSchedule } from '../../../../components/page-editor/schedule.ts';
import { faultField, missingCounts } from '../../../../components/page-editor/words.ts';
import { UnknownAction } from '../../../../components/staff/form.ts';
import { faultText, savedText } from '../../../../components/staff/words.ts';
import { asStaff, readForm, staffLocale } from '../../../../staff.ts';

export const prerender = false;

/** The answer of a page that waits for its hour. */
const WAITS = Symbol('waits');

const answer = (status: number, body: Readonly<Record<string, unknown>>): Response =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export const POST = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('A part was saved without an actor');
  const locale = staffLocale(context);
  const t = translator(locale);
  const key = context.params['key'];
  if (!isPageKey(key)) return answer(404, { gone: true });
  /** The kind of the part, by which a field at fault is found. */
  let type: BlockType | undefined;
  try {
    const form = await readForm(context.request, PAGE_FORM_MAX_BYTES);
    const action = parseAction(form);
    if (action.action !== 'save') throw new UnknownAction();
    const { pool } = context.locals.services();
    const outcome = await asStaff(pool, actor, 'content.manage', async (client) => {
      if ((await loadSchedule(client, key))?.holds === true) return WAITS;
      const page = (await getDraft(client, key)) ?? (await currentRevision(client, key));
      type = page?.blocks.find((block) => block.key === action.block)?.type;
      return performAction(client, { key, action, personId: actor.person });
    });
    if (outcome === WAITS) return answer(409, { waits: true });
    const saved = 'saved' in outcome ? outcome.saved : undefined;
    const block = saved?.blocks.find((each) => each.key === action.block);
    if (saved === undefined || block === undefined) return answer(500, {});
    return answer(200, {
      saved: {
        expected: saved.version,
        base: baseOf(block),
        at: saved.updatedAt.toISOString(),
        time: savedText(locale, saved.updatedAt),
        missing: missingCounts(missingTranslations([block])),
        page: missingCounts(missingTranslations(saved.blocks)),
        items: itemsIn(block),
      },
    });
  } catch (error) {
    const refusal = refusalOf(error, { requestId: context.locals.requestId, page: 'content.save' });
    switch (refusal.kind) {
      case 'clash':
        return answer(409, { clash: true });
      case 'no_draft':
        return answer(409, { no_draft: true });
      case 'invalid':
        return answer(422, {
          invalid: refusal.faults.map((fault) => {
            const at = type === undefined ? undefined : faultField(t, type, fault.field);
            return {
              id: at === undefined ? '' : controlId(fault.block, at.control),
              field: at?.words ?? '',
              text: faultText(t, 'content', fault.code),
            };
          }),
        });
      default:
        return answer(refusal.status, { gone: refusal.kind !== 'failed' });
    }
  }
}) satisfies APIRoute;
