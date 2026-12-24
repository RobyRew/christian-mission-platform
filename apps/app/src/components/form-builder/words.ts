/**
 * The words the builder draws for what the engine names by code (docs/slices/P1-11.md, part 2, ruling 41): a
 * type of question, which has one name in the choice of a type, on a card and in a version; a field at
 * fault; a setting; a missing translation. Each comes from the messages `questions.*`.
 */
import {
  type Definition,
  missingTranslations,
  type Question,
  type QuestionType,
} from '@platform/forms/definition';
import { formatDate, formatNumber } from '@platform/forms/format';
import type { StoredDefinition } from '@platform/forms/store';
import type { Locale, Translate } from '@platform/i18n';

import { isMessageKey, languageLabel, utcText, textIn } from '../staff/words.ts';

/** The name of a type of question. */
export function typeName(t: Translate, type: QuestionType): string {
  return t(`questions.type.${type}`);
}

/** The heading of a question: its place, counted from one, and its type. */
export function questionHeading(t: Translate, type: QuestionType, place: number): string {
  return t('questions.card.heading', { place: String(place), type: typeName(t, type) });
}

/** The name of a setting or a text, by its name in the question; the bounds of a date have their own. */
export function fieldLabel(t: Translate, name: string, type: QuestionType | undefined): string {
  const dated = type === 'date' && (name === 'min' || name === 'max');
  const key = `questions.field.${name}${dated ? '.date' : ''}`;
  return isMessageKey(key) ? t(key) : '';
}

/**
 * A field at fault in words, `Option 3 · Romanian`, from its name in the form; empty for a field that no
 * form of the question draws.
 */
export function fieldWords(t: Translate, field: string, type: QuestionType | undefined): string {
  const option = /^options\.([0-9]+)\.(.+)$/.exec(field);
  const name = option?.[2] ?? field;
  const number = String(Number(option?.[1]) + 1);
  const text = /^(label|hint)(?:\.(en|ro|es))?$/.exec(name);
  const language = text?.[2];
  const of =
    option === null
      ? fieldLabel(t, text?.[1] ?? name, type)
      : text === null
        ? ''
        : t('questions.option.heading', { number });
  if (of === '' || language === undefined) return of;
  return `${of} · ${languageLabel(t, 'questions', language as Locale)}`;
}

/** The settings of a question in words, for a version read only: what its type limits, one line each. */
export function settingLines(t: Translate, question: Question, locale: Locale): string[] {
  const number = (value: number): string => formatNumber(value, locale);
  switch (question.type) {
    case 'short_text':
    case 'long_text':
      return [t('questions.setting.maxLength', { max: number(question.maxLength) })];
    case 'multiple_choice':
      return [
        question.minSelected === undefined
          ? ''
          : t('questions.setting.minSelected', { min: number(question.minSelected) }),
        question.maxSelected === undefined
          ? ''
          : t('questions.setting.maxSelected', { max: number(question.maxSelected) }),
      ].filter((line) => line !== '');
    case 'number':
      return [
        question.integer ? t('questions.setting.integer') : t('questions.setting.decimal'),
        question.min === undefined ? '' : t('questions.setting.min', { min: number(question.min) }),
        question.max === undefined ? '' : t('questions.setting.max', { max: number(question.max) }),
      ].filter((line) => line !== '');
    case 'date':
      return [
        question.min === undefined
          ? ''
          : t('questions.setting.min.date', { min: formatDate(question.min, locale) }),
        question.max === undefined
          ? ''
          : t('questions.setting.max.date', { max: formatDate(question.max, locale) }),
      ].filter((line) => line !== '');
    case 'rating':
      return [t('questions.setting.scale', { scale: number(question.scale) })];
    case 'file':
      return question.kinds.map((kind) => t(`questions.field.kinds.${kind}`));
    case 'single_choice':
    case 'yes_no':
      return [];
  }
}

/** A version in words: the draft with the time it was saved, or a published one with its own. */
export function versionText(t: Translate, version: StoredDefinition, locale: Locale): string {
  return version.publishedAt === null
    ? t('questions.version.draftSaved', {
        number: String(version.version),
        time: utcText(locale, version.updatedAt),
      })
    : t('questions.version.publishedAt', {
        number: String(version.version),
        time: utcText(locale, version.publishedAt),
      });
}

/** The Romanian and Spanish texts a definition lacks, counted per language. */
export function missingCounts(definition: Definition): { ro: number; es: number } {
  const missing = missingTranslations(definition);
  return {
    ro: missing.filter((text) => text.locale === 'ro').length,
    es: missing.filter((text) => text.locale === 'es').length,
  };
}

/** The languages a question lacks a text in, each once: its closed row says them. */
export function lackingLanguages(definition: Definition, key: string): ('ro' | 'es')[] {
  const own = missingTranslations(definition).filter((text) => text.key === key);
  return (['ro', 'es'] as const).filter((language) => own.some((text) => text.locale === language));
}

/**
 * The translations each question lacks, for the question that `publish` asks (ruling 34): the question by its
 * heading and its words, and for each language the texts that have none, `Romanian: Question, Option 2`.
 */
export function missingLines(
  t: Translate,
  definition: Definition,
  locale: Locale,
): { key: string; heading: string; texts: string[] }[] {
  const missing = missingTranslations(definition);
  return definition.questions.flatMap((question, index) => {
    const own = missing.filter((text) => text.key === question.key);
    if (own.length === 0) return [];
    const options =
      question.type === 'single_choice' || question.type === 'multiple_choice'
        ? question.options.map((option) => option.key)
        : [];
    const texts = (['ro', 'es'] as const).flatMap((language) => {
      const parts = own
        .filter((text) => text.locale === language)
        .map((text) =>
          text.part === 'option'
            ? t('questions.option.heading', {
                number: String(options.indexOf(text.option ?? '') + 1),
              })
            : fieldLabel(t, text.part, question.type),
        );
      return parts.length === 0
        ? []
        : [`${languageLabel(t, 'questions', language)}: ${parts.join(', ')}`];
    });
    const heading = `${questionHeading(t, question.type, index + 1)}: ${textIn(question.label, locale)}`;
    return [{ key: question.key, heading, texts }];
  });
}
