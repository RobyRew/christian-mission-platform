/**
 * What this worker runs on the queue (docs/slices/P0-09.md): a handler for each job kind it knows, and the
 * schedules that queue jobs of those kinds. The kinds themselves are declared in `@platform/db/queue`, so
 * that `app` and `worker` share one definition of each; a slice that adds a kind adds its handler to
 * `handlersFor` and, for work on a schedule, an entry to `SCHEDULES`.
 */
import type { Logger } from '@platform/core/log';
import type { PoolClient } from '@platform/db/client';
import type { Context } from '@platform/db/context';
import {
  defineSchedule,
  type JobKind,
  MEDIA_PROCESSING_JOB,
  type Schedule,
  SEASON_ADVANCE_JOB,
} from '@platform/db/queue';
import type { PushKeys } from '@platform/email/notify/webpush';
import type { TemplateSettings } from '@platform/email/settings';
import type { ChatService } from '@platform/season/chat/settings';
import type { ReaderService } from '@platform/season/finance/reader-service';
import type { RateSourceSettings } from '@platform/season/finance/source';

import { NEWSLETTER_CONFIRM_SCHEDULE, newsletterConfirmHandler } from '../campaigns/confirm.ts';
import { CAMPAIGN_DELIVERY_SCHEDULE, campaignDeliveryHandler } from '../campaigns/delivery.ts';
import { CHAT_PROVISIONING_SCHEDULE, chatProvisioningHandler } from '../chat/provision.ts';
import {
  ERASURE_SCHEDULE,
  erasureHandler,
  RETENTION_SCHEDULE,
  retentionHandler,
} from '../lifecycle/retention.ts';
import { FX_RATES_SCHEDULE, fxRatesHandler } from '../finance/rates.ts';
import {
  MONEY_PACK_EXPIRY_SCHEDULE,
  moneyPackExpiryHandler,
  moneyPackHandler,
} from '../finance/packs.ts';
import { receiptReadingHandler } from '../finance/reading.ts';
import { mediaHandler } from '../media.ts';
import { SOCIAL_SYNC_SCHEDULE, socialSyncHandler } from '../social/sync.ts';
import { alertsHandler, CONTACT_ALERTS_SCHEDULE } from '../notices/alerts.ts';
import { APPLICATION_DIGEST_SCHEDULE, digestHandler } from '../notices/digest.ts';
import { PUSH_DELIVERY_SCHEDULE, pushHandler } from '../notices/push.ts';
import { HEALTH_REPORT_SCHEDULE, healthHandler } from '../reports/health.ts';
import { probeHandler, SYSTEM_PROBE_SCHEDULE } from '../reports/probe.ts';
import { STATISTICS_REPORT_SCHEDULE, weeklyHandler } from '../reports/weekly.ts';
import { PAGE_SCHEDULE_SCHEDULE, pageScheduleHandler } from './page-schedule.ts';
import { TASK_DUE_SCHEDULE, taskDueHandler } from '../notices/task-due.ts';
import { SURVEY_REMINDERS_SCHEDULE, surveyRemindersHandler } from '../notices/survey-reminders.ts';
import { EVENT_REMINDERS_SCHEDULE, eventRemindersHandler } from '../notices/event-reminders.ts';
import {
  DELEGATION_NOTICES_SCHEDULE,
  delegationNoticesHandler,
} from '../notices/delegation-notices.ts';
import { TEAM_OPENINGS_SCHEDULE, teamOpeningsHandler } from '../notices/team-openings.ts';
import { seasonAdvanceHandler } from './season-advance.ts';
import {
  type PicturesConfig,
  SEASON_PICTURES_SCHEDULE,
  seasonPicturesHandler,
} from './season-pictures.ts';

export interface JobHandler<P> {
  kind: JobKind<P>;
  /**
   * Does the job's work. For a kind whose `transaction` is `'job'`, `client` is inside the job's
   * transaction, which carries `context` and in which the loop marks the job done; for an `'own'` kind it
   * is in no transaction, and the handler opens `withContext` with `context` where it needs one.
   * A `'job'` handler that ends that transaction itself (the money pack's failure, which reads the pack's
   * row afresh in one of its own) opens a plain one again before it returns or throws, for the loop to end.
   */
  handle(
    job: { id: string; payload: P; attempt: number },
    tools: { client: PoolClient; context: Context; log: Logger },
  ): Promise<void>;
}

