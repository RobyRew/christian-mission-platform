/**
 * Which questions a survey that is not sent yet would ask (docs/slices/P3-07.md, choice 2; docs/slices/P1-22.md, 3.7).
 * They are the season's, one set for all its surveys, and a change to them is kept as a draft beside the version that is
 * published. The page of a survey shows the draft, and sending the survey publishes it.
 */
import type { Definition } from '@platform/forms/definition';

import { expectedOf } from '../form-builder/actions.ts';
import type { QuestionsPage } from '../form-builder/load.ts';

/** The questions a draft would ask now, and the word that names them in the question before it is sent. */
export interface Asking {
  definition: Definition;
  /** They are a draft that differs from the published version: sending publishes it. */
  drafted: boolean;
  names: string;
}

/** The season's draft of its questions when it changes them, else the version published; nothing before there is one. */
export function askingOf(
  page: Pick<QuestionsPage, 'draft' | 'current' | 'changed'>,
): Asking | null {
  const { draft, current, changed } = page;
  if (draft !== null && changed) {
    return {
      definition: draft.definition,
      drafted: true,
      names: `${draft.id}:${expectedOf(draft)}`,
    };
  }
  return current === null
    ? null
    : { definition: current.definition, drafted: false, names: current.id };
}
