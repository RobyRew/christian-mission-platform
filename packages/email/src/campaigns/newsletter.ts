/**
 * The newsletter (docs/slices/P2-08.md; COM-04; D-19): its subscribers, which staff holding
 * `newsletter.manage` for the organisation see and remove at a subscriber's request; the notice of a season
 * that the person who moves it into a public state asks for (choices 6 and 7); and the words of that notice,
 * which the job writes from the season when it sends.
 */
import { isId } from '@platform/core/access/scopes';
import { type SeasonFacts, seasonValues } from '@platform/core/season/variables';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';
import { isLocale, type Locale, type MessageKey, translate } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

import { renderLayout } from '../layout.ts';
import type { TemplateSettings } from '../settings.ts';
import { CampaignError, refusing } from './errors.ts';
import { fillKnown, linkOrigins, type ResolvedCampaign } from './texts.ts';

export type SubscriptionSource = 'application' | 'box';

export interface Subscriber {
  id: string;
  email: string;
  locale: Locale;
  source: SubscriptionSource;
  confirmedAt: Date | null;
  createdAt: Date;
}

export interface Subscribers {
  /** The subscribers who have not left, the newest first. */
  live: Subscriber[];
  /** How many have left. */
  left: number;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * How many subscribers a notice reaches: those who confirmed and have not left. In a context made for
 * `newsletter.manage`, for the question before a season is announced or opened; a count reads no address.
 */
export async function countSubscribers(client: Queryable): Promise<number> {
  const [row] = rowsOf<{ count: number }>(
    await client.query(
      `select count(*)::int as count from newsletter_subscription
        where unsubscribed_at is null and confirmed_at is not null`,
    ),
  );
  return row?.count ?? 0;
}

/** The subscribers the context reads (`newsletter.manage` for the organisation). */
export async function listSubscribers(client: Queryable): Promise<Subscribers> {
  const rows = rowsOf<{
    id: string;
    email: string;
    locale: string;
    source: SubscriptionSource;
    confirmed_at: Date | null;
    created_at: Date;
  }>(
    await client.query(
      `select id::text as id, email, locale, source, confirmed_at, created_at
         from newsletter_subscription
        where unsubscribed_at is null
        order by created_at desc, id`,
    ),
  );
  const [left] = rowsOf<{ count: number }>(
    await client.query(
      `select count(*)::int as count from newsletter_subscription where unsubscribed_at is not null`,
    ),
  );
  // The addresses are a detail read of personal data (03 §5, note 6).
  await recordAccess(client, {
    kind: 'read',
    subject: 'newsletter_subscription',
    filter: { live: true },
    rowCount: rows.length,
  });
  return {
    live: rows.map((row) => ({
      id: row.id,
      email: row.email,
      locale: isLocale(row.locale) ? row.locale : 'en',
      source: row.source,
      confirmedAt: row.confirmed_at,
      createdAt: row.created_at,
    })),
    left: left?.count ?? 0,
  };
}

/** Marks a subscriber as left, at their request: the row stays as the record of it. */
export async function removeSubscriber(client: Queryable, id: string): Promise<void> {
  if (!isId(id)) throw new CampaignError('not_found');
  const result = await refusing(async () =>
    client.query(
      `update newsletter_subscription set unsubscribed_at = now()
        where id = $1 and unsubscribed_at is null`,
      [id],
    ),
  );
  const { rowCount } = result as { rowCount?: number | null };
  if (rowCount !== 1) throw new CampaignError('not_found');
  await recordChange(client, {
    action: 'newsletter.remove',
    entity: 'newsletter_subscription',
    entityId: id,
    fields: ['unsubscribed_at'],
  });
}

export type NewsletterNotice = 'announced' | 'registration_open';

export function isNewsletterNotice(value: unknown): value is NewsletterNotice {
  return value === 'announced' || value === 'registration_open';
}

/**
 * Asks for the notice of a season that has just moved into `notice`, in a context made for `seasons.manage`
 * that reaches it (`newsletter_notice_request`). True when one was made, false when one was asked before.
 */
export async function requestNewsletterNotice(
  client: Queryable,
  input: { season: string; notice: NewsletterNotice },
): Promise<boolean> {
  if (!isId(input.season)) throw new CampaignError('not_found');
  const [row] = rowsOf<{ made: string | null }>(
    await refusing(async () =>
      client.query(`select newsletter_notice_request($1, $2)::text as made`, [
        input.season,
        input.notice,
      ]),
    ),
  );
  const made = row?.made ?? null;
  if (made !== null) {
    await recordChange(client, {
      action: 'newsletter.notice',
      entity: 'campaign',
      entityId: made,
      fields: ['kind', 'season_id', 'notice', 'state', 'scheduled_at'],
    });
  }
  return made !== null;
}

/** The message keys of a notice: its subject, heading, the paragraphs that may each be left out, its action. */
const NOTICE_WORDS: Readonly<
  Record<
    NewsletterNotice,
    {
      subject: MessageKey;
      heading: MessageKey;
      paragraphs: readonly MessageKey[];
      action: MessageKey;
    }
  >
> = {
  announced: {
    subject: 'newsletter.notice.announced.subject',
    heading: 'newsletter.notice.announced.heading',
    paragraphs: ['newsletter.notice.announced.dates', 'newsletter.notice.announced.opens'],
    action: 'newsletter.notice.announced.action',
  },
  registration_open: {
    subject: 'newsletter.notice.registration_open.subject',
    heading: 'newsletter.notice.registration_open.heading',
    paragraphs: [
      'newsletter.notice.registration_open.dates',
      'newsletter.notice.registration_open.closes',
      'newsletter.notice.registration_open.age',
    ],
    action: 'newsletter.notice.registration_open.action',
  },
};

/**
 * The words of a notice in `locale`, filled from the season: a paragraph whose dates the season does not give
 * is left out, so the notice never shows a variable as written.
 */
export function noticeWords(
  notice: NewsletterNotice,
  facts: SeasonFacts,
  locale: Locale,
): ResolvedCampaign & { action: string } {
  const words = NOTICE_WORDS[notice];
  const values = seasonValues(facts, locale);
  const fill = (key: MessageKey): string => fillKnown(translate(locale, key), values);
  const complete = (text: string): boolean => !/\{[a-z][a-z0-9_.-]*\}/.test(text);
  return {
    locale,
    subject: fill(words.subject),
    paragraphs: words.paragraphs.map(fill).filter(complete),
    unresolved: [],
    action: translate(locale, words.action),
  };
}

/**
 * The message of a notice: the base template with its heading, its paragraphs, a button to the public site's
 * mission page and the unsubscribe link in the footer.
 */
export function noticeLayout(options: {
  notice: NewsletterNotice;
  facts: SeasonFacts;
  locale: Locale;
  settings: TemplateSettings;
  unsubscribe: string;
}): { subject: string; html: string; text: string } {
  const words = noticeWords(options.notice, options.facts, options.locale);
  const values = seasonValues(options.facts, options.locale);
  const heading = fillKnown(
    translate(options.locale, NOTICE_WORDS[options.notice].heading),
    values,
  );
  const layout = renderLayout({
    locale: options.locale,
    orgName: options.settings.orgName,
    heading,
    paragraphs: words.paragraphs,
    action: {
      label: words.action,
      href: new URL('/#mission', linkOrigins(options.settings).web).href,
    },
    footerLink: {
      label: translate(options.locale, 'campaign.mail.unsubscribe'),
      href: options.unsubscribe,
    },
    allowedOrigins: options.settings.allowedOrigins,
  });
  return { subject: words.subject, ...layout };
}

/**
 * An event told to the subscribers (docs/slices/P4-07.md, choice 9), as the delivery job reads it from the
 * public view `event_public`: its title per language, its place, its instants and its zone.
 */
export interface NoticeEvent {
  title: Record<string, string>;
  place: string | null;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  timeZone: string;
}

/**
 * When an event is, in `locale` and in the event's zone, with the zone named: a day or a span of days for an
 * event of whole days (which ends at the midnight after its last day), else its start's day and hour.
 */
export function eventWhen(event: NoticeEvent, locale: Locale): string {
  if (event.allDay) {
    const days = new Intl.DateTimeFormat(siteDateLocale(locale), {
      dateStyle: 'long',
      timeZone: event.timeZone,
    });
    const last = new Date(event.endsAt.getTime() - 1);
    const first = days.format(event.startsAt);
    const end = days.format(last);
    return first === end ? first : days.formatRange(event.startsAt, last);
  }
  const moment = new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: event.timeZone,
  }).format(event.startsAt);
  return `${moment} (${event.timeZone})`;
}

