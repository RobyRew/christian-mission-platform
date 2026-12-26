/**
 * The words of the line of steps on the record of a person (docs/slices/P1-22.md, 3.4, "Record"; docs/slices/P1-23.md,
 * the picture 30-person): what was done and on which day, what waits, and for whom. The line lies across while the
 * application waits for its answer (`courseOf`, drawn by Course.astro); whoever is accepted has it standing, with what
 * belongs to each step in it (Steps.astro), under the same names and days.
 *
 * What the reader may not know is no step: without the contributions no word of a contribution, without the teams of the
 * season none of a team, and no rules while none are published.
 */
import type { ConsentKind } from '@platform/apply/consents';
import type { ConsentRecord, Detail, HistoryEvent } from '@platform/apply/staff/detail';
import type { Status } from '@platform/apply/staff/view';
import { siteDateLocale } from '@platform/content/dates';
import type { Locale, MessageKey, Translate } from '@platform/i18n';
import type { Step } from '@platform/ui/dated-line';

import { daysBetween } from '../today/words.ts';
import { dayOf } from '../audit/words.ts';
import { plainMoneyText } from '../trip/words.ts';
import type { Around } from './around.ts';
import { answerDayText, statusName } from './words.ts';

/** How far back a day is told by how long ago it was. */
const RECENT = 31;

/** A day in full letters, with its year when it is not this one: "2 March". */
export function longDayText(locale: Locale, at: Date, now: Date = new Date()): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    ...(at.getUTCFullYear() === now.getUTCFullYear() ? {} : { year: 'numeric' }),
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(at);
}

/** "8 days ago", and the day itself once it is long past. */
export function agoText(locale: Locale, at: Date, now: Date = new Date()): string {
  const days = Math.max(daysBetween(dayOf(at), dayOf(now)), 0);
  if (days > RECENT) return longDayText(locale, at, now);
  return new Intl.RelativeTimeFormat(siteDateLocale(locale), { numeric: 'auto' }).format(
    -days,
    'day',
  );
}

const CONSENTS: Readonly<Record<ConsentKind, MessageKey>> = {
  privacy: 'record.fact.privacy',
  conduct: 'record.fact.conduct',
  photo: 'record.fact.photo',
  newsletter: 'apply.field.consents.newsletter.label',
  guardian_processing: 'applications.consent.processing',
  guardian_rules: 'applications.consent.rules',
  guardian_photo: 'applications.consent.photo',
  guardian_chat: 'applications.consent.chat',
};

/** The name of a text somebody agrees to. */
export function consentName(t: Translate, kind: ConsentKind): string {
  return t(CONSENTS[kind]);
}

/** The newest answer to each text; the list comes newest first. */
export function latestConsents(detail: Detail): ReadonlyMap<ConsentKind, ConsentRecord> {
  const latest = new Map<ConsentKind, ConsentRecord>();
  for (const record of detail.consents) {
    if (!latest.has(record.kind)) latest.set(record.kind, record);
  }
  return latest;
}

/** The change that gave the application the status it has; none when the history does not hold it. */
export function lastChange(detail: Detail): HistoryEvent | undefined {
  return detail.history.find((event) => event.kind === 'status' && event.to === detail.status);
}

/**
 * Whether they may be in pictures: their own yes and, for a minor, their parent's too, as the export says it. Undefined
 * while they were not asked.
 */
export function mayBePictured(detail: Detail): boolean | undefined {
  const latest = latestConsents(detail);
  const own = latest.get('photo');
  return own === undefined
    ? undefined
    : own.given && (!detail.minor || latest.get('guardian_photo')?.given === true);
}

export interface ParentAnswer {
  state: 'given' | 'declined' | 'asked' | 'none';
  /** When they answered, or when they were asked last. */
  at: Date | null;
}

/** Whether the parent of a minor agreed, said no, was asked, or was not. */
export function parentOf(detail: Detail): ParentAnswer {
  const { consentGiven, request } = detail.guardian;
  if (consentGiven) {
    const processing = latestConsents(detail).get('guardian_processing');
    return { state: 'given', at: processing?.at ?? request?.usedAt ?? null };
  }
  if (request === null) return { state: 'none', at: null };
  return request.outcome === 'declined'
    ? { state: 'declined', at: request.usedAt ?? request.at }
    : { state: 'asked', at: request.at };
}

