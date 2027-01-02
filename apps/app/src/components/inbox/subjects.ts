/**
 * What the section Contact form of Settings (Subjects.astro) and the address that takes its posts share
 * (docs/slices/P1-23.md, section 5): the parameters that name what was just changed, and the sentence of a refusal that
 * no field says.
 */
import type { Translate } from '@platform/i18n';

import { beyondFields } from '../lists/posts.ts';
import type { Refusal } from './refusal.ts';
import { conflictText } from './words.ts';

/** The form of a new subject, among those a refused post may have come from; no key begins so. */
export const NEW_SUBJECT = '_new';

/** The parameter that names the subject that was just changed, by its key. */
export const SUBJECT_PARAMETER = 'subject';
/** Its row stands open again: it was moved, and is likely moved once more. */
export const OPEN_PARAMETER = 'open';

/** The fields of a subject's form that say what is wrong with them. */
const SUBJECT_FIELDS = ['label.en', 'label.ro', 'label.es', 'addressee'];

/** Why a post was refused, where no field of its form says it; `drawn` when that form stands in the list. */
export function subjectRefusal(t: Translate, refusal: Refusal, drawn: boolean): string | undefined {
  switch (refusal.kind) {
    case 'invalid':
      return !drawn ||
        refusal.faults.size === 0 ||
        beyondFields(refusal.faults.keys(), SUBJECT_FIELDS)
        ? t('inbox.refused.routeStale')
        : undefined;
    case 'conflict':
      return conflictText(t, refusal.reason);
    case 'not_found':
      return t('inbox.refused.routeNotFound');
    case 'not_allowed':
      return t('inbox.refused.notAllowed');
    case 'form':
      return t('season.refused.form');
    case 'failed':
      return t('error.server.text');
  }
}
