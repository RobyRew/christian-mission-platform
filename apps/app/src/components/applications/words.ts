/**
 * The words of the staff screens of applications (docs/slices/P1-13.md, part 2, "Messages"), each a key of
 * `applications.*`: a status as staff say it, a column, a flag, a move, a group, a line of the history. One
 * word for one thing: the table, the detail, the export's page and the selection read them from here.
 */
import type { ColumnKey } from '@platform/apply/staff/columns';
import type { ChangeMail, HistoryEvent } from '@platform/apply/staff/detail';
import { PRIVATE_SUBJECTS } from '@platform/apply/staff/history';
import type { SensitiveGroup } from '@platform/apply/staff/sensitive';
import type { AgeBand, Flag, Status } from '@platform/apply/staff/view';
import { fieldSpec } from '@platform/apply/fields';
import { isOption, LANGUAGES, TSHIRT_FITS, TSHIRT_SIZES } from '@platform/apply/options';
import { siteDateLocale } from '@platform/content/dates';
import { countryNames, type Locale, type MessageKey, type Translate } from '@platform/i18n';

import type { StaffReason } from './refusal.ts';

export function statusName(t: Translate, status: Status): string {
  return t(`applications.status.${status}`);
}

/** The tone of a status's badge; the word says the status, the tone only adds a dot. */
export function statusTone(status: Status): 'neutral' | 'ok' | 'warn' | 'danger' | 'info' {
  switch (status) {
    case 'submitted':
      return 'info';
    case 'in_review':
      return 'warn';
    case 'accepted':
      return 'ok';
    case 'waitlisted':
      return 'neutral';
    case 'declined':
    case 'withdrawn':
      return 'danger';
  }
}

export function columnName(t: Translate, column: ColumnKey): string {
  return t(`applications.column.${column}`);
}

export function flagName(t: Translate, flag: Flag): string {
  return t(`applications.flag.${flag}`);
}

/** A flag in the one or two words of a badge: beside "Minor", what is missing says itself. */
export function flagBadge(t: Translate, flag: Flag): string {
  return flag === 'consent_missing' ? t('applications.badge.consent_missing') : flagName(t, flag);
}

export function ageBandName(t: Translate, band: AgeBand): string {
  return t(`applications.filter.age.${band}`);
}

/**
 * The words of a button that moves an application to `to` from `from`: back to review is reopening, except
 * from `submitted`, where it is the start of the review.
 */
export function moveName(t: Translate, from: Status, to: Status): string {
  const key: Readonly<Record<Status, MessageKey>> = {
    submitted: 'applications.move.review',
    in_review: from === 'submitted' ? 'applications.move.review' : 'applications.move.reopen',
    accepted: 'applications.move.accept',
    waitlisted: 'applications.move.waitlist',
    declined: 'applications.move.decline',
    withdrawn: 'applications.move.withdraw',
  };
  return t(key[to]);
}

/** The box of the email of a record: whom it goes to, and the language it is written in. */
export function emailToText(
  t: Translate,
  locale: Locale,
  person: { givenName: string; language: Locale },
): string {
  return t('applications.answer.email', {
    name: person.givenName,
    language: new Intl.DisplayNames([locale], { type: 'language' }).of(person.language) ?? '',
  });
}

/** The buttons of the private parts of a record. */
export type PrivatePart = SensitiveGroup | 'notes' | 'emergency';

export function groupName(t: Translate, group: PrivatePart): string {
  switch (group) {
    case 'emergency':
      return t('record.private.emergency');
    case 'guardian':
      return t('record.step.parent');
    case 'notes':
      return t('record.private.notes');
    case 'sensitive':
      return t('record.private.answers');
    default:
      return t(`applications.group.${group}`);
  }
}

/** The private part a record of a reading names, by the subject the reading was recorded with. */
const PART_OF: ReadonlyMap<string, PrivatePart> = new Map([
  [PRIVATE_SUBJECTS.medical, 'health'],
  [PRIVATE_SUBJECTS.guardian, 'guardian'],
  [PRIVATE_SUBJECTS.pastor, 'pastor'],
  [PRIVATE_SUBJECTS.note, 'notes'],
  [PRIVATE_SUBJECTS.sensitive_answer, 'sensitive'],
  ['emergency_contact', 'emergency'],
]);

