/**
 * The delivery of campaigns and newsletter notices (docs/slices/P2-08.md), run by the worker's job
 * `campaign-delivery` under the system context of that name, inside the job's transaction.
 *
 * A run starts every campaign whose moment has come (a notice fixes the live subscribers as its recipients
 * then), and queues at most `batch` messages, the campaigns that started first first. Each message is
 * rendered for its reader now, in their language or the fallback, with the season's values of now and its
 * own unsubscribe link, and queued `bulk`; the outbox's lane then holds it to the limits of P-146. A reader
 * whose text names a variable without a value is skipped (choice 4). Before each message the job asks the
 * database again whether the reader may still be written to (`campaign_recipient_stop`, 0069 and 0076): a
 * person who stopped campaigns since the schedule is skipped `opted_out`, a subscriber who left `left`, and
 * `refused` an address put on the suppression list or a person suspended since (docs/hardening.md, review H6,
 * X-suspended.4). A message the outbox does not take is skipped `refused` too. The schedule fixed the
 * recipients up to a year ahead, and a campaign is sent over several runs, so the opt-out read at the schedule
 * alone let a later one through (docs/hardening.md, P2-08.1).
 * A campaign with no reader left waiting is `sent`. A notice of an event (docs/slices/P4-07.md, choice 9) is
 * written from the event as the public site shows it; one the site no longer shows skips its readers.
 *
 * A run also tells of the announcements for teams that were written while an evening on the big screen lasted, once it
 * is over (`announcement_waiting_notices`, 0099).
 */
import type { Queryable } from '@platform/db/context';
import { isLocale, type Locale } from '@platform/i18n';

import { enqueue } from '../outbox.ts';
import type { TemplateSettings } from '../settings.ts';
import {
  eventNoticeLayout,
  isNewsletterNotice,
  type NoticeEvent,
  noticeLayout,
  readNoticeEvent,
} from './newsletter.ts';
import {
  type CampaignSeason,
  type CampaignTexts,
  campaignLayout,
  linkOrigins,
  readCampaignSeason,
  readerValues,
  resolveCampaign,
} from './texts.ts';
import { makeUnsubscribe } from './unsubscribe.ts';

/** The most messages one run queues. */
export const DELIVERY_BATCH = 100;

