/**
 * The `fx-rates` job (docs/slices/P3-03.md, choice 7; 07 §4): once a day at 11:00 UTC, under the system
 * context `fx-rates`, the days of the last week that lack a rate of EUR, USD or RON are asked of the source
 * the setting `FX_RATES_URL` names, and the rates it gives are stored, a currency that has a rate of that day
 * keeping it. Each stored rate is in the audit trail as the job's; the database then rates again the
 * expenses not yet decided that the new rates reach.
 *
 * What is read is one transaction, and each day's rates are stored in a transaction of their own; the network
 * is asked between them, in none. A day the source does not answer, answers out of form, or whose rates the
 * database refuses is counted as failed and asked again at the next slot, and the other days keep theirs:
 * the rates of the whole round were stored in one transaction, so one day the database refused (a list that
 * stated `31.02.2026`) cost every other day of the round its rates (hardening review H5, P3-03.5).
 */
import { withContext } from '@platform/db/context';
import { defineSchedule, FX_RATES_JOB, type Schedule } from '@platform/db/queue';
import {
  type BankRate,
  dayOf,
  daysWithoutRate,
  storeBankRates,
} from '@platform/season/finance/rates';
import {
  fetchDailyRates,
  type RateFetcher,
  type RateSourceSettings,
} from '@platform/season/finance/source';

import type { JobHandler } from '../queue/kinds.ts';

export const FX_RATES_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'fx-rates',
  kind: FX_RATES_JOB,
  everySeconds: 86_400,
  atUtc: '11:00',
});

const CONTEXT = { system: 'fx-rates' } as const;

/**
 * Asks, stores and logs one round: one `rates fetched` line with the days asked, the rates stored and the
 * days that failed, when any day was asked; a round with nothing to ask writes no line.
 */
export function fxRatesHandler(
  settings: RateSourceSettings,
  options: { fetcher?: RateFetcher; now?: () => Date } = {},
): JobHandler<Record<string, never>> {
  return {
    kind: FX_RATES_JOB,
    async handle(_job, { client, log }) {
      const today = dayOf((options.now ?? (() => new Date()))());
      const days = await withContext(client, CONTEXT, (inner) => daysWithoutRate(inner, today));
      if (days.length === 0) return;
      const read: { day: string; rates: BankRate[] }[] = [];
      let failed = 0;
      for (const day of days) {
        try {
          const list = await fetchDailyRates(settings, day, options.fetcher);
          // A list states its day; one that states another day than the one asked is kept under its own.
          const stated = list.day !== null && list.day <= today ? list.day : day;
          if (list.rates.length > 0) read.push({ day: stated, rates: list.rates });
        } catch {
          failed += 1;
        }
      }
      let stored = 0;
      for (const each of read) {
        try {
          stored += await withContext(client, CONTEXT, (inner) =>
            storeBankRates(inner, each.day, each.rates),
          );
        } catch (error) {
          failed += 1;
          log.warn('rates not stored', {
            day: each.day,
            error: error instanceof Error ? error.name : 'unknown',
          });
        }
      }
      log.info('rates fetched', { asked: days.length, stored, failed });
    },
  };
}
