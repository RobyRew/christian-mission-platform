/**
 * The reminder of a contribution alone (docs/slices/P1-22.md, section 4, "Remind"): whom it would reach, and the
 * sending, both under `contributions.set`, where the store names nothing else that is missing
 * (packages/apply/src/staff/remind.ts). Everything somebody misses is reminded from People, under `campaigns.send`
 * (../../applications/remind.ts), whose question and words these take.
 */
import {
  type AskedReminders,
  askReminders,
  type LeftOut,
  sendReminder,
} from '@platform/apply/staff/remind';
import type { Actor } from '@platform/core/access/authorize';
import type pg from 'pg';

import { templateSettings } from '../../../mail.ts';
import type { AppSettings } from '../../../settings.ts';
import { asStaff } from '../../../staff.ts';

export function askOwed(
  pool: pg.Pool,
  actor: Actor,
  settings: AppSettings,
  applications: readonly string[],
): Promise<AskedReminders> {
  return asStaff(pool, actor, 'contributions.set', (client) =>
    askReminders(client, { applications, settings: templateSettings(settings) }),
  );
}

/**
 * Reminds each on its own, in the order given. Gives how many emails left; the others were named with why by the
 * question before. A failure that is no refusal ends the run: the emails before it are kept, and pressing again writes
 * to nobody twice.
 */
export async function remindOwed(
  pool: pg.Pool,
  actor: Actor,
  settings: AppSettings,
  applications: readonly string[],
): Promise<{ sent: number; left: ReadonlyMap<string, LeftOut> }> {
  let sent = 0;
  const left = new Map<string, LeftOut>();
  for (const id of applications) {
    const taken = await asStaff(pool, actor, 'contributions.set', (client) =>
      sendReminder(client, { application: id, settings: templateSettings(settings) }),
    );
    if (taken.left === null) sent += 1;
    else left.set(id, taken.left);
  }
  return { sent, left };
}
