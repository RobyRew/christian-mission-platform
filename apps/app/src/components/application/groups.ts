/**
 * What somebody wrote, in the four groups they think of it in (docs/slices/P1-22.md, 3.10): themselves, their church, how
 * they help, what they agreed to. Each has a line that says what is in it, read without opening it, and the answers.
 *
 * The groups are made of the steps of the form, so that an answer of any step stands in one of them. What was given
 * sealed is never among the answers: health, the pastor, the parent or guardian and the season's questions marked
 * sensitive have the day they were given or the word that they were, and nothing here is handed their values.
 */
import { type OwnView, type PartName, storedConsents } from '@platform/apply/application';
import type { ApplicantConsent } from '@platform/apply/consents';
import { HELP_DURING } from '@platform/apply/options';
import type { StepKey } from '@platform/apply/steps';
import type { Definition } from '@platform/forms/definition';
import { type Locale, type MessageKey, translator } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

import { type AnswerRow, rowsOf } from './answers.ts';
import { dayOfMoment } from './days.ts';
import { dayIn } from './look.ts';

export type GroupKey = 'you' | 'church' | 'help' | 'agreed';

export interface AnswerGroup {
  key: GroupKey;
  title: string;
  /** What is in it, in a line; empty when nothing of it can be said in one. */
  line: string;
  /** The answers that were given, each under its question. */
  rows: AnswerRow[];
  /** The season's own questions belong to it: they are drawn by `AnswerList`. */
  questions: boolean;
}

const TITLES: Readonly<Record<GroupKey, MessageKey>> = {
  you: 'applicationPage.group.you',
  church: 'applicationPage.group.church',
  help: 'applicationPage.group.help',
  agreed: 'applicationPage.group.agreed',
};

/** The group each step of the form belongs to; the review holds no answer. */
const GROUP_OF: Readonly<Record<Exclude<StepKey, 'review'>, GroupKey>> = {
  about: 'you',
  contact: 'you',
  health: 'you',
  guardian: 'you',
  dependents: 'you',
  church: 'church',
  help: 'help',
  season: 'help',
  consents: 'agreed',
};
const KEYS = ['you', 'church', 'help', 'agreed'] as const satisfies readonly GroupKey[];

/** The part of a step that is sealed, and its name. */
const SEALED: Readonly<Partial<Record<StepKey, { part: PartName; label: MessageKey }>>> = {
  church: { part: 'pastor', label: 'applicationPage.pastor' },
  health: { part: 'medical', label: 'applicationPage.health' },
  guardian: { part: 'guardian', label: 'applicationPage.guardian.contact' },
};

/** The consents a line names, the rules of the camp first. */
const AGREED: readonly (readonly [ApplicantConsent, MessageKey])[] = [
  ['conduct', 'applicationPage.agreed.rules'],
  ['privacy', 'applicationPage.agreed.data'],
  ['photo', 'applicationPage.agreed.photo'],
  ['newsletter', 'applicationPage.agreed.news'],
];

const said = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/** Words of a list in one line: the first begins it, the others follow in small letters. */
function listed(parts: readonly (string | undefined)[], locale: Locale): string {
  const zone = siteDateLocale(locale);
  return parts
    .filter((part) => part !== undefined)
    .map((part, index) => {
      const first = part.slice(0, 1);
      return `${index === 0 ? first.toLocaleUpperCase(zone) : first.toLocaleLowerCase(zone)}${part.slice(1)}`;
    })
    .join(', ');
}

/** The age somebody born on `born` has on the day `today`, both `YYYY-MM-DD`. */
function ageOn(born: string, today: string): number {
  return (
    Number(today.slice(0, 4)) - Number(born.slice(0, 4)) - (today.slice(5) < born.slice(5) ? 1 : 0)
  );
}

/** What the page of an application holds of it, for `groupsOf`. */
export interface Wrote {
  own: OwnView;
  steps: readonly StepKey[];
  email: string | undefined;
  locale: Locale;
  timeZone: string;
  now: Date;
}

