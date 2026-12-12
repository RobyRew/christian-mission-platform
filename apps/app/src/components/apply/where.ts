/**
 * Which view of `/apply/[season]` an address opens (docs/slices/P1-12.md, decision 30 and ruling 42). Pure:
 * it is asked of the application's status, its steps and the furthest step saved.
 */
import type { ApplicationStatus } from '@platform/apply/application';
import { isStepKey, STEP_KEYS, type StepKey } from '@platform/apply/steps';

import type { ApplySeason } from './season.ts';

/**
 * The furthest step a person has reached: the one after the furthest saved, since a save leads there. The
 * place is found in the order of every step, as the step saved may have left the form since (`guardian`
 * after a birth date was corrected).
 */
export function furthestReached(steps: readonly StepKey[], saved: StepKey | null): StepKey {
  const place = saved === null ? -1 : STEP_KEYS.indexOf(saved);
  return steps.find((step) => STEP_KEYS.indexOf(step) > place) ?? 'review';
}

/** Whether `step` is one of the steps reached, which are the ones an address opens. */
export function isReached(
  steps: readonly StepKey[],
  saved: StepKey | null,
  step: StepKey,
): boolean {
  const index = steps.indexOf(step);
  return index >= 0 && index <= steps.indexOf(furthestReached(steps, saved));
}

/** What an application is drawn as. */
export type Place = { view: 'step'; step: StepKey } | { view: 'review' } | { view: 'status' };

/**
 * The view of an application for the step `asked` by the address. A draft opens the step asked when it has
 * been reached, otherwise the furthest reached. A sent application is its status page, and opens a step only
 * while its answers can be changed.
 */
export function placeOf(
  application: {
    status: ApplicationStatus;
    steps: readonly StepKey[];
    saved: StepKey | null;
  },
  asked: string | null | undefined,
): Place {
  const { status, steps, saved } = application;
  if (status !== 'draft') {
    const editable =
      status === 'submitted' && isStepKey(asked) && asked !== 'review' && steps.includes(asked);
    return editable ? { view: 'step', step: asked } : { view: 'status' };
  }
  const step =
    isStepKey(asked) && isReached(steps, saved, asked) ? asked : furthestReached(steps, saved);
  return step === 'review' ? { view: 'review' } : { view: 'step', step };
}

/** Today in `timeZone`, as `YYYY-MM-DD`. */
function dayIn(timeZone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((each) => each.type === type)?.value ?? '';
  return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
}

/**
 * Why a season takes no applications (ruling 42): not open yet, with the day it opens when one is set and
 * still to come, or closed. Days are compared in the season's own zone, as the database compares them.
 */
export function whyNot(
  season: Pick<ApplySeason, 'state' | 'timeZone' | 'registrationOpensOn' | 'registrationClosesOn'>,
  now: Date,
): { why: 'early'; opensOn: string | undefined } | { why: 'closed' } {
  const today = dayIn(season.timeZone, now);
  const { registrationOpensOn: opens, registrationClosesOn: closes } = season;
  if (season.state !== 'announced' && season.state !== 'registration_open') {
    return { why: 'closed' };
  }
  if (opens !== null && opens > today) return { why: 'early', opensOn: opens };
  if (closes !== null && closes < today) return { why: 'closed' };
  return { why: 'early', opensOn: undefined };
}
