/**
 * The season as a line of five steps with the sun on today (docs/slices/P1-22.md, 3.3): Announced, Registration,
 * Preparation, Mission, Thanks. A step is done, begun or to come by the season's state; the sun stands by its days, so
 * that a season held back is seen to be. Draft and archived are no steps: a draft has all of them to come, and an
 * archived season all of them behind it and no sun.
 *
 * What a person must do about it is told apart (`needOf`): most days nothing is.
 */
import type { SeasonState } from '@platform/core/season/states';
import { nextState } from '@platform/core/season/states';
import { type Locale, type MessageKey, plural, type Translate } from '@platform/i18n';
import type { ReadinessItem } from '@platform/season/readiness';
import { placeToday, type Step } from '@platform/ui/dated-line';

import type { SeasonFacts } from '../../panel/queue/course.ts';
import type { FrameSeason } from '../../panel/season.ts';
import { countText } from '../applications/words.ts';
import { dayText, daysBetween, daysText } from './words.ts';

const STEPS = ['announced', 'registration', 'preparation', 'mission', 'thanks'] as const;
type StepName = (typeof STEPS)[number];

const STEP_LABELS: Readonly<Record<StepName, MessageKey>> = {
  announced: 'panel.today.step.announced',
  registration: 'panel.today.step.registration',
  preparation: 'panel.today.step.preparation',
  mission: 'panel.today.step.mission',
  thanks: 'panel.today.step.thanks',
};

/** The step a season of each state is at: before the first for a draft, past the last once archived. */
const AT: Readonly<Record<SeasonState, number>> = {
  draft: -1,
  announced: 0,
  registration_open: 1,
  preparation: 2,
  in_mission: 3,
  thanks: 4,
  archived: STEPS.length,
};

/** The name of the step a state stands at. */
export function stepName(t: Translate, state: SeasonState): string {
  return t(STEP_LABELS[STEPS[Math.max(0, Math.min(AT[state], STEPS.length - 1))] ?? 'announced']);
}

function dayAfter(day: string | null): string | null {
  if (day === null) return null;
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + 1);
  return at.toISOString().slice(0, 10);
}

/** The steps of `season`. `announced` is the day it was, when it is known. */
export function stepsOf(
  t: Translate,
  locale: Locale,
  season: FrameSeason,
  announced: string | null,
): Step[] {
  const { days, today, state } = season;
  const at = AT[state];
  const say = (key: MessageKey, day: string | null): string | undefined =>
    day === null ? undefined : t(key, { day: dayText(locale, day) });
  const plain = (day: string | null): string | undefined =>
    day === null ? undefined : dayText(locale, day);
  const first = days.starts_on;
  const last = days.ends_on;
  const whens: Readonly<Record<StepName, string | undefined>> = {
    announced: plain(announced),
    registration:
      at < AT.registration_open
        ? say('panel.today.from', days.registration_opens_on)
        : say('panel.today.until', days.registration_closes_on),
    preparation:
      say('panel.today.training', days.training_day) ??
      say('panel.today.from', dayAfter(days.registration_closes_on)),
    mission:
      at === AT.in_mission
        ? say('panel.today.until', last)
        : first !== null && last !== null
          ? daysText(locale, first, last)
          : say('panel.today.from', first),
    thanks: plain(dayAfter(last)),
  };

  const starts = [
    announced,
    days.registration_opens_on,
    dayAfter(days.registration_closes_on),
    first,
    dayAfter(last),
  ].map((day) => (day === null ? undefined : Date.parse(`${day}T00:00:00Z`)));
  const sun =
    at < 0 || state === 'archived'
      ? undefined
      : placeToday(
          starts,
          Date.parse(`${today}T12:00:00Z`),
          days.evaluation_day === null ? undefined : Date.parse(`${days.evaluation_day}T00:00:00Z`),
        );

  return STEPS.map((step, index) => ({
    name: t(STEP_LABELS[step]),
    state: index < at ? 'done' : index === at ? 'now' : 'next',
    when: whens[step],
    note: index === at ? noteOf(t, locale, season) : undefined,
    today: sun?.step === index ? sun.share : undefined,
  }));
}

/** What is said under the step of now: how long registration still takes, or which day of the mission it is. */
function noteOf(t: Translate, locale: Locale, season: FrameSeason): string | undefined {
  const { state, today, days } = season;
  const closes = days.registration_closes_on;
  if (state === 'registration_open' && closes !== null && today <= closes) {
    const left = daysBetween(today, closes);
    if (left === 0) return t('panel.today.lastDay');
    return t(plural(locale, 'panel.today.left', left), { count: countText(locale, left) });
  }
  if (state === 'in_mission' && days.starts_on !== null && days.ends_on !== null) {
    const day = daysBetween(days.starts_on, today) + 1;
    const total = daysBetween(days.starts_on, days.ends_on) + 1;
    if (day >= 1 && day <= total) {
      return t('panel.today.dayOf', {
        at: countText(locale, day),
        total: countText(locale, total),
      });
    }
  }
  return undefined;
}

/** What a person must do for the season to go on. */
export interface Need {
  label: string;
  target: SeasonState;
  /** What the dates say, when the season has not followed them. */
  said?: string | undefined;
  /** What holds it back. */
  items: readonly ReadinessItem[];
}

/**
 * The button of the line, for whoever may move the season: a draft is announced, a season that has said thank you is
 * archived, and one whose days have passed without it is moved on. The worker moves the others.
 */
export function needOf(
  t: Translate,
  { season, due }: SeasonFacts,
  today: string,
): Need | undefined {
  if (season.state === 'draft') {
    return { label: t('panel.today.move.announce'), target: 'announced', items: [] };
  }
  if (season.state === 'thanks') {
    const last = season.evaluationDay ?? season.endsOn;
    return last === null || today <= last
      ? undefined
      : { label: t('panel.today.move.archive'), target: 'archived', items: [] };
  }
  const target = nextState(season.state);
  if (target === null || (due.kind !== 'off' && due.kind !== 'held')) return undefined;
  const step = stepName(t, due.due);
  return {
    label: t('panel.today.move.now'),
    target,
    said: t(due.kind === 'held' ? 'panel.today.held' : 'panel.today.off', { step }),
    items: due.kind === 'held' ? due.items : [],
  };
}

/** The season's own days that are still ahead, the nearest first, by their columns. */
export function daysAhead(season: FrameSeason): { day: string; of: keyof FrameSeason['days'] }[] {
  return (Object.entries(season.days) as [keyof FrameSeason['days'], string | null][])
    .flatMap(([of, day]) => (day === null || day < season.today ? [] : [{ of, day }]))
    .sort((one, other) => one.day.localeCompare(other.day));
}