/**
 * The handlers of this worker. Image processing needs the private file store, so without its directory
 * the `media-processing` kind has no handler, and its jobs are neither queued by a schedule nor claimed.
 * The `season-advance` handler needs the database alone, and this is called only when the worker runs the
 * queue, which it does only with a database, so it is always given. The two staff notices
 * (docs/slices/P1-14.md, decision 24) need the settings their messages are written from, and have no handler
 * without them.
 */
export function handlersFor(options: {
  privateDir: string | undefined;
  /** The public store, which loses the copies the erasures left; without it they wait (docs/hardening.md, H7). */
  publicDir?: string | undefined;
  notices?: TemplateSettings | undefined;
  /** The keys of web push (docs/slices/P2-12.md); without them the `push-delivery` kind has no handler. */
  push?: PushKeys | undefined;
  /** The chat service (docs/slices/P2-14.md); without it the `chat-provisioning` kind has no handler. */
  chat?: ChatService | undefined;
  /** The source of the daily rates (docs/slices/P3-03.md); without it the `fx-rates` kind has no handler. */
  rates?: RateSourceSettings | undefined;
  /**
   * The pictures of the featured season (docs/slices/P1-21.md): without the public store the `season-pictures` kind
   * has no handler.
   */
  pictures?: PicturesConfig | undefined;
}): readonly JobHandler<unknown>[] {
  const handlers: JobHandler<unknown>[] = [];
  if (options.privateDir !== undefined) handlers.push(mediaHandler(options.privateDir));
  // The sync of the social posts keeps their pictures in the private store (docs/slices/P2-09.md).
  if (options.privateDir !== undefined) handlers.push(socialSyncHandler(options.privateDir));
  handlers.push(seasonAdvanceHandler());
  // Scheduled publications of pages need the database alone (docs/slices/P2-10.md).
  handlers.push(pageScheduleHandler());
  // The notices of tasks falling due need the database alone (docs/slices/P3-05.md).
  handlers.push(taskDueHandler());
  // The reminders of events need the database alone too (docs/slices/P4-07.md).
  handlers.push(eventRemindersHandler());
  // The retention periods and the erasures need the database; the private store, when there is one, loses
  // the files they freed, and the public one their copies (docs/slices/P4-02.md).
  handlers.push(
    retentionHandler(options.privateDir),
    erasureHandler(options.privateDir, options.publicDir),
  );
  // The packs of receipt photographs live in the private store: without it none is made, and their expiry
  // has no file to remove (docs/slices/P4-09.md).
  if (options.privateDir !== undefined) {
    handlers.push(moneyPackHandler(options.privateDir), moneyPackExpiryHandler(options.privateDir));
  }
  if (options.notices !== undefined) {
    handlers.push(digestHandler(options.notices), alertsHandler(options.notices));
    // Campaigns and newsletter notices are written from the same settings (docs/slices/P2-08.md).
    handlers.push(campaignDeliveryHandler(options.notices));
    // The confirmations of the newsletter box are written from them too (docs/slices/P1-S3.md).
    handlers.push(newsletterConfirmHandler(options.notices));
    // The probes, the health email and the weekly statistics email ask the same origins and write the
    // same way (docs/slices/P2-13.md).
    handlers.push(
      probeHandler(options.notices),
      healthHandler(options.notices),
      weeklyHandler(options.notices),
    );
    // The automatic reminders of surveys email from them too (docs/slices/P4-06.md).
    handlers.push(surveyRemindersHandler(options.notices));
    // The emails of delegations are written from them too (docs/slices/P4-07.md).
    handlers.push(delegationNoticesHandler(options.notices));
    // The word that a team is ready is written from them too (docs/slices/P1-24.md).
    handlers.push(teamOpeningsHandler(options.notices));
  }
  if (options.push !== undefined) handlers.push(pushHandler(options.push));
  if (options.chat !== undefined) handlers.push(chatProvisioningHandler(options.chat));
  if (options.rates !== undefined) handlers.push(fxRatesHandler(options.rates));
  // In this lane, so that no picture is drawn while an upload is encoded (docs/slices/P1-21.md, "The job").
  if (options.pictures !== undefined) handlers.push(seasonPicturesHandler(options.pictures));
  return handlers;
}

