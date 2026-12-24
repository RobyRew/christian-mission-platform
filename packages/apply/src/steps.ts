/**
 * The parts of an application, in the order of its form (docs/slices/P1-12.md, decision 14). The one page posts
 * them whole (docs/slices/P1-19.md); the checks, the writes and the page of what was sent still go by part.
 */

/** Every step, in the order the form draws them; the database's check on `application.step` names the same. */
export const STEP_KEYS = [
  'about',
  'contact',
  'church',
  'help',
  'health',
  'guardian',
  'dependents',
  'season',
  'consents',
  'review',
] as const;

export type StepKey = (typeof STEP_KEYS)[number];

/** True when `value` is one of `STEP_KEYS`. */
export function isStepKey(value: unknown): value is StepKey {
  return typeof value === 'string' && (STEP_KEYS as readonly string[]).includes(value);
}

/**
 * The steps of one draft, in order. `guardian` is there only for a minor and `season` only when the
 * version the draft answers has questions; `dependents` is always there, since the yes/no of
 * `hasDependents` is asked on it, and `review` is last. `hasDependents` changes no step: it is taken so
 * that a caller passes what the draft holds, and the dependents themselves are on the step `dependents`.
 */
export function stepsFor(input: {
  minor: boolean;
  hasDependents: boolean | undefined;
  questions: number;
}): StepKey[] {
  return STEP_KEYS.filter((step) => {
    if (step === 'guardian') return input.minor;
    if (step === 'season') return input.questions > 0;
    return true;
  });
}
