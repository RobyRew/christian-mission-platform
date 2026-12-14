/**
 * The reminders of events (docs/slices/P4-07.md, choices 1 to 3; COM-09, POR-05): under the system context
 * `reminders`, each event that is not cancelled tells, once per start, everyone whose portal calendar shows
 * it, from 08:00 in its zone on the day before it starts, through `notification_add`
 * (`event_reminder_notices` of 0058_more_gaps.sql). Runs in the caller's transaction.
 */
import type { Queryable } from '@platform/db/context';

/** Tells the people of the events that start tomorrow, and gives how many events were told. */
export async function tellEventsTomorrow(client: Queryable): Promise<number> {
  const result = (await client.query(`select event_reminder_notices() as told`)) as {
    rows: { told: number }[];
  };
  return result.rows[0]?.told ?? 0;
}