/**
 * The handlers of the second lane: the readings of receipts (docs/slices/P3-02.md), whose service may take
 * forty seconds to answer. The loop runs one job at a time, so in the first lane each reading would hold every
 * notice, picture and reminder for as long. Without a reading service, or the private store its photographs are
 * in, there is none and the lane does not run.
 */
export function slowHandlersFor(options: {
  privateDir: string | undefined;
  reader?: ReaderService | undefined;
}): readonly JobHandler<unknown>[] {
  if (options.reader === undefined || options.privateDir === undefined) return [];
  return [receiptReadingHandler(options.reader, options.privateDir)];
}

/**
 * Every schedule this build knows. Each falls at the instants `offset + k × everySeconds` since the Unix
 * epoch, in UTC (decision 7). The `media-processing` schedule falls every 30 seconds, the interval of the
 * timer it replaces; `season-advance` every 300 seconds (docs/slices/P1-01.md, decision 8);
 * `application-digest` once a day at its hour, and `contact-alerts` every 60 seconds (docs/slices/P1-14.md,
 * decisions 17 and 20); `campaign-delivery` every 60 seconds (docs/slices/P2-08.md); `page-schedule` every 60
 * seconds (docs/slices/P2-10.md).
 */
export const SCHEDULES: readonly Schedule<unknown>[] = [
  defineSchedule({ name: 'media-processing', kind: MEDIA_PROCESSING_JOB, everySeconds: 30 }),
  defineSchedule({ name: 'season-advance', kind: SEASON_ADVANCE_JOB, everySeconds: 300 }),
  APPLICATION_DIGEST_SCHEDULE,
  CONTACT_ALERTS_SCHEDULE,
  CAMPAIGN_DELIVERY_SCHEDULE,
  PAGE_SCHEDULE_SCHEDULE,
  // docs/slices/P3-05.md: the notices of tasks falling due, every 900 seconds.
  TASK_DUE_SCHEDULE,
  // docs/slices/P4-07.md: the reminders of events, every 900 seconds.
  EVENT_REMINDERS_SCHEDULE,
  // docs/slices/P2-12.md: the web push of notifications, every 30 seconds.
  PUSH_DELIVERY_SCHEDULE,
  SOCIAL_SYNC_SCHEDULE,
  // docs/slices/P2-13.md: the probes every 300 seconds, the health email daily at 06:30 UTC, the statistics
  // email's daily slot at 07:00 UTC, which sends on Mondays.
  SYSTEM_PROBE_SCHEDULE,
  HEALTH_REPORT_SCHEDULE,
  STATISTICS_REPORT_SCHEDULE,
  // docs/slices/P1-S3.md: the confirmations of the newsletter box, every 30 seconds.
  NEWSLETTER_CONFIRM_SCHEDULE,
  // docs/slices/P2-14.md: the chat's rosters, reset requests and unread totals, every 60 seconds.
  CHAT_PROVISIONING_SCHEDULE,
  // docs/slices/P3-03.md: the daily exchange rates, daily at 11:00 UTC.
  FX_RATES_SCHEDULE,
  // docs/slices/P4-02.md: the retention periods daily at 03:00 UTC, the erasures every 60 seconds.
  RETENTION_SCHEDULE,
  ERASURE_SCHEDULE,
  // docs/slices/P4-06.md: the automatic reminders of surveys, every hour.
  SURVEY_REMINDERS_SCHEDULE,
  // docs/slices/P4-07.md: the emails of delegations, every 60 seconds.
  DELEGATION_NOTICES_SCHEDULE,
  // docs/slices/P1-24.md: the word that a team is ready, every 60 seconds.
  TEAM_OPENINGS_SCHEDULE,
  // docs/slices/P4-09.md: the packs of receipt photographs past their day, every hour.
  MONEY_PACK_EXPIRY_SCHEDULE,
  // docs/slices/P1-21.md: the pictures of the featured season, every 30 seconds.
  SEASON_PICTURES_SCHEDULE,
];

/** The schedules whose kind has a handler among `handlers`: a schedule queues only work this worker runs. */
export function schedulesFor(
  handlers: readonly JobHandler<unknown>[],
): readonly Schedule<unknown>[] {
  const kinds = new Set(handlers.map((handler) => handler.kind.kind));
  return SCHEDULES.filter((schedule) => kinds.has(schedule.kind.kind));
}