/** The parent's answer in a few words: "Agreed on 10 June", "Asked on 30 May". */
export function parentText(t: Translate, locale: Locale, parent: ParentAnswer, now?: Date): string {
  return parent.at === null
    ? t(parent.state === 'given' ? 'record.parent.agreed' : 'record.parent.unasked')
    : t(`record.parent.${parent.state === 'none' ? 'asked' : parent.state}`, {
        day: longDayText(locale, parent.at, now),
      });
}

export interface CourseReader {
  /** Whether the answer is the reader's to give. */
  decides: boolean;
  /** Whether they may read who pays what in this season, and who is in which team. */
  contributions: boolean;
  teams: boolean;
}

const ENDED: ReadonlySet<Status> = new Set<Status>(['declined', 'withdrawn']);

/** The steps of an application that is not accepted, in the order they are gone through. */
export function courseOf(
  t: Translate,
  locale: Locale,
  a: { detail: Detail; around: Around | undefined; reader: CourseReader; now?: Date },
): Step[] {
  const { detail, around, reader, now = new Date() } = a;
  const applied: Step = {
    name: t('record.step.applied'),
    when: agoText(locale, detail.submittedAt, now),
    state: 'done',
  };
  // In an archived season nobody answers any more: the line ends where the application stood.
  const over = detail.season.state === 'archived';
  const parent = parentOf(detail);
  const answered = parentText(t, locale, parent, now);
  const agreed: Step = {
    name: t('record.step.parent'),
    // The day they were asked is said with their consent under the line. A no stands under the name: it is longer than
    // a step is wide.
    ...(parent.state === 'given'
      ? { when: parent.at === null ? answered : agoText(locale, parent.at, now) }
      : parent.state === 'none'
        ? { when: answered }
        : {
            when: t('record.parent.open'),
            note: parent.state === 'declined' ? answered : undefined,
          }),
    state:
      parent.state === 'given' ? 'done' : over ? 'missing' : detail.consentMissing ? 'now' : 'next',
  };
  const course = [applied, ...(detail.minor ? [agreed] : [])];

  if (ENDED.has(detail.status)) {
    const at = lastChange(detail)?.at ?? detail.withdrawnAt;
    return [
      applied,
      {
        name: statusName(t, detail.status),
        when: at === null ? undefined : agoText(locale, at, now),
        state: 'done',
      },
    ];
  }

  const waiting = detail.status === 'waitlisted';
  if (over && !waiting) return course;
  // Somebody reads it: the form is closed to the person's changes, whoever's the answer is.
  const reading = detail.status === 'in_review';
  const since = waiting ? lastChange(detail)?.at : undefined;
  const by =
    detail.season.answersOn === null || waiting
      ? undefined
      : t('applications.answer.by', { day: answerDayText(locale, detail.season.answersOn) });
  const decision: Step = {
    name: waiting ? statusName(t, 'waitlisted') : t('record.step.decision'),
    when: waiting
      ? since === undefined
        ? undefined
        : agoText(locale, since, now)
      : reading
        ? t('applications.rare.reading')
        : detail.consentMissing
          ? by
          : t(reader.decides ? 'record.waits.you' : 'record.waits.office'),
    note: detail.consentMissing && !reading ? undefined : by,
    state: over ? 'done' : detail.consentMissing ? 'next' : 'now',
  };
  course.push(decision);
  if (over) return course;

  const read = around?.course?.rulesReadAt;
  if (read !== undefined) {
    course.push({
      name: t('applications.remind.thing.rules'),
      when: read === null ? t('record.rules.unread') : agoText(locale, read, now),
      state: read === null ? 'next' : 'done',
    });
  }
  if (reader.contributions && around?.course !== undefined) {
    const { cost } = around.course;
    course.push({
      name: t('trip.own.contribution'),
      when: cost === null ? t('applications.trip.voluntary') : plainMoneyText(locale, cost),
      state: 'next',
    });
  }
  course.push({ name: t('trip.own.travel'), when: t('record.travel.ahead'), state: 'next' });
  if (reader.teams) {
    course.push({ name: t('applications.trip.team'), when: t('record.team.ahead'), state: 'next' });
  }
  return course;
}
