/**
 * The steps of the application form, in order (docs/slices/P1-12.md, decision 14). Pure: the browser and
 * the server ask the same function which steps a draft has.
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

/** The step after `step` among `steps`, or `undefined` when `step` is last or not among them. */
export function nextStep(steps: readonly StepKey[], step: StepKey): StepKey | undefined {
  const index = steps.indexOf(step);
  return index < 0 ? undefined : steps[index + 1];
}

/** The step before `step` among `steps`, or `undefined` when `step` is first or not among them. */
export function previousStep(steps: readonly StepKey[], step: StepKey): StepKey | undefined {
  const index = steps.indexOf(step);
  return index <= 0 ? undefined : steps[index - 1];
}
