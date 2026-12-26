/**
 * The answers of class C2 of an application as staff read them (docs/slices/P1-13.md, decision 14; docs/slices/P1-22.md,
 * 3.4, "Application"): the core answers with the labels and the words the applicant's own review draws
 * (../application/answers.ts, `rowsOf`), so that one answer is written one way everywhere, and the season's own
 * questions against the version answered.
 *
 * What is sensitive is no part of them: the medical answers of the health step are left out (the health group
 * opens them on its own), and so are the pastor's and the guardian's, which `rowsOf` never draws back. The emergency
 * contact is not read with the application (`Detail.core`), and opens by its own button too. The consents are rows of
 * their own (`Detail.consents`).
 */
import type { OwnView } from '@platform/apply/application';
import type { Detail } from '@platform/apply/staff/detail';
import { fieldsOf, fieldSpec } from '@platform/apply/fields';
import { type StepKey } from '@platform/apply/steps';
import { textIn } from '@platform/forms/definition';
import { formatAnswer } from '@platform/forms/format';
import { type Locale, type MessageKey, translator } from '@platform/i18n';

import { type AnswerRow, rowsOf } from '../application/answers.ts';
import { nameIn } from './words.ts';

/** The application as the applicant's review reads it, with nothing sensitive in it. */
function ownViewOf(detail: Detail): OwnView {
  return {
    id: detail.id,
    season: detail.season.id,
    status: detail.status,
    editable: false,
    closedByUs: false,
    version: detail.version,
    // No form of the applicant's is drawn from it.
    toldVersion: detail.version,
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

/** The rows of a step of the application, without a medical answer and without the emergency contact. */
export function staffRows(detail: Detail, step: StepKey, locale: Locale): AnswerRow[] {
  const t = translator(locale);
  const apart = new Set(
    fieldsOf('health')
      .filter((spec) => spec.name.startsWith('medical.') || spec.name.startsWith('emergency.'))
      .map((spec) => t(spec.labelKey)),
  );
  const rows = rowsOf(step, ownViewOf(detail), detail.email ?? undefined, locale);
  return step === 'health' ? rows.filter((row) => !apart.has(row.label)) : rows;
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

/** What somebody wrote in their own words, by the core fields that ask for it, in the order they are drawn. */
const OWN_WORDS = ['experienceChildren', 'earlierTrips', 'service'] as const;

/** How many answers are drawn large, in the applicant's own words. */
const LARGE = 2;

/** The order a record reads the steps in: how they would help first, and who they are after it. */
const RECORD_STEPS = ['help', 'church', 'about', 'contact', 'health', 'dependents'] as const;

/**
 * The form speaks to the applicant ("Languages you speak"); a row of the record names the answer for whoever reads it
 * ("Languages"). A field that is left out here keeps the label of the form.
 */
const NAMED: Readonly<Record<string, MessageKey>> = {
  languages: 'applications.column.languages',
  tshirtSize: 'applications.column.tshirt',
  phone: 'applications.column.phone',
  country: 'applications.column.country',
  city: 'applications.column.city',
  church: 'applications.column.church',
  service: 'record.fact.service',
  helpDuring: 'record.fact.helps',
  helpBefore: 'record.fact.helpsBefore',
  serveWith: 'record.fact.with',
  hasDependents: 'record.fact.children',
};

export interface Said {
  /** The first answers in the applicant's own words, drawn large. */
  words: { label: string; text: string }[];
  /** Every other answer, each with its label, and the region they belong to. */
  facts: { label: string; text: string }[];
  /** The labels of what was not answered. */
  open: string[];
}

/**
 * The answers as the record of a person reads them: the first two in their own words, those to the season's own
 * questions before those of the form, then the rest in short. Their name stands at the head of the record and is not
 * said again.
 */
export function saidOf(detail: Detail, locale: Locale): Said {
  const t = translator(locale);
  const label = (name: string): string => {
    const spec = fieldSpec(name);
    return spec === undefined ? name : t(spec.labelKey);
  };
  const own = OWN_WORDS.map(label);
  const heads = new Set([label('givenName'), label('familyName')]);

  // A question of the season is known by the question and a row of the form by its label: a season may ask one with the
  // label of a field, which is then drawn as any other answer.
  const steps = RECORD_STEPS.map((step) =>
    staffRows(detail, step, locale)
      .filter((row) => !heads.has(row.label))
      .map((row) => ({ ...row, form: true, long: false })),
  );
  const [help, ...rest] = steps;
  const asked = questionRows(detail, locale).map((row, index) => ({
    ...row,
    form: false,
    long: detail.questions.questions[index]?.type === 'long_text',
  }));
  type Row = (typeof asked)[number];
  const all = [...(help ?? []), ...asked, ...rest.flat()];
  const given = all.filter((row): row is Row & { text: string } => row.text !== undefined);
  const ofForm = (name: string) => given.find((row) => row.form && row.label === name);
  const words = [
    ...given.filter((row) => row.long),
    ...own.flatMap((name) => ofForm(name) ?? []),
  ].slice(0, LARGE);
  // One T-shirt is one row: "Size L, straight".
  const size = ofForm(label('tshirtSize'));
  const fit = ofForm(label('tshirtFit'));
  if (size !== undefined && fit !== undefined) {
    given.splice(given.indexOf(fit), 1);
    given[given.indexOf(size)] = {
      ...size,
      text: `${size.text}, ${fit.text.toLocaleLowerCase(locale)}`,
    };
  }
  const named = new Map(Object.entries(NAMED).map(([name, key]) => [label(name), t(key)]));
  const nameOf = (row: Row): string => (row.form ? named.get(row.label) : undefined) ?? row.label;
  // The region is what the office works by: the country chosen in the form gave it.
  const region =
    detail.region === null
      ? []
      : [{ label: t('applications.column.region'), text: nameIn(detail.region.name, locale) }];
  return {
    words: words.map((row) => ({ label: row.label, text: row.text })),
    facts: [
      ...given
        .filter((row) => !words.includes(row))
        .map((row) => ({ label: nameOf(row), text: row.text })),
      ...region,
    ],
    open: all.filter((row) => row.text === undefined).map(nameOf),
  };
}