/**
 * The message of an event's notice: its title as the heading, when and where, a button to the public site's
 * calendar and the unsubscribe link in the footer. The subject names the event.
 */
export function eventNoticeLayout(options: {
  event: NoticeEvent;
  locale: Locale;
  settings: TemplateSettings;
  unsubscribe: string;
}): { subject: string; html: string; text: string } {
  const { event, locale } = options;
  const title = event.title[locale] ?? event.title['en'] ?? '';
  const paragraphs = [
    translate(locale, 'newsletter.notice.event.when', { when: eventWhen(event, locale) }),
  ];
  if (event.place !== null) {
    paragraphs.push(translate(locale, 'newsletter.notice.event.where', { place: event.place }));
  }
  const layout = renderLayout({
    locale,
    orgName: options.settings.orgName,
    heading: title,
    paragraphs,
    action: {
      label: translate(locale, 'newsletter.notice.event.action'),
      href: new URL('/rules#dates', linkOrigins(options.settings).web).href,
    },
    footerLink: {
      label: translate(locale, 'campaign.mail.unsubscribe'),
      href: options.unsubscribe,
    },
    allowedOrigins: options.settings.allowedOrigins,
  });
  return { subject: translate(locale, 'newsletter.notice.event.subject', { title }), ...layout };
}

/** The public event a notice tells, or null when the public site no longer shows it or it was cancelled. */
export async function readNoticeEvent(
  client: Queryable,
  event: string,
): Promise<NoticeEvent | null> {
  const [row] = rowsOf<{
    title: Record<string, string>;
    place: string | null;
    starts_at: Date;
    ends_at: Date;
    all_day: boolean;
    time_zone: string;
    cancelled: boolean;
  }>(
    await client.query(
      `select title, place, starts_at, ends_at, all_day, time_zone, cancelled
         from event_public where id = $1`,
      [event],
    ),
  );
  if (row === undefined || row.cancelled) return null;
  return {
    title: row.title,
    place: row.place,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    allDay: row.all_day,
    timeZone: row.time_zone,
  };
}
