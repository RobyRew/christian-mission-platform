/**
 * The kinds of notification (COM-09; docs/slices/P2-12.md). The table's check in 0043_notifications_push.sql
 * holds the same list, and so does the check of `notification_pref`, where a kind is muted.
 */

/** Every kind the table takes. */
export const NOTIFY_KINDS = [
  'announcement',
  'application_status',
  'team_published',
  'chat_message',
  'task_assigned',
  'task_due',
  'event_reminder',
] as const;

export type NotifyKind = (typeof NOTIFY_KINDS)[number];

/**
 * The kinds something writes today, in the order the settings list them: an announcement, a decision on an
 * application, the publication of the teams. The slices of chat, tasks and reminders add theirs here when
 * they write them, so that no switch is drawn for what nothing sends yet.
 */
export const WRITTEN_KINDS: readonly NotifyKind[] = [
  'announcement',
  'application_status',
  'team_published',
];

export function isNotifyKind(value: unknown): value is NotifyKind {
  return typeof value === 'string' && (NOTIFY_KINDS as readonly string[]).includes(value);
}