/** When a sealed part was given, and whether something of it is missing; nothing when it was not. */
function sealedRow(
  wrote: Wrote,
  { part, label }: { part: PartName; label: MessageKey },
): AnswerRow {
  const { own, locale, timeZone } = wrote;
  const t = translator(locale);
  const state = own.parts[part];
  if (state === null) return { label: t(label), text: undefined };
  const key = state.complete ? 'applicationPage.given' : 'applicationPage.given.part';
  return { label: t(label), text: t(key, { date: dayOfMoment(state.at, locale, timeZone) }) };
}

function lineOf(key: GroupKey, wrote: Wrote): string {
  const { own, locale, timeZone, now } = wrote;
  const t = translator(locale);
  const { core } = own;
  switch (key) {
    case 'you': {
      const name = [said(core.givenName), said(core.familyName)].filter(Boolean).join(' ');
      const born = said(core.birthDate);
      const age = born === undefined ? undefined : ageOn(born, dayIn(timeZone, now));
      return [
        said(name),
        age === undefined || !(age > 0) ? undefined : String(age),
        said(core.city),
      ]
        .filter((part) => part !== undefined)
        .join(', ');
    }
    case 'church':
      return said(core.church) ?? '';
    case 'help': {
      const { helpDuring, helpDuringOther } = core;
      const chosen: readonly string[] = Array.isArray(helpDuring) ? helpDuring : [];
      return listed(
        HELP_DURING.filter((each) => chosen.includes(each)).map((each) =>
          each === 'other'
            ? (said(helpDuringOther) ?? t('apply.option.helpDuring.other'))
            : t(`apply.option.helpDuring.${each}`),
        ),
        locale,
      );
    }
    case 'agreed': {
      const given = storedConsents(core.consents);
      return listed(
        AGREED.map(([kind, word]) => (given[kind] === true ? t(word) : undefined)),
        locale,
      );
    }
  }
}

/** The four groups with what was given in each; one without anything in it is left out. */
export function groupsOf(wrote: Wrote): AnswerGroup[] {
  const { own, steps, email, locale } = wrote;
  const t = translator(locale);
  return KEYS.flatMap((key) => {
    const within = steps.filter(
      (step): step is Exclude<StepKey, 'review'> => step !== 'review' && GROUP_OF[step] === key,
    );
    const rows = within.flatMap((step) => {
      const sealed = SEALED[step];
      const found = rowsOf(step, own, email, locale);
      return (
        (sealed === undefined ? found : [...found, sealedRow(wrote, sealed)])
          // What was left out is no line of its own: an optional question without an answer says nothing.
          .filter((row) => row.text !== undefined)
      );
    });
    // The yes of the parent of somebody under 18 is one of the things agreed to: the day is staff's, the word is theirs.
    if (key === 'agreed' && own.minor && own.guardian.consentGiven) {
      rows.push({ label: t('applicationPage.parent'), text: t('applicationPage.guardian.given') });
    }
    const questions = within.includes('season');
    if (rows.length === 0 && !questions) return [];
    return [{ key, title: t(TITLES[key]), line: lineOf(key, wrote), rows, questions }];
  });
}

/** The season's questions whose answers may be drawn, and those of which it is only said that they were answered. */
export function questionsOf(
  definition: Definition,
  own: Pick<OwnView, 'sealed'>,
): {
  open: Definition;
  sealed: { key: string; label: Definition['questions'][number]['label'] }[];
} {
  const isSealed = (question: Definition['questions'][number]): boolean => question.class === 'C3';
  return {
    open: { ...definition, questions: definition.questions.filter((each) => !isSealed(each)) },
    sealed: definition.questions
      .filter((each) => isSealed(each) && own.sealed?.includes(each.key) === true)
      .map(({ key, label }) => ({ key, label })),
  };
}
