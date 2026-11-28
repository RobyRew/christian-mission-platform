/**
 * Starts the mail lane of docs/slices/P0-08.md with its own pool and its SMTP mailer (decision 21).
 */
import type { Logger } from '@platform/core/log';
import { createPool } from '@platform/db/client';
import { createSmtpMailer } from '@platform/email/mailer';

import type { MailConfig } from './config.ts';
import { failureFields, startLane } from './lane.ts';

/**
 * The most connections the lane's pool holds open. A step keeps one for the lane's lock from its start to
 * its end (ruling 2 of the review) and runs its other statements on the second, one transaction at a time;
 * bounce handling takes that second connection while the step holds no other transaction open.
 */
const MAIL_POOL_SIZE = 2;

/**
 * Opens the lane's pool, makes the SMTP mailer, starts the lane and logs `mail lane on`. The pool's
 * `error` event (an idle connection the server closed, or one out of the pool, which `createPool` passes
 * on) is logged as `mail lane failed` rather than ending the process; the listener stays for as long as
 * the pool lives. `stop()` stops the lane, closes the mailer and ends the pool.
 */
export function startMail(config: MailConfig, log: Logger): { stop(): Promise<void> } {
  const pool = createPool(config.databaseUrl, MAIL_POOL_SIZE);
  pool.on('error', (error: unknown) => {
    log.error('mail lane failed', failureFields(error));
  });
  const mailer = createSmtpMailer(config.smtp);
  const lane = startLane({ pool, mailer, config, log });
  log.info('mail lane on');
  return {
    async stop(): Promise<void> {
      await lane.stop();
      await mailer.close();
      await pool.end();
    },
  };
}
