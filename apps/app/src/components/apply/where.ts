/**
 * Why a season takes no applications (docs/slices/P1-12.md, ruling 42). Pure.
 */
import type { ApplySeason } from './season.ts';

/** Today in `timeZone`, as `YYYY-MM-DD`. */
function dayIn(timeZone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((each) => each.type === type)?.value ?? '';
  return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
}

/**
 * Why a season takes no applications (ruling 42): not open yet, with the day it opens when one is set and
 * still to come, or closed. Days are compared in the season's own zone, as the database compares them.
 */
export function whyNot(
  season: Pick<ApplySeason, 'state' | 'timeZone' | 'registrationOpensOn' | 'registrationClosesOn'>,
  now: Date,
): { why: 'early'; opensOn: string | undefined } | { why: 'closed' } {
  const today = dayIn(season.timeZone, now);
  const { registrationOpensOn: opens, registrationClosesOn: closes } = season;
  if (season.state !== 'announced' && season.state !== 'registration_open') {
    return { why: 'closed' };
  }
  if (opens !== null && opens > today) return { why: 'early', opensOn: opens };
  if (closes !== null && closes < today) return { why: 'closed' };
  return { why: 'early', opensOn: undefined };
}
