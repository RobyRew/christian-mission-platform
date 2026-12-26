/**
 * The kinds of notification (COM-09; docs/slices/P2-12.md). The table's check holds the same list, and so does
 * the check of `notification_pref`, where a kind is muted: 0043_notifications_push.sql, widened with a survey's
 * two kinds by 0058_more_gaps.sql (docs/slices/P4-07.md). `team_ready` took the place of the publication's kind in
 * 0089_team_opening.sql; it names no team, in no kind of season. `event_changed` came with 0094_calendar_links.sql.
 */

/** Every kind the table takes. */
export const NOTIFY_KINDS = [
  'announcement',
  'application_status',
  'team_ready',
  'chat_message',
  'task_assigned',
  'task_due',
  'event_reminder',
  'event_changed',
  'survey_open',
  'survey_reminder',
] as const;

export type NotifyKind = (typeof NOTIFY_KINDS)[number];

/**
 * The kinds something writes today, in the order the settings list them: an announcement, a decision on an
 * application, a team that is ready to be opened, a task given and a task due (0045_tasks.sql; docs/slices/P4-08.md),
 * the reminder of an event (docs/slices/P4-07.md), an event whose form said "Tell them now" (docs/slices/P1-24.md,
 * section 6) and a survey opened or reminded (docs/slices/P4-07.md). The slice of chat adds its
 * kind here when it writes it, so that no switch is drawn for what nothing sends yet.
 */
export const WRITTEN_KINDS: readonly NotifyKind[] = [
  'announcement',
  'application_status',
  'team_ready',
  'task_assigned',
  'task_due',
  'event_reminder',
  'event_changed',
  'survey_open',
  'survey_reminder',
];

export function isNotifyKind(value: unknown): value is NotifyKind {
  return typeof value === 'string' && (NOTIFY_KINDS as readonly string[]).includes(value);
}