export interface DeliveryRun {
  started: number;
  queued: number;
  skipped: number;
  finished: number;
  /** The announcements told of after an evening on the big screen. */
  told: number;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function textsOf(value: unknown): CampaignTexts {
  const texts: CampaignTexts = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return texts;
  for (const [locale, text] of Object.entries(value)) {
    if (isLocale(locale) && typeof text === 'string') texts[locale] = text;
  }
  return texts;
}

interface Sending {
  id: string;
  kind: 'campaign' | 'newsletter';
  season_id: string | null;
  subject: unknown;
  body: unknown;
  fallback_locale: string;
  notice: string | null;
  event_id: string | null;
}

interface Waiting {
  id: string;
  person_id: string | null;
  subscription_id: string | null;
  email: string;
  locale: string;
  region_key: string | null;
  given_name: string | null;
}

/**
 * Why no message goes to a waiting reader now, as `campaign_recipient_stop` (0076) answers the job: `refused`
 * is a suppressed address or a suspended person.
 */
type Stop = 'opted_out' | 'left' | 'refused';

/** Asks the database whether `reader` stopped campaigns, left, or is suppressed or suspended since the schedule. */
async function stopOf(client: Queryable, reader: string): Promise<Stop | null> {
  const [row] = rowsOf<{ stop: string | null }>(
    await client.query(`select campaign_recipient_stop($1) as stop`, [reader]),
  );
  const stop = row?.stop ?? null;
  return stop === 'opted_out' || stop === 'left' || stop === 'refused' ? stop : null;
}

/** Starts the campaigns that are due; a notice fixes the live, confirmed subscribers as its recipients. */
async function startDue(client: Queryable): Promise<number> {
  const started = rowsOf<{ id: string; kind: string }>(
    await client.query(
      `update campaign set state = 'sending', started_at = now(), updated_at = now()
        where state = 'scheduled' and scheduled_at <= now()
       returning id::text as id, kind`,
    ),
  );
  for (const campaign of started) {
    if (campaign.kind !== 'newsletter') continue;
    await client.query(
      `insert into campaign_recipient (campaign_id, subscription_id, email, locale, state)
       select $1, s.id, s.email, s.locale, 'waiting'
         from newsletter_subscription s
        where s.unsubscribed_at is null and s.confirmed_at is not null`,
      [campaign.id],
    );
    await client.query(
      `update campaign
          set recipients = (select count(*) from campaign_recipient r where r.campaign_id = $1)
        where id = $1`,
      [campaign.id],
    );
  }
  return started.length;
}

/** Marks a reader skipped, and why. */
async function skip(client: Queryable, id: string, why: string): Promise<void> {
  await client.query(
    `update campaign_recipient set state = 'skipped', skipped = $2 where id = $1`,
    [id, why],
  );
}

/** The message of one reader, or the reason none goes: a variable without a value. */
async function messageFor(
  client: Queryable,
  options: {
    campaign: Sending;
    season: CampaignSeason | null;
    event: NoticeEvent | null;
    reader: Waiting;
    settings: TemplateSettings;
  },
): Promise<
  | { subject: string; html: string; text: string; locale: Locale; unsubscribe: string }
  | 'unresolved'
> {
  const { campaign, season, event, reader, settings } = options;
  const locale: Locale = isLocale(reader.locale) ? reader.locale : 'en';
  const fallback: Locale = isLocale(campaign.fallback_locale) ? campaign.fallback_locale : 'en';
  if (campaign.kind === 'newsletter' && campaign.notice === 'event') {
    if (event === null) return 'unresolved';
    const link = await makeUnsubscribe(client, {
      appOrigin: settings.appOrigin,
      locale,
      campaign: campaign.id,
      subscription: reader.subscription_id ?? undefined,
    });
    const message = eventNoticeLayout({ event, locale, settings, unsubscribe: link });
    return { ...message, locale, unsubscribe: link };
  }
  if (campaign.kind === 'newsletter') {
    if (season === null || !isNewsletterNotice(campaign.notice)) return 'unresolved';
    const link = await makeUnsubscribe(client, {
      appOrigin: settings.appOrigin,
      locale,
      campaign: campaign.id,
      subscription: reader.subscription_id ?? undefined,
    });
    const message = noticeLayout({
      notice: campaign.notice,
      facts: season.facts,
      locale,
      settings,
      unsubscribe: link,
    });
    return { ...message, locale, unsubscribe: link };
  }
  const resolved = resolveCampaign({
    subject: textsOf(campaign.subject),
    body: textsOf(campaign.body),
    fallback,
    locale,
    values: readerValues({
      season,
      locale,
      region: reader.region_key,
      name: reader.given_name,
      origins: linkOrigins(settings),
    }),
    lenient: false,
  });
  if (resolved === null || resolved === undefined) return 'unresolved';
  const link = await makeUnsubscribe(client, {
    appOrigin: settings.appOrigin,
    locale: resolved.locale,
    campaign: campaign.id,
    person: reader.person_id ?? undefined,
  });
  const layout = campaignLayout({ resolved, settings, unsubscribe: link });
  return { subject: resolved.subject, ...layout, locale: resolved.locale, unsubscribe: link };
}

/**
 * One run: the due campaigns started, then up to `batch` readers of the campaigns that are sending, each
 * inside a savepoint so that a message the outbox refuses skips its reader and holds no other back.
 */
export async function deliverCampaigns(
  client: Queryable,
  settings: TemplateSettings,
  batch: number = DELIVERY_BATCH,
): Promise<DeliveryRun> {
  const [waited] = rowsOf<{ told: number }>(
    await client.query(`select announcement_waiting_notices() as told`),
  );
  const run: DeliveryRun = {
    started: await startDue(client),
    queued: 0,
    skipped: 0,
    finished: 0,
    told: waited?.told ?? 0,
  };
  const sending = rowsOf<Sending>(
    await client.query(
      `select id::text as id, kind, season_id::text as season_id, subject, body, fallback_locale, notice,
              event_id::text as event_id
         from campaign where state = 'sending' order by started_at, id`,
    ),
  );
  let room = batch;
  for (const campaign of sending) {
    if (room <= 0) break;
    const season =
      campaign.season_id === null ? null : await readCampaignSeason(client, campaign.season_id);
    const event =
      campaign.event_id === null ? null : await readNoticeEvent(client, campaign.event_id);
    const readers = rowsOf<Waiting>(
      await client.query(
        `select r.id::text as id, r.person_id::text as person_id,
                r.subscription_id::text as subscription_id, r.email, r.locale, r.region_key, r.given_name
           from campaign_recipient r
          where r.campaign_id = $1 and r.state = 'waiting'
            -- A message for a team waits for each person until they have opened theirs (0090).
            and not campaign_recipient_waits(r.id)
          order by r.created_at, r.id
          limit $2
          for update of r skip locked`,
        [campaign.id, room],
      ),
    );
    for (const reader of readers) {
      room -= 1;
      const stop = await stopOf(client, reader.id);
      if (stop !== null) {
        await skip(client, reader.id, stop);
        run.skipped += 1;
        continue;
      }
      await client.query('savepoint campaign_reader');
      try {
        const message = await messageFor(client, { campaign, season, event, reader, settings });
        if (message === 'unresolved') {
          await client.query('release savepoint campaign_reader');
          await skip(client, reader.id, 'unresolved');
          run.skipped += 1;
          continue;
        }
        const outbox = await enqueue(client, {
          priority: 'bulk',
          kind: campaign.kind,
          recipient: reader.email,
          locale: message.locale,
          subject: message.subject,
          text: message.text,
          html: message.html,
          listUnsubscribe: message.unsubscribe,
        });
        await client.query(
          `update campaign_recipient set state = 'queued', outbox_id = $2, queued_at = now()
            where id = $1`,
          [reader.id, outbox],
        );
        await client.query('release savepoint campaign_reader');
        run.queued += 1;
      } catch {
        // The reader's message did not pass the outbox (an address out of its form, an unsubscribe address
        // not on https): skipped, the run goes on.
        await client.query('rollback to savepoint campaign_reader');
        await client.query('release savepoint campaign_reader');
        await skip(client, reader.id, 'refused');
        run.skipped += 1;
      }
    }
    const [left] = rowsOf<{ waiting: boolean }>(
      await client.query(
        `select exists (select from campaign_recipient where campaign_id = $1 and state = 'waiting')
                as waiting`,
        [campaign.id],
      ),
    );
    if (left?.waiting !== true) {
      await client.query(
        `update campaign set state = 'sent', sent_at = now(), updated_at = now()
          where id = $1 and state = 'sending'`,
        [campaign.id],
      );
      run.finished += 1;
    }
  }
  return run;
}
