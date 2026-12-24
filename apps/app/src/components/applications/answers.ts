/**
 * The answers of class C2 of an application as staff read them (docs/slices/P1-13.md, decision 14): the core
 * answers by the steps of the form, with the labels and the words the applicant's own review draws
 * (../application/answers.ts, `rowsOf`), so that one answer is written one way everywhere.
 *
 * What is sensitive is no part of them: the medical answers of the health step are left out (the health group
 * opens them on its own), and so are the pastor's and the guardian's, which `rowsOf` never draws back. The
 * consents are rows of their own (`Detail.consents`), drawn beside the guardian's consent.
 */
import type { OwnView } from '@platform/apply/application';
import type { Detail } from '@platform/apply/staff/detail';
import { type StepKey } from '@platform/apply/steps';
import { fieldsOf } from '@platform/apply/fields';
import { textIn } from '@platform/forms/definition';
import { formatAnswer } from '@platform/forms/format';
import { type Locale, translator } from '@platform/i18n';

import { type AnswerRow, rowsOf } from '../application/answers.ts';

/** The steps whose answers the detail lists, in the order of the form. */
export const ANSWER_STEPS = ['about', 'contact', 'church', 'help', 'health', 'dependents'] as const;

/** The application as the applicant's review reads it, with nothing sensitive in it. */
function ownViewOf(detail: Detail): OwnView {
  return {
    id: detail.id,
    season: detail.season.id,
    status: detail.status,
    version: detail.version,
    step: null,
    minor: detail.minor,
    formDefinitionId: '',
    core: detail.core,
    extra: detail.extra,
    dependents: detail.dependents,
    parts: { medical: null, pastor: null, guardian: null },
    submittedAt: detail.submittedAt.toISOString(),
    medical: null,
    sensitive: {},
    guardian: {
      request: null,
      canAsk: false,
      limit: null,
      consentGiven: detail.guardian.consentGiven,
      refused: false,
    },
  };
}

/** The rows of a step of the application, without a medical answer. */
export function staffRows(detail: Detail, step: StepKey, locale: Locale): AnswerRow[] {
  const t = translator(locale);
  const medical = new Set(
    fieldsOf('health')
      .filter((spec) => spec.name.startsWith('medical.'))
      .map((spec) => t(spec.labelKey)),
  );
  const rows = rowsOf(step, ownViewOf(detail), detail.email ?? undefined, locale);
  return step === 'health' ? rows.filter((row) => !medical.has(row.label)) : rows;
}

/** The rows of the season's own questions, against the version answered, in the definition's order. */
export function questionRows(detail: Detail, locale: Locale): AnswerRow[] {
  return detail.questions.questions.map((question) => {
    const answer = detail.extra[question.key];
    const empty =
      answer === undefined ||
      ((typeof answer === 'string' || Array.isArray(answer)) && answer.length === 0);
    return {
      label: textIn(question.label, locale),
      text: empty ? undefined : formatAnswer(question, answer, locale),
    };
  });
}
