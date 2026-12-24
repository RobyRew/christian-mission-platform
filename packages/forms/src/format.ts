/**
 * An answer as plain text in a language (docs/slices/P1-11.md), for a staff view of answers and for
 * `AnswerList.astro`. The result is text, never markup: the component that draws it escapes it as any other
 * value (docs/plan/04-security-privacy.md §7, point 7).
 *
 * An answer that does not have the form its question takes (a row written before a rule, or by another
 * hand) is shown as text all the same, rather than refused: a reader of answers is not where they are
 * checked.
 */
import { translate, type Locale } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

import { textIn, type Question } from './definition.ts';
import type { Answer } from './validate.ts';

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The answer as it was given, for one that is not of its question's form. */
function asGiven(answer: Answer): string {
  return Array.isArray(answer) ? answer.join(', ') : String(answer);
}

/** A number in the locale's way: `2,5` in Romanian and Spanish, `2.5` in English. */
export function formatNumber(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 20 }).format(value);
}

/**
 * A calendar date `YYYY-MM-DD` in the locale's long form, the day first in every language. It is taken as a day
 * in UTC and written in UTC, so the process's time zone never moves it to the day before or after. A text that
 * is not such a date is given back as it is.
 */
export function formatDate(value: string, locale: Locale): string {
  const match = DATE.exec(value);
  if (match === null) return value;
  const [, year = '', month = '', day = ''] = match;
  const instant = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    instant.getUTCFullYear() !== Number(year) ||
    instant.getUTCMonth() !== Number(month) - 1 ||
    instant.getUTCDate() !== Number(day)
  ) {
    return value;
  }
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(instant);
}

/** A number answer, given as a number or written as text with `.` or `,` before its decimals. */
function numberOf(answer: Answer): number | null {
  if (typeof answer === 'number') return Number.isFinite(answer) ? answer : null;
  if (typeof answer !== 'string') return null;
  const written = answer.trim();
  if (!/^-?\d+(?:[.,]\d+)?$/.test(written)) return null;
  const value = Number(written.replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

export function formatAnswer(question: Question, answer: Answer, locale: Locale): string {
  switch (question.type) {
    case 'short_text':
    case 'long_text':
      return asGiven(answer);
    case 'number': {
      const value = numberOf(answer);
      return value === null ? asGiven(answer) : formatNumber(value, locale);
    }
    case 'date':
      return typeof answer === 'string' ? formatDate(answer, locale) : asGiven(answer);
    case 'yes_no':
      if (answer === true) return translate(locale, 'forms.yes');
      if (answer === false) return translate(locale, 'forms.no');
      return asGiven(answer);
    case 'rating': {
      const value = numberOf(answer);
      if (value === null) return asGiven(answer);
      return translate(locale, 'forms.rating', {
        value: formatNumber(value, locale),
        scale: formatNumber(question.scale, locale),
      });
    }
    case 'single_choice': {
      if (typeof answer !== 'string') return asGiven(answer);
      const option = question.options.find((candidate) => candidate.key === answer);
      return option === undefined ? answer : textIn(option.label, locale);
    }
    case 'multiple_choice': {
      const chosen: readonly unknown[] = Array.isArray(answer) ? answer : [answer];
      const labels = question.options
        .filter((option) => chosen.includes(option.key))
        .map((option) => textIn(option.label, locale));
      // A key the question does not have is shown as it is, after the labels, rather than left out unseen.
      const known = new Set(question.options.map((option) => option.key));
      const unknown = chosen
        .filter((key) => typeof key !== 'string' || !known.has(key))
        .map(String);
      return [...labels, ...unknown].join(', ');
    }
    case 'file':
      return translate(locale, 'forms.fileAttached');
  }
}
