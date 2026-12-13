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
      href: new URL('/mission', linkOrigins(options.settings).web).href,
    },
    footerLink: {
      label: translate(options.locale, 'campaign.mail.unsubscribe'),
      href: options.unsubscribe,
    },
    allowedOrigins: options.settings.allowedOrigins,
  });
  return { subject: words.subject, ...layout };
}
