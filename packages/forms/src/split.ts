// The split of an answer set by the data class of its questions (docs/slices/P1-11.md, decision 6). Where
// each part is stored is P1-12's: the C3 part goes to its kind's table through P0-10's helper.

import type { Definition } from './definition.ts';
import { FormError } from './errors.ts';
import type { Answer, Answers } from './validate.ts';

/**
 * Each answer under the class of its question, in the order of the questions. An answer under a key the
 * definition lacks throws a `FormError` with `invalid` and that key as the path, so nothing is dropped
 * unseen.
 */
export function splitByClass(
  definition: Definition,
  answers: Answers,
): { c2: Answers; c3: Answers } {
  const known = new Set(definition.questions.map((question) => question.key));
  const unknown = Object.keys(answers).filter((key) => !known.has(key));
  if (unknown.length > 0) throw new FormError('invalid', unknown);

  const c2: [string, Answer][] = [];
  const c3: [string, Answer][] = [];
  for (const question of definition.questions) {
    if (!Object.hasOwn(answers, question.key)) continue;
    const answer = answers[question.key];
    if (answer === undefined) continue;
    (question.class === 'C3' ? c3 : c2).push([question.key, answer]);
  }
  return { c2: Object.fromEntries(c2), c3: Object.fromEntries(c3) };
}
