/**
 * What the forms of the page editor do (docs/slices/P1-04.md, part 2, rulings 31, 32, 36 and 45 to 49), for the address
 * they post to, `/admin/pages/<key>`. After an act the browser is sent to the editor in Website, to the part, the
 * language and the season it was in; a refused one is drawn again where it was posted, with its status and with what was
 * typed (./EditorScreen.astro).
 *
 * `publish`, `discard`, `remove`, and `restore` over a draft ask first: their first post is answered with the question.
 * Publishing and giving an hour run outside a transaction (./publish.ts, ./schedule.ts).
 */
import { type Block, type PageKey } from '@platform/content/blocks';
import type { AstroGlobal } from 'astro';

import { asStaff, readForm, staffRequest } from '../../staff.ts';
import { postedValues } from '../staff/form.ts';

import { PAGE_FORM_MAX_BYTES, type ParsedAction, parseAction, performAction } from './actions.ts';
import type { Values } from './form.ts';
import { publishDraft } from './publish.ts';
import { type Refusal, refusalOf } from './refusal.ts';
import { scheduleDraft } from './schedule.ts';
import { editorHref, viewOf } from './view.ts';
import { refuseVillages } from './village.ts';
import { leftParameter } from './words.ts';

/** A question the editor asks before it acts. */
export type Asked =
  | { action: 'publish'; at?: { value: string; fault: string } | undefined }
  | { action: 'discard' }
  | { action: 'remove'; block: string }
  | { action: 'restore'; number: number };

/** What a post left to draw. */
export interface Answer {
  refusal?: Refusal;
  /** The part whose save was refused, with what was typed; `theirs` is what somebody else saved there meanwhile. */
  posted?: { block: string; values: Values; theirs?: Block | undefined };
  /** The form "Add a part" whose kind was refused. */
  addFault?: { after: string; code: string };
  asked?: Asked;
}

/** Runs the post of the editor of `key`. It sets `seeOther` after an act, and answers what to draw after a refusal. */
export async function answerPost(astro: AstroGlobal, key: PageKey): Promise<Answer> {
  const { actor } = staffRequest(astro);
  const { locals, request, url } = astro;
  const view = viewOf(url);
  const back = (part: string | undefined, more: Readonly<Record<string, string>>): string =>
    editorHref(key, url, { part, text: view.text, season: view.season, state: view.state }, more);
  let parsed: ParsedAction | undefined;
  let form: URLSearchParams | undefined;
  try {
    form = await readForm(request, PAGE_FORM_MAX_BYTES);
    parsed = parseAction(form);
    const { pool } = locals.services();
    if (parsed.action === 'publish') {
      if (!parsed.confirmed) return { asked: { action: 'publish' } };
      await refuseVillages(pool, actor, { key, expected: parsed.expected });
      await publishDraft(pool, {
        key,
        expected: parsed.expected,
        personId: actor.person,
        requestId: locals.requestId,
      });
      locals.seeOther = back(undefined, { done: 'publish' });
      return {};
    }
    if (parsed.action === 'schedule') {
      await refuseVillages(pool, actor, { key, expected: parsed.expected });
      await scheduleDraft(pool, actor, { key, expected: parsed.expected, at: parsed.at });
      locals.seeOther = back(undefined, { done: 'schedule' });
      return {};
    }
    const action = parsed;
    const outcome = await asStaff(pool, actor, 'content.manage', (client) =>
      performAction(client, { key, action, personId: actor.person }),
    );
    if ('confirm' in outcome) {
      return {
        asked:
          outcome.confirm === 'restore'
            ? { action: 'restore', number: outcome.number }
            : outcome.confirm === 'remove'
              ? { action: 'remove', block: outcome.block }
              : { action: 'discard' },
      };
    }
    const left = leftParameter(outcome.notCarried);
    // A part that was moved is not opened by it: whoever puts the parts in order stays with their list.
    const opens = ['save', 'add'].includes(outcome.done) ? outcome.block : undefined;
    const address = back(opens, {
      done: outcome.done,
      ...(left === undefined ? {} : { left }),
    });
    locals.seeOther = outcome.at === undefined ? address : `${address}#${outcome.at}`;
    return {};
  } catch (error) {
    const refusal = refusalOf(error, { requestId: locals.requestId, page: 'content.page' });
    const answer: Answer = { refusal };
    // What was typed is drawn again whatever the save was refused for.
    if (parsed?.action === 'save') {
      answer.posted = {
        block: parsed.block,
        values: postedValues(parsed.form),
        ...(refusal.kind === 'clash' ? { theirs: refusal.theirs } : {}),
      };
    }
    if (refusal.kind === 'invalid') {
      const at = refusal.faults.find((each) => each.block === '' && each.field === 'at');
      if (at !== undefined && ['schedule', 'publish'].includes(form?.get('action') ?? '')) {
        const value = form?.get('at') ?? '';
        answer.asked = { action: 'publish', at: { value, fault: at.code } };
      }
      const type = refusal.faults.find((each) => each.block === '' && each.field === 'type');
      if (type !== undefined && form?.get('action') === 'add') {
        answer.addFault = { after: form.get('after') ?? '', code: type.code };
      }
    }
    return answer;
  }
}
