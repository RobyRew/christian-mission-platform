/**
 * What a page of the builder does with its request (docs/slices/P1-11.md, part 2, rulings 31 to 36), shared by
 * the questions of a season's application and of its surveys (docs/slices/P3-07.md): a post runs its action
 * in one transaction of `permission` and answers a redirect, a question to confirm, or a refusal with the
 * values posted; then the page's questions are read in another. `season` gives, inside each transaction, the
 * season whose questions the address names, or null for none: a survey's is read through the survey's row,
 * whose row security says whether the reader reaches it.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { PermissionKey } from '@platform/core/access/catalogue';
import type { FormKind } from '@platform/forms/definition';
import { FormError } from '@platform/forms/errors';
import type pg from 'pg';

import { asStaff, readForm } from '../../staff.ts';
import { postedValues, type Values } from '../staff/form.ts';
import { withQuery } from '../staff/paths.ts';

import { expectedOf, type Outcome, performPost } from './actions.ts';
import { QUESTION_FORM_MAX_BYTES } from './form.ts';
import { loadQuestions, type QuestionsPage } from './load.ts';
import { ADD_ID, QUESTION_PARAMETER } from './paths.ts';
import { type Refusal, refusalOf } from './refusal.ts';

/** The form refused as `invalid`: its question (or `add`), its values and the draft it was drawn from. */
export interface Posted {
  question: string;
  values: Values;
  expected: string;
}

export interface QuestionsRequest {
  refusal: Refusal | undefined;
  posted: Posted | undefined;
  /** The question asked before a discard or a publication. */
  confirm: 'discard' | 'publish' | undefined;
  page: QuestionsPage | null;
  /** Where an action done sends the browser. */
  seeOther: string | undefined;
  /** The answer's status when it is not 200. */
  status: number | undefined;
}

export async function questionsRequest(options: {
  request: Request;
  url: URL;
  pool: pg.Pool;
  actor: Actor;
  permission: PermissionKey;
  kind: FormKind;
  /** The address of the page, where each of its forms posts. */
  base: string;
  where: { requestId: string; page: string };
  season: (client: pg.PoolClient) => Promise<string | null>;
}): Promise<QuestionsRequest> {
  const { request, url, pool, actor, permission, kind, base, where } = options;
  let refusal: Refusal | undefined;
  let posted: Posted | undefined;
  let confirm: 'discard' | 'publish' | undefined;
  let seeOther: string | undefined;

  if (request.method === 'POST') {
    let form: URLSearchParams | undefined;
    try {
      const read = await readForm(request, QUESTION_FORM_MAX_BYTES);
      form = read;
      const outcome: Outcome = await asStaff(pool, actor, permission, async (client) => {
        const season = await options.season(client);
        if (season === null) throw new FormError('not-found');
        return performPost(client, { season, form: read, personId: actor.person, kind });
      });
      if ('confirm' in outcome) {
        confirm = outcome.confirm;
      } else {
        // A question just added comes back open, since what it asks beside its words is set next; so does one
        // whose option was moved or taken out, where the next one may be.
        const stays = outcome.done === 'add' || (read.has('arrange') && outcome.done === 'update');
        const back = withQuery(base, url, {
          done: outcome.done,
          ...(stays && outcome.question !== undefined
            ? { [QUESTION_PARAMETER]: outcome.question }
            : {}),
        });
        seeOther = outcome.question === undefined ? back : `${back}#${outcome.question}`;
      }
    } catch (error) {
      refusal = refusalOf(error, where);
      const action = form?.get('action');
      if (refusal.kind === 'invalid' && form !== undefined) {
        if (action === 'add' || action === 'update') {
          posted = {
            question: action === 'add' ? ADD_ID : (form.get('key') ?? ''),
            values: postedValues(form),
            expected: form.get('expected') ?? '',
          };
        }
      }
    }
  }

  let page: QuestionsPage | null = null;
  if (seeOther === undefined && refusal?.kind !== 'failed') {
    try {
      page = await asStaff(pool, actor, permission, async (client) => {
        const season = await options.season(client);
        return season === null ? null : loadQuestions(client, season, kind);
      });
    } catch (error) {
      refusal = refusalOf(error, where);
    }
  }

  const draft = page === null || page.archived ? null : page.draft;
  const expected = draft === null ? '' : expectedOf(draft);
  // The draft was saved by someone else between the refused post and this reading: the values posted belong
  // to the draft as it was, and drawing them with the newer `expected` would write over that save.
  if (posted !== undefined && posted.expected !== expected) {
    posted = undefined;
    refusal = { kind: 'stale', status: 409 };
  }
  let status: number | undefined = refusal?.status;
  if (seeOther === undefined && page === null && refusal?.kind !== 'failed') {
    status = refusal?.kind === 'not_allowed' ? 403 : 404;
  }
  return { refusal, posted, confirm, page, seeOther, status };
}
