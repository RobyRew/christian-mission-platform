/**
 * The moment a report's job counts up to (docs/slices/P2-13.md): the slot its schedule queued it for, kept in
 * the job's dedupe key `<name>:<slot>` (`fireSchedule`), so a job that ran late or was tried again still
 * reports on its own slot; a job queued in another way takes the latest slot of the schedule.
 */
import type { Queryable } from '@platform/db/context';
import { currentSlot, type Schedule } from '@platform/db/queue';

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

export async function slotOf(
  client: Queryable,
  job: string,
  schedule: Schedule<unknown>,
): Promise<Date> {
  const [row] = rowsOf<{ now: Date; key: string | null }>(
    await client.query(
      `select now() as now, (select dedupe_key from job where id = $1::bigint) as key`,
      [job],
    ),
  );
  const prefix = `${schedule.name}:`;
  const key = row?.key ?? '';
  if (key.startsWith(prefix)) {
    const slot = new Date(key.slice(prefix.length));
    if (!Number.isNaN(slot.getTime())) return slot;
  }
  return currentSlot(schedule, row?.now ?? new Date());
}

/** Whether a moment falls on a Monday in UTC: the day of the weekly reports. */
export function isMonday(moment: Date): boolean {
  return moment.getUTCDay() === 1;
}
