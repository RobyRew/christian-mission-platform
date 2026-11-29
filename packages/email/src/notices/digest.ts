/**
 * The daily digest of new applications (docs/slices/P1-14.md, decision 17 and "src/notices/digest.ts"): one
 * message for one staff recipient, built from counts only.
 *
 * Each season that had a submission in the window gets one paragraph with its name in the recipient's
 * language (English where the season has no name in it, or where that name is refused), the applications submitted in the window and the
 * applications waiting with status `submitted`, the numbers written as `Intl.NumberFormat` of the locale
 * writes them. No name, country or flag of an applicant is given to this function, so none can reach the
 * message (04 §4.9 "Emails carry little"; the provider receives the content). The subject is a fixed line
 * with no figure. At most `DIGEST_SEASONS` seasons are listed; the rest are counted in one line.
 *
 * The button goes to the season's waiting applications when one season is listed and to the table
 * otherwise; the footer link goes to the notification settings. Both paths lie on `APP_ORIGIN` and are
 * P1-13's and part 2c's to confirm.
 */
import type { Translated } from '@platform/forms/definition';
import { normaliseText } from '@platform/forms/text';
import { type Locale, type MessageKey, translate } from '@platform/i18n';

import { EmailError } from '../errors.ts';
import { renderLayout } from '../layout.ts';
import type { QueuedMessage } from '../message.ts';
import type { TemplateSettings } from '../settings.ts';
import { TEMPLATES, wordsOf } from '../templates/catalogue.ts';
import type { Recipient } from './recipients.ts';

/** One season's counts for the digest's window. */
export interface SeasonCount {
  seasonId: string;
  /** The season's name as the season holds it: English always, Romanian and Spanish when written. */
  name: Translated;
  /** Applications submitted in the window. */
  submitted: number;
  /** Applications whose status is `submitted`, whenever they came. */
  waiting: number;
}

/** The most seasons the digest lists; the others are counted in one line (decision 17). */
export const DIGEST_SEASONS = 20;

const KEY = 'notice.application_digest';

/** The settings page where a person switches the notices off (part 2c). */
export function settingsLink(settings: TemplateSettings): string {
  return `${settings.appOrigin}/settings/notifications`;
}

/** The staff table of applications, narrowed to one season's waiting ones when a season is given. */
function applicationsLink(settings: TemplateSettings, seasonId: string | undefined): string {
  const base = `${settings.appOrigin}/admin/applications`;
  if (seasonId === undefined) return base;
  const query = new URLSearchParams({ season: seasonId, status: 'submitted' });
  return `${base}?${query.toString()}`;
}

/** A name normalised as every hole value is (`normaliseText`, one line), or undefined when refused or empty. */
function normalName(name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  const result = normaliseText(name, false);
  return 'text' in result && result.text !== '' ? result.text : undefined;
}

/**
 * The season's name in the locale, normalised; the English name, normalised, when the locale's is missing
 * or refused (P1-14 ruling 7). A season whose English name is refused too is `EmailError('invalid',
 * 'season')`, which names no value: the job meets it as a fault of the data.
 */
function seasonName(name: Translated, locale: Locale): string {
  const own = normalName(name[locale]) ?? normalName(name.en);
  if (own === undefined) throw new EmailError('invalid', 'season');
  return own;
}

/**
 * The digest for one recipient, or `undefined` when no season had a submission in the window: nothing is
 * sent on such a day. The counts are listed in the order given. A listed season with no name that passes
 * `normaliseText` is `EmailError('invalid', 'season')`.
 */
export function digestMessage(
  recipient: Recipient,
  counts: readonly SeasonCount[],
  settings: TemplateSettings,
): QueuedMessage | undefined {
  const withSubmission = counts.filter((season) => season.submitted > 0);
  if (withSubmission.length === 0) return undefined;

  const { locale } = recipient;
  const words = wordsOf(KEY);
  const say = (key: MessageKey, values?: Readonly<Record<string, string>>): string =>
    translate(locale, key, values);
  const number = new Intl.NumberFormat(locale);

  const listed = withSubmission.slice(0, DIGEST_SEASONS);
  const others = withSubmission.length - listed.length;

  const seasonLines = listed.map((season) =>
    say('email.notice.digest.season', {
      season: seasonName(season.name, locale),
      submitted: number.format(season.submitted),
      waiting: number.format(season.waiting),
    }),
  );
  const paragraphs = [
    ...words.paragraphs.map((key) => say(key)),
    ...seasonLines,
    ...(others > 0 ? [say('email.notice.digest.more', { count: number.format(others) })] : []),
  ];

  // The catalogue marks the digest's action as required, so its words carry a label.
  const actionLabel = words.action === undefined ? '' : say(words.action);
  const only = withSubmission.length === 1 ? withSubmission[0] : undefined;

  const { html, text } = renderLayout({
    locale,
    orgName: settings.orgName,
    preheader: say(words.preheader),
    heading: say(words.heading),
    paragraphs,
    action: { label: actionLabel, href: applicationsLink(settings, only?.seasonId) },
    footerLink: { label: say('email.notice.footerLink'), href: settingsLink(settings) },
    allowedOrigins: settings.allowedOrigins,
  });

  return {
    priority: TEMPLATES[KEY].priority,
    kind: KEY,
    recipient: recipient.address,
    locale,
    subject: say(words.subject),
    text,
    html,
  };
}
