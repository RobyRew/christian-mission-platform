/**
 * The invitation to a season (docs/slices/P1-23.md, section 7), sent out of All people: to somebody who came or applied
 * before, to whoever left an email to be told, or, in place of somebody under 18, to their parent.
 *
 * One button, to the season's application, and the link that stops the emails of the organisation. It is not among the
 * templates staff may word (templates/catalogue.ts): those carry no such link.
 */
import { type Locale, translate } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

import { renderLayout } from './layout.ts';
import { parseQueuedMessage, type QueuedMessage } from './message.ts';
import { GUARDIAN_INVITATION } from './outbox.ts';
import type { TemplateSettings } from './templates/render.ts';

/** The kind of one that goes to the person themselves. */
export const INVITATION = 'season.invitation';

export interface InvitedSeason {
  /** Its name in the reader's language. */
  name: string;
  slug: string;
  /** Days, `YYYY-MM-DD`; a day that is not set is not written. */
  startsOn: string | null;
  endsOn: string | null;
  closesOn: string | null;
}

export interface Invitation {
  address: string;
  locale: Locale;
  /** Whom it is about; null for whoever only left an email. */
  givenName: string | null;
  /** The parent it is written to, for somebody under 18. */
  guardian?: { name: string };
  season: InvitedSeason;
  /** The link that stops these emails (campaigns/unsubscribe.ts). */
  unsubscribe: string;
}

function dayText(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

export function invitationMessage(
  invitation: Invitation,
  settings: TemplateSettings,
): QueuedMessage {
  const { locale, season, guardian } = invitation;
  const givenName = invitation.givenName ?? '';
  const words = { season: season.name, givenName, guardianName: guardian?.name ?? '' };
  const hello =
    guardian === undefined
      ? translate(locale, `season.invitation.${givenName === '' ? 'plain' : 'hello'}`, words)
      : translate(
          locale,
          `season.invitation.guardian.${guardian.name === '' ? 'plain' : 'hello'}`,
          words,
        );
  const dates =
    season.startsOn === null || season.endsOn === null
      ? []
      : [
          translate(locale, 'season.invitation.dates', {
            start: dayText(season.startsOn, locale),
            end: dayText(season.endsOn, locale),
          }),
        ];
  const closes =
    season.closesOn === null
      ? []
      : [
          translate(
            locale,
            guardian === undefined
              ? 'season.invitation.closes'
              : 'season.invitation.guardian.closes',
            { ...words, closes: dayText(season.closesOn, locale) },
          ),
        ];
  const layout = renderLayout({
    locale,
    orgName: settings.orgName,
    heading: translate(
      locale,
      guardian === undefined ? 'season.invitation.heading' : 'season.invitation.guardian.heading',
    ),
    paragraphs: [[hello, ...dates].join(' '), ...closes],
    action: {
      label: translate(locale, 'season.invitation.action'),
      href: new URL(`/apply/${encodeURIComponent(season.slug)}`, settings.appOrigin).href,
    },
    footerLink: {
      label: translate(locale, 'campaign.mail.unsubscribe'),
      href: invitation.unsubscribe,
    },
    allowedOrigins: settings.allowedOrigins,
  });
  return parseQueuedMessage({
    priority: 'bulk',
    kind: guardian === undefined ? INVITATION : GUARDIAN_INVITATION,
    recipient: invitation.address,
    locale,
    subject: translate(
      locale,
      guardian === undefined ? 'season.invitation.subject' : 'season.invitation.guardian.subject',
      words,
    ),
    ...layout,
    ...(settings.replyTo === undefined ? {} : { replyTo: settings.replyTo }),
    listUnsubscribe: invitation.unsubscribe,
  });
}