/** What somebody opened of a record, after their name. */
export function openedText(t: Translate, subject: string): string {
  const part = PART_OF.get(subject);
  return part === undefined
    ? t('record.opened.record')
    : t('record.opened.part', { part: groupName(t, part) });
}

/** The name of a country in the page's language, or its code when the list does not hold it. */
export function countryName(locale: Locale, code: string | null): string | undefined {
  if (code === null) return undefined;
  return countryNames(locale).find((country) => country.code === code)?.name ?? code;
}

/** A day of an instant, in the page's language, in UTC as the staff screens write times. */
export function dayText(locale: Locale, at: Date): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(at);
}

/** The day by which the season promises an answer (`YYYY-MM-DD`), as the strip says it: "9 June". */
export function answerDayText(locale: Locale, day: string): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** A day of an instant in the short form of a list: the year only when it is not this one. */
export function shortDayText(locale: Locale, at: Date, now: Date = new Date()): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    ...(at.getUTCFullYear() === now.getUTCFullYear() ? {} : { year: 'numeric' }),
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(at);
}

/**
 * A name kept in each language it has, in the page's language, else in English, else in the first it has: a
 * season's or a region's name as the database holds it.
 */
export function nameIn(name: Readonly<Record<string, string>>, locale: Locale): string {
  return name[locale] ?? name['en'] ?? Object.values(name)[0] ?? '';
}

/** A whole number in the page's language. */
export function countText(locale: Locale, count: number): string {
  return new Intl.NumberFormat(locale).format(count);
}

/** What one line of the history says happened. */
export function eventText(t: Translate, event: HistoryEvent, fields: string): string {
  switch (event.kind) {
    case 'status':
      return event.to === null || event.to === 'draft'
        ? t('applications.history.editedAll')
        : statusName(t, event.to);
    case 'edited':
      return fields === ''
        ? t('applications.history.editedAll')
        : t('applications.history.edited', { fields });
    default:
      return t(`applications.history.${event.kind}`);
  }
}

/** Who did what a line of the history says. */
export function actorText(t: Translate, actor: HistoryEvent['actor']): string {
  switch (actor.by) {
    case 'staff':
      return actor.name ?? t('applications.history.byFormer');
    case 'applicant':
      return t('applications.history.byApplicant');
    case 'guardian':
      return t('applications.history.byGuardian');
    case 'platform':
      return t('applications.history.byPlatform');
  }
}

export function mailText(t: Translate, mail: ChangeMail): string {
  return t(`applications.history.mail.${mail}`);
}

/** The short phrase of why one application of a selection was left as it was. */
export function itemRefusalText(t: Translate, reason: StaffReason): string {
  return t(`applications.item.${reason}`);
}

/** The languages a person speaks, in the words of the form; one no longer in the list as it is stored. */
export function languagesText(t: Translate, keys: readonly string[]): string {
  return keys
    .map((key) =>
      isOption(LANGUAGES, key) ? t(`apply.option.languages.${key}` as MessageKey) : key,
    )
    .join(', ');
}

/** A T-shirt's size and cut in the words of the form. */
export function tshirtText(t: Translate, [size, fit]: readonly [string, string]): string {
  const parts = [
    isOption(TSHIRT_SIZES, size) ? t(`apply.option.tshirtSizes.${size}` as MessageKey) : size,
    isOption(TSHIRT_FITS, fit) ? t(`apply.option.tshirtFits.${fit}` as MessageKey) : fit,
  ];
  return parts.filter((part) => part !== '').join(', ');
}

/** The names of the fields an edit changed, in the words of the form (decision 17). */
export function fieldsText(t: Translate, fields: readonly string[]): string {
  const names = fields.map((field) => {
    const spec = fieldSpec(field);
    return spec === undefined ? field : t(spec.labelKey);
  });
  return [...new Set(names)].join(', ');
}

/** The name of a person as the table writes it: the family name, then the given name. */
export function personName(row: { givenName: string; familyName: string }): string {
  return [row.familyName, row.givenName].filter((part) => part !== '').join(', ');
}

/** The name of a person as it is said: the given name, then the family name. */
export function fullName(person: { givenName: string; familyName: string }): string {
  return [person.givenName, person.familyName].filter((part) => part !== '').join(' ');
}
