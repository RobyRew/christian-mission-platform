/**
 * What the statistics page and the system page do (docs/slices/P2-13.md, choice 8): a person sets their own
 * cadence of the report the page offers, the weekly statistics email on the first and the health email on
 * the second, and only one they may take by `@platform/db/reports/prefs`. Each post runs in the page's
 * transaction; the change is recorded by the rule.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { Queryable } from '@platform/db/context';
import { ReportError } from '@platform/db/reports/errors';
import { type Report, setReportPref, takesReport } from '@platform/db/reports/prefs';

import { UnknownAction } from '../staff/form.ts';

/**
 * The post of a page that offers `report`: `action=cadence` with `cadence`. Gives the word of `?done=`. Any
 * other action is `UnknownAction`; a report the person may not take is `ReportError('not_taken')`.
 */
export async function performReportAction(
  client: Queryable,
  actor: Actor,
  report: Report,
  form: URLSearchParams,
): Promise<string> {
  if (form.get('action') !== 'cadence') throw new UnknownAction();
  if (!takesReport(actor, report)) throw new ReportError('not_taken');
  await setReportPref(client, actor.person, { report, cadence: form.get('cadence') ?? '' });
  return 'cadence';
}
