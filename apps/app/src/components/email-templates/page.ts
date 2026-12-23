/**
 * The request of a page of the template editor (docs/slices/P1-14.md, decision 26; ruling 21 before part
 * 2c), the same at the organisation's level and at a season's: a list reads the level's keys; an editor's
 * post runs its action and leaves the redirect in `locals.seeOther`, and a refused post is drawn again with
 * its status, the values posted kept for `invalid`.
 *
 * Every reading and every action runs in one transaction under `seasons.manage` where the actor holds it
 * plainly (`asStaff`), which the route's guard checked for the level the address names.
 */
import type { TemplateKey } from '@platform/email/templates/catalogue';
import type { AstroGlobal } from 'astro';

import { templateSettings } from '../../mail.ts';
import { asStaff, readForm, type StaffRequest } from '../../staff.ts';
import { postedValues, type Values } from '../staff/form.ts';

import { type Outcome, performPost, TEMPLATE_FORM_MAX_BYTES } from './actions.ts';
import { type EditorPage, type ListPage, loadEditor, loadList } from './load.ts';
import { editableKey, editableKeys, keyAddress, type Level } from './paths.ts';
import { type Refusal, refusalOf } from './refusal.ts';

type Astro = Pick<AstroGlobal, 'locals' | 'request' | 'url' | 'response'>;

/** What a list draws: the level's keys, or the refusal that stood in the way. */
export interface ListResult {
  data: ListPage | undefined;
  refusal: Refusal | undefined;
}

/** Reads the list of `level`, and sets the answer's status of a refusal. */
export async function templateListPage(
  astro: Astro,
  staff: StaffRequest,
  level: Level,
  page: string,
): Promise<ListResult> {
  const where = { requestId: astro.locals.requestId, page };
  try {
    const { pool } = astro.locals.services();
    const data = await asStaff(pool, staff.actor, 'seasons.manage', (client) =>
      loadList(client, level, editableKeys(level)),
    );
    return { data, refusal: undefined };
  } catch (error) {
    const refusal = refusalOf(error, where);
    astro.response.status = refusal.status;
    return { data: undefined, refusal };
  }
}

/** What an editor draws, once its post, if any, has run. */
export type EditorResult =
  /** The post succeeded: the middleware answers 303 to `locals.seeOther`. */
  | { kind: 'redirect' }
  | {
      kind: 'draw';
      key: TemplateKey | undefined;
      /** Absent when the editor could not be read: drawn by the refusal alone. */
      data: EditorPage | undefined;
      refusal: Refusal | undefined;
      /** The values of a save refused as `invalid`, drawn in place of the stored words. */
      posted: Values | undefined;
      /** The question asked before a reset. */
      confirm: 'reset' | undefined;
      /**
       * The version the question's form carries: the one the reset was posted with, not the one read
       * afresh (hardening review H6, P1-14.1).
       */
      confirmExpected: string | undefined;
    };

/** Runs the request of the editor of the key `named` at `level`, and sets the answer's status. */
export async function templateEditorPage(
  astro: Astro,
  staff: StaffRequest,
  level: Level,
  named: string | undefined,
  page: string,
): Promise<EditorResult> {
  const where = { requestId: astro.locals.requestId, page };
  const key = editableKey(level, named);
  if (key === undefined) {
    astro.response.status = 404;
    const refusal: Refusal = { kind: 'not_found', status: 404 };
    return {
      kind: 'draw',
      key,
      data: undefined,
      refusal,
      posted: undefined,
      confirm: undefined,
      confirmExpected: undefined,
    };
  }
  const { pool } = astro.locals.services();
  let refusal: Refusal | undefined;
  let posted: Values | undefined;
  let confirm: 'reset' | undefined;
  let confirmExpected: string | undefined;
  const settings = templateSettings(astro.locals.settings);

  if (astro.request.method === 'POST') {
    let form: URLSearchParams | undefined;
    try {
      const read = await readForm(astro.request, TEMPLATE_FORM_MAX_BYTES);
      form = read;
      const outcome: Outcome = await asStaff(pool, staff.actor, 'seasons.manage', (client) =>
        performPost(client, {
          level,
          key,
          form: read,
          personId: staff.actor.person,
          allowedOrigins: settings.allowedOrigins,
        }),
      );
      if ('confirm' in outcome) {
        confirm = outcome.confirm;
        confirmExpected = outcome.expected;
      } else {
        astro.locals.seeOther = keyAddress(level, key, astro.url, { done: outcome.done });
        return { kind: 'redirect' };
      }
    } catch (error) {
      refusal = refusalOf(error, where);
      if (refusal.kind === 'invalid' && form !== undefined) posted = postedValues(form);
    }
  }

  let data: EditorPage | undefined;
  if (refusal?.kind !== 'failed') {
    try {
      data = await asStaff(pool, staff.actor, 'seasons.manage', (client) =>
        loadEditor(client, level, key, settings),
      );
    } catch (error) {
      refusal = refusalOf(error, where);
      posted = undefined;
    }
  }
  // The words were saved by someone else between the refused post and this reading: the values posted
  // belong to the words as they were, and drawing them with the newer version would write over that save.
  if (posted !== undefined && data !== undefined && (posted['expected'] ?? '') !== data.expected) {
    posted = undefined;
    refusal = { kind: 'stale', status: 409 };
  }
  // The same for the question before a reset: words saved between the comparison and this reading are
  // not the words the person chose to remove, so the reset is answered as stale and nothing is asked.
  if (confirm !== undefined && data !== undefined && confirmExpected !== data.expected) {
    confirm = undefined;
    confirmExpected = undefined;
    refusal = { kind: 'stale', status: 409 };
  }
  if (refusal !== undefined) astro.response.status = refusal.status;
  return { kind: 'draw', key, data, refusal, posted, confirm, confirmExpected };
}
