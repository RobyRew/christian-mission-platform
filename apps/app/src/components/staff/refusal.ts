/**
 * The status of a refused action that both staff editors give alike (docs/slices/P1-01.md, part 2, ruling
 * 26; docs/slices/P1-04.md, rulings 29 and 32): the page is drawn again, without a redirect, with that
 * status. A form the page does not read keeps the status `readForm` gave it (400, 413 or 415); a post that
 * names no action of the page is 400. Anything else that no editor's store names is logged by its name and code, never its
 * message, and answered 500 with the frame's sentence.
 */
import { createLogger } from '@platform/core/log';

import { failureFields } from '../../database.ts';
import { FormRefusal } from '../../staff.ts';

import { UnknownAction } from './form.ts';

/** A form the page did not read, with the status that says why. */
export interface FormStatus {
  kind: 'form';
  status: 400 | 413 | 415;
}

/** The refusal of a form the page did not read, or `undefined` for an error of another kind. */
export function formRefusalOf(error: unknown): FormStatus | undefined {
  if (error instanceof FormRefusal) return { kind: 'form', status: error.status };
  if (error instanceof UnknownAction) return { kind: 'form', status: 400 };
  return undefined;
}

/** A failure that is no refusal. */
export interface Failure {
  kind: 'failed';
  status: 500;
}

const log = createLogger({ service: 'app' });

/**
 * A failure that is no refusal, logged under `label` with its name and code, the id of the request and the
 * page it happened on, and answered 500.
 */
export function failure(
  error: unknown,
  label: string,
  where: { requestId: string; page: string },
): Failure {
  log.error(label, { ...failureFields(error), requestId: where.requestId, page: where.page });
  return { kind: 'failed', status: 500 };
}
