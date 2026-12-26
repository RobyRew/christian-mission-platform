/**
 * My trip as steps (docs/slices/P1-22.md, 3.10 and 3.12): which season a person's trip is, how far they are in it, and
 * the steps of its dated line. Pure: the season is read by ./load.ts, the words are ./words.ts, the drawing is
 * the kit's `DatedLine`.
 *
 * Somebody who goes (accepted, or in a team of the season) has the course of the season: accepted, getting ready, the
 * training day, the mission, and what follows it. Somebody who waits has the course of their answer. An application
 * that was not sent, was declined or was withdrawn has no line: a sentence says where it stands.
 */
import type { NextStep } from '@platform/apply/portal/dashboard';
import type { StepState } from '@platform/ui/dated-line';

/** What the steps need of a season of the person's. */
export interface TripCourse {
  /** The season's state (`season.state`). */
  state: string;
  /** Days `YYYY-MM-DD` in the season's zone, or null without one. */
  trainingDay: string | null;
  startsOn: string | null;
  endsOn: string | null;
  evaluationDay: string | null;
  /** The day the person was accepted, where the application remembers it. */
  acceptedOn?: string | null;
  /** The person's application to it, or null for somebody of a team who sent none. */
  application: { next: NextStep; sentOn: string | null } | null;
}

/** A day the season promises, for as long as it is ahead: one gone by is no promise any more. */
export function ahead(day: string | null, today: string): string | null {
  return day === null || day < today ? null : day;
}

/** Where the person stands: they go, they wait for an answer, or there is nothing to wait for. */
export type TripView = 'going' | 'waiting' | 'still';

const WAITING: ReadonlySet<NextStep> = new Set(['sent', 'waitlisted']);

export function viewOf(course: TripCourse): TripView {
  const { application } = course;
  if (application === null || application.next === 'accepted') return 'going';
  return WAITING.has(application.next) ? 'waiting' : 'still';
}

/** Whether the season is over: it says thank you, or is archived. */
export function isOver(course: Pick<TripCourse, 'state'>): boolean {
  return course.state === 'thanks' || course.state === 'archived';
}

export type TripStepName =
  'accepted' | 'sent' | 'answer' | 'ready' | 'training' | 'mission' | 'after';

export interface TripStep {
  step: TripStepName;
  state: StepState;
  /** The step's day, and for the mission its last one. */
  day?: string;
  until?: string;
  /** Today lies after this step: the sun stands there. */
  today?: true;
}

/** A step with a day, when the season has one. */
function dated(step: TripStepName, state: StepState, day: string | null, until?: string | null) {
  return {
    step,
    state,
    ...(day === null ? {} : { day }),
    ...(until === null || until === undefined || until === day ? {} : { until }),
  } satisfies TripStep;
}

/** The steps of somebody who goes, on the day `today` of the season's zone. */
function going(course: TripCourse, today: string): TripStep[] {
  const { trainingDay, startsOn, endsOn, evaluationDay } = course;
  const over = isOver(course);
  const there = course.state === 'in_mission';
  const begun = over || there;
  const accepted: TripStep[] =
    course.application === null ? [] : [dated('accepted', 'done', course.acceptedOn ?? null)];
  const ready: TripStep = begun
    ? { step: 'ready', state: 'done' }
    : { step: 'ready', state: 'now', today: true };
  // The training stands after what is prepared for it, until its day has passed.
  const trained = trainingDay !== null && (begun || trainingDay < today);
  const training: TripStep[] =
    trainingDay === null ? [] : [dated('training', trained ? 'done' : 'next', trainingDay)];
  return [
    ...accepted,
    ...(trained && !begun ? [...training, ready] : [ready, ...training]),
    {
      ...dated('mission', over ? 'done' : there ? 'now' : 'next', startsOn, endsOn),
      ...(there ? { today: true as const } : {}),
    },
    dated(
      'after',
      course.state === 'archived' ? 'done' : over ? 'now' : 'next',
      evaluationDay === null || (over && evaluationDay < today) ? null : evaluationDay,
    ),
  ];
}

/** The steps of somebody who waits for an answer. */
function waiting(course: TripCourse, next: NextStep, sentOn: string | null): TripStep[] {
  return [
    dated('sent', 'done', sentOn),
    { step: 'answer', state: next === 'waitlisted' ? 'now' : 'next' },
    ...(course.trainingDay === null ? [] : [dated('training', 'next', course.trainingDay)]),
    dated('mission', 'next', course.startsOn, course.endsOn),
  ];
}

/** The steps of the season for the person, on the day `today` (`YYYY-MM-DD`) of the season's zone. */
export function stepsOf(course: TripCourse, today: string): TripStep[] {
  switch (viewOf(course)) {
    case 'going':
      return going(course, today);
    case 'waiting': {
      const { application } = course;
      return application === null ? [] : waiting(course, application.next, application.sentOn);
    }
    case 'still':
      return [];
  }
}

/**
 * How near a season is to the person: the one they go to, then one whose answer they wait for, then one they have
 * not finished applying to, then the last they were part of, then the rest.
 */
function rankOf(course: TripCourse): number {
  if (isOver(course)) return viewOf(course) === 'going' ? 3 : 4;
  const view = viewOf(course);
  if (view === 'going') return 0;
  if (view === 'waiting') return 1;
  return course.application?.next === 'send' ? 2 : 4;
}

/** The season My trip opens on; none for a person without one. Of two alike, the soonest to come, or the last past. */
export function tripOf<T extends TripCourse>(seasons: readonly T[]): T | undefined {
  return [...seasons].sort((one, other) => {
    const rank = rankOf(one) - rankOf(other);
    if (rank !== 0) return rank;
    const days = (one.startsOn ?? '9').localeCompare(other.startsOn ?? '9');
    return rankOf(one) < 3 ? days : -days;
  })[0];
}

/**
 * The season on whose page a part stands that had a page of its own (docs/slices/P1-23.md, section 4), for somebody who
 * goes or went: the one `named`, by its id or its slug, or, with none named, the one they go to next. Nothing for
 * somebody who goes with none, whose pages stay where they are.
 */
export function goesWith<
  T extends TripCourse & { id: string; slug: string; startsOn: string | null; today: string },
>(seasons: readonly T[], named?: string | null): T | undefined {
  const going = seasons.filter((season) => viewOf(season) === 'going');
  return named === undefined || named === null
    ? tripOf(going)
    : going.find(({ id, slug }) => id === named || slug === named);
}

/**
 * The season somebody goes with now, for an address that names none and holds more than one season: the calendar, what to
 * bring. An archived one is not it. Whoever is between two seasons, or runs this one and went with an earlier, would be
 * led to a past year, where the dates ahead of them and the list of this year do not stand.
 */
export function goesNow<T extends TripCourse & Parameters<typeof goesWith>[0][number]>(
  seasons: readonly T[],
): T | undefined {
  const trip = goesWith(seasons);
  return trip?.state === 'archived' ? undefined : trip;
}
