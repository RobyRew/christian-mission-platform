/**
 * The invented state of the chat (docs/slices/P2-14.md): the featured season's roster as the chat service took
 * it, with its counts; Nadia's and Radu's unread totals for the Chat tab's badge; and two requests to reset
 * someone's chat access, one sent by Ana and taking effect, one of Dan's waiting after two failed tries.
 *
 * The ids of the season and the people are the ones data.ts and teams.ts give them; this module repeats them
 * as text so that it imports neither. The digest is invented: a worker that speaks to a chat service sends
 * the roster again at its first round.
 */
import type { chatResetRequest, chatRosterSync, chatUnread } from '../schema.ts';

export type SeedChatSync = typeof chatRosterSync.$inferInsert;
export type SeedChatUnread = typeof chatUnread.$inferInsert;
export type SeedChatReset = typeof chatResetRequest.$inferInsert & { id: string };

/** What the chat of the seed adds, in the order `seed.ts` writes it. */
export interface SeedChat {
  syncs: readonly SeedChatSync[];
  unread: readonly SeedChatUnread[];
  resets: readonly SeedChatReset[];
}

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const ANA = '5eed0001-0000-4000-8000-000000000001';
const DAN = '5eed0001-0000-4000-8000-000000000003';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const IRIS = '5eed0203-0001-4000-8000-000000000002';
const TOMAS = '5eed0203-0001-4000-8000-000000000003';
const RADU = '5eed0203-0001-4000-8000-000000000006';

/** An id of this module: `5eed0214` (the slice), the kind of row, and its number. */
function id(kind: string, number: number): string {
  return `5eed0214-${kind}-4000-8000-${String(number).padStart(12, '0')}`;
}

const SENT_AT = new Date('2026-12-12T09:00:00.000Z');

export const SEED_CHAT_SYNCS: readonly SeedChatSync[] = [
  {
    seasonId: SUMMER_CAMPS,
    digest: '5eed02140000000000000000000000000000000000000000000000000000beef',
    people: 17,
    conversations: 3,
    closed: 0,
    // docs/slices/P4-06.md: Petru, under 18, waits for his guardian's consent to the chat.
    gated: 1,
    supervised: 1,
    triedAt: SENT_AT,
    sentAt: SENT_AT,
    failure: null,
  },
];

export const SEED_CHAT_UNREAD: readonly SeedChatUnread[] = [
  { personId: NADIA, unread: 3, updatedAt: SENT_AT },
  { personId: RADU, unread: 1, updatedAt: SENT_AT },
];

export const SEED_CHAT_RESETS: readonly SeedChatReset[] = [
  {
    id: id('0001', 1),
    personId: TOMAS,
    requestedBy: ANA,
    requestedAt: new Date('2026-12-10T15:00:00.000Z'),
    sentAt: new Date('2026-12-10T15:01:00.000Z'),
    effectiveAt: new Date('2026-12-11T15:01:00.000Z'),
    failure: null,
    tries: 0,
  },
  {
    id: id('0001', 2),
    personId: IRIS,
    requestedBy: DAN,
    requestedAt: new Date('2026-12-12T08:30:00.000Z'),
    sentAt: null,
    effectiveAt: null,
    failure: 'unreachable',
    tries: 2,
  },
];

export const SEED_CHAT: SeedChat = {
  syncs: SEED_CHAT_SYNCS,
  unread: SEED_CHAT_UNREAD,
  resets: SEED_CHAT_RESETS,
};

/** No chat rows: for a seed of other rows. */
export const NO_CHAT: SeedChat = { syncs: [], unread: [], resets: [] };
