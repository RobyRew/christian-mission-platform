/**
 * The invented writes sent from devices of the featured season (docs/slices/P3-06.md): what the history of
 * `/portal/sync` lists for two people who sign in to the portal. Nadia, the north team's leader, sent an
 * expense, a change of a task and a tick after they waited on her phone, and one change of a task was
 * refused because the task had changed meanwhile; one more tick of hers was sent at once and is not listed.
 * Elena, an applicant, sent a tick that was taken and one that was refused because the item had left the
 * list.
 *
 * Both read the portal in Romanian, so the labels are the lines their pages gave the forms in Romanian. The
 * moments are counted from the day the seed is loaded (UTC), so that the history, which shows thirty days,
 * always has them. The ids of the season, the team, the people, the task and the expense are the ones
 * teams.ts, tasks.ts and finance.ts give them, repeated as text so that this module imports nothing of
 * data.ts, which imports it.
 */
import type { syncWrite } from '../schema.ts';

export type SeedSyncWrite = typeof syncWrite.$inferInsert;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const TEAM_NORTH = '5eed0203-0021-4000-8000-000000000001';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const ELENA = '5eed0001-0000-4000-8000-000000000008';
// "Plan the games of the first day" (tasks.ts).
const GAMES = '5eed0305-0001-4000-8000-000000000003';
// Nadia's draft expense for printing (finance.ts).
const DRAFT_PRINTING = '5eed0301-0003-4000-8000-000000000004';

/** A key of this module: `5eed0306` (the slice), and its number. */
function key(number: number): string {
  return `5eed0306-0001-4000-8000-${String(number).padStart(12, '0')}`;
}

/** The moment `days` before the day the seed is loaded, at `hour`:`minute` UTC. */
function before(days: number, hour: number, minute: number): Date {
  const today = new Date();
  return new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - days, hour, minute),
  );
}

export const SEED_SYNC_WRITES: readonly SeedSyncWrite[] = [
  {
    personId: NADIA,
    key: key(1),
    kind: 'expense',
    label: 'Cheltuială nouă · Example Village North',
    madeAt: before(3, 10, 40),
    sentAt: before(3, 18, 5),
    queued: true,
    outcome: 'done',
    link: `/portal/money/${TEAM_NORTH}/${DRAFT_PRINTING}`,
  },
  {
    personId: NADIA,
    key: key(2),
    kind: 'task',
    label: 'Sarcină · Plan the games of the first day',
    madeAt: before(2, 16, 12),
    sentAt: before(2, 19, 2),
    queued: true,
    outcome: 'done',
    link: `/portal/team/tasks/${GAMES}`,
  },
  {
    personId: NADIA,
    key: key(3),
    kind: 'task',
    label: 'Sarcină · Confirm the hall with the host church',
    madeAt: before(2, 16, 15),
    sentAt: before(2, 19, 2),
    queued: true,
    outcome: 'refused',
    reason: 'tasks.stale',
  },
  {
    personId: NADIA,
    key: key(4),
    kind: 'checklist',
    label: 'Listă de verificare · Un sac de dormit și o pernă',
    madeAt: before(1, 7, 30),
    sentAt: before(1, 8, 45),
    queued: true,
    outcome: 'done',
    link: `/checklists/${SUMMER_CAMPS}`,
  },
  {
    personId: NADIA,
    key: key(5),
    kind: 'checklist',
    label: 'Listă de verificare · Clothes you can play in, covering shoulders and knees.',
    madeAt: before(1, 9, 0),
    sentAt: before(1, 9, 0),
    queued: false,
    outcome: 'done',
    link: `/checklists/${SUMMER_CAMPS}`,
  },
  {
    personId: ELENA,
    key: key(6),
    kind: 'checklist',
    label: 'Listă de verificare · Un sac de dormit și o pernă',
    madeAt: before(4, 21, 10),
    sentAt: before(3, 7, 55),
    queued: true,
    outcome: 'done',
    link: `/checklists/${SUMMER_CAMPS}`,
  },
  {
    personId: ELENA,
    key: key(7),
    kind: 'checklist',
    label: 'Listă de verificare · A torch with spare batteries',
    madeAt: before(4, 21, 12),
    sentAt: before(3, 7, 55),
    queued: true,
    outcome: 'refused',
    reason: 'checklists.not_on_list',
  },
];
