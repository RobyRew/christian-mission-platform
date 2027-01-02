/**
 * What a refused post about personal data says and answers with (docs/slices/P4-02.md; docs/slices/P1-22.md, repair 5):
 * the sentence of the rule that refused it, and its status. The page it was pressed on is drawn again with both. What no
 * rule refused is logged by its name and code and answered 500, without a sentence.
 */
import { isPortalError, isRequestUndone } from '@platform/apply/portal/errors';
import { isLifecycleError } from '@platform/db/lifecycle/errors';
import type { Translate } from '@platform/i18n';

import { REFUSAL_STATUS, REFUSAL_WORDS } from '../portal/words.ts';
import { failure, formRefusalOf } from '../staff/refusal.ts';
import { LIFECYCLE_REFUSALS, LIFECYCLE_STATUS, undoneText } from './words.ts';

export interface DataRefusal {
  status: 400 | 404 | 409 | 413 | 415 | 500;
  sentence: string | undefined;
}

export function dataRefusal(
  t: Translate,
  error: unknown,
  where: { requestId: string; page: string },
): DataRefusal {
  if (isLifecycleError(error)) {
    return { status: LIFECYCLE_STATUS[error.code], sentence: t(LIFECYCLE_REFUSALS[error.code]) };
  }
  if (isPortalError(error)) {
    return { status: REFUSAL_STATUS[error.code], sentence: t(REFUSAL_WORDS[error.code]) };
  }
  if (isRequestUndone(error)) return { status: 409, sentence: undoneText(t, error.work) };
  const form = formRefusalOf(error);
  if (form !== undefined) return { status: form.status, sentence: t('lifecycle.error.invalid') };
  return { status: failure(error, 'data page failed', where).status, sentence: undefined };
}
