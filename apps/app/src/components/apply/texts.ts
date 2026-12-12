/**
 * The texts of the consents as the step of the consents holds them (docs/slices/P1-12.md, decision 18 and
 * rulings 59, 66 and 67). Pure. A consent is given to a text: the form carries the references of the ones it
 * was drawn with, and an answer, saved or typed, is drawn only beside the text it was given to.
 */
import type { ConsentRefs } from '@platform/apply/application';
import { APPLICANT_CONSENTS, type ApplicantConsent, TEXT_REF } from '@platform/apply/consents';

import { type Values, valueOf } from './posted.ts';

/** The reference of a page without a published revision: none, written so that its place is kept. */
const UNPUBLISHED = '-';

/** The references as one hidden field holds them, in the order of the consents. */
export function textsField(texts: ConsentRefs): string {
  return APPLICANT_CONSENTS.map((kind) => texts[kind] ?? UNPUBLISHED).join(' ');
}

/** The references a post carries, or `undefined` for a field that is missing or out of form. */
export function readTexts(field: string | undefined): ConsentRefs | undefined {
  const parts = field?.split(' ') ?? [];
  if (parts.length !== APPLICANT_CONSENTS.length) return undefined;
  const texts: ConsentRefs = {};
  for (const [index, kind] of APPLICANT_CONSENTS.entries()) {
    const part = parts[index] ?? '';
    if (part === UNPUBLISHED) continue;
    if (!TEXT_REF.test(part)) return undefined;
    texts[kind] = part;
  }
  return texts;
}

/**
 * The answers `values` as they are drawn beside `texts`: one given under another reference, or under none, is
 * left out, so that its box is empty and is answered again. `renewed` names those, for the sentence that says
 * why.
 */
export function underTexts(
  values: Values,
  given: ConsentRefs,
  texts: ConsentRefs,
): { values: Values; renewed: ReadonlySet<ApplicantConsent> } {
  const renewed = new Set<ApplicantConsent>();
  const kept = new Map(values);
  for (const kind of APPLICANT_CONSENTS) {
    const ref = texts[kind];
    if (valueOf(values, `consents.${kind}`) === '' || (ref !== undefined && given[kind] === ref)) {
      continue;
    }
    renewed.add(kind);
    kept.delete(`consents.${kind}`);
  }
  return { values: kept, renewed };
}
