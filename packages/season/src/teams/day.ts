/**
 * "How was today?" (docs/slices/P1-22.md, sections 3.11 and 3.13; 0100_leader_day.sql): the note a leader writes of a
 * day of the mission, one for a team and a day. The database says which day may be written of at this moment, in the
 * season's time zone, and holds who writes it; what is written here is read by the leaders of the team, in their own
 * context, and by whoever reads the season's teams. Whoever reads the words of somebody else has it recorded.
 *
 * A save that the evening, the other leader or the form does not allow is answered with why, and nothing is written.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';
import { charCount, normaliseText } from '@platform/forms/text';

/** How a day went, as the leader says it: none is chosen beforehand. */
export const DAY_MOODS = ['good', 'mixed', 'hard'] as const;
export type DayMood = (typeof DAY_MOODS)[number];

/** The most characters of the one thing to remember. */
export const DAY_WORDS_MOST = 500;

export interface DayNote {
  /** The day it tells of, `YYYY-MM-DD` in the season's time zone. */
  day: string;
  mood: DayMood;
  words: string | null;
  version: number;
  /** When it was last sent. */
  at: Date;
}

/** The notes of a team, the newest first, and the day whose note may be written at this moment. */
export interface TeamDays {
  open: string | null;
  notes: DayNote[];
}

export type DayRefusal = 'mood' | 'words' | 'closed' | 'changed';

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The notes of a team, whose reading is recorded when some of them are somebody else's words: one read, however many. */
async function notesOf(client: Queryable, team: string): Promise<DayNote[]> {
  const rows = rowsOf<DayNote & { own: boolean }>(
    await client.query(
      `select day::text as day, mood, words, version, updated_at as at,
              author_id is not distinct from ctx_person() as own
         from team_day_note where team_id = $1 order by day desc`,
      [team],
    ),
  );
  const others = rows.filter((row) => !row.own).length;
  if (others > 0) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'team_day_note',
      filter: { team_id: team },
      rowCount: others,
    });
  }
  return rows.map(({ day, mood, words, version, at }) => ({ day, mood, words, version, at }));
}

/** A leader's own: the notes of the team they lead, in their own context; nothing for anybody else. */
export async function readOwnDays(client: Queryable, team: string): Promise<TeamDays> {
  const [open] = rowsOf<{ day: string | null }>(
    await client.query('select team_day_open($1)::text as day', [team]),
  );
  return { open: open?.day ?? null, notes: await notesOf(client, team) };
}

/** The notes of a team for the office, in a context made for `teams.read`. */
export function readTeamDays(client: Queryable, team: string): Promise<DayNote[]> {
  return notesOf(client, team);
}

/** What a form of a day gives, as it came. */
export interface DayForm {
  team: string;
  day: string;
  mood: unknown;
  words: unknown;
  /** The version the form was drawn from; nought for a day without a note. */
  version: number;
}

function isMood(value: unknown): value is DayMood {
  return typeof value === 'string' && (DAY_MOODS as readonly string[]).includes(value);
}

/** Writes the note of the day, or changes it; gives why not, and then nothing was written. */
export async function saveDayNote(client: Queryable, form: DayForm): Promise<DayRefusal | null> {
  if (!isId(form.team)) return 'closed';
  const [open] = rowsOf<{ day: string | null }>(
    await client.query('select team_day_open($1)::text as day', [form.team]),
  );
  // The day of the form, and not the one of the clock: a note begun at 05:59 is not written for the day that begins.
  if (open?.day === null || open?.day === undefined || open.day !== form.day) return 'closed';
  if (!isMood(form.mood)) return 'mood';
  const text = normaliseText(typeof form.words === 'string' ? form.words : '', true);
  if ('error' in text || charCount(text.text) > DAY_WORDS_MOST) return 'words';
  const words = text.text === '' ? null : text.text;
  const [saved] = rowsOf<{ id: string }>(
    form.version > 0
      ? await client.query(
          `update team_day_note set mood = $3, words = $4
            where team_id = $1 and day = $2 and version = $5
           returning id::text as id`,
          [form.team, form.day, form.mood, words, form.version],
        )
      : await client.query(
          `insert into team_day_note (team_id, day, mood, words) values ($1, $2, $3, $4)
           on conflict (team_id, day) do nothing
           returning id::text as id`,
          [form.team, form.day, form.mood, words],
        ),
  );
  if (saved === undefined) return 'changed';
  await recordChange(client, {
    action: 'team_day_note.save',
    entity: 'team_day_note',
    entityId: saved.id,
    fields: ['mood', 'words'],
  });
  return null;
}
