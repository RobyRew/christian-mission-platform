/**
 * The invented notifications and push device of the seed (docs/slices/P2-12.md): Nadia, leader of the North
 * team, was told of the two announcements of the featured season (she read the first), of her acceptance (read)
 * and of her team (not read), of the information evening the day before it (read) and of the leader evaluation
 * sent to her (not read; docs/slices/P4-07.md), and receives push on one phone. Every notification is marked pushed, so that a
 * worker with push keys sends nothing to the invented device.
 *
 * The ids of Nadia, her application, her team, the season and the announcements are the ones teams.ts and
 * campaigns.ts give them; this module repeats them as text so that it imports neither.
 */
import type { notification, pushSubscription } from '../schema.ts';

export type SeedNotification = typeof notification.$inferInsert & { id: string };
export type SeedPushSubscription = typeof pushSubscription.$inferInsert & { id: string };

/** What the notifications of the seed add, in the order `seed.ts` writes it. */
export interface SeedNotifications {
  notifications: readonly SeedNotification[];
  devices: readonly SeedPushSubscription[];
}

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const NADIA_APPLICATION = '5eed0203-0009-4000-8000-000000000001';
const TEAM_NORTH = '5eed0203-0021-4000-8000-000000000001';
const TRAINING_DAY = '5eed0208-0005-4000-8000-000000000001';
const PACKING_LIST = '5eed0208-0005-4000-8000-000000000002';
const INFORMATION_EVENING = '5eed0207-0001-4000-8000-000000000001';
const LEADER_EVALUATION = '5eed0307-0002-4000-8000-000000000002';

/** An id of this module: `5eed0212` (the slice), the kind of row, and its number. */
function id(kind: string, number: number): string {
  return `5eed0212-${kind}-4000-8000-${String(number).padStart(12, '0')}`;
}

export const SEED_NOTIFICATION_ROWS: readonly SeedNotification[] = [
  {
    id: id('0001', 1),
    personId: NADIA,
    kind: 'application_status',
    seasonId: SUMMER_CAMPS,
    subjectId: NADIA_APPLICATION,
    detail: 'accepted',
    createdAt: new Date('2026-11-25T10:00:00.000Z'),
    readAt: new Date('2026-11-25T18:30:00.000Z'),
    pushedAt: new Date('2026-11-25T10:00:30.000Z'),
  },
  {
    id: id('0001', 2),
    personId: NADIA,
    kind: 'team_published',
    seasonId: SUMMER_CAMPS,
    subjectId: TEAM_NORTH,
    detail: 'leader',
    createdAt: new Date('2026-12-02T09:00:00.000Z'),
    readAt: null,
    pushedAt: new Date('2026-12-02T09:00:30.000Z'),
  },
  {
    id: id('0001', 3),
    personId: NADIA,
    kind: 'announcement',
    seasonId: SUMMER_CAMPS,
    subjectId: TRAINING_DAY,
    detail: null,
    createdAt: new Date('2026-12-04T10:00:00.000Z'),
    readAt: new Date('2026-12-04T12:10:00.000Z'),
    pushedAt: new Date('2026-12-04T10:00:30.000Z'),
  },
  {
    id: id('0001', 4),
    personId: NADIA,
    kind: 'announcement',
    seasonId: SUMMER_CAMPS,
    subjectId: PACKING_LIST,
    detail: null,
    createdAt: new Date('2026-12-09T16:00:00.000Z'),
    readAt: null,
    pushedAt: new Date('2026-12-09T16:00:30.000Z'),
  },
  {
    id: id('0001', 5),
    personId: NADIA,
    kind: 'event_reminder',
    seasonId: SUMMER_CAMPS,
    subjectId: INFORMATION_EVENING,
    detail: null,
    createdAt: new Date('2026-11-19T06:00:00.000Z'),
    readAt: new Date('2026-11-19T07:45:00.000Z'),
    pushedAt: new Date('2026-11-19T06:00:30.000Z'),
  },
  {
    id: id('0001', 6),
    personId: NADIA,
    kind: 'survey_open',
    seasonId: SUMMER_CAMPS,
    subjectId: LEADER_EVALUATION,
    detail: null,
    createdAt: new Date('2026-12-09T10:00:00.000Z'),
    readAt: null,
    pushedAt: new Date('2026-12-09T10:00:30.000Z'),
  },
];

export const SEED_PUSH_DEVICES: readonly SeedPushSubscription[] = [
  {
    id: id('0002', 1),
    personId: NADIA,
    endpoint: 'https://fcm.googleapis.com/fcm/send/example-device-of-nadia',
    p256dh:
      'BBFNyVnER1c8M-wOVLA48JHxLcT6R5EHY50Sn1fj9aXqs85PHpO_ljE6oBVTWBwSaWLyi64H7kDbHWbe1V7TKBg',
    auth: '3JH6aaX9TyKiMwtX4YkIYQ',
    locale: 'ro',
    createdAt: new Date('2026-11-25T18:31:00.000Z'),
    sentAt: new Date('2026-12-09T16:00:30.000Z'),
    failures: 0,
  },
];

export const SEED_NOTIFICATIONS: SeedNotifications = {
  notifications: SEED_NOTIFICATION_ROWS,
  devices: SEED_PUSH_DEVICES,
};

/** No notifications and no devices: for a seed of other rows. */
export const NO_NOTIFICATIONS: SeedNotifications = { notifications: [], devices: [] };
